// lib/cinetpay.ts
import crypto from 'crypto'
import { PackTier } from '@/types'
import { PACK_PRICES } from '@/lib/constants'
import { requireEnv, createLogger, sleep, safeString as ws } from '@/lib/utils'

// ─────────────────────────────────────────────────────────────────────────────
// INITIALISATION & LOGGING
// ─────────────────────────────────────────────────────────────────────────────

const log = createLogger('cinetpay')

const CINETPAY_API_KEY  = requireEnv('CINETPAY_APIKEY')
const CINETPAY_SITE_ID  = requireEnv('CINETPAY_SITE_ID')
const APP_URL_BASE      = requireEnv('NEXT_PUBLIC_APP_URL').replace(/\/+$/, '')

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTES
// ─────────────────────────────────────────────────────────────────────────────

// Source de vérité unique pour le nom du header de signature du webhook CinetPay.
export const CINETPAY_SIGNATURE_HEADER = 'x-token'

const CINETPAY_API_URL   = 'https://api-checkout.cinetpay.com/v2/payment'
const CINETPAY_CHECK_URL = 'https://api-checkout.cinetpay.com/v2/payment/check'

/**
 * Parité EUR → XOF. Taux fixe franc CFA, rendu configurable
 * pour ne pas figer une constante financière dans le code.
 */
const EUR_TO_XOF_RATE = (() => {
  const rate = Number(process.env.CINETPAY_EUR_TO_XOF_RATE ?? '655.957')
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`[cinetpay] CINETPAY_EUR_TO_XOF_RATE invalide : ${rate}`)
  }
  return rate
})()

const CINETPAY_METADATA_MAX_LENGTH = 2048
const MAX_RETRIES                  = 2
const RETRY_BASE_DELAY_MS          = 1000
const RETRY_JITTER_MS              = 300
// FIX 1 : Timeout maximal pour empêcher les requêtes suspendues indéfiniment
const FETCH_TIMEOUT_MS             = 8000 

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504])
const RETRYABLE_ERROR_PATTERN = /timeout|network|fetch|rate.?limit|temporar|abort/i

// ─────────────────────────────────────────────────────────────────────────────
// ERREURS MÉTIER TYPÉES
// ─────────────────────────────────────────────────────────────────────────────

export class CinetPayValidationError extends Error {
  constructor(
    message: string,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'CinetPayValidationError'
  }
}

export class CinetPayApiError extends Error {
  constructor(
    message: string,
    public readonly code: string | number,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'CinetPayApiError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// TYPES PUBLICS
// ─────────────────────────────────────────────────────────────────────────────

export type CinetPayChannel = 'ALL' | 'MOBILE_MONEY' | 'CREDIT_CARD' | 'WALLET'

export interface InitiatePaymentOptions {
  sessionId:             string
  tier:                  PackTier
  customerEmail:         string
  customerName:          string
  description:           string
  channels?:             CinetPayChannel
  metadata?:             Record<string, unknown>
  customerSurname?:      string
  customerPhoneNumber?:  string
  customerAddress?:      string
  customerCity?:         string
  customerCountry?:      string
  customerState?:        string
  customerZipCode?:      string
}

export interface InitiatePaymentResult {
  paymentUrl:    string
  transactionId: string
  amountXof:     number
  currency:      'XOF'
}

export type PaymentStatusValue =
  | 'ACCEPTED'
  | 'REFUSED'
  | 'WAITING_FOR_CUSTOMER'
  | 'UNKNOWN'

export interface PaymentStatus {
  transactionId:         string
  status:                PaymentStatusValue
  amount:                number
  currency:              string
  paymentMethod:         string
  metadata?:             string | null
  operatorId?:           string | null
  paymentDate?:          string | null
  fundAvailabilityDate?: string | null
}

// ─────────────────────────────────────────────────────────────────────────────
// TYPES INTERNES CINETPAY
// ─────────────────────────────────────────────────────────────────────────────

type CinetPayInitResponse = {
  code:     string
  message?: string
  data?: {
    payment_url?:   string
    payment_token?: string
  }
}

type CinetPayCheckResponse = {
  code:     string
  message?: string
  data?: {
    amount?:                 string | number
    currency?:               string
    status?:                 string
    payment_method?:         string
    metadata?:               string | null
    operator_id?:            string | null
    payment_date?:           string | null
    fund_availability_date?: string | null
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITAIRES INTERNES
// ─────────────────────────────────────────────────────────────────────────────

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function backoffMs(attempt: number): number {
  const exp    = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1)
  const jitter = Math.random() * RETRY_JITTER_MS
  return Math.round(exp + jitter)
}

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

function assertSessionId(value: string): string {
  const v = ws(value)
  if (!v) throw new CinetPayValidationError('sessionId est requis', { value })
  if (v.length > 120) throw new CinetPayValidationError('sessionId trop long', { length: v.length })
  return v
}

function assertTransactionId(value: string): string {
  const v = ws(value)
  if (!v) throw new CinetPayValidationError('transactionId est requis', { value })
  return v
}

function assertEmail(value: string, field: string): string {
  const v = ws(value)
  if (!v) throw new CinetPayValidationError(`${field} est requis`, { field })
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) {
    throw new CinetPayValidationError(`${field} invalide`, { field, value: v })
  }
  return v
}

function assertName(value: string, field: string): string {
  const v = ws(value)
  if (!v) throw new CinetPayValidationError(`${field} est requis`, { field })
  return v
}

function assertDescription(value: string): string {
  const v = ws(value).replace(/[#$\/&_]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!v) throw new CinetPayValidationError('description est requise ou devient vide après normalisation')
  return v
}

const ALLOWED_CHANNELS: CinetPayChannel[] = ['ALL', 'MOBILE_MONEY', 'CREDIT_CARD', 'WALLET']

function assertValidChannel(channel: string): asserts channel is CinetPayChannel {
  if (!ALLOWED_CHANNELS.includes(channel as CinetPayChannel)) {
    throw new CinetPayValidationError(
      `Canal CinetPay invalide : "${channel}"`,
      { received: channel, accepted: ALLOWED_CHANNELS }
    )
  }
}

function validateCardIdentityFields(opts: InitiatePaymentOptions, channel: CinetPayChannel): void {
  if (channel !== 'ALL' && channel !== 'CREDIT_CARD') return

  const required: Array<[unknown, string]> = [
    [opts.customerSurname,     'customerSurname'],
    [opts.customerPhoneNumber, 'customerPhoneNumber'],
    [opts.customerAddress,     'customerAddress'],
    [opts.customerCity,        'customerCity'],
    [opts.customerCountry,     'customerCountry'],
    [opts.customerState,       'customerState'],
    [opts.customerZipCode,     'customerZipCode'],
  ]

  for (const [value, label] of required) {
    if (!isNonEmptyString(value)) {
      throw new CinetPayValidationError(
        `${label} est requis pour channels="${channel}"`,
        { field: label, channel }
      )
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// LOGIQUE MÉTIER
// ─────────────────────────────────────────────────────────────────────────────

function buildTransactionId(sessionId: string): string {
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '')
  // FIX 2 : Ajout d'entropie cryptographique stricte pour éviter toute collision
  const entropy = crypto.randomBytes(4).toString('hex')
  return `eclat_${safe}_${Date.now()}_${entropy}`
}

function convertEurToXof(priceEur: number): number {
  if (!Number.isFinite(priceEur) || priceEur <= 0) {
    throw new CinetPayValidationError(`Prix EUR invalide : ${priceEur}`, { priceEur })
  }
  // Arrondi au multiple de 5 supérieur pour la devise CFA
  return Math.ceil((priceEur * EUR_TO_XOF_RATE) / 5) * 5
}

function buildMetadata(
  sessionId: string,
  tier:      PackTier,
  extra?:    Record<string, unknown>
): string {
  const payload    = { sessionId, tier, ...(extra ?? {}) }
  const serialized = JSON.stringify(payload)

  if (serialized.length > CINETPAY_METADATA_MAX_LENGTH) {
    throw new CinetPayValidationError(
      `metadata dépasse ${CINETPAY_METADATA_MAX_LENGTH} caractères`,
      { length: serialized.length }
    )
  }
  return serialized
}

function buildAbsoluteUrl(pathname: string): string {
  const p = pathname.startsWith('/') ? pathname : `/${pathname}`
  return `${APP_URL_BASE}${p}`
}

function normalizePaymentStatus(raw: string | undefined): PaymentStatusValue {
  switch (raw) {
    case 'ACCEPTED':             return 'ACCEPTED'
    case 'REFUSED':              return 'REFUSED'
    case 'WAITING_FOR_CUSTOMER': return 'WAITING_FOR_CUSTOMER'
    default:                     return 'UNKNOWN'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// COUCHE RÉSEAU — Sécurisée avec AbortController
// ─────────────────────────────────────────────────────────────────────────────

function isRetryableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return RETRYABLE_ERROR_PATTERN.test(msg)
}

async function parseJson<T>(response: Response, action: string): Promise<T> {
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch {
    throw new CinetPayApiError(
      `CinetPay ${action} — réponse JSON invalide`,
      response.status,
      { body: text.slice(0, 200) }
    )
  }
}

async function fetchWithRetry(
  url:     string,
  payload: Record<string, unknown>,
  action:  string
): Promise<Response> {
  let lastError: unknown

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 1) await sleep(backoffMs(attempt - 1))

    // FIX 1 : AbortController pour verrouiller le temps d'exécution
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)

    try {
      const res = await fetch(url, {
        method:  'POST',
        // FIX 4 : Force le serveur proxy à renvoyer du JSON
        headers: { 
          'Content-Type': 'application/json',
          'Accept': 'application/json' 
        },
        body:    JSON.stringify(payload),
        signal:  controller.signal
      })

      clearTimeout(timeoutId)

      if (!RETRYABLE_STATUS_CODES.has(res.status) || attempt >= MAX_RETRIES) {
        return res
      }

      lastError = new CinetPayApiError(
        `CinetPay ${action} HTTP ${res.status}`,
        res.status
      )

      log('warn', `Tentative ${attempt}/${MAX_RETRIES} échouée`, {
        action,
        status: res.status,
      })

    } catch (err) {
      clearTimeout(timeoutId)
      lastError = err
      log('warn', `Tentative ${attempt}/${MAX_RETRIES} — erreur réseau`, {
        action,
        cause: err instanceof Error ? err.message : String(err),
      })

      if (!isRetryableError(err) || attempt >= MAX_RETRIES) break
    }
  }

  const cause = lastError instanceof Error ? lastError.message : String(lastError)
  throw new CinetPayApiError(
    `Échec CinetPay ${action} après ${MAX_RETRIES} tentatives`,
    'NETWORK_ERROR',
    { cause }
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SÉCURITÉ WEBHOOK — HMAC-SHA256 + timingSafeEqual
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Vérifie la signature HMAC-SHA256 d'un webhook CinetPay en temps constant.
 */
export function verifyWebhookSignature(rawBody: string, signature: string): boolean {
  if (!signature) return false

  const expected = crypto
    .createHmac('sha256', CINETPAY_API_KEY)
    .update(rawBody, 'utf8')
    .digest('hex')

  const expectedBuf = Buffer.from(expected, 'hex')
  const signatureBuf = Buffer.from(signature, 'hex')

  // FIX 3 : Contrôle strict de la longueur des Buffers avant l'évaluation temporelle
  // Prévient les erreurs fatales de timingSafeEqual si les buffers diffèrent.
  if (expectedBuf.byteLength !== signatureBuf.byteLength) {
    return false
  }

  return crypto.timingSafeEqual(expectedBuf, signatureBuf)
}

// ─────────────────────────────────────────────────────────────────────────────
// API PUBLIQUE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Initie un paiement CinetPay et retourne l'URL de paiement.
 */
export async function initiatePayment(
  rawOpts: InitiatePaymentOptions
): Promise<InitiatePaymentResult> {
  const sessionId     = assertSessionId(rawOpts.sessionId)
  const customerEmail = assertEmail(rawOpts.customerEmail, 'customerEmail')
  const customerName  = assertName(rawOpts.customerName, 'customerName')
  const description   = assertDescription(rawOpts.description)
  const channel       = rawOpts.channels ?? 'MOBILE_MONEY'

  assertValidChannel(channel)
  validateCardIdentityFields(rawOpts, channel)

  const priceEur = PACK_PRICES[rawOpts.tier]
  if (typeof priceEur !== 'number') {
    throw new CinetPayValidationError(
      `PackTier invalide ou prix introuvable : ${rawOpts.tier}`,
      { tier: rawOpts.tier }
    )
  }

  const amountXof     = convertEurToXof(priceEur)
  const transactionId = buildTransactionId(sessionId)
  const metadata      = buildMetadata(sessionId, rawOpts.tier, rawOpts.metadata)

  const payload: Record<string, unknown> = {
    apikey:         CINETPAY_API_KEY,
    site_id:        CINETPAY_SITE_ID,
    transaction_id: transactionId,
    amount:         amountXof,
    currency:       'XOF',
    description,
    customer_email: customerEmail,
    customer_name:  customerName,
    notify_url:     buildAbsoluteUrl('/api/payment/webhook'),
    return_url:     buildAbsoluteUrl(`/preview/${sessionId}?paid=true`),
    channels:       channel,
    metadata,
    lang:           'fr',
  }

  if (channel === 'ALL' || channel === 'CREDIT_CARD') {
    payload.customer_surname      = ws(rawOpts.customerSurname!)
    payload.customer_phone_number = ws(rawOpts.customerPhoneNumber!)
    payload.customer_address      = ws(rawOpts.customerAddress!)
    payload.customer_city         = ws(rawOpts.customerCity!)
    payload.customer_country      = ws(rawOpts.customerCountry!)
    payload.customer_state        = ws(rawOpts.customerState!)
    payload.customer_zip_code     = ws(rawOpts.customerZipCode!)
  }

  const res  = await fetchWithRetry(CINETPAY_API_URL, payload, 'initiation')
  const data = await parseJson<CinetPayInitResponse>(res, 'initiation')

  if (data.code !== '201') {
    throw new CinetPayApiError(
      `CinetPay initiation — erreur ${data.code} : ${data.message ?? 'Erreur inconnue'}`,
      data.code,
      { transactionId }
    )
  }

  const paymentUrl = data.data?.payment_url
  if (!isNonEmptyString(paymentUrl)) {
    throw new CinetPayApiError(
      'CinetPay initiation — payment_url absente de la réponse',
      data.code,
      { transactionId }
    )
  }

  log('info', 'Paiement initié', { sessionId, transactionId, amountXof, channel })

  return { paymentUrl, transactionId, amountXof, currency: 'XOF' }
}

/**
 * Vérifie le statut d'un paiement CinetPay.
 */
export async function checkPaymentStatus(
  rawTransactionId: string
): Promise<PaymentStatus> {
  const transactionId = assertTransactionId(rawTransactionId)

  const payload = {
    apikey:         CINETPAY_API_KEY,
    site_id:        CINETPAY_SITE_ID,
    transaction_id: transactionId,
  }

  const res  = await fetchWithRetry(CINETPAY_CHECK_URL, payload, 'check')
  const data = await parseJson<CinetPayCheckResponse>(res, 'check')

  if (data.code !== '00') {
    throw new CinetPayApiError(
      `CinetPay check — erreur ${data.code} : ${data.message ?? 'Erreur inconnue'}`,
      data.code,
      { transactionId }
    )
  }

  const amount = Number(data.data?.amount ?? 0)

  const status: PaymentStatus = {
    transactionId,
    status:                normalizePaymentStatus(data.data?.status),
    amount:                Number.isFinite(amount) ? amount : 0,
    currency:              data.data?.currency              ?? 'XOF',
    paymentMethod:         data.data?.payment_method        ?? 'UNKNOWN',
    metadata:              data.data?.metadata              ?? null,
    operatorId:            data.data?.operator_id           ?? null,
    paymentDate:           data.data?.payment_date          ?? null,
    fundAvailabilityDate: data.data?.fund_availability_date ?? null,
  }

  log('info', 'Statut paiement récupéré', {
    transactionId,
    status:        status.status,
    amount:        status.amount,
    paymentMethod: status.paymentMethod,
  })

  return status
}