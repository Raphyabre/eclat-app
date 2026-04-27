// app/api/payment/initiate/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { initiatePayment, CinetPayValidationError, CinetPayApiError } from '@/lib/cinetpay'
import { attachPaymentInfo, getSessionById, SupabaseError, SupabaseValidationError } from '@/lib/supabase'
import { PackTier, GenerationSession, SessionStatus } from '@/types'
import { safeString, trimOrUndefined, createLogger } from '@/lib/utils'

// ─── CONFIGURATION NEXT.JS ────────────────────────────────────────────────────

// FIX 1 : Empêche formellement toute mise en cache de cette route financière.
export const dynamic = 'force-dynamic'

const log = createLogger('payment-initiate')

// ─── TYPES ────────────────────────────────────────────────────────────────────

type InitiatePaymentBody = {
  sessionId:     string
  tier:          PackTier
  customerEmail: string
  customerName:  string
  customerPhone?: string
  description?:  string
}

// ─── CONSTANTS ────────────────────────────────────────────────────────────────

/**
 * `satisfies PackTier[]` valide à la compilation que tous les tiers listés
 * existent dans l'union. Si `PackTier` est étendu avec `'premium'`, TS refuse
 * de compiler jusqu'à ce que `ALLOWED_TIERS` soit mis à jour.
 */
const ALLOWED_TIERS = ['essentiel', 'complet'] as const satisfies PackTier[]

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Statuts qui indiquent que la session a déjà été réglée ou livrée.
 * → 409 Conflict, pas de re-paiement autorisé.
 */
const ALREADY_SETTLED_STATUSES = new Set<SessionStatus>(['paid', 'delivered'])

/**
 * Statuts depuis lesquels un paiement peut légitimement être initié.
 * `payment_pending` couvre les retries (l'utilisateur relance après un échec/abandon).
 */
const PAYABLE_STATUSES = new Set<SessionStatus>(['preview_ready', 'payment_pending'])

// ─── VALIDATION ───────────────────────────────────────────────────────────────

class PaymentValidationError extends Error {
  constructor(message: string, public readonly status: 400 | 422 = 422) {
    super(message)
    this.name = 'PaymentValidationError'
  }
}

/**
 * Parse, normalise et valide le corps de la requête en une seule passe.
 */
function parseBody(input: unknown): InitiatePaymentBody {
  if (!input || typeof input !== 'object') {
    throw new PaymentValidationError('Payload manquant ou mal formé.', 400)
  }

  const raw = input as Record<string, unknown>

  const sessionId     = safeString(raw.sessionId)
  const tier          = raw.tier
  const customerEmail = typeof raw.customerEmail === 'string' ? raw.customerEmail.trim().toLowerCase() : ''
  const customerName  = safeString(raw.customerName)

  if (!sessionId) {
    throw new PaymentValidationError('sessionId est requis.')
  }

  if (!ALLOWED_TIERS.includes(tier as PackTier)) {
    throw new PaymentValidationError(
      `tier invalide : "${String(tier)}". Valeurs acceptées : ${ALLOWED_TIERS.join(', ')}.`
    )
  }

  if (!customerEmail) {
    throw new PaymentValidationError('customerEmail est requis.')
  }

  if (!EMAIL_RE.test(customerEmail)) {
    throw new PaymentValidationError(`customerEmail invalide : "${customerEmail}".`)
  }

  if (!customerName) {
    throw new PaymentValidationError('customerName est requis.')
  }

  // FIX 3 : Nettoyage strict du téléphone pour prévenir les rejets API CinetPay (Mobile Money)
  const rawPhone = trimOrUndefined(raw.customerPhone as string | undefined)
  const cleanPhone = rawPhone ? rawPhone.replace(/\s+/g, '') : undefined

  return {
    sessionId,
    tier:          tier as PackTier,
    customerEmail,
    customerName,
    customerPhone: cleanPhone,
    description:   trimOrUndefined(raw.description as string | undefined),
  }
}

// ─── HELPERS MÉTIER ───────────────────────────────────────────────────────────

/**
 * Construit la description visible sur le reçu CinetPay.
 */
function buildDescription(session: GenerationSession): string {
  const { brief } = session

  let desc = 'Pack Éclat'

  if (brief.eventType === 'mariage') {
    desc = brief.prenom2
      ? `Pack mariage ${brief.prenom1} & ${brief.prenom2}`
      : `Pack mariage ${brief.prenom1}`
  } else if (brief.eventType === 'bapteme') {
    desc = `Pack baptême ${brief.prenomEnfant}`
  } else if (brief.eventType === 'anniversaire') {
    desc = `Pack anniversaire ${brief.prenomEnfant}`
  }

  // FIX 4 : Sanitisation pour éviter la corruption du HMAC chez CinetPay
  return safeString(desc) || 'Pack Éclat'
}

// ─── ROUTE HANDLER ────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {
  let rawJson: unknown
  try {
    rawJson = await req.json()
  } catch {
    return NextResponse.json(
      { error: 'Corps de requête JSON invalide ou malformé.' },
      { status: 400 }
    )
  }

  let body: InitiatePaymentBody
  try {
    body = parseBody(rawJson)
  } catch (err) {
    if (err instanceof PaymentValidationError) {
      log('warn', 'Payload rejeté', { reason: err.message })
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }

  try {
    // 1. Récupération et vérification de la session
    const session = await getSessionById(body.sessionId)

    if (!session) {
      log('warn', 'Session introuvable', { sessionId: body.sessionId })
      return NextResponse.json(
        { error: `Session introuvable : "${body.sessionId}".` },
        { status: 404 }
      )
    }

    // Garde anti-double paiement
    if (ALREADY_SETTLED_STATUSES.has(session.status)) {
      log('warn', 'Tentative de paiement sur session réglée', { sessionId: body.sessionId, status: session.status })
      return NextResponse.json(
        { error: `Cette session a déjà été réglée (statut : "${session.status}").` },
        { status: 409 }
      )
    }

    // Statut incompatible avec un paiement
    if (!PAYABLE_STATUSES.has(session.status)) {
      log('warn', 'Statut de session incompatible', { sessionId: body.sessionId, status: session.status })
      return NextResponse.json(
        { error: `La session n'est pas prête pour le paiement (statut : "${session.status}").` },
        { status: 409 }
      )
    }

    const description = body.description ?? buildDescription(session)

    // 2. Initiation du paiement CinetPay
    const result = await initiatePayment({
      sessionId:           body.sessionId,
      tier:                body.tier,
      customerEmail:       body.customerEmail,
      customerName:        body.customerName,
      description,
      customerPhoneNumber: body.customerPhone,
    })

    // 3. Persistance de l'intention de paiement dans Supabase
    await attachPaymentInfo(
      body.sessionId,
      result.transactionId,
      body.tier,
      body.customerEmail,
      body.customerName,
      body.customerPhone
    )

    log('info', 'Paiement initié avec succès', { 
      sessionId: body.sessionId, 
      transactionId: result.transactionId 
    })

    return NextResponse.json(result, { status: 200 })

  } catch (err) {
    // FIX 2 : Utilisation du logger unifié plutôt qu'un console.error nu
    log('error', 'Échec de l\'initiation du paiement', { 
      sessionId: body.sessionId,
      cause: err instanceof Error ? err.message : String(err)
    })

    // Erreurs de validation métier (payload rejeté par CinetPay ou Supabase)
    if (err instanceof CinetPayValidationError || err instanceof SupabaseValidationError) {
      return NextResponse.json({ error: err.message }, { status: 422 })
    }

    // Erreurs API distantes (CinetPay down, R2 timeout, etc.)
    if (err instanceof CinetPayApiError || err instanceof SupabaseError) {
      return NextResponse.json({ error: err.message }, { status: 502 })
    }

    // Erreur inattendue — masquer les détails internes en production
    const message = process.env.NODE_ENV === 'production'
      ? 'Une erreur interne est survenue. Veuillez réessayer.'
      : err instanceof Error ? err.message : String(err)

    return NextResponse.json({ error: message }, { status: 500 })
  }
}