// app/api/payment/webhook/route.ts
import { NextRequest, NextResponse } from 'next/server'

import { buildTemplateVars } from '@/lib/template-mapping'
import { FORMAT_DIMENSIONS, ORDERED_FORMATS } from '@/lib/constants'
import {
  checkPaymentStatus,
  verifyWebhookSignature,
  CinetPayApiError,
  CINETPAY_SIGNATURE_HEADER // FIX : Source de vérité unique pour le header
} from '@/lib/cinetpay'
import {
  getSessionByTransactionId,
  markSessionPaid,
  markSessionDelivered,
  markSessionError,
} from '@/lib/supabase'
import { renderPoster } from '@/lib/puppeteer'
import { uploadPack, getPackDownloadUrls, downloadFileAsDataUrl } from '@/lib/storage'
import { sendPackDeliveryEmail } from '@/lib/email'
import { safeString, runWithConcurrency, createLogger } from '@/lib/utils'
import { PosterFormatKey, GenerationSession, FailedStep, R2Key } from '@/types'

// ─── INITIALISATION & LOGGING ─────────────────────────────────────────────────

const log = createLogger('webhook')

// ─── CONSTANTS ────────────────────────────────────────────────────────────────

/**
 * Concurrence pour le rendu Puppeteer dans le webhook.
 *
 * Le webhook tourne dans une Lambda dédiée (pas la même que /api/generate).
 * 2 rendus simultanés = bon compromis latence / RAM sur Vercel Pro (3008 Mo).
 */
const PACK_RENDER_CONCURRENCY = (() => {
  const parsed = parseInt(process.env.WEBHOOK_PACK_CONCURRENCY ?? '2', 10)
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 2
})()

// ─── TYPES ────────────────────────────────────────────────────────────────────

type WebhookBody = Record<string, string>

// ─── PARSING ─────────────────────────────────────────────────────────────────

/**
 * Extrait le transactionId du body CinetPay.
 * CinetPay utilise des noms de champ différents selon la version de l'API.
 */
function extractTransactionId(body: WebhookBody): string | null {
  const raw = body.cpm_trans_id ?? body.transaction_id
  const v   = safeString(raw)
  return v || null
}

/**
 * Parse le corps brut de la requête.
 * CinetPay peut envoyer du JSON ou du form-urlencoded selon la config.
 */
function parseWebhookBody(rawText: string, contentType: string): WebhookBody {
  if (contentType.includes('application/json')) {
    return JSON.parse(rawText) as WebhookBody
  }
  return Object.fromEntries(new URLSearchParams(rawText).entries())
}

// ─── GUARDS ───────────────────────────────────────────────────────────────────

/**
 * Vérifie que la session contient les données nécessaires au rendu.
 */
function assertRenderableSession(session: GenerationSession): asserts session is GenerationSession & {
  designParams:  NonNullable<GenerationSession['designParams']>
  backgroundKey: R2Key // FIX : Renommé depuis backgroundImageUrl
} {
  if (!session.designParams) {
    throw new Error(
      `Session "${session.sessionId}" non-renderable : designParams manquant. ` +
      `La génération Claude a-t-elle abouti ?`
    )
  }
  if (!session.backgroundKey) {
    throw new Error(
      `Session "${session.sessionId}" non-renderable : backgroundKey manquant. ` +
      `La génération FLUX a-t-elle abouti ?`
    )
  }
}

// ─── ROUTE HANDLER ────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {

  // ── 1. Extraction du corps brut (obligatoire avant tout parsing) ────────────
  const rawText = await req.text()

  // FIX : Utilisation de la constante exportée pour éviter la désynchronisation du header
  const signature = req.headers.get(CINETPAY_SIGNATURE_HEADER) ?? ''

  // ── 2. Validation cryptographique de la signature ───────────────────────────
  if (!verifyWebhookSignature(rawText, signature)) {
    log('warn', 'Webhook rejeté : signature invalide ou manquante', {
      hasSignature: !!signature,
    })
    return NextResponse.json({ error: 'Non autorisé' }, { status: 401 })
  }

  // ── 3. Parsing du body ──────────────────────────────────────────────────────
  let body: WebhookBody
  try {
    const contentType = req.headers.get('content-type') ?? ''
    body = parseWebhookBody(rawText, contentType)
  } catch {
    return NextResponse.json({ error: 'Corps de requête invalide.' }, { status: 400 })
  }

  const transactionId = extractTransactionId(body)
  if (!transactionId) {
    return NextResponse.json({ error: 'transactionId manquant dans le webhook.' }, { status: 422 })
  }

  // ── Pipeline de livraison ────────────────────────────────────────────────────
  let currentStep: FailedStep = 'unknown'

  async function step<T>(label: FailedStep, fn: () => T | Promise<T>): Promise<T> {
    currentStep = label
    const t0     = Date.now()
    const result = await fn()
    log('info', label, { transactionId, durationMs: Date.now() - t0 })
    return result
  }

  let sessionId: string | undefined

  try {
    // ── 4. Vérification du statut réel auprès de CinetPay (double-check) ──────
    const payment = await step('payment_check', () => checkPaymentStatus(transactionId))

    if (payment.status !== 'ACCEPTED') {
      log('warn', 'Paiement non finalisé — webhook ignoré', {
        transactionId,
        status: payment.status,
      })
      // 200 intentionnel : CinetPay doit arrêter de retenter ce webhook
      return NextResponse.json({ received: true, status: payment.status })
    }

    // ── 5. Récupération de la session associée au paiement ────────────────────
    const session = await step('session_fetch', () =>
      getSessionByTransactionId(transactionId)
    )

    if (!session) {
      throw new Error(`Aucune session trouvée pour transactionId : "${transactionId}".`)
    }

    sessionId = session.sessionId

    // Idempotence : webhook reçu en double → on ne re-livre pas
    if (session.status === 'delivered') {
      log('info', 'Webhook idempotent : session déjà livrée', { sessionId })
      return NextResponse.json({ received: true, status: 'already_delivered' })
    }

    // ── 6. Marquage comme payé (si pas déjà fait via le front) ───────────────
    if (session.status !== 'paid') {
      await step('mark_paid', () => markSessionPaid(session.sessionId))
    }

    assertRenderableSession(session)

    // ── 7. Reconstruction du fond depuis R2 → Data URL ────────────────────────
    const backgroundDataUrl = await step('background_fetch', () =>
      downloadFileAsDataUrl(session.backgroundKey)
    )

    // ── 8. Rendu de tous les formats en parallèle contrôlée ───────────────────
    const packBuffers = await step('pack_render', async () => {
      const buffers = await runWithConcurrency(
        ORDERED_FORMATS.map(formatKey => async () => {
          const dims = FORMAT_DIMENSIONS[formatKey]

          const vars = buildTemplateVars(
            session.brief,
            session.designParams,
            backgroundDataUrl,
            dims.width,
            dims.height
          )

          return renderPoster({
            templateName: vars.templateName,
            variables:    vars,
            watermark:    false, // Livraison payée — pas de filigrane
            formatKey,
          })
        }),
        PACK_RENDER_CONCURRENCY
      )

      return Object.fromEntries(
        ORDERED_FORMATS.map((key, i) => [key, buffers[i]])
      ) as Record<PosterFormatKey, Buffer>
    })

    // ── 9. Upload du pack sur R2 ──────────────────────────────────────────────
    const fileKeys   = await step('pack_upload',   () => uploadPack(session.sessionId, packBuffers))

    // ── 10. Génération des URLs signées ───────────────────────────────────────
    const signedUrls = await step('url_signature', () => getPackDownloadUrls(fileKeys))

    // ── 11. Envoi de l'email de livraison ─────────────────────────────────────
    await step('email_delivery', async () => {
      if (!session.customerInfo?.email) {
        log('warn', 'Email de livraison ignoré : customerInfo.email absent', { sessionId })
        return
      }

      await sendPackDeliveryEmail({
        to:           session.customerInfo.email,
        clientName:   session.customerInfo.name,
        eventType:    session.brief.eventType,
        downloadUrls: signedUrls,
      })
    })

    // ── 12. Finalisation ──────────────────────────────────────────────────────
    await step('mark_delivered', () =>
      markSessionDelivered(session.sessionId, signedUrls)
    )

    log('info', 'Pack livré avec succès', { sessionId, transactionId })

    return NextResponse.json({ received: true, status: 'delivered' })

  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err)

    log('error', 'Échec du pipeline de livraison webhook', {
      transactionId,
      sessionId,
      step:  currentStep,
      cause: errorMessage,
    })

    // Mise en erreur de la session pour le dashboard admin
    if (sessionId) {
      await markSessionError(sessionId, currentStep, errorMessage).catch(() => undefined)
    } else {
      // sessionId inconnu : tentative de récupération via transactionId (fallback)
      const fallbackSession = await getSessionByTransactionId(transactionId).catch(() => null)
      if (fallbackSession) {
        await markSessionError(fallbackSession.sessionId, currentStep, errorMessage)
          .catch(() => undefined)
      }
    }

    // 200 intentionnel — voir règle absolue ci-dessus.
    return NextResponse.json({ received: true, error: errorMessage })
  }
}