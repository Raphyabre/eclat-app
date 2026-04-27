// lib/fal.ts
import { fal } from '@fal-ai/client'
import { DataUrl } from '@/types'
import { requireEnv, createLogger, sleep, safeString } from '@/lib/utils'

// ─── Init — Fail-fast ─────────────────────────────────────────────────────────

const FAL_KEY = requireEnv('FAL_KEY')
fal.config({ credentials: FAL_KEY })

// ─── Custom Errors ────────────────────────────────────────────────────────────

export class FluxValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FluxValidationError'
  }
}

export class FluxRenderError extends Error {
  constructor(message: string, public override readonly cause?: unknown) {
    super(message)
    this.name = 'FluxRenderError'
  }
}

// ─── Types ────────────────────────────────────────────────────────────────────

export type FluxModel = 'schnell' | 'pro'

export type FluxImageSize =
  | 'portrait_4_3'
  | 'portrait_16_9'
  | 'landscape_16_9'
  | 'square'

type FluxImage = {
  readonly url:    string
  readonly width:  number
  readonly height: number
}

type FluxOutput = {
  readonly images: ReadonlyArray<FluxImage>
}

type FluxInput = {
  readonly prompt:                string
  readonly negative_prompt?:      string
  readonly image_size:            FluxImageSize
  readonly num_inference_steps:   number
  readonly guidance_scale:        number
  readonly num_images:            number
  readonly enable_safety_checker: boolean
  readonly seed?:                 number
}

export interface GenerateBackgroundOptions {
  readonly imageSize?:      FluxImageSize
  readonly seed?:           number
  readonly negativePrompt?: string
  readonly numImages?:      number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const MODEL_IDS: Record<FluxModel, string> = {
  schnell: 'fal-ai/flux/schnell',
  pro:     'fal-ai/flux-pro/v1.1',
}

const MODEL_DEFAULTS: Record<FluxModel, Pick<FluxInput, 'num_inference_steps' | 'guidance_scale'>> = {
  schnell: { num_inference_steps: 4,  guidance_scale: 3.5 },
  pro:     { num_inference_steps: 28, guidance_scale: 3.5 },
}

const RETRY_POLICY: Record<FluxModel, { readonly maxRetries: number; readonly delaysMs: ReadonlyArray<number> }> = {
  schnell: { maxRetries: 2, delaysMs: [0, 1500] },
  pro:     { maxRetries: 3, delaysMs: [0, 1500, 4000] },
}

const PROMPT_QUALIFIERS =
  'professional editorial photography, high detail, elegant event atmosphere, ' +
  'clean composition, soft depth of field, no text, no letters, no words, no typography'

const RETRYABLE_ERROR_PATTERN =
  /timeout|network|fetch|rate.?limit|temporar|503|504|gateway|service.?unavailable/i

const DEFAULT_IMAGE_SIZE: FluxImageSize = 'portrait_4_3'
const MAX_VARIANTS   = 3
const MIN_PROMPT_LENGTH = 30

const CONFIG = {
  /** Timeout pour le téléchargement d'une image générée. */
  fetchTimeoutMs: parseInt(process.env.FAL_FETCH_TIMEOUT_MS ?? '15000', 10),
  /** Timeout strict pour la génération IA (polling) */
  generationTimeoutMs: parseInt(process.env.FAL_GENERATION_TIMEOUT_MS ?? '45000', 10),
  /** Taille maximale autorisée. */
  maxBytes:  parseInt(process.env.FAL_FETCH_MAX_BYTES ?? String(20 * 1024 * 1024), 10),
} as const

const IS_DEV = process.env.NODE_ENV === 'development'

// ─── Logging structuré ────────────────────────────────────────────────────────

const log = createLogger('fal')

// ─── Utilities ────────────────────────────────────────────────────────────────

function isRetryableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return RETRYABLE_ERROR_PATTERN.test(message)
}

function makeVariantSeed(baseSeed: number | undefined, index: number): number | undefined {
  return typeof baseSeed === 'number' ? baseSeed + index : undefined
}

// ─── Validation ───────────────────────────────────────────────────────────────

function assertValidModel(model: string): asserts model is FluxModel {
  if (!(model in MODEL_IDS)) {
    throw new FluxValidationError(
      `Modèle FLUX invalide : "${model}". Valeurs acceptées : ${Object.keys(MODEL_IDS).join(', ')}.`
    )
  }
}

function buildValidatedPrompt(visualPrompt: string): string {
  // Aplatissement strict du prompt (supprime les retours à la ligne qui perturbent CLIP)
  const prompt = safeString(visualPrompt).replace(/\s+/g, ' ')

  if (!prompt) {
    throw new FluxValidationError('visualPrompt est vide.')
  }
  if (prompt.length < MIN_PROMPT_LENGTH) {
    throw new FluxValidationError(
      `visualPrompt trop court pour une génération fiable (${prompt.length} chars, minimum ${MIN_PROMPT_LENGTH}).`
    )
  }

  return `${prompt}, ${PROMPT_QUALIFIERS}`
}

// ─── Input Builder ────────────────────────────────────────────────────────────

function buildInput(
  enrichedPrompt: string,
  model: FluxModel,
  options?: GenerateBackgroundOptions
): FluxInput {
  return {
    prompt:                enrichedPrompt,
    image_size:            options?.imageSize ?? DEFAULT_IMAGE_SIZE,
    num_images:            options?.numImages ?? 1,
    enable_safety_checker: true,
    ...MODEL_DEFAULTS[model],
    ...(typeof options?.seed === 'number'                      && { seed:            options.seed }),
    ...(options?.negativePrompt && options.negativePrompt.trim() && { negative_prompt: options.negativePrompt.trim() }),
  }
}

// ─── Response Parsing ─────────────────────────────────────────────────────────

function extractImages(result: unknown): [FluxImage, ...FluxImage[]] {
  const images = (result as { data?: FluxOutput })?.data?.images

  if (!Array.isArray(images) || images.length === 0) {
    throw new FluxRenderError("FLUX n'a retourné aucune image.")
  }

  const valid = images.filter(
    (img): img is FluxImage =>
      !!img &&
      typeof img.url    === 'string' && img.url.length > 0 &&
      typeof img.width  === 'number' &&
      typeof img.height === 'number'
  )

  if (valid.length === 0) {
    throw new FluxRenderError('FLUX a retourné des images avec une structure invalide.')
  }

  return valid as [FluxImage, ...FluxImage[]]
}

// ─── Retry Core ───────────────────────────────────────────────────────────────

async function requestFlux(
  input: FluxInput,
  model: FluxModel,
  logs  = false
): Promise<[FluxImage, ...FluxImage[]]> {
  const { maxRetries, delaysMs } = RETRY_POLICY[model]
  let lastError: Error | undefined

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    await sleep(delaysMs[attempt - 1] ?? 0)

    try {
      // Coupe-circuit global pour éviter que le polling FAL ne fige la Lambda
      const timeoutPromise = new Promise<never>((_, reject) => 
        setTimeout(() => reject(new Error('FAL Generation Timeout')), CONFIG.generationTimeoutMs)
      )

      const falPromise = fal.subscribe(MODEL_IDS[model], { input, logs })
      
      const result = await Promise.race([falPromise, timeoutPromise])
      return extractImages(result)

    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      if (attempt >= maxRetries || !isRetryableError(error)) break
    }
  }

  throw new FluxRenderError(
    `Échec FAL après ${maxRetries} tentative(s) (modèle : ${model}).`,
    lastError
  )
}

// ─── Data URL Conversion ──────────────────────────────────────────────────────

async function fetchImageAsDataUrl(url: string): Promise<DataUrl> {
  const controller = new AbortController()
  const timeoutId  = setTimeout(() => controller.abort(), CONFIG.fetchTimeoutMs)

  try {
    let response: Response
    try {
      // cache 'no-store' garantit que Next.js ne renvoie pas une image périmée
      response = await fetch(url, { signal: controller.signal, cache: 'no-store' })
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError'
      throw new FluxRenderError(
        isAbort
          ? `Timeout FAL : connexion abandonnée après ${CONFIG.fetchTimeoutMs}ms.`
          : `Impossible de joindre le serveur FAL (erreur réseau).`,
        error
      )
    }

    if (!response.ok) {
      throw new FluxRenderError(
        `Téléchargement FAL échoué (HTTP ${response.status} ${response.statusText}).`
      )
    }

    const contentType = response.headers.get('content-type') ?? 'image/jpeg'
    if (!contentType.startsWith('image/')) {
      throw new FluxRenderError(
        `Type MIME inattendu reçu de FAL : "${contentType}". ` +
        `Une image était attendue — réponse d'erreur HTML probable.`
      )
    }

    const contentLength = response.headers.get('content-length')
    if (contentLength) {
      const declaredBytes = parseInt(contentLength, 10)
      if (!isNaN(declaredBytes) && declaredBytes > CONFIG.maxBytes) {
        throw new FluxRenderError(
          `Image FAL déclarée trop volumineuse : ${declaredBytes} bytes, ` +
          `maximum autorisé : ${CONFIG.maxBytes} bytes.`
        )
      }
    }

    let buffer: ArrayBuffer
    try {
      buffer = await response.arrayBuffer()
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError'
      throw new FluxRenderError(
        isAbort
          ? `Timeout FAL : téléchargement du body abandonné après ${CONFIG.fetchTimeoutMs}ms.`
          : `Erreur lors de la lecture du body de l'image FAL.`,
        error
      )
    }

    if (buffer.byteLength > CONFIG.maxBytes) {
      throw new FluxRenderError(
        `Image FAL trop volumineuse après téléchargement : ${buffer.byteLength} bytes, ` +
        `maximum autorisé : ${CONFIG.maxBytes} bytes.`
      )
    }

    return `data:${contentType};base64,${Buffer.from(buffer).toString('base64')}` as DataUrl

  } finally {
    clearTimeout(timeoutId)
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function generateBackground(
  visualPrompt: string,
  model: FluxModel = 'schnell',
  options?: GenerateBackgroundOptions
): Promise<DataUrl> {
  assertValidModel(model)

  const enrichedPrompt = buildValidatedPrompt(visualPrompt)
  const input          = buildInput(enrichedPrompt, model, { ...options, numImages: 1 })
  const images         = await requestFlux(input, model, IS_DEV)

  return fetchImageAsDataUrl(images[0].url)
}

export async function generateBackgroundVariants(
  visualPrompt: string,
  model: FluxModel = 'schnell',
  options?: GenerateBackgroundOptions
): Promise<DataUrl[]> {
  assertValidModel(model)

  const enrichedPrompt = buildValidatedPrompt(visualPrompt)

  const inputs = Array.from({ length: MAX_VARIANTS }, (_, i) =>
    buildInput(enrichedPrompt, model, {
      ...options,
      numImages: 1,
      seed: makeVariantSeed(options?.seed, i + 1),
    })
  )

  const generationResults = await Promise.allSettled(
    inputs.map(input => requestFlux(input, model, false))
  )

  generationResults.forEach((result, i) => {
    if (result.status === 'rejected') {
      log('warn', 'Variante FLUX échouée', {
        variant: `${i + 1}/${MAX_VARIANTS}`,
        model,
        reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
      })
    }
  })

  const urls = [
    ...new Set(
      generationResults
        .filter((r): r is PromiseFulfilledResult<[FluxImage, ...FluxImage[]]> =>
          r.status === 'fulfilled'
        )
        .flatMap(r => r.value.map(img => img.url))
    ),
  ]

  if (urls.length === 0) {
    throw new FluxRenderError(
      `FLUX n'a produit aucune variante exploitable sur ${MAX_VARIANTS} tentatives parallèles.`
    )
  }

  // Restauration de TA logique séquentielle pour préserver la RAM sous charge.
  const dataUrls: DataUrl[] = []

  for (const [i, url] of urls.entries()) {
    try {
      dataUrls.push(await fetchImageAsDataUrl(url))
    } catch (error) {
      log('warn', 'Conversion Data URL échouée', {
        variant: `${i + 1}/${urls.length}`,
        reason:  error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (dataUrls.length === 0) {
    throw new FluxRenderError(
      'Toutes les variantes ont échoué à la conversion en Data URL.'
    )
  }

  return dataUrls
}