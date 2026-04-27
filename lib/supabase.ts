// lib/supabase.ts
import 'server-only' // Empêche formellement l'import de ce fichier côté client
import { createClient } from '@supabase/supabase-js'
import {
  GenerationSession,
  UserBrief,
  DesignParams,
  PackTier,
  SessionStatus,
  FailedStep,
  OutputUrls,
  R2Key,
  HttpUrl,
} from '@/types'
import { safeString, trimOrUndefined, requireEnv, createLogger } from '@/lib/utils'

const log = createLogger('supabase')

// ─── Init — Fail-fast & Serverless Optimized ──────────────────────────────────

const SUPABASE_URL              = requireEnv('SUPABASE_URL')
const SUPABASE_SERVICE_ROLE_KEY = requireEnv('SUPABASE_SERVICE_ROLE_KEY')

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    persistSession:     false,
    autoRefreshToken:   false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }),
  },
})

// ─── Custom Errors ────────────────────────────────────────────────────────────

export class SupabaseError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message)
    this.name = 'SupabaseError'
  }
}

export class SupabaseValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SupabaseValidationError'
  }
}

// ─── Schéma BDD ───────────────────────────────────────────────────────────────

interface DatabaseRow {
  session_id:       string
  event_type:       string
  style:            string
  prenom1:          string | null
  prenom2:          string | null
  prenom_enfant:    string | null
  age:              number | null
  ampersand:        string | null
  date_event:       string
  lieu:             string
  message:          string | null
  couleur_preferee: string | null

  design_params:    DesignParams | null
  background_key:   string | null
  preview_url:      string | null
  preview_key:      string | null
  render_context:   Record<string, unknown> | null

  customer_email:   string | null
  customer_name:    string | null
  customer_phone:   string | null

  status:           SessionStatus
  output_urls:      OutputUrls | null
  transaction_id:   string | null
  pack_tier:        PackTier | null

  failed_step:      FailedStep | null
  error_message:    string | null

  created_at:       string
  updated_at:       string
  paid_at:          string | null
  delivered_at:     string | null
}

// Interdit les mutations sur les clés immuables au niveau compilateur
type DbUpdatePayload = Omit<Partial<DatabaseRow>, 'session_id' | 'created_at'>

// ─── Validateurs ──────────────────────────────────────────────────────────────

function assertId(id: string, label: string): string {
  const v = safeString(id)
  if (!v) throw new SupabaseValidationError(`${label} est requis.`)
  return v
}

function assertEmail(email: string, label: string): string {
  const v = email.trim().toLowerCase()
  if (!v) throw new SupabaseValidationError(`${label} est requis.`)
  if (!v.includes('@')) throw new SupabaseValidationError(`${label} semble invalide : "${v}"`)
  return v
}

function assertOutputUrls(outputUrls: Record<string, string>): OutputUrls {
  if (!outputUrls || typeof outputUrls !== 'object' || Array.isArray(outputUrls)) {
    throw new SupabaseValidationError('outputUrls doit être un objet.')
  }

  const entries = Object.entries(outputUrls).filter(
    ([key, value]) => safeString(key) && safeString(value)
  )

  if (entries.length === 0) {
    throw new SupabaseValidationError('outputUrls est vide ou ne contient aucune entrée valide.')
  }

  return Object.fromEntries(
    entries.map(([key, value]) => [safeString(key), value.trim()])
  ) as unknown as OutputUrls
}

function assertRowField<T>(value: T | null | undefined, field: string, sessionId: string): T {
  if (value == null) {
    throw new SupabaseError(
      `Champ "${field}" manquant pour la session "${sessionId}". ` +
      `La ligne BDD est peut-être corrompue ou la migration est incomplète.`
    )
  }
  return value
}

function buildError(action: string, error: unknown): SupabaseError {
  const message = error instanceof Error ? error.message : String(error)
  return new SupabaseError(`Supabase ${action} : ${message}`, error)
}

// ─── Mappers ──────────────────────────────────────────────────────────────────

function mapBriefToRowFields(brief: UserBrief): Partial<DatabaseRow> {
  const base: Partial<DatabaseRow> = {
    event_type:       brief.eventType,
    style:            brief.style,
    date_event:       brief.date,
    lieu:             brief.lieu,
    message:          brief.message         ?? null,
    couleur_preferee: brief.couleurPreferee ?? null,
    prenom1:          null,
    prenom2:          null,
    prenom_enfant:    null,
    age:              null,
    ampersand:        null,
  }

  if (brief.eventType === 'mariage') {
    return { ...base, prenom1: brief.prenom1, prenom2: brief.prenom2 }
  }

  if (brief.eventType === 'bapteme') {
    return { ...base, prenom_enfant: brief.prenomEnfant }
  }

  // anniversaire
  return {
    ...base,
    prenom_enfant: brief.prenomEnfant,
    age:           brief.age       ?? null,
    ampersand:     brief.ampersand ?? null,
  }
}

function rowToSession(row: DatabaseRow): GenerationSession {
  const sid = row.session_id

  const baseBrief = {
    style:           row.style as UserBrief['style'],
    date:            row.date_event,
    lieu:            row.lieu,
    message:         trimOrUndefined(row.message),
    couleurPreferee: trimOrUndefined(row.couleur_preferee),
  }

  let brief: UserBrief

  if (row.event_type === 'mariage') {
    brief = {
      eventType: 'mariage',
      prenom1:   assertRowField(row.prenom1, 'prenom1', sid),
      prenom2:   assertRowField(row.prenom2, 'prenom2', sid),
      ...baseBrief,
    }
  } else if (row.event_type === 'bapteme') {
    brief = {
      eventType:    'bapteme',
      prenomEnfant: assertRowField(row.prenom_enfant, 'prenom_enfant', sid),
      ...baseBrief,
    }
  } else {
    brief = {
      eventType:    'anniversaire',
      prenomEnfant: assertRowField(row.prenom_enfant, 'prenom_enfant', sid),
      age:          row.age       ?? undefined,
      ampersand:    row.ampersand ?? undefined,
      ...baseBrief,
    }
  }

  return {
    sessionId:     sid,
    brief,
    status:        row.status,
    designParams:  row.design_params  ?? undefined,
    backgroundKey: row.background_key ? (row.background_key as R2Key) : undefined,
    outputUrls:    row.output_urls    ?? undefined,
    packTier:      row.pack_tier      ?? undefined,

    customerInfo: row.customer_email ? {
      email: row.customer_email,
      name:  row.customer_name  ?? '',
      phone: row.customer_phone ?? undefined,
    } : undefined,

    preview: (row.preview_url && row.preview_key) ? {
  previewUrl: row.preview_url as HttpUrl,  // ← cast
  previewKey: row.preview_key as R2Key,
} : undefined,

    errorInfo: row.failed_step ? {
      failedStep:   row.failed_step,
      errorMessage: row.error_message ?? 'Erreur inconnue',
    } : undefined,

    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  }
}

// ─── Wrapper d'update interne ─────────────────────────────────────────────────

async function updateSession(
  sessionId: string,
  patch:     DbUpdatePayload,
  action:    string
): Promise<void> {
  const sid = assertId(sessionId, 'sessionId')

  const { error, count } = await supabase
    .from('sessions')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('session_id', sid)
    .select('session_id')

  if (error) throw buildError(action, error)

  if (count === 0) {
    throw new SupabaseValidationError(
      `Session introuvable pour "${action}" : "${sid}".`
    )
  }
}

/**
 * Update idempotent — n'échoue pas si la session est déjà dans l'état cible.
 * Utilisé pour markSessionPaid et markSessionDelivered (webhook peut être appelé 2x).
 *
 * Logique :
 *   count === 0 + session existe → déjà dans l'état cible → succès silencieux
 *   count === 0 + session absente → erreur réelle
 */
async function updateSessionIdempotent(
  sessionId: string,
  patch:      DbUpdatePayload,
  neqField:   keyof DatabaseRow,
  neqValue:   string,
  action:     string
): Promise<void> {
  const sid = assertId(sessionId, 'sessionId')

  const { error, count } = await supabase
    .from('sessions')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('session_id', sid)
    .neq(neqField as string, neqValue)
    .select('session_id')

  if (error) throw buildError(action, error)

  if (count === 0) {
    // Distingue "déjà dans l'état cible" de "session introuvable"
    const existing = await getSessionById(sid)
    if (!existing) {
      throw new SupabaseValidationError(
        `Session introuvable pour "${action}" : "${sid}".`
      )
    }
    // count === 0 + session existe = déjà dans l'état visé → idempotence OK
    log('info', `${action} idempotent — session déjà dans l'état cible`, { sessionId: sid })
  }
}

// ─── API publique ─────────────────────────────────────────────────────────────

export async function createSessionDraft(
  sessionId: string,
  brief:     UserBrief
): Promise<void> {
  const sid = assertId(sessionId, 'sessionId')
  const now = new Date().toISOString()

  const { error } = await supabase.from('sessions').insert({
    session_id: sid,
    ...mapBriefToRowFields(brief),
    status:     'created',
    created_at: now,
    updated_at: now,
  })

  if (error) throw buildError('createSessionDraft', error)
}

export async function saveDesignResult(
  sessionId:    string,
  designParams: DesignParams
): Promise<void> {
  await updateSession(sessionId, {
    design_params: designParams,
    status:        'design_generated',
    failed_step:   null,
    error_message: null,
  }, 'saveDesignResult')
}

export async function saveBackgroundResult(
  sessionId:     string,
  backgroundKey: string
): Promise<void> {
  const v = safeString(backgroundKey)
  if (!v) throw new SupabaseValidationError('backgroundKey est requis.')

  await updateSession(sessionId, {
    background_key: v,
    status:         'background_generated',
    failed_step:    null,
    error_message:  null,
  }, 'saveBackgroundResult')
}

export async function savePreviewResult(
  sessionId: string,
  payload: {
    previewKey:     string
    previewUrl:     string
    renderContext?: Record<string, unknown>
  }
): Promise<void> {
  const previewKey = safeString(payload.previewKey)
  const previewUrl = safeString(payload.previewUrl)

  if (!previewKey) throw new SupabaseValidationError('previewKey est requis.')
  if (!previewUrl) throw new SupabaseValidationError('previewUrl est requis.')

  await updateSession(sessionId, {
    preview_key:    previewKey,
    preview_url:    previewUrl,
    render_context: payload.renderContext ?? null,
    status:         'preview_ready',
    failed_step:    null,
    error_message:  null,
  }, 'savePreviewResult')
}

export async function getSessionById(
  sessionId: string
): Promise<GenerationSession | null> {
  const sid = assertId(sessionId, 'sessionId')

  const { data, error } = await supabase
    .from('sessions')
    .select('*')
    .eq('session_id', sid)
    .maybeSingle()

  if (error) throw buildError('getSessionById', error)
  if (!data)  return null

  return rowToSession(data as DatabaseRow)
}

export async function getSessionByTransactionId(
  transactionId: string
): Promise<GenerationSession | null> {
  const tid = assertId(transactionId, 'transactionId')

  const { data, error } = await supabase
    .from('sessions')
    .select('*')
    .eq('transaction_id', tid)
    .maybeSingle()

  if (error) throw buildError('getSessionByTransactionId', error)
  if (!data)  return null

  return rowToSession(data as DatabaseRow)
}

export async function attachPaymentInfo(
  sessionId:     string,
  transactionId: string,
  tier:          PackTier,
  customerEmail: string,
  customerName:  string,
  customerPhone?: string
): Promise<void> {
  await updateSession(sessionId, {
    transaction_id: assertId(transactionId, 'transactionId'),
    pack_tier:      tier,
    customer_email: assertEmail(customerEmail, 'customerEmail'),
    customer_name:  assertId(customerName, 'customerName'),
    customer_phone: customerPhone?.trim() ?? null,
    status:         'payment_pending',
    failed_step:    null,
    error_message:  null,
  }, 'attachPaymentInfo')
}

export async function markSessionPaid(sessionId: string): Promise<void> {
  await updateSessionIdempotent(
    sessionId,
    {
      status:        'paid',
      paid_at:       new Date().toISOString(),
      failed_step:   null,
      error_message: null,
    },
    'status',
    'paid',
    'markSessionPaid'
  )
}

export async function markSessionDelivered(
  sessionId:  string,
  outputUrls: Record<string, string>
): Promise<void> {
  await updateSessionIdempotent(
    sessionId,
    {
      status:        'delivered',
      output_urls:   assertOutputUrls(outputUrls),
      delivered_at:  new Date().toISOString(),
      failed_step:   null,
      error_message: null,
    },
    'status',
    'delivered',
    'markSessionDelivered'
  )
}

export async function markSessionError(
  sessionId:    string,
  failedStep:   FailedStep,
  errorMessage: string
): Promise<void> {
  const safeMessage = safeString(errorMessage).slice(0, 1500) || 'Erreur inconnue'

  // FIX : markSessionError utilise updateSession (non-idempotent) intentionnellement.
  // On veut toujours écrire l'erreur, même si la session est déjà en erreur —
  // la nouvelle erreur est peut-être plus récente et plus informative.
  await updateSession(sessionId, {
    status:        'error',
    failed_step:   failedStep,
    error_message: safeMessage,
  }, 'markSessionError')
}