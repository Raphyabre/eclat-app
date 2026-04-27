// lib/puppeteer.ts
import puppeteer, { Browser, Page } from 'puppeteer'
import Handlebars from 'handlebars'
import fs from 'fs'
import path from 'path'
import { TemplateVars, PosterFormatKey } from '@/types'
import { FORMAT_DIMENSIONS } from '@/lib/constants'

// ─────────────────────────────────────────────────────────────────────────────
// TYPES & INTERFACES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dérivé directement depuis TemplateVars — source de vérité unique.
 * Ajouter un template dans types/index.ts le rend automatiquement valide ici.
 */
export type PosterTemplateName = TemplateVars['templateName']

/**
 * Input de renderPoster.
 *
 * Note : `variables.templateName` est déjà présent dans le type TemplateVars.
 * `templateName` en champ top-level est conservé pour la lisibilité des
 * callsites et la cohérence avec l'interface de route. Une vérification
 * de cohérence est faite à l'exécution dans renderPoster.
 */
export interface RenderPosterInput {
  templateName: PosterTemplateName
  variables:    TemplateVars
  watermark?:   boolean
  formatKey?:   PosterFormatKey
}

// NOTE ARCHITECTURE : RenderFullPackInput, RenderPackResult et renderFullPack
// ont été intentionnellement supprimés de ce module.
//
// Le bug supprimé : renderFullPack passait les mêmes variables (calculées pour
// un format donné) à tous les autres formats. Les coordonnées SVG de l'arche
// baptême, les tailles de texte fluides et les calculs de POSTER_WIDTH_MINUS_*
// étaient tous faux sur les formats non-poster. Résultat : layouts story /
// invitation / whatsapp silencieusement explosés, aucune exception levée.
//
// Responsabilité correcte :
//   ▸ puppeteer.ts  → rend UN format à la fois, "bête" par conception.
//   ▸ Route handler → boucle sur les formats, appelle buildTemplateVars() avec
//                     les dimensions exactes de chaque format, puis renderPoster().
//                     Orchestrer via runWithConcurrency() (lib/utils.ts).

// ─────────────────────────────────────────────────────────────────────────────
// ERREURS MÉTIER
// ─────────────────────────────────────────────────────────────────────────────

export class RenderError extends Error {
  constructor(
    message: string,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'RenderError'
  }
}

export class TemplateError extends RenderError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, context)
    this.name = 'TemplateError'
  }
}

export class ValidationError extends RenderError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, context)
    this.name = 'ValidationError'
  }
}

export class TimeoutError extends RenderError {
  constructor(label: string, ms: number) {
    super(`Timeout sur [${label}] après ${ms}ms`, { label, ms })
    this.name = 'TimeoutError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────

const IS_PROD = process.env.NODE_ENV === 'production'

const CONFIG = {
  timeouts: {
    render:     parseInt(process.env.PUPPETEER_RENDER_TIMEOUT_MS     ?? '30000', 10),
    screenshot: parseInt(process.env.PUPPETEER_SCREENSHOT_TIMEOUT_MS ?? '20000', 10),
    newPage:    parseInt(process.env.PUPPETEER_NEW_PAGE_TIMEOUT_MS   ?? '10000', 10),
    fonts:      parseInt(process.env.PUPPETEER_FONTS_TIMEOUT_MS      ?? '15000', 10),
    browser:    parseInt(process.env.PUPPETEER_BROWSER_TIMEOUT_MS    ?? '20000', 10),
    viewport:   parseInt(process.env.PUPPETEER_VIEWPORT_TIMEOUT_MS   ?? '5000',  10),
  },
  browser: {
    maxAge:     parseInt(process.env.PUPPETEER_BROWSER_MAX_AGE_MS    ?? '120000', 10),
    maxRenders: parseInt(process.env.PUPPETEER_BROWSER_MAX_RENDERS   ?? '50',     10),
  },
} as const

/**
 * Préfixes MIME autorisés pour BACKGROUND_URL.
 * Seules les Data URLs image/* sont acceptées — bloque les URL distantes
 * (qui seraient silencieusement ignorées par Puppeteer en mode sandboxé)
 * et les formats non-image qui pourraient corrompre le rendu CSS.
 */
const ALLOWED_BACKGROUND_MIME = new Set([
  'data:image/png',
  'data:image/jpeg',
  'data:image/jpg',
  'data:image/webp',
])

/**
 * Set des noms de templates valides — O(1) vs Array.includes().
 * Dérivé de PosterTemplateName pour rester synchronisé avec les types.
 */
const ALLOWED_TEMPLATES = new Set<PosterTemplateName>([
  'mariage', 'bapteme', 'anniversaire',
])

/**
 * Champs obligatoires par template, validés au runtime.
 *
 * TypeScript garantit les types à la compilation, mais un appel depuis
 * JavaScript ou depuis /api/render (qui parse un JSON quelconque) peut
 * contourner le système de types. Cette couche attrape ces cas.
 */
const TEMPLATE_REQUIRED_FIELDS: Record<PosterTemplateName, readonly string[]> = {
  mariage:      ['PRENOM1', 'PRENOM2'],
  bapteme:      ['PRENOM_ENFANT'],
  anniversaire: ['PRENOM_ENFANT'],
} as const

// ─────────────────────────────────────────────────────────────────────────────
// LOGGING STRUCTURÉ
// ─────────────────────────────────────────────────────────────────────────────

type LogLevel = 'info' | 'warn' | 'error'

function log(level: LogLevel, message: string, context: Record<string, unknown> = {}): void {
  const entry = JSON.stringify({
    level, message, ...context,
    ts:     new Date().toISOString(),
    module: 'puppeteer',
  })
  if (level === 'error')     console.error(entry)
  else if (level === 'warn') console.warn(entry)
  else                       console.info(entry)
}

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATION — Fail-fast avant tout appel réseau ou disque
// ─────────────────────────────────────────────────────────────────────────────

/** #RRGGBB strict — ni shorthand (#RGB), ni alpha (#RRGGBBAA) */
const HEX_RE = /^#[0-9A-Fa-f]{6}$/

/**
 * Préfixe d'URL Google Fonts attendu pour GOOGLE_FONTS_URL.
 * Injectée via triple-braces {{{...}}} donc sans échappement HTML —
 * toute autre origine pourrait injecter des CSS ou des requêtes arbitraires.
 */
const GOOGLE_FONTS_PREFIX = 'https://fonts.googleapis.com/css2'

function assertHex(value: unknown, field: string): string {
  const v = String(value ?? '').trim()
  if (!HEX_RE.test(v)) {
    throw new ValidationError(
      `Format hexadécimal invalide pour ${field} — injection CSS bloquée`,
      { field, received: v }
    )
  }
  return v
}

function assertSafeUrl(value: unknown): string {
  const v = String(value ?? '').trim()
  // Extrait "data:image/png" depuis "data:image/png;base64,..."
  const mimePrefix = v.split(';')[0]

  if (!ALLOWED_BACKGROUND_MIME.has(mimePrefix)) {
    throw new ValidationError(
      'BACKGROUND_URL doit être une Data URL Base64 image valide ' +
      `(autorisés : ${[...ALLOWED_BACKGROUND_MIME].join(', ')})`,
      { receivedPrefix: v.slice(0, 40) }
    )
  }
  return v
}

function assertGoogleFontsUrl(value: unknown): string {
  const v = String(value ?? '').trim()
  if (!v.startsWith(GOOGLE_FONTS_PREFIX)) {
    throw new ValidationError(
      `GOOGLE_FONTS_URL doit pointer vers ${GOOGLE_FONTS_PREFIX}`,
      { receivedPrefix: v.slice(0, 60) }
    )
  }
  return v
}

function assertFormatKey(key: string): asserts key is PosterFormatKey {
  if (!(key in FORMAT_DIMENSIONS)) {
    throw new ValidationError(`Format inconnu : "${key}"`, {
      received: key,
      accepted: Object.keys(FORMAT_DIMENSIONS),
    })
  }
}

function assertTemplateName(name: string): asserts name is PosterTemplateName {
  if (!ALLOWED_TEMPLATES.has(name as PosterTemplateName)) {
    throw new ValidationError(`Template inconnu : "${name}"`, {
      received: name,
      accepted: [...ALLOWED_TEMPLATES],
    })
  }
}

/**
 * Vérifie la cohérence entre les deux occurrences de templateName :
 * celle du champ top-level de RenderPosterInput et celle de variables.templateName.
 *
 * Une divergence indiquerait un bug dans le caller (ex: variables mariage passées
 * avec templateName 'bapteme'). Mieux vaut crasher explicitement que produire
 * une affiche corrompue silencieusement.
 */
function assertTemplateNameConsistency(
  topLevel:   PosterTemplateName,
  inVariables: PosterTemplateName
): void {
  if (topLevel !== inVariables) {
    throw new ValidationError(
      `Incohérence de templateName : top-level="${topLevel}" ≠ variables.templateName="${inVariables}"`,
      { topLevel, inVariables }
    )
  }
}

/**
 * Vérifie à l'exécution que les champs requis par ce template sont présents
 * et non vides dans les variables sanitizées.
 *
 * Complète la protection TypeScript pour les appels non typés
 * (ex: /api/render qui parse un JSON quelconque, tests d'intégration JS).
 */
function assertTemplateRequiredFields(
  name: PosterTemplateName,
  vars: Record<string, unknown>
): void {
  const required = TEMPLATE_REQUIRED_FIELDS[name]
  const missing  = required.filter(f => {
    const v = vars[f]
    return typeof v !== 'string' || !v.trim()
  })

  if (missing.length > 0) {
    throw new ValidationError(
      `Champs requis manquants ou vides pour le template "${name}"`,
      { template: name, missing }
    )
  }
}

/**
 * Sanitize et sécurise les variables avant injection dans Handlebars.
 *
 * Ordre des protections :
 *   1. Couleurs hex revalidées (injection CSS)
 *   2. BACKGROUND_URL revalidée (injection d'URL arbitraire)
 *   3. GOOGLE_FONTS_URL revalidée (injection via triple-braces {{{...}}})
 *   4. Champs requis vérifiés (intégrité du rendu)
 *   5. WATERMARK forcé en booléen (pas de valeur "truthy" ambiguë)
 *
 * Défense en profondeur : même si claude.ts a déjà validé les couleurs,
 * un appel direct à renderPoster() contourne cette couche.
 */
function sanitizeVariables(
  name:      PosterTemplateName,
  vars:      TemplateVars,
  watermark: boolean
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {
    ...vars,
    PRIMARY:          assertHex(vars.PRIMARY,          'PRIMARY'),
    SECONDARY:        assertHex(vars.SECONDARY,        'SECONDARY'),
    ACCENT:           assertHex(vars.ACCENT,           'ACCENT'),
    TEXT_COLOR:       assertHex(vars.TEXT_COLOR,       'TEXT_COLOR'),
    BACKGROUND_URL:   assertSafeUrl(vars.BACKGROUND_URL),
    GOOGLE_FONTS_URL: assertGoogleFontsUrl(vars.GOOGLE_FONTS_URL),
    WATERMARK:        Boolean(watermark),
  }

  // Validation des champs spécifiques au template — après spread pour travailler
  // sur les valeurs normalisées (whitespace collapsed, etc.)
  assertTemplateRequiredFields(name, sanitized)

  return sanitized
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITAIRES ASYNC
// ─────────────────────────────────────────────────────────────────────────────

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null

  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms)
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Attend que toutes les polices Google Fonts soient chargées par le navigateur.
 *
 * Utilise `typeof document.fonts !== 'undefined'` au lieu d'un cast de type
 * car `document.fonts` est l'API FontFaceSet standard (CSS Font Loading API)
 * disponible dans Chromium v14+ embarqué par Puppeteer. Le `typeof` guard
 * est plus robuste qu'un cast si le contexte d'exécution change.
 */
async function waitForFonts(page: Page): Promise<void> {
  await withTimeout(
    page.evaluate(async () => {
      if (typeof document.fonts !== 'undefined') {
        await document.fonts.ready
      }
    }),
    CONFIG.timeouts.fonts,
    'document.fonts.ready'
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// BROWSER POOL — Singleton recyclé pour les Lambda chauds
// ─────────────────────────────────────────────────────────────────────────────

interface BrowserState {
  browser:   Browser
  createdAt: number
  renders:   number
}

let browserState:   BrowserState | null  = null

/**
 * Verrou contre la race condition de lancement concurrent.
 *
 * Sans ce verrou, deux requêtes qui trouvent simultanément le browser
 * "unhealthy" appellent toutes deux `puppeteer.launch()` → deux instances
 * Chromium sur la même Lambda → OOM quasi-immédiat (~30s sous charge).
 *
 * La deuxième requête attend la Promise de la première, puis réutilise
 * le browser fraîchement créé sans lancer un second Chromium.
 */
let pendingLaunch: Promise<Browser> | null = null

function isBrowserHealthy(state: BrowserState): boolean {
  return (
    state.browser.connected &&
    Date.now() - state.createdAt < CONFIG.browser.maxAge &&
    state.renders < CONFIG.browser.maxRenders
  )
}

async function launchBrowser(): Promise<Browser> {
  return withTimeout(
    puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--disable-gpu',
        '--no-zygote',
        '--font-render-hinting=none',
        '--disable-features=IsolateOrigins,site-per-process',
      ],
    }),
    CONFIG.timeouts.browser,
    'launchBrowser'
  )
}

async function getBrowser(): Promise<Browser> {
  // Cas 1 : browser sain en cache — réutilisation immédiate
  if (browserState && isBrowserHealthy(browserState)) {
    browserState.renders++
    return browserState.browser
  }

  // Cas 2 : un launch est déjà en cours (requête concurrente) — on attend
  if (pendingLaunch) {
    await pendingLaunch
    if (browserState) {
      browserState.renders++
      return browserState.browser
    }
    // Si pendingLaunch a échoué, browserState est null → on tombe en cas 3
  }

  // Cas 3 : lancement d'un nouveau browser (protégé par pendingLaunch)
  pendingLaunch = (async () => {
    if (browserState) {
      log('info', 'Recyclage du browser', {
        renders: browserState.renders,
        ageMs:   Date.now() - browserState.createdAt,
      })
      await browserState.browser.close().catch(() => undefined)
      browserState = null
    }

    const browser = await launchBrowser()
    browserState  = { browser, createdAt: Date.now(), renders: 1 }
    log('info', 'Nouveau browser lancé')
    return browser
  })()

  try {
    return await pendingLaunch
  } finally {
    // Toujours libérer le verrou — même en cas d'erreur — pour ne pas
    // bloquer les futures requêtes sur une Promise rejetée indéfiniment.
    pendingLaunch = null
  }
}

// ─── Nettoyage propre au shutdown ─────────────────────────────────────────────

// `exit` est synchrone — impossible d'`await` ici.
// On déclenche la fermeture sans l'attendre (best-effort uniquement).
process.on('exit', () => {
  browserState?.browser.close().catch(() => undefined)
})

// SIGTERM/SIGINT : contexte async disponible — on attend la fermeture propre.
// Séparés de `exit` car `exit` ne peut pas await : un close() ici serait ignoré.
async function handleShutdown(signal: string): Promise<void> {
  log('info', `Signal ${signal} reçu — fermeture du browser`)
  if (browserState) {
    await browserState.browser.close().catch(() => undefined)
    browserState = null
  }
  process.exit(0)
}

process.on('SIGTERM', () => void handleShutdown('SIGTERM'))
process.on('SIGINT',  () => void handleShutdown('SIGINT'))

// ─────────────────────────────────────────────────────────────────────────────
// CACHE DES TEMPLATES HANDLEBARS
// ─────────────────────────────────────────────────────────────────────────────

const templateCache = new Map<PosterTemplateName, Handlebars.TemplateDelegate>()

function compileTemplate(name: PosterTemplateName): Handlebars.TemplateDelegate {
  const templatePath = path.join(process.cwd(), 'templates', 'poster', `${name}.html`)

  if (!fs.existsSync(templatePath)) {
    throw new TemplateError(
      `Template introuvable : "${name}". ` +
      `Vérifiez outputFileTracingIncludes dans next.config.js`,
      { path: templatePath }
    )
  }

  try {
    const source = fs.readFileSync(templatePath, 'utf-8')
    return Handlebars.compile(source)
  } catch (err) {
    throw new TemplateError(`Erreur de compilation Handlebars : ${name}`, {
      cause: err instanceof Error ? err.message : String(err),
    })
  }
}

function getTemplate(name: PosterTemplateName): Handlebars.TemplateDelegate {
  // Dev  : recompile à chaque appel pour refléter les changements de templates
  // Prod : mise en cache mémoire — persiste entre les Lambda chauds
  //
  // Pattern sans `!` : on compile systématiquement si absent du cache,
  // puis on retourne la valeur fraîchement insérée — TS peut prouver
  // que le retour est toujours défini sans assertion forcée.
  const cached = IS_PROD ? templateCache.get(name) : undefined
  if (cached) return cached

  const compiled = compileTemplate(name)
  templateCache.set(name, compiled)
  return compiled
}

/**
 * Injecte les variables dans le template Handlebars et retourne le HTML final.
 *
 * POSTER_WIDTH et POSTER_HEIGHT sont injectés ici (pas dans sanitizeVariables)
 * afin de garantir que les dimensions correspondent toujours au format en cours
 * de rendu — pas aux dimensions éventuellement présentes dans `variables`
 * (qui peuvent venir d'un autre format si le caller a fait une erreur).
 */
function buildHtml(
  name:      PosterTemplateName,
  variables: Record<string, unknown>,
  format:    { width: number; height: number }
): string {
  const template = getTemplate(name)
  try {
    return template({
      ...variables,
      POSTER_WIDTH:  format.width,
      POSTER_HEIGHT: format.height,
    })
  } catch (err) {
    throw new TemplateError(`Erreur de rendu Handlebars : ${name}`, {
      cause: err instanceof Error ? err.message : String(err),
    })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MOTEUR DE RENDU CORE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Rend un seul format. Fonction interne — appelée uniquement par renderPoster.
 *
 * `assertFormatKey` n'est pas répété ici car `renderPoster` l'a déjà appelé.
 * `format` est calculé depuis `FORMAT_DIMENSIONS[formatKey]` après vérification —
 * TypeScript garantit qu'il n'est jamais `undefined` à ce stade.
 */
async function renderFormat(
  name:      PosterTemplateName,
  variables: Record<string, unknown>,
  formatKey: PosterFormatKey
): Promise<Buffer> {
  const format    = FORMAT_DIMENSIONS[formatKey]
  const startedAt = Date.now()
  let page: Page | null = null

  try {
    const browser = await getBrowser()
    page = await withTimeout(browser.newPage(), CONFIG.timeouts.newPage, 'newPage')

    await withTimeout(
      page.setViewport({ width: format.width, height: format.height, deviceScaleFactor: 1 }),
      CONFIG.timeouts.viewport,
      'setViewport'
    )

    const html = buildHtml(name, variables, format)

    await withTimeout(
      page.setContent(html, { waitUntil: 'networkidle0', timeout: CONFIG.timeouts.render }),
      CONFIG.timeouts.render,
      'setContent'
    )

    await waitForFonts(page)

    // `page.screenshot({ type: 'png' })` retourne `Promise<Buffer>` dans Puppeteer v19+.
    // `Buffer.from()` gère proprement Buffer et Uint8Array — safe sur toutes les versions.
    const screenshot = await withTimeout(
      page.screenshot({
        type:           'png',
        clip:           { x: 0, y: 0, width: format.width, height: format.height },
        omitBackground: false,
      }),
      CONFIG.timeouts.screenshot,
      'screenshot'
    )

    log('info', 'Rendu réussi', {
      template:   name,
      format:     formatKey,
      durationMs: Date.now() - startedAt,
    })

    return Buffer.from(screenshot)

  } catch (err) {
    // Si le browser s'est déconnecté pendant le rendu, invalider le pool
    // pour forcer un relancement propre à la prochaine requête.
    if (browserState && !browserState.browser.connected) {
      log('warn', 'Browser déconnecté — invalidation du pool', { format: formatKey })
      browserState = null
    }

    const cause = err instanceof Error ? err.message : String(err)
    log('error', 'Échec du rendu', { template: name, format: formatKey, cause })

    if (err instanceof RenderError) throw err
    throw new RenderError(`Échec du rendu [${name}/${formatKey}]`, { cause })

  } finally {
    // Page fermée systématiquement — le browser reste vivant dans le pool.
    if (page) await page.close().catch(() => undefined)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// API PUBLIQUE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Rendu d'un format unique. Seule fonction publique de ce module.
 *
 * Ce module est "bête" par conception : il reçoit des variables déjà
 * calculées pour un format précis, les sanitize et les injecte.
 * Il ne boucle pas sur plusieurs formats.
 *
 * Pour un pack complet :
 *   1. Appeler buildTemplateVars(brief, design, bgUrl, width, height) par format
 *   2. Appeler renderPoster() avec les variables de ce format
 *   3. Orchestrer via runWithConcurrency() depuis lib/utils.ts
 *
 * @throws {ValidationError}  Si une variable est invalide (hex, URL, champ requis)
 * @throws {TemplateError}    Si le template HTML est introuvable ou corrompu
 * @throws {TimeoutError}     Si Puppeteer dépasse un timeout configuré
 * @throws {RenderError}      Pour toute autre erreur de rendu
 */
export async function renderPoster(input: RenderPosterInput): Promise<Buffer> {
  // 1. Valider le templateName top-level
  assertTemplateName(input.templateName)

  // 2. Valider le formatKey
  const formatKey = input.formatKey ?? 'poster'
  assertFormatKey(formatKey)

  // 3. Vérifier la cohérence entre les deux occurrences de templateName
  assertTemplateNameConsistency(input.templateName, input.variables.templateName)

  // 4. Sanitizer les variables (hex, URL, champs requis par template)
  const vars = sanitizeVariables(input.templateName, input.variables, input.watermark ?? false)

  return renderFormat(input.templateName, vars, formatKey)
}

/**
 * Vide le cache des templates compilés.
 * Utile en développement ou après un déploiement à chaud sans redémarrage.
 */
export function clearTemplateCache(): void {
  templateCache.clear()
  log('info', 'Cache templates vidé')
}

/**
 * Ferme proprement le browser Chromium.
 * Réservé aux tests d'intégration et au teardown CI.
 */
export async function closeBrowser(): Promise<void> {
  if (browserState) {
    await browserState.browser.close().catch(() => undefined)
    browserState = null
    log('info', 'Browser fermé manuellement')
  }
}