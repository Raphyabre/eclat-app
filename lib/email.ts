// lib/email.ts
import { Resend } from 'resend'
import { PosterFormatKey, EventType } from '@/types'
import { SIGNED_URL_EXPIRY_DAYS, ORDERED_FORMATS } from '@/lib/constants'
import { safeString, sleep, requireEnv, createLogger } from '@/lib/utils'

// ─────────────────────────────────────────────────────────────────────────────
// TYPES & INTERFACES
// ─────────────────────────────────────────────────────────────────────────────

export type EmailTag = { name: string; value: string }

export interface PackDeliveryOptions {
  /** Adresse du destinataire */
  to:           string
  /** Prénom ou nom complet affiché dans l'email */
  clientName:   string
  /** Type d'événement — conditionne le sujet et le corps */
  eventType:    EventType
  /** URLs signées vers chaque format du pack */
  downloadUrls: Record<PosterFormatKey, string>
  /** Tags Resend supplémentaires (ex: orderId, sessionId) */
  tags?:        EmailTag[]
}

export interface EmailSendResult {
  /** ID du message Resend */
  messageId:  string
  /** Nombre de tentatives effectuées */
  attempts:   number
  /** Durée totale en ms */
  durationMs: number
}

// ─────────────────────────────────────────────────────────────────────────────
// ERREURS MÉTIER
// ─────────────────────────────────────────────────────────────────────────────

export class EmailError extends Error {
  constructor(
    message: string,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'EmailError'
  }
}

export class EmailValidationError extends EmailError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, context)
    this.name = 'EmailValidationError'
  }
}

export class EmailDeliveryError extends EmailError {
  constructor(
    message: string,
    public readonly attempts: number,
    context?: Record<string, unknown>
  ) {
    super(message, context)
    this.name = 'EmailDeliveryError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────

function parsePositiveInt(envKey: string, fallback: number): number {
  const raw    = process.env[envKey]
  const parsed = parseInt(raw ?? String(fallback), 10)
  if (!Number.isFinite(parsed) || parsed < 1) {
    console.warn(
      `[email] ${envKey} invalide ou manquant : "${raw}". Fallback utilisé : ${fallback}.`
    )
    return fallback
  }
  return parsed
}

const CONFIG = {
  retry: {
    maxAttempts: parsePositiveInt('EMAIL_MAX_ATTEMPTS',        3),
    baseDelayMs: parsePositiveInt('EMAIL_RETRY_BASE_DELAY_MS', 1000),
    maxDelayMs:  parsePositiveInt('EMAIL_RETRY_MAX_DELAY_MS',  8000),
    jitterMs:    parsePositiveInt('EMAIL_RETRY_JITTER_MS',     400),
  },
  // Timeout global de l'API Resend
  apiTimeoutMs:  10000, 
} as const

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTES
// ─────────────────────────────────────────────────────────────────────────────

const FORMAT_LABELS: Record<PosterFormatKey, { label: string; desc: string }> = {
  poster:     { label: 'Affiche Print',       desc: 'Haute résolution — prêt imprimeur' },
  story:      { label: 'Story Social',        desc: 'Format vertical 9:16 — Instagram, TikTok' },
  invitation: { label: 'Invitation Digitale', desc: 'Format paysage — email & partage web' },
  whatsapp:   { label: 'Bandeau WhatsApp',    desc: 'Format optimisé messagerie' },
}

const EVENT_LABELS: Record<EventType, string> = {
  mariage:      'mariage',
  bapteme:      'baptême',
  anniversaire: 'anniversaire',
}

// ─────────────────────────────────────────────────────────────────────────────
// INITIALISATION & LOGGING
// ─────────────────────────────────────────────────────────────────────────────

const log = createLogger('email')

const ENV = {
  RESEND_API_KEY: requireEnv('RESEND_API_KEY'),
  EMAIL_FROM:     process.env.EMAIL_FROM?.trim() ?? requireEnv('RESEND_FROM_EMAIL'),
  REPLY_TO:       process.env.EMAIL_REPLY_TO?.trim() || undefined,
}

const resend = new Resend(ENV.RESEND_API_KEY)

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function assertValidEmail(email: string): void {
  if (!EMAIL_REGEX.test(email.trim())) {
    throw new EmailValidationError('Adresse email invalide', { email })
  }
}

function assertNonEmpty(value: string, field: string): void {
  if (!safeString(value)) {
    throw new EmailValidationError(`Le champ "${field}" ne peut pas être vide`, { field })
  }
}

function assertValidUrls(urls: Record<PosterFormatKey, string>): void {
  if (!urls || typeof urls !== 'object') {
    throw new EmailValidationError('Les URLs de téléchargement sont absentes ou mal formées')
  }

  const invalid: string[] = []
  for (const format of ORDERED_FORMATS) {
    try {
      const url = new URL(urls[format] ?? '')
      if (!['http:', 'https:'].includes(url.protocol)) invalid.push(format)
    } catch {
      invalid.push(format)
    }
  }

  if (invalid.length > 0) {
    throw new EmailValidationError('URLs invalides ou manquantes dans le pack', { invalid })
  }
}

function validateOptions(options: PackDeliveryOptions): void {
  assertValidEmail(options.to)
  assertNonEmpty(options.clientName, 'clientName')
  assertNonEmpty(options.eventType, 'eventType')
  assertValidUrls(options.downloadUrls)
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITAIRES DE SÉCURITÉ & RETRY
// ─────────────────────────────────────────────────────────────────────────────

function escHtml(str: string): string {
  return str
    .replace(/&/g,  '&amp;')
    .replace(/</g,  '&lt;')
    .replace(/>/g,  '&gt;')
    .replace(/"/g,  '&quot;')
    .replace(/'/g,  '&#039;')
}

function escUrl(url: string): string {
  return url.replace(/&/g, '&amp;').replace(/"/g, '%22')
}

function sanitizeTagValue(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 256)
  return sanitized || 'unknown'
}

function sanitizeTags(tags: EmailTag[]): EmailTag[] {
  return tags
    .filter(tag => safeString(tag.name) && safeString(tag.value))
    .map(tag => ({
      name:  sanitizeTagValue(tag.name),
      value: sanitizeTagValue(tag.value),
    }))
}

function capitalize(str: string): string {
  if (!str) return ''
  return str.charAt(0).toUpperCase() + str.slice(1)
}

function backoffMs(attempt: number): number {
  const exp    = CONFIG.retry.baseDelayMs * Math.pow(2, attempt - 1)
  const jitter = Math.random() * CONFIG.retry.jitterMs
  return Math.round(Math.min(exp + jitter, CONFIG.retry.maxDelayMs))
}

// ─────────────────────────────────────────────────────────────────────────────
// TEMPLATES EMAIL (HTML & TEXTE BRUT)
// ─────────────────────────────────────────────────────────────────────────────

function buildSubject(options: PackDeliveryOptions): string {
  const label = EVENT_LABELS[options.eventType] ?? options.eventType
  return `Éclat — Vos créations pour votre ${label} sont prêtes`
}

function buildLinksBlockHtml(urls: Record<PosterFormatKey, string>): string {
  return ORDERED_FORMATS.map(format => {
    const { label, desc } = FORMAT_LABELS[format]
    const safeHref        = escUrl(urls[format])

    return `
    <tr>
      <td style="padding: 0 0 20px 0;">
        <a href="${safeHref}"
           style="display:block;text-decoration:none;padding:18px 24px;
                  background:#fafafa;border:1px solid #ebebeb;
                  border-left:3px solid #C9A84C;">
          <span style="display:block;font-size:13px;font-weight:600;
                        letter-spacing:1.5px;text-transform:uppercase;
                        color:#1a1a1a;margin-bottom:5px;">
            ${label}
          </span>
          <span style="display:block;font-size:13px;color:#888;">
            ${desc}
          </span>
          <span style="display:block;margin-top:10px;font-size:12px;
                        color:#C9A84C;font-weight:500;letter-spacing:0.5px;">
            Télécharger →
          </span>
        </a>
      </td>
    </tr>`
  }).join('')
}

/**
 * Version Texte Brut (anti-spam et accessibilité).
 */
function buildTextTemplate(options: PackDeliveryOptions): string {
  const rawFirstName = options.clientName.trim().split(/\s+/)[0] ?? ''
  const firstName    = capitalize(rawFirstName)
  const eventLabel   = EVENT_LABELS[options.eventType] ?? options.eventType
  
  let text = `Bonjour ${firstName},\n\n`
  text += `Votre pack personnalisé pour votre ${eventLabel} a été généré avec soin.\n\n`
  text += `Retrouvez ci-dessous l'ensemble de vos formats (les liens expirent dans ${SIGNED_URL_EXPIRY_DAYS} jours) :\n\n`

  for (const format of ORDERED_FORMATS) {
    const { label } = FORMAT_LABELS[format]
    text += `- ${label} : ${options.downloadUrls[format]}\n`
  }

  text += `\nConservez ces fichiers en lieu sûr.\n\n`
  text += `Une question ? Répondez directement à cet email.\n`
  text += `© ${new Date().getFullYear()} Éclat — Tous droits réservés.\n`

  return text
}

function buildHtmlTemplate(options: PackDeliveryOptions): string {
  const rawFirstName = options.clientName.trim().split(/\s+/)[0] ?? ''
  const firstName    = escHtml(capitalize(rawFirstName))
  const eventLabel   = escHtml(EVENT_LABELS[options.eventType] ?? options.eventType)
  const expiryDays   = SIGNED_URL_EXPIRY_DAYS
  const linksBlock   = buildLinksBlockHtml(options.downloadUrls)
  const year         = new Date().getFullYear()

  return `<!DOCTYPE html>
<html lang="fr" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>Éclat — Vos créations</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f4f0;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f5f4f0;">
    <tr>
      <td align="center" style="padding:48px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e8e5df;">
          <tr>
            <td align="center" style="padding:48px 40px 36px;border-bottom:1px solid #ebebeb;">
              <p style="margin:0 0 8px;font-size:10px;font-weight:600;letter-spacing:5px;text-transform:uppercase;color:#C9A84C;">
                Éclat
              </p>
              <h1 style="margin:0;font-size:28px;font-weight:300;letter-spacing:2px;color:#1a1a1a;line-height:1.2;">
                Vos créations sont prêtes
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:40px 40px 0;">
              <p style="margin:0 0 16px;font-size:15px;color:#1a1a1a;">
                Bonjour ${firstName},
              </p>
              <p style="margin:0 0 32px;font-size:15px;color:#555;line-height:1.7;">
                Votre pack personnalisé pour votre
                <strong style="color:#1a1a1a;">${eventLabel}</strong>
                a été généré avec soin. Retrouvez ci-dessous l'ensemble des formats inclus dans votre commande.
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                ${linksBlock}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="padding:20px;background-color:#fffbf2;border:1px solid #f0e8cc;">
                    <p style="margin:0;font-size:12px;color:#9a7c34;line-height:1.6;">
                      <strong>Liens à durée limitée.</strong>
                      Ces accès directs expirent dans ${expiryDays} jours.
                      Téléchargez vos fichiers dès à présent et conservez-les en lieu sûr.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="border-top:1px solid #ebebeb;font-size:0;line-height:0;">&nbsp;</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:32px 40px 40px;">
              <p style="margin:0 0 8px;font-size:12px;color:#aaa;line-height:1.6;">
                Une question ? Répondez directement à cet email.
              </p>
              <p style="margin:0;font-size:11px;color:#ccc;letter-spacing:1px;">
                &copy; ${year} Éclat — Tous droits réservés
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

// ─────────────────────────────────────────────────────────────────────────────
// API PUBLIQUE
// ─────────────────────────────────────────────────────────────────────────────

export async function sendPackDeliveryEmail(
  options: PackDeliveryOptions
): Promise<EmailSendResult> {
  validateOptions(options)

  const startedAt       = Date.now()
  const { maxAttempts } = CONFIG.retry
  let lastError: Error | null = null

  const userTags   = sanitizeTags(options.tags ?? [])
  const systemTags = sanitizeTags([
    { name: 'category',   value: 'delivery' },
    { name: 'event_type', value: options.eventType },
  ])

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      // Protection Anti-Hanging via Timeout de l'appel asynchrone
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Resend API Timeout')), CONFIG.apiTimeoutMs)
      )

      const sendPromise = resend.emails.send({
        from:    ENV.EMAIL_FROM,
        to:      [options.to.trim()],
        // FIX : Spread conditionnel sûr (évite d'envoyer la clé si la valeur est fausse)
        ...(ENV.REPLY_TO ? { replyTo: ENV.REPLY_TO } : {}),
        subject: buildSubject(options),
        html:    buildHtmlTemplate(options),
        text:    buildTextTemplate(options),
        tags:    [...systemTags, ...userTags],
      })

      const { data, error } = await Promise.race([sendPromise, timeoutPromise])

      if (error) {
        // Fast-Fail. Si c'est une erreur 4xx (validation), on ne retry pas inutilement.
        const isClientError = (error as any).statusCode && (error as any).statusCode < 500
        const errObj = new Error(error.message)
        ;(errObj as any).isClientError = isClientError
        throw errObj
      }

      if (!data?.id) throw new Error('Aucun ID de message retourné par Resend')

      const durationMs = Date.now() - startedAt
      log('info', 'Email envoyé', {
        to:        options.to,
        eventType: options.eventType,
        messageId: data.id,
        attempt,
        durationMs,
      })

      return { messageId: data.id, attempts: attempt, durationMs }

    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))

      log('warn', `Tentative email ${attempt}/${maxAttempts} échouée`, {
        to:      options.to,
        cause:   lastError.message,
        attempt,
      })

      // On annule le retry si c'est une erreur client (bad request, invalid email, etc.)
      if ((lastError as any).isClientError) {
        log('warn', 'Erreur client Resend détectée (Fast-Fail), abandon des retries.')
        break
      }

      if (attempt < maxAttempts) {
        await sleep(backoffMs(attempt))
      }
    }
  }

  const durationMs = Date.now() - startedAt

  log('error', 'Échec critique de livraison email', {
    to:        options.to,
    eventType: options.eventType,
    attempts:  maxAttempts,
    durationMs,
    cause:     lastError?.message ?? 'Erreur inconnue',
  })

  throw new EmailDeliveryError(
    `Échec de l'envoi à ${options.to} après ${maxAttempts} tentative(s).`,
    maxAttempts,
    { cause: lastError?.message, durationMs }
  )
}