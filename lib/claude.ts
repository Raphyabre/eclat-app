// lib/claude.ts
import Anthropic from '@anthropic-ai/sdk'
import { DesignParams, EventType, StyleMood, UserBrief, VisualKeywords } from '@/types'
import {
  ALLOWED_TITLE_FONTS,
  REQUIRED_BODY_FONT,
  FONTS_PROMPT_BLOCK,
  STYLE_GUIDE_PROMPT_BLOCK,
  assertFontsIntegrity,
} from '@/lib/fonts'
import { requireEnv, createLogger, sleep } from '@/lib/utils'

// ─────────────────────────────────────────────────────────────────────────────
// INTÉGRITÉ AU DÉMARRAGE
// Lève une erreur au boot si STYLE_SPECS et ECLAT_FONTS sont désynchronisés.
// ─────────────────────────────────────────────────────────────────────────────

assertFontsIntegrity()

// ─────────────────────────────────────────────────────────────────────────────
// ERREURS MÉTIER
// ─────────────────────────────────────────────────────────────────────────────

export type FailureKind =
  | 'blocking_retryable'
  | 'non_blocking_terminal'
  | 'validation'
  | 'api'
  | 'unknown'

export class DesignError extends Error {
  constructor(
    message: string,
    public readonly kind: FailureKind,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'DesignError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────

const CONFIG = {
  model: {
    name:               process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-20250514',
    // Réduit à 800 : Claude ne génère plus les posterTexts, uniquement le design visuel
    maxTokens:          parseInt(process.env.CLAUDE_MAX_TOKENS          ?? '800',  10),
    initialTemperature: parseFloat(process.env.CLAUDE_TEMPERATURE       ?? '0.3'),
    repairTemperature:  0, // Déterministe en mode réparation
  },
  retry: {
    maxAttempts: parseInt(process.env.CLAUDE_MAX_ATTEMPTS          ?? '3',    10),
    baseDelayMs: parseInt(process.env.CLAUDE_RETRY_BASE_DELAY_MS   ?? '800',  10),
    maxDelayMs:  parseInt(process.env.CLAUDE_RETRY_MAX_DELAY_MS    ?? '4000', 10),
    jitterMs:    parseInt(process.env.CLAUDE_RETRY_JITTER_MS       ?? '300',  10),
  },
  quality: {
    acceptanceScore:     parseInt(process.env.CLAUDE_ACCEPTANCE_SCORE ?? '86', 10),
    minContrastRatio:    4.5,
    minPromptLength:     80,
    titleSizeMin:        120,
    titleSizeMax:        260,
    titleSizeOptimalMin: 140,
    titleSizeOptimalMax: 230,
  },
} as const

const REQUIRED_PROMPT_ENDING =
  ', completely blank background space in the center, negative space, no typography, no letters, no text'

/**
 * Mots-clés obligatoires dans visualPromptNegative.
 * Garantit que le générateur d'images ne produira pas de texte ou d'artefacts.
 */
const REQUIRED_NEGATIVE_KEYWORDS = [
  'text', 'watermark', 'letters', 'signature', 'deformed',
] as const

const ALLOWED_EVENT_TYPES = new Set<EventType>(['mariage', 'bapteme', 'anniversaire'])

const ALLOWED_STYLES = new Set<StyleMood>([
  'chic_parisien',
  'boheme_naturel',
  'moderne_minimaliste',
  'colore_festif',
  'classique_elegant',
  'genie_libre',
])

// ─────────────────────────────────────────────────────────────────────────────
// INITIALISATION CLIENT & LOGGING
// ─────────────────────────────────────────────────────────────────────────────

const client = new Anthropic({
  apiKey:     requireEnv('ANTHROPIC_API_KEY'),
  maxRetries: 0,     // Retry géré manuellement avec backoff exponentiel
  timeout:    15_000, // 15s max par appel — évite les hangs Vercel
})

const log = createLogger('claude')

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM PROMPT — auto-synchronisé depuis fonts.ts
// ─────────────────────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `
Tu es un directeur artistique expert en design événementiel africain et international.
Tu travailles pour Éclat, un outil premium de création d'affiches pour mariages, baptêmes et anniversaires.

Ta mission : analyser le brief d'un client et produire des paramètres de design visuels strictement JSON.
Ces paramètres alimenteront deux moteurs : Puppeteer (rendu HTML) et FLUX (génération d'image de fond).

RÈGLES ABSOLUES :
1. Réponds UNIQUEMENT en JSON valide. Aucun texte avant ou après.
2. Toutes les couleurs doivent être au format hexadécimal strict #RRGGBB.
3. "layout" doit être exactement "centered".
4. "visualKeywords" doit contenir exactement 5 chaînes courtes, distinctes et visuellement utiles.
5. "titleSize" doit être un entier entre ${CONFIG.quality.titleSizeMin} et ${CONFIG.quality.titleSizeMax}.
6. "visualPrompt" et "visualPromptNegative" DOIVENT être en anglais.
7. "visualPrompt" décrit UNIQUEMENT le fond visuel. Jamais de texte, lettres ou calligraphie.
8. "visualPrompt" DOIT se terminer par : "${REQUIRED_PROMPT_ENDING}"
9. "visualPromptNegative" DOIT inclure les mots : ${REQUIRED_NEGATIVE_KEYWORDS.join(', ')}, messy.

⚠️ CONTRAINTE CRITIQUE — POLICES PUPPETEER :
Utilise uniquement les polices listées ci-dessous. Toute autre valeur provoquera
un fallback Times New Roman ou Arial dans Puppeteer — erreur bloquante non récupérable.

${FONTS_PROMPT_BLOCK}

${STYLE_GUIDE_PROMPT_BLOCK}

GUIDE CONTRASTE (WCAG AA) :
- Le ratio de contraste entre "text" et "secondary" doit être ≥ 4.5.
- Préfère un fond sombre + texte clair OU fond clair + texte foncé.
- L'accent ne doit pas être identique au primaire ou au secondaire.

GUIDE VISUAL PROMPT :
- Une seule phrase, 20 à 40 mots avant la terminaison obligatoire.
- Décrit lumière, textures, fleurs, décor, ambiance, profondeur de champ.
- Jamais de texte visible, lettres, chiffres ou calligraphie lisible.

FORMAT JSON OBLIGATOIRE :
{
  "palette": {
    "primary":   "#XXXXXX",
    "secondary": "#XXXXXX",
    "accent":    "#XXXXXX",
    "text":      "#XXXXXX"
  },
  "typography": {
    "titleFont": "Bodoni Moda",
    "bodyFont":  "${REQUIRED_BODY_FONT}",
    "titleSize": 180
  },
  "visualKeywords": ["mot1", "mot2", "mot3", "mot4", "mot5"],
  "visualPrompt": "English background-only prompt${REQUIRED_PROMPT_ENDING}",
  "visualPromptNegative": "text, letters, words, watermark, signature, ugly, blurry, deformed, messy",
  "layout": "centered"
}
`.trim()

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATION & NORMALISATION DU BRIEF
// ─────────────────────────────────────────────────────────────────────────────

function ws(v: string): string {
  return v.replace(/\s+/g, ' ').trim()
}

/**
 * Valide et normalise un payload `unknown` vers le type strict `UserBrief`.
 * Utilise `unknown` (pas `any`) pour forcer le typage explicite de chaque accès.
 */
export function normalizeBrief(input: unknown): UserBrief {
  if (!input || typeof input !== 'object') {
    throw new DesignError('Le brief doit être un objet', 'validation')
  }

  const raw = input as Record<string, unknown>

  const eventType = ws(String(raw.eventType ?? '')) as EventType
  const style     = ws(String(raw.style     ?? '')) as StyleMood
  const date      = ws(String(raw.date      ?? ''))
  const lieu      = ws(String(raw.lieu      ?? ''))

  if (!ALLOWED_EVENT_TYPES.has(eventType)) {
    throw new DesignError(`eventType invalide : "${eventType}"`, 'validation', {
      accepted: [...ALLOWED_EVENT_TYPES],
    })
  }
  if (!ALLOWED_STYLES.has(style)) {
    throw new DesignError(`style invalide : "${style}"`, 'validation', {
      accepted: [...ALLOWED_STYLES],
    })
  }
  if (!date) throw new DesignError('brief.date est requis', 'validation')
  if (!lieu) throw new DesignError('brief.lieu est requis', 'validation')

  // Destructuration avant les typeof-guards — nécessaire pour le Type Narrowing de TypeScript.
  const couleurPreferee = raw.couleurPreferee
  const message         = raw.message
  const prenom1         = raw.prenom1
  const prenom2         = raw.prenom2
  const prenomEnfant    = raw.prenomEnfant
  const age             = raw.age
  const ampersand       = raw.ampersand

  const base = {
    style, date, lieu,
    couleurPreferee: typeof couleurPreferee === 'string' ? ws(couleurPreferee) : undefined,
    message:         typeof message         === 'string' ? ws(message)         : undefined,
  }

  if (eventType === 'mariage') {
    if (typeof prenom1 !== 'string' || !prenom1.trim() ||
        typeof prenom2 !== 'string' || !prenom2.trim()) {
      throw new DesignError('Pour un mariage, prenom1 et prenom2 sont requis', 'validation')
    }
    return { ...base, eventType, prenom1: ws(prenom1), prenom2: ws(prenom2) }
  }

  if (eventType === 'bapteme') {
    if (typeof prenomEnfant !== 'string' || !prenomEnfant.trim()) {
      throw new DesignError('Pour un baptême, prenomEnfant est requis', 'validation')
    }
    return { ...base, eventType, prenomEnfant: ws(prenomEnfant) }
  }

  // anniversaire
  if (typeof prenomEnfant !== 'string' || !prenomEnfant.trim()) {
    throw new DesignError('Pour un anniversaire, prenomEnfant est requis', 'validation')
  }

  if (age !== undefined) {
    if (typeof age !== 'number' || !Number.isInteger(age) || age <= 0 || age > 120) {
      throw new DesignError('brief.age doit être un entier entre 1 et 120', 'validation', {
        received: age,
      })
    }
  }

  return {
    ...base,
    eventType,
    prenomEnfant: ws(prenomEnfant),
    age:          typeof age       === 'number' ? age       : undefined,
    ampersand:    typeof ampersand === 'string' ? ws(ampersand) : undefined,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PROMPT UTILISATEUR
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Construit le prompt utilisateur à partir du brief normalisé.
 */
function buildUserPrompt(brief: UserBrief): string {
  const lines: string[] = [
    `Type d'événement : ${brief.eventType}`,
    `Style souhaité : ${brief.style}`,
  ]

  if (brief.couleurPreferee) {
    lines.push(`Couleur de référence souhaitée : ${brief.couleurPreferee}`)
  }

  lines.push(
    `Génère la palette, la typographie et les prompts visuels FLUX pour le fond de cette affiche.`
  )

  return lines.join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// PROMPT DE RÉPARATION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Prompt de réparation avec contexte complet du brief.
 */
function buildRepairPrompt(
  brief:         UserBrief,
  previousRaw:   string,
  failureReason: string
): string {
  return [
    'Le JSON précédent est invalide ou ne respecte pas les contraintes.',
    `Erreur détectée : ${failureReason}`,
    '',
    'Régénère le JSON COMPLET depuis zéro. Uniquement le JSON, sans commentaire.',
    '',
    'BRIEF ORIGINAL :',
    buildUserPrompt(brief),
    '',
    'RÉPONSE PRÉCÉDENTE À CORRIGER :',
    previousRaw.length <= 1000 ? previousRaw : `${previousRaw.slice(0, 1000)}…`,
  ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// PARSING & VALIDATION DU JSON DE SORTIE
// ─────────────────────────────────────────────────────────────────────────────

function safeSnippet(v: string, max = 300): string {
  return v.length <= max ? v : `${v.slice(0, max)}…`
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v)
}

function assertObject(v: unknown, label: string): asserts v is Record<string, unknown> {
  if (!isPlainObject(v)) {
    throw new DesignError(`${label} doit être un objet`, 'blocking_retryable')
  }
}

function getStr(obj: Record<string, unknown>, key: string, label: string): string {
  const v = obj[key]
  if (!isNonEmptyString(v)) {
    throw new DesignError(`${label}.${key} doit être une chaîne non vide`, 'blocking_retryable')
  }
  return (v as string).replace(/\s+/g, ' ').trim()
}

function getHex(obj: Record<string, unknown>, key: string, label: string): string {
  const v = obj[key]
  if (!isHexColor(v)) {
    throw new DesignError(
      `${label}.${key} doit être une couleur hex valide (#RRGGBB)`,
      'blocking_retryable',
      { received: v }
    )
  }
  return (v as string).toUpperCase()
}

function extractJson(raw: string): string {
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const first = cleaned.indexOf('{')
  const last  = cleaned.lastIndexOf('}')

  if (first === -1 || last === -1 || last <= first) {
    throw new DesignError(`Aucun JSON exploitable : ${safeSnippet(cleaned)}`, 'blocking_retryable')
  }
  return cleaned.slice(first, last + 1)
}

function parseRaw(raw: string): unknown {
  try {
    return JSON.parse(extractJson(raw))
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new DesignError(`JSON invalide : ${msg}`, 'blocking_retryable')
  }
}

function validateNegativePrompt(value: string): string {
  const lower    = value.toLowerCase()
  const missing  = REQUIRED_NEGATIVE_KEYWORDS.filter(kw => !lower.includes(kw))

  if (missing.length > 0) {
    return `${value.trim()}, ${missing.join(', ')}`
  }
  return value.trim()
}

function normalizeParams(input: unknown): DesignParams {
  assertObject(input, 'root')

  const palette    = input.palette
  const typography = input.typography
  const keywords   = input.visualKeywords

  assertObject(palette,    'palette')
  assertObject(typography, 'typography')

  if (!Array.isArray(keywords) || keywords.length !== 5) {
    throw new DesignError(
      `visualKeywords doit être un tableau de 5 éléments (reçu : ${Array.isArray(keywords) ? keywords.length : typeof keywords})`,
      'blocking_retryable'
    )
  }

  const visualKeywords = keywords.map((item, i) => {
    if (!isNonEmptyString(item)) {
      throw new DesignError(`visualKeywords[${i}] doit être une chaîne non vide`, 'blocking_retryable')
    }
    return (item as string).replace(/\s+/g, ' ').trim()
  }) as unknown as VisualKeywords

  // ── Typographie ─────────────────────────────────────────────────────────
  const titleFont = getStr(typography, 'titleFont', 'typography')
  if (!ALLOWED_TITLE_FONTS.has(titleFont)) {
    throw new DesignError(
      `typography.titleFont invalide : "${titleFont}". Autorisées : ${[...ALLOWED_TITLE_FONTS].join(', ')}`,
      'blocking_retryable',
      { received: titleFont, accepted: [...ALLOWED_TITLE_FONTS] }
    )
  }

  const bodyFont = getStr(typography, 'bodyFont', 'typography')
  if (bodyFont !== REQUIRED_BODY_FONT) {
    throw new DesignError(
      `typography.bodyFont doit être exactement "${REQUIRED_BODY_FONT}" (reçu : "${bodyFont}")`,
      'blocking_retryable',
      { received: bodyFont }
    )
  }

  const titleSize = typography.titleSize
  if (
    typeof titleSize !== 'number' ||
    !Number.isInteger(titleSize) ||
    titleSize < CONFIG.quality.titleSizeMin ||
    titleSize > CONFIG.quality.titleSizeMax
  ) {
    throw new DesignError(
      `typography.titleSize doit être un entier entre ${CONFIG.quality.titleSizeMin} et ${CONFIG.quality.titleSizeMax}`,
      'blocking_retryable',
      { received: titleSize }
    )
  }

  // ── Prompts visuels ──────────────────────────────────────────────────────
  const visualPrompt = getStr(input, 'visualPrompt', 'root')
  if (!visualPrompt.endsWith(REQUIRED_PROMPT_ENDING)) {
    throw new DesignError(
      'visualPrompt ne se termine pas par la terminaison obligatoire',
      'blocking_retryable'
    )
  }

  const rawNegative = isNonEmptyString(input.visualPromptNegative)
    ? input.visualPromptNegative as string
    : REQUIRED_NEGATIVE_KEYWORDS.join(', ') + ', messy, ugly, blurry'
  const visualPromptNegative = validateNegativePrompt(rawNegative)

  // ── Layout ───────────────────────────────────────────────────────────────
  const layout = getStr(input, 'layout', 'root')
  if (layout !== 'centered') {
    throw new DesignError(`layout doit être "centered" (reçu : "${layout}")`, 'blocking_retryable')
  }

  return {
    palette: {
      primary:   getHex(palette, 'primary',   'palette') as `#${string}`,
      secondary: getHex(palette, 'secondary', 'palette') as `#${string}`,
      accent:    getHex(palette, 'accent',    'palette') as `#${string}`,
      text:      getHex(palette, 'text',      'palette') as `#${string}`,
    },
    typography: { titleFont, bodyFont: REQUIRED_BODY_FONT, titleSize },
    visualKeywords,
    visualPrompt,
    visualPromptNegative,
    layout: 'centered',
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SCORING QUALITÉ
// ─────────────────────────────────────────────────────────────────────────────

interface QualityReport {
  score:    number
  issues:   string[]
  blocking: boolean
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '')
  const vals  = [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16) / 255)
  const lin   = vals.map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (l1 + 0.05) / (l2 + 0.05)
}

function scoreQuality(params: DesignParams): QualityReport {
  const issues:  string[] = []
  let score    = 100
  let blocking = false

  // ── Contraste WCAG AA — bloquant ────────────────────────────────────────
  const bestContrast = Math.max(
    contrastRatio(params.palette.text, params.palette.primary),
    contrastRatio(params.palette.text, params.palette.secondary)
  )

  if (bestContrast < CONFIG.quality.minContrastRatio) {
    issues.push(`Contraste insuffisant (${bestContrast.toFixed(2)} < ${CONFIG.quality.minContrastRatio})`)
    score -= 28
    blocking = true
  } else if (bestContrast < 5.5) {
    issues.push(`Contraste juste passable (${bestContrast.toFixed(2)})`)
    score -= 8
  }

  // ── Hiérarchie typographique ─────────────────────────────────────────────
  if (params.typography.titleFont === REQUIRED_BODY_FONT) {
    issues.push('Hiérarchie typographique absente — titleFont identique au bodyFont')
    score -= 10
  }

  // ── titleSize optimal ────────────────────────────────────────────────────
  if (
    params.typography.titleSize < CONFIG.quality.titleSizeOptimalMin ||
    params.typography.titleSize > CONFIG.quality.titleSizeOptimalMax
  ) {
    issues.push(`titleSize hors plage optimale [${CONFIG.quality.titleSizeOptimalMin}–${CONFIG.quality.titleSizeOptimalMax}]`)
    score -= 4
  }

  // ── Prompt visuel ────────────────────────────────────────────────────────
  if (params.visualPrompt.length < CONFIG.quality.minPromptLength) {
    issues.push(`visualPrompt trop court (${params.visualPrompt.length} < ${CONFIG.quality.minPromptLength})`)
    score -= 12
    blocking = true
  }

  if (!params.visualPrompt.includes('negative space')) {
    issues.push('visualPrompt ne mentionne pas l\'espace négatif')
    score -= 5
  }

  // ── Couleurs ─────────────────────────────────────────────────────────────
  if (
    params.palette.accent === params.palette.primary ||
    params.palette.accent === params.palette.secondary
  ) {
    issues.push('Couleur accent identique au primaire ou secondaire')
    score -= 6
  }

  // ── Keywords distincts ───────────────────────────────────────────────────
  const uniqueKw = new Set(params.visualKeywords.map(k => k.toLowerCase()))
  if (uniqueKw.size < 5) {
    issues.push(`visualKeywords contient ${5 - uniqueKw.size} doublon(s)`)
    score -= 6
  }

  return { score: Math.max(0, score), issues, blocking }
}

// ─────────────────────────────────────────────────────────────────────────────
// APPEL API
// ─────────────────────────────────────────────────────────────────────────────

async function callClaude(userPrompt: string, temperature: number): Promise<string> {
  try {
    const response = await client.messages.create({
      model:      CONFIG.model.name,
      max_tokens: CONFIG.model.maxTokens,
      temperature,
      system:     SYSTEM_PROMPT,
      messages:   [{ role: 'user', content: userPrompt }],
    })

    const textBlocks = response.content.filter(
      (block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text'
    )

    if (textBlocks.length === 0) {
      throw new DesignError('La réponse Anthropic ne contient aucun bloc texte', 'api')
    }

    return textBlocks.map(b => b.text).join('\n').trim()

  } catch (err) {
    if (err instanceof DesignError) throw err
    throw new DesignError(
      `Erreur API Anthropic : ${err instanceof Error ? err.message : String(err)}`,
      'api'
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RETRY — backoff exponentiel + jitter
// ─────────────────────────────────────────────────────────────────────────────

function backoffMs(attempt: number): number {
  const exp    = CONFIG.retry.baseDelayMs * 2 ** (attempt - 1)
  const capped = Math.min(exp, CONFIG.retry.maxDelayMs)
  return Math.round(capped + Math.random() * CONFIG.retry.jitterMs)
}

// ─────────────────────────────────────────────────────────────────────────────
// API PUBLIQUE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Détecte si un input est déjà un `UserBrief` normalisé.
 * Vérification légère sur `eventType` — pas de re-validation complète.
 * Utilisé par `generateDesignParams` pour éviter le double appel à `normalizeBrief`.
 */
function isAlreadyNormalized(input: unknown): input is UserBrief {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const raw = input as Record<string, unknown>
  return (
    typeof raw['eventType'] === 'string' &&
    ALLOWED_EVENT_TYPES.has(raw['eventType'] as EventType) &&
    typeof raw['date'] === 'string' &&
    typeof raw['lieu'] === 'string'
  )
}

/**
 * Génère les paramètres de design visuels à partir d'un brief client.
 * Accepte un input raw (unknown) ou un UserBrief déjà validé.
 */
export async function generateDesignParams(
  inputBrief: unknown | UserBrief
): Promise<DesignParams> {
  // Si le brief est déjà normalisé (UserBrief), on saute la re-validation
  const brief = isAlreadyNormalized(inputBrief)
    ? (inputBrief as UserBrief)
    : normalizeBrief(inputBrief)
  const startedAt = Date.now()

  const { maxAttempts }    = CONFIG.retry
  const { acceptanceScore } = CONFIG.quality

  let lastRaw   = ''
  let lastError = 'Erreur inconnue'
  let bestCandidate: { params: DesignParams; quality: QualityReport } | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) await sleep(backoffMs(attempt - 1))

    try {
      const isRepair = attempt > 1
      const prompt   = isRepair
        ? buildRepairPrompt(brief, lastRaw, lastError)
        : buildUserPrompt(brief)
      const temp     = isRepair ? CONFIG.model.repairTemperature : CONFIG.model.initialTemperature

      const raw     = await callClaude(prompt, temp)
      lastRaw       = raw
      const params  = normalizeParams(parseRaw(raw))
      const quality = scoreQuality(params)

      log('info', `Tentative ${attempt}/${maxAttempts}`, {
        score:    quality.score,
        blocking: quality.blocking,
        issues:   quality.issues,
      })

      if (!quality.blocking && (!bestCandidate || quality.score > bestCandidate.quality.score)) {
        bestCandidate = { params, quality }
      }

      if (!quality.blocking && quality.score >= acceptanceScore) {
        const durationMs = Date.now() - startedAt
        log('info', 'Génération réussie', { attempt, score: quality.score, durationMs })
        return params
      }

      lastError = quality.blocking
        ? `Score bloquant (${quality.score}). Issues : ${quality.issues.join(' | ')}`
        : `Score insuffisant (${quality.score} < ${acceptanceScore}). Issues : ${quality.issues.join(' | ')}`

    } catch (err) {
      const e = err instanceof DesignError
        ? err
        : new DesignError(err instanceof Error ? err.message : String(err), 'unknown')

      lastError = e.message
      log('warn', `Tentative ${attempt} échouée`, { kind: e.kind, error: e.message })

      if (e.kind === 'non_blocking_terminal' || e.kind === 'validation') throw e
      if (attempt >= maxAttempts) break
    }
  }

  if (bestCandidate) {
    const durationMs = Date.now() - startedAt
    log('warn', 'Seuil non atteint — meilleur candidat retourné', {
      score:  bestCandidate.quality.score,
      issues: bestCandidate.quality.issues,
      durationMs,
    })
    return bestCandidate.params
  }

  throw new DesignError(
    `Échec après ${maxAttempts} tentative(s). Dernière erreur : ${lastError}`,
    'unknown',
    { lastRaw: safeSnippet(lastRaw, 500) }
  )
}