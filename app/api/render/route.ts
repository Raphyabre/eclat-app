// app/api/render/route.ts
//
// ⚠️  ROUTE DE DEBUG / TEST — protégée par token en production.
// Usage : POST avec header `x-debug-token: $RENDER_DEBUG_TOKEN`
// Ne jamais exposer sans authentification en production.
//
import { NextRequest, NextResponse } from 'next/server'
import {
  renderPoster,
  PosterTemplateName,
  RenderError,
  ValidationError,
  TemplateError,
} from '@/lib/puppeteer'
import { FORMAT_DIMENSIONS, ORDERED_FORMATS } from '@/lib/constants'
import { runWithConcurrency }                 from '@/lib/utils'
import { TemplateVars, PosterFormatKey }      from '@/types'

// Puppeteer est lent. Timeout étendu (60s = max Vercel Pro).
export const maxDuration = 60

// ─────────────────────────────────────────────────────────────────────────────
// AUTHENTIFICATION DEBUG — bloque l'accès public en production
// ─────────────────────────────────────────────────────────────────────────────

function assertDebugAuthorized(req: NextRequest): NextResponse | null {
  if (process.env.NODE_ENV !== 'production') return null

  const token       = req.headers.get('x-debug-token')
  const expected    = process.env.RENDER_DEBUG_TOKEN

  if (!expected) {
    // Var absente en prod = route complètement désactivée
    return toErrorResponse('Route de debug désactivée en production.', 403)
  }

  if (!token || token !== expected) {
    return toErrorResponse('Token de debug invalide ou absent.', 401)
  }

  return null // autorisé
}

// ─────────────────────────────────────────────────────────────────────────────
// PAYLOAD TYPES — union discriminante sur `mode`
// ─────────────────────────────────────────────────────────────────────────────

type SharedPayload = {
  templateName: PosterTemplateName
  /** Variables déjà construites par buildTemplateVars — passées telles quelles à Puppeteer */
  variables:    Omit<TemplateVars, 'templateName'>
}

type PreviewPayload  = SharedPayload & { mode: 'preview';   formatKey?: PosterFormatKey }
type FullPackPayload = SharedPayload & { mode: 'full_pack' }
type RenderPayload   = PreviewPayload | FullPackPayload

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

const VALID_MODES = new Set<RenderPayload['mode']>(['preview', 'full_pack'])

/**
 * Type guard minimal : vérifie la forme du payload, pas la sémantique métier.
 * La validation approfondie (hex, DataUrl, fonts…) est déléguée à puppeteer.ts.
 */
function isValidPayload(body: unknown): body is RenderPayload {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false
  const raw = body as Record<string, unknown>
  return (
    VALID_MODES.has(raw['mode'] as RenderPayload['mode']) &&
    typeof raw['templateName'] === 'string' &&
    raw['templateName'].length > 0 &&
    raw['variables'] !== null &&
    typeof raw['variables'] === 'object' &&
    !Array.isArray(raw['variables'])
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTES
// ─────────────────────────────────────────────────────────────────────────────

const PREVIEW_HEADERS = {
  'Content-Type':  'image/png',
  'Cache-Control': 'no-store, max-age=0, must-revalidate',
} as const

// ─────────────────────────────────────────────────────────────────────────────
// ERROR HELPER
// ─────────────────────────────────────────────────────────────────────────────

function toErrorResponse(
  message: string,
  status:  number,
  details?: unknown
): NextResponse {
  return NextResponse.json(
    { success: false, error: message, ...(details !== undefined && { details }) },
    { status }
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// MODE HANDLERS
// ─────────────────────────────────────────────────────────────────────────────

async function handlePreview(payload: PreviewPayload): Promise<NextResponse> {
  const variables = {
    ...payload.variables,
    templateName: payload.templateName,
  } as TemplateVars

  const imageBuffer = await renderPoster({
    templateName: payload.templateName,
    variables,
    watermark:    true,
    formatKey:    payload.formatKey ?? 'poster',
  })

  return new NextResponse(new Uint8Array(imageBuffer), {
  status: 200,
  headers: {
    ...PREVIEW_HEADERS,
    'Content-Disposition': `inline; filename="preview-${payload.templateName}.png"`,
  },
  })
}

/**
 * Rendu de tous les formats en parallèle (concurrence = 2).
 *
 * Note d'architecture : cette route reçoit des `TemplateVars` déjà construites
 * (incluant les coordonnées SVG calculées pour le format `poster`). Pour les autres
 * formats, les variables géométriques sont fixes — seul Puppeteer adapte le viewport.
 * Si la fidélité multi-format est requise, il faudrait passer `brief` + `design`
 * et appeler `buildTemplateVars` par format. Cette route étant une route de debug,
 * la simplification est intentionnelle.
 */
async function handleFullPack(payload: FullPackPayload): Promise<NextResponse> {
  const variables = {
    ...payload.variables,
    templateName: payload.templateName,
  } as TemplateVars

  const tasks = ORDERED_FORMATS.map(
    (formatKey) => async (): Promise<[PosterFormatKey, Buffer]> => {
      const buffer = await renderPoster({
        templateName: payload.templateName,
        variables,
        watermark:    false,
        formatKey,
      })
      return [formatKey, buffer]
    }
  )

  const results = await runWithConcurrency(tasks, 2)

  const stats = Object.fromEntries(
    results.map(([key, buf]) => [
      key,
      `${(buf.byteLength / 1024 / 1024).toFixed(2)} MB`,
    ])
  )

  // ⚠️  Cette route retourne des stats, pas les buffers.
  // Pour un vrai pack de livraison, utiliser le webhook qui appelle uploadPack()
  // puis getPackDownloadUrls() depuis lib/storage.ts.
  return NextResponse.json(
    {
      success: true,
      message: 'Pack complet rendu. Ajouter un appel à uploadPack() pour la livraison.',
      formats: ORDERED_FORMATS,
      stats,
    },
    { status: 200 }
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ERROR HANDLER
// ─────────────────────────────────────────────────────────────────────────────

function handleError(error: unknown): NextResponse {
  console.error('[render] Erreur critique :', error)

  if (error instanceof ValidationError) {
    return toErrorResponse(error.message, 400, error.context)
  }
  if (error instanceof TemplateError || error instanceof RenderError) {
    return toErrorResponse(error.message, 500, error.context)
  }

  const message = error instanceof Error ? error.message : 'Erreur fatale inattendue'
  return toErrorResponse(message, 500)
}

// ─────────────────────────────────────────────────────────────────────────────
// ROUTE HANDLER
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {
  // ── 0. Auth debug en production
  const authError = assertDebugAuthorized(req)
  if (authError) return authError

  // ── 1. Parsing JSON
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return toErrorResponse('Corps de requête JSON invalide ou malformé.', 400)
  }

  // ── 2. Validation de forme
  if (!isValidPayload(body)) {
    return toErrorResponse(
      'Payload invalide. Requis : "mode" ("preview" | "full_pack"), "templateName", "variables".',
      400
    )
  }

  // ── 3. Dispatch
  try {
    switch (body.mode) {
      case 'preview':
        return await handlePreview(body)

      case 'full_pack':
        return await handleFullPack(body)

      default: {
        // Garde exhaustive — TypeScript lève une erreur si un mode est ajouté sans handler
        const _exhaustive: never = body
        return toErrorResponse(
          `Mode non géré : "${(_exhaustive as RenderPayload).mode}"`,
          400
        )
      }
    }
  } catch (error) {
    return handleError(error)
  }
}