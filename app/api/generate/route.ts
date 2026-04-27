// app/api/generate/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { v4 as uuidv4 } from 'uuid'

import { generateDesignParams, normalizeBrief, DesignError } from '@/lib/claude'
import { generateBackgroundVariants }                        from '@/lib/fal'
import { renderPoster }                                      from '@/lib/puppeteer'
import { uploadFile }                                        from '@/lib/storage'
import { buildTemplateVars, MappingError }                   from '@/lib/template-mapping'
import { FORMAT_DIMENSIONS }                                 from '@/lib/constants'
import { UserBrief, FailedStep, R2Key }                      from '@/types' // FIX 5 : Import de R2Key
import { requireEnv, createLogger }                          from '@/lib/utils'
import {
  createSessionDraft,
  saveDesignResult,
  saveBackgroundResult,
  savePreviewResult,
  markSessionError,
} from '@/lib/supabase'

// ─────────────────────────────────────────────────────────────────────────────
// INITIALISATION & LOGGING
// ─────────────────────────────────────────────────────────────────────────────

const log = createLogger('generate')

// APP_URL normalisé une seule fois — pas de `.replace()` à chaque requête
const APP_URL_BASE = requireEnv('NEXT_PUBLIC_APP_URL').replace(/\/+$/, '')

// ─────────────────────────────────────────────────────────────────────────────
// ERREURS MÉTIER
// ─────────────────────────────────────────────────────────────────────────────

class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

/**
 * Mappe une erreur quelconque vers le status HTTP correct.
 *
 * | Erreur                          | Status |
 * |---------------------------------|--------|
 * | HttpError                       | porté  |
 * | DesignError { kind: validation }| 422    |
 * | MappingError (bug interne)      | 500    |
 * | Tout le reste                   | 500    |
 *
 * MappingError est explicitement listé (et non mappé en 4xx) : une erreur de
 * mapping indique un bug dans notre code, jamais une faute du client.
 */
function resolveStatus(error: unknown): number {
  if (error instanceof HttpError)  return error.status
  if (error instanceof DesignError && error.kind === 'validation') return 422
  return 500
}

// ─────────────────────────────────────────────────────────────────────────────
// PARSING DU BODY
// ─────────────────────────────────────────────────────────────────────────────

async function parseBody(req: NextRequest): Promise<Record<string, unknown>> {
  let body: unknown

  try {
    body = await req.json()
  } catch {
    throw new HttpError('Corps de la requête invalide — JSON malformé', 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError('Le corps de la requête doit être un objet JSON', 400)
  }

  return body as Record<string, unknown>
}

// ─────────────────────────────────────────────────────────────────────────────
// PIPELINE — step tracker
// ─────────────────────────────────────────────────────────────────────────────

interface PipelineContext {
  sessionId: string
  step:      FailedStep
  /** Brief validé, disponible dès l'étape 1 — utilisé dans les logs d'erreur. */
  brief:     UserBrief | null
}

/**
 * Wrapper d'étape : met à jour le step courant, mesure la durée, loggue.
 * Accepte fonctions synchrones et asynchrones (retour `T | Promise<T>`).
 */
function makeStep(ctx: PipelineContext) {
  return async function step<T>(
    failedStep: FailedStep,
    fn:         () => T | Promise<T>
  ): Promise<T> {
    ctx.step = failedStep
    const t0     = Date.now()
    const result = await fn()
    log('info', failedStep, { sessionId: ctx.sessionId, durationMs: Date.now() - t0 })
    return result
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITAIRES
// ─────────────────────────────────────────────────────────────────────────────

function buildPreviewUrl(sessionId: string): string {
  return `${APP_URL_BASE}/preview/${sessionId}`
}

/**
 * Extrait Buffer et MIME type depuis une Data URL Base64.
 * Lit le MIME réel (pas de `image/png` hardcodé) — FLUX peut retourner JPEG ou WebP.
 *
 * Retourne aussi `sizeBytes` pour le monitoring de la taille des images générées.
 */
function dataUrlToBuffer(
  dataUrl: string
): { buffer: Buffer; mimeType: string; sizeBytes: number } {
  const semicolon = dataUrl.indexOf(';')
  const comma     = dataUrl.indexOf(',')

  if (semicolon === -1 || comma === -1 || comma <= semicolon) {
    throw new Error('Data URL malformée — structure invalide')
  }

  const mimeType = dataUrl.slice(5, semicolon)   // "data:image/png" → "image/png"
  const base64   = dataUrl.slice(comma + 1)

  if (!base64) throw new Error('Data URL malformée — partie Base64 absente')

  const buffer = Buffer.from(base64, 'base64')
  return { buffer, mimeType, sizeBytes: buffer.byteLength }
}

/** Dérive une extension de fichier sûre depuis un MIME type image. */
function mimeToExt(mimeType: string): string {
  const MIME_MAP: Record<string, string> = {
    'image/png':  'png',
    'image/jpeg': 'jpg',
    'image/jpg':  'jpg',
    'image/webp': 'webp',
  }
  return MIME_MAP[mimeType] ?? 'png'
}

// ─────────────────────────────────────────────────────────────────────────────
// ROUTE PRINCIPALE
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {
  const sessionId  = uuidv4()
  const previewUrl = buildPreviewUrl(sessionId)
  const startedAt  = Date.now()

  const ctx: PipelineContext = { sessionId, step: 'unknown', brief: null }
  const step = makeStep(ctx)

  try {
    // ── 0. Parsing du body
    const body = await parseBody(req)

    // ── 1. Normalisation & validation du brief
    // `normalizeBrief` est appelé UNE SEULE FOIS ici pour typer `brief`.
    const brief = normalizeBrief(body)
    ctx.brief   = brief

    // ── 2. Session draft — à partir d'ici, les erreurs sont trackées dans Supabase
    await step('session_creation', () =>
      createSessionDraft(sessionId, brief)
    )

    // ── 3. Génération des paramètres de design + persistance dans le même step
    const design = await step('design_generation', async () => {
      // On passe directement le 'brief' validé et typé (UserBrief)
      const params = await generateDesignParams(brief) 
      await saveDesignResult(sessionId, params)
      return params
    })

    // ── 4. Génération du fond visuel via FLUX
    const backgroundDataUrls = await step('background_generation', () =>
      generateBackgroundVariants(design.visualPrompt, 'schnell', {
        negativePrompt: design.visualPromptNegative,
      })
    )

    const backgroundDataUrl = backgroundDataUrls[0]
    if (!backgroundDataUrl) {
      throw new Error('Aucun fond généré par FLUX — tableau de résultats vide')
    }

    // ── 5. Upload du fond source sur R2 + persistance dans le même step
    const { buffer: bgBuffer, mimeType: bgMime, sizeBytes: bgSize } =
      dataUrlToBuffer(backgroundDataUrl)

    // FIX 5 : Cast strict as R2Key
    const bgR2Key = `sessions/${sessionId}/background-source.${mimeToExt(bgMime)}` as R2Key

    await step('background_upload', async () => {
      await uploadFile(bgR2Key, bgBuffer, {
        contentType:  bgMime,
        cacheControl: 'private, max-age=31536000, immutable',
        metadata:     { session_id: sessionId, kind: 'background_source' },
      })
      await saveBackgroundResult(sessionId, bgR2Key)
      log('info', 'background_stored', { sessionId, bgR2Key, sizeBytes: bgSize })
    })

    // ── 6. Mapping brief + design → variables Handlebars
    const { width, height } = FORMAT_DIMENSIONS['poster']

    const variables = await step('template_mapping', () =>
      buildTemplateVars(brief, design, backgroundDataUrl, width, height)
    )

    // ── 7. Rendu Puppeteer → PNG preview avec filigrane
    const previewPng = await step('preview_render', () =>
      renderPoster({
        templateName: variables.templateName,
        variables,
        watermark:    true,
        formatKey:    'poster',
      })
    )

    // ── 8. Upload preview + persistance du contexte complet dans le même step
    // FIX 5 : Cast strict as R2Key
    const previewKey = `sessions/${sessionId}/preview.png` as R2Key

    await step('preview_upload', async () => {
      await uploadFile(previewKey, previewPng, {
        contentType:  'image/png',
        cacheControl: 'private, max-age=0, no-cache',
        metadata:     { session_id: sessionId, kind: 'preview' },
      })

      await savePreviewResult(sessionId, {
        previewKey,
        previewUrl,
        renderContext: {
          templateName:  variables.templateName,
          templateVars:  variables,
          design,
          backgroundKey: bgR2Key,
        },
      })

      log('info', 'preview_stored', {
        sessionId,
        previewKey,
        sizeBytes: previewPng.byteLength,
      })
    })

    log('info', 'pipeline_complete', {
      sessionId,
      eventType:  brief.eventType,
      durationMs: Date.now() - startedAt,
    })

    return NextResponse.json({ sessionId, previewUrl }, { status: 200 })

  } catch (error) {
    const status  = resolveStatus(error)
    const message = error instanceof Error ? error.message : String(error)

    if (status >= 500) {
      log('error', 'pipeline_failed', {
        sessionId,
        step:       ctx.step,
        eventType:  ctx.brief?.eventType ?? 'unknown',
        message,
        durationMs: Date.now() - startedAt,
      })

      await markSessionError(sessionId, ctx.step, `[${ctx.step}] ${message}`)
        .catch((e: unknown) => {
          log('warn', 'mark_session_error_failed', {
            sessionId,
            cause: e instanceof Error ? e.message : String(e),
          })
        })
    }

    return NextResponse.json(
      { error: message, ...(status >= 500 && { sessionId }) },
      { status }
    )
  }
}