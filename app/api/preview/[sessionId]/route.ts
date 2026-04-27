// app/api/preview/[sessionId]/route.ts
// Sert l'image preview depuis Cloudflare R2 via Web Streams.

import { NextRequest, NextResponse } from 'next/server'
import { S3Client, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { R2Key } from '@/types'
import { requireEnv, createLogger } from '@/lib/utils'

const log = createLogger('preview-route')

// ─── Config ───────────────────────────────────────────────────────────────────

const accountId       = requireEnv('CLOUDFLARE_R2_ACCOUNT_ID')
const accessKeyId     = requireEnv('CLOUDFLARE_R2_ACCESS_KEY')
const secretAccessKey = requireEnv('CLOUDFLARE_R2_SECRET_KEY')
const bucketName      = requireEnv('CLOUDFLARE_R2_BUCKET')

const r2 = new S3Client({
  region:   'auto',
  endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId, secretAccessKey },
})

// ─── Utilitaires ──────────────────────────────────────────────────────────────

const SESSION_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isValidSessionId(value: string): boolean {
  return SESSION_ID_REGEX.test(value)
}

function buildPreviewKey(sessionId: string): R2Key {
  // FIX : Typage strict de la clé
  return `sessions/${sessionId}/preview.png` as R2Key
}

// ─── Route ────────────────────────────────────────────────────────────────────

export async function GET(
  req: NextRequest,
  // FIX : Next.js 15 exige que 'params' soit résolu comme une Promise
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params

  // Validation du format du sessionId — bloque les tentatives de path traversal
  if (!sessionId || !isValidSessionId(sessionId)) {
    return NextResponse.json(
      { error: 'sessionId invalide.' },
      { status: 400 }
    )
  }

  const key = buildPreviewKey(sessionId)

  try {
    // 1. HeadObject pour l'ETag et les métadonnées (Cache)
    const head = await r2.send(new HeadObjectCommand({
      Bucket: bucketName,
      Key:    key,
    }))

    const etag        = head.ETag ?? `"${sessionId}"`
    const ifNoneMatch = req.headers.get('if-none-match')

    // 2. Réponse 304 instantanée si le cache du navigateur est à jour (0 téléchargement)
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: etag },
      })
    }

    // 3. GetObject pour récupérer le flux
    const object = await r2.send(new GetObjectCommand({
      Bucket: bucketName,
      Key:    key,
    }))

    if (!object.Body) {
      return NextResponse.json({ error: 'Image introuvable.' }, { status: 404 })
    }

    // 4. FIX : Streaming direct vers le client via Web Streams.
    // L'image n'est JAMAIS stockée entièrement dans la RAM du serveur.
    // Le serveur agit comme un simple tuyau entre R2 et le navigateur.
    const stream = object.Body.transformToWebStream()

    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type':   head.ContentType ?? 'image/png',
        'Content-Length': String(head.ContentLength),
        // Cache Edge : UUID est non devinable, on peut cacher agressivement sur le CDN
        'Cache-Control':  'public, max-age=3600, stale-while-revalidate=86400',
        'ETag':           etag,
      },
    })

  } catch (err) {
    const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()

    // R2 retourne une erreur sur HeadObject si la clé n'existe pas
    if (
      message.includes('notfound') ||
      message.includes('not found') ||
      message.includes('404')      ||
      message.includes('no such key')
    ) {
      return NextResponse.json(
        { error: 'Aperçu introuvable. La session est peut-être expirée.' },
        { status: 404 }
      )
    }

    log('error', 'Erreur récupération aperçu R2', { sessionId, cause: message })
    return NextResponse.json(
      { error: "Erreur lors de la récupération de l'aperçu." },
      { status: 500 }
    )
  }
}