// lib/storage.ts
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  GetObjectCommandOutput, // FIX : Import du type strict d'AWS SDK
} from '@aws-sdk/client-s3'
import { getSignedUrl }           from '@aws-sdk/s3-request-presigner'
import { PosterFormatKey, R2Key, DataUrl } from '@/types'
import { SIGNED_URL_EXPIRY_SECONDS, ORDERED_FORMATS } from '@/lib/constants'
import { safeString, runWithConcurrency, requireEnv, createLogger } from '@/lib/utils'

// ─────────────────────────────────────────────────────────────────────────────
// ERREURS MÉTIER — hiérarchie cohérente avec les autres modules
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Erreur de validation : payload invalide avant toute opération R2.
 * Mappée en 400/422 par les route handlers.
 */
export class StorageValidationError extends Error {
  constructor(
    message: string,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'StorageValidationError'
  }
}

/**
 * Erreur d'opération R2 : upload, download, signature, suppression.
 * Sémantiquement plus juste que `StorageUploadError` qui ne couvrait
 * que l'upload mais était utilisée pour toutes les opérations.
 * Mappée en 500/502 par les route handlers.
 */
export class StorageOperationError extends Error {
  constructor(
    message: string,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'StorageOperationError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// INITIALISATION & LOGGING
// ─────────────────────────────────────────────────────────────────────────────

const log = createLogger('storage')

const ACCOUNT_ID  = requireEnv('CLOUDFLARE_R2_ACCOUNT_ID')
const ACCESS_KEY  = requireEnv('CLOUDFLARE_R2_ACCESS_KEY')
const SECRET_KEY  = requireEnv('CLOUDFLARE_R2_SECRET_KEY')
const BUCKET      = requireEnv('CLOUDFLARE_R2_BUCKET')

// ─────────────────────────────────────────────────────────────────────────────
// CLIENT R2
// ─────────────────────────────────────────────────────────────────────────────

const r2 = new S3Client({
  region:   'auto',
  endpoint: `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId:     ACCESS_KEY,
    secretAccessKey: SECRET_KEY,
  },
})

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTES
// ─────────────────────────────────────────────────────────────────────────────

const SIGNED_URL_MIN_SECONDS = 60
const MAX_KEY_LENGTH         = 1024
const UPLOAD_CONCURRENCY     = 2  // Compromis latence / RAM pour les packs

const SIGNED_URL_MAX_SECONDS = (() => {
  const raw    = process.env.R2_MAX_SIGNED_URL_SECONDS ?? '604800'
  const parsed = parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`[storage] R2_MAX_SIGNED_URL_SECONDS invalide : "${raw}"`)
  }
  return parsed
})()

// ─────────────────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────────────────

export interface UploadOptions {
  readonly contentType?:  string
  readonly cacheControl?: string
  readonly metadata?:     Readonly<Record<string, string>>
}

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

function assertValidKey(key: string): void {
  const k = safeString(key)

  if (!k) {
    throw new StorageValidationError('La clé R2 est vide', { key })
  }
  if (k.length > MAX_KEY_LENGTH) {
    throw new StorageValidationError('La clé R2 est trop longue', { length: k.length })
  }
  if (k.startsWith('/') || k.endsWith('/')) {
    throw new StorageValidationError(
      'Clé R2 invalide — slash en début ou en fin',
      { key: k }
    )
  }
  if (k.includes('..') || k.includes('//') || k.includes('\\')) {
    throw new StorageValidationError(
      'Clé R2 refusée — chemin mal formé ou path traversal détecté',
      { key: k }
    )
  }
}

function assertValidBuffer(buffer: Buffer, context?: string): void {
  if (!Buffer.isBuffer(buffer)) {
    throw new StorageValidationError('Le contenu doit être un Buffer', { context })
  }
  if (buffer.length === 0) {
    throw new StorageValidationError('Impossible d\'uploader un fichier vide', { context })
  }
}

function assertValidFormat(format: string): asserts format is PosterFormatKey {
  if (!ORDERED_FORMATS.includes(format as PosterFormatKey)) {
    throw new StorageValidationError(
      `Format de pack invalide : "${format}"`,
      { received: format, accepted: [...ORDERED_FORMATS] }
    )
  }
}

function assertExpiry(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new StorageValidationError(
      'expiresInSeconds doit être un nombre positif',
      { received: value }
    )
  }
  const rounded = Math.floor(value)
  if (rounded < SIGNED_URL_MIN_SECONDS || rounded > SIGNED_URL_MAX_SECONDS) {
    throw new StorageValidationError(
      `expiresInSeconds doit être entre ${SIGNED_URL_MIN_SECONDS} et ${SIGNED_URL_MAX_SECONDS}`,
      { received: rounded, min: SIGNED_URL_MIN_SECONDS, max: SIGNED_URL_MAX_SECONDS }
    )
  }
  return rounded
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITAIRES INTERNES
// ─────────────────────────────────────────────────────────────────────────────

function sanitizeMetadata(
  metadata?: Readonly<Record<string, string>>
): Record<string, string> | undefined {
  if (!metadata) return undefined

  const entries = Object.entries(metadata)
    .filter(([k, v]) => safeString(k) && safeString(v))
    .map(([k, v]) => {
      // Clés minuscules alphanumériques, valeurs en US-ASCII strict
      const safeKey = k.toLowerCase().replace(/[^a-z0-9-]/g, '')
      const safeVal = v.replace(/[^\x20-\x7E]/g, '').trim()
      return [safeKey, safeVal] as const
    })
    .filter(([k, v]) => k.length > 0 && v.length > 0)

  const dropped = Object.keys(metadata).length - entries.length
  if (dropped > 0) {
    log('warn', 'sanitizeMetadata — entrées ignorées ou épurées (non-ASCII)', { dropped })
  }

  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function buildOpError(action: string, key: string, error: unknown): StorageOperationError {
  const cause = error instanceof Error ? error.message : String(error)
  return new StorageOperationError(
    `R2 ${action} échoué pour "${key}"`,
    { action, key, cause }
  )
}

/**
 * Détecte une erreur "objet introuvable" (NoSuchKey / 404) depuis le SDK AWS v3.
 * S'appuie sur des champs stables — `error.name` et `$metadata.httpStatusCode`.
 */
function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as Record<string, unknown>

  if (e['name'] === 'NoSuchKey' || e['name'] === 'NotFound') return true

  const httpStatus = (e['$metadata'] as Record<string, unknown> | undefined)?.['httpStatusCode']
  return httpStatus === 404
}

/**
 * Guard de complétude du pack — vérifie que tous les formats sont présents.
 * L'assertion TypeScript permet au compilateur d'inférer `Record<PosterFormatKey, T>`
 * après l'appel, sans cast manuel.
 */
function assertPackComplete<T>(
  record:  Partial<Record<PosterFormatKey, T>>,
  context: 'upload' | 'signature'
): asserts record is Record<PosterFormatKey, T> {
  const missing = ORDERED_FORMATS.filter(f => !(f in record))

  if (missing.length > 0) {
    const verb = context === 'upload' ? 'uploadé' : 'signé'
    throw new StorageOperationError(
      `Pack ${verb} incomplet — format(s) manquant(s) : ${missing.join(', ')}`,
      { missing, context }
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// API PUBLIQUE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Upload un fichier sur R2 et retourne sa clé.
 */
export async function uploadFile(
  key:     R2Key,
  buffer:  Buffer,
  options?: UploadOptions
): Promise<R2Key> {
  assertValidKey(key)
  assertValidBuffer(buffer, key)

  const t0 = Date.now()

  try {
    await r2.send(
      new PutObjectCommand({
        Bucket:        BUCKET,
        Key:           key,
        Body:          buffer,
        ContentType:   options?.contentType  ?? 'image/png',
        CacheControl:  options?.cacheControl ?? 'public, max-age=31536000, immutable',
        Metadata:      sanitizeMetadata(options?.metadata),
        ContentLength: buffer.length,
      })
    )

    log('info', 'upload_ok', { key, sizeBytes: buffer.length, durationMs: Date.now() - t0 })
    return key

  } catch (error) {
    log('error', 'upload_failed', { key, cause: error instanceof Error ? error.message : String(error) })
    throw buildOpError('upload', key, error)
  }
}

/**
 * Upload tous les formats d'un pack en parallèle (concurrence = 2).
 * Valide complétude et buffers avant d'envoyer quoi que ce soit à R2.
 */
export async function uploadPack(
  sessionId: string,
  pack:      Readonly<Record<string, Buffer>>
): Promise<Record<PosterFormatKey, R2Key>> {
  const sid = safeString(sessionId)
  if (!sid) throw new StorageValidationError('sessionId requis pour uploadPack')

  // Passe 1 — validation avant tout appel réseau
  for (const [format, buffer] of Object.entries(pack)) {
    assertValidFormat(format)
    assertValidBuffer(buffer, format)
  }

  const missing = ORDERED_FORMATS.filter(f => !(f in pack))
  if (missing.length > 0) {
    throw new StorageValidationError(
      `uploadPack — format(s) manquant(s) : ${missing.join(', ')}`,
      { missing }
    )
  }

  // Passe 2 — upload concurrent
  const thunks = Object.entries(pack).map(
    ([format, buffer]) =>
      async (): Promise<[PosterFormatKey, R2Key]> => {
        const key = `sessions/${sid}/${format}.png` as R2Key
        await uploadFile(key, buffer, {
          contentType:  'image/png',
          cacheControl: 'private, max-age=0, no-cache',
          metadata:     { session_id: sid, format, kind: 'pack_output' },
        })
        return [format as PosterFormatKey, key]
      }
  )

  const tuples   = await runWithConcurrency(thunks, UPLOAD_CONCURRENCY)
  const uploaded = Object.fromEntries(tuples) as Partial<Record<PosterFormatKey, R2Key>>

  assertPackComplete(uploaded, 'upload')
  return uploaded
}

/**
 * Génère une URL signée pour le téléchargement d'un fichier.
 */
export async function getSignedDownloadUrl(
  key:              R2Key,
  expiresInSeconds = SIGNED_URL_EXPIRY_SECONDS
): Promise<string> {
  assertValidKey(key)
  const expiry = assertExpiry(expiresInSeconds)

  try {
    const url = await getSignedUrl(
      r2,
      new GetObjectCommand({ Bucket: BUCKET, Key: key }),
      { expiresIn: expiry }
    )
    log('info', 'url_signed', { key, expirySeconds: expiry })
    return url
  } catch (error) {
    throw buildOpError('signature', key, error)
  }
}

/**
 * Génère les URLs signées pour tous les formats d'un pack.
 */
export async function getPackDownloadUrls(
  keys:             Readonly<Record<string, R2Key>>,
  expiresInSeconds = SIGNED_URL_EXPIRY_SECONDS
): Promise<Record<PosterFormatKey, string>> {
  for (const format of Object.keys(keys)) {
    assertValidFormat(format)
  }

  const thunks = Object.entries(keys).map(
    ([format, key]) =>
      async (): Promise<[PosterFormatKey, string]> => {
        const url = await getSignedDownloadUrl(key, expiresInSeconds)
        return [format as PosterFormatKey, url]
      }
  )

  // runWithConcurrency plutôt que Promise.all — évite de saturer le rate limit R2
  const results = await runWithConcurrency(thunks, UPLOAD_CONCURRENCY)
  const urls    = Object.fromEntries(results) as Partial<Record<PosterFormatKey, string>>

  assertPackComplete(urls, 'signature')
  return urls
}

/**
 * Vérifie l'existence d'un fichier sur R2 sans le télécharger.
 */
export async function fileExists(key: R2Key): Promise<boolean> {
  assertValidKey(key)

  try {
    await r2.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }))
    return true
  } catch (error) {
    if (isNotFoundError(error)) return false
    throw buildOpError('headObject', key, error)
  }
}

/**
 * Supprime un fichier de R2 (idempotent — ne lève pas d'erreur si absent).
 */
export async function deleteFile(key: R2Key): Promise<void> {
  assertValidKey(key)

  try {
    await r2.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }))
    log('info', 'file_deleted', { key })
  } catch (error) {
    throw buildOpError('delete', key, error)
  }
}

/**
 * Télécharge un fichier depuis R2 et retourne son contenu sous forme de Buffer.
 */
export async function downloadFileAsBuffer(key: R2Key): Promise<Buffer> {
  assertValidKey(key)

  const t0 = Date.now()
  // FIX : Typage strict natif avec GetObjectCommandOutput
  let response: GetObjectCommandOutput

  try {
    response = await r2.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new StorageValidationError(`Fichier introuvable sur R2 : "${key}"`, { key })
    }
    throw buildOpError('getObject', key, error)
  }

  if (!response.Body) {
    throw new StorageOperationError(`R2 getObject — corps vide pour "${key}"`, { key })
  }

  try {
    const chunks: Uint8Array[] = []
    for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
      chunks.push(chunk)
    }
    const buffer = Buffer.concat(chunks)
    log('info', 'download_ok', { key, sizeBytes: buffer.length, durationMs: Date.now() - t0 })
    return buffer
  } catch (error) {
    throw buildOpError('getObject (stream)', key, error)
  }
}

/**
 * Télécharge un fichier depuis R2 et le retourne en Data URL Base64.
 *
 * Le type MIME est lu depuis les métadonnées R2 (`ContentType`) — pas hardcodé.
 * Utilisé par le webhook pour reconstituer le fond visuel avant le rendu Puppeteer.
 *
 * ⚠️ `key` est une clé R2 (ex: "sessions/xyz/background-source.png"),
 * PAS une URL signée.
 */
export async function downloadFileAsDataUrl(key: R2Key): Promise<DataUrl> {
  assertValidKey(key)

  const t0 = Date.now()
  // FIX : Typage strict natif avec GetObjectCommandOutput
  let response: GetObjectCommandOutput

  try {
    response = await r2.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new StorageValidationError(`Fichier introuvable sur R2 : "${key}"`, { key })
    }
    throw buildOpError('getObject', key, error)
  }

  if (!response.Body) {
    throw new StorageOperationError(`R2 getObject — corps vide pour "${key}"`, { key })
  }

  // Maintenant l'accès à ContentType passe sans problème TypeScript !
  const mimeType = response.ContentType ?? 'image/png'

  try {
    const chunks: Uint8Array[] = []
    for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
      chunks.push(chunk)
    }
    const buffer = Buffer.concat(chunks)
    log('info', 'download_as_data_url_ok', {
      key,
      mimeType,
      sizeBytes:  buffer.length,
      durationMs: Date.now() - t0,
    })
    return `data:${mimeType};base64,${buffer.toString('base64')}` as DataUrl
  } catch (error) {
    throw buildOpError('getObject (stream)', key, error)
  }
}