// types/index.ts

// ─────────────────────────────────────────────────────────────────────────────
// TYPES PRIMITIFS STRICTS (Branded & Template Literal)
// ─────────────────────────────────────────────────────────────────────────────

/** Couleur hexadécimale stricte #RRGGBB */
export type HexColor = `#${string}`

/**
 * URL HTTP ou HTTPS valide — vérifiée à la compilation.
 * Casts requis côté production : `url as HttpUrl` dans fonts.ts (buildGoogleFontsUrl)
 * et partout où une URL distante est construite dynamiquement.
 */
export type HttpUrl = `http${'s' | ''}://${string}`

/**
 * Data URL Base64 image — empêche l'injection d'une URL distante dans Puppeteer.
 *
 * Casts requis :
 * - fal.ts      : `return \`data:...\`` → ajouter `as DataUrl`
 * - storage.ts  : `downloadFileAsDataUrl` → ajouter `as DataUrl`
 * - template-mapping.ts : `BACKGROUND_URL: backgroundDataUrl as DataUrl`
 */
export type DataUrl = `data:image/${string};base64,${string}`

/**
 * Clé Cloudflare R2 — branded type.
 * Empêche de mélanger une clé R2 (`sessions/xyz/bg.png`) avec une URL signée
 * ou une URL publique lors de la persistance en base.
 *
 * Convention : `string & { readonly _brand: '...' }` est le pattern standard
 * utilisé par fp-ts, effect-ts et Zod pour les branded types.
 *
 * Casts requis partout où une clé est construite depuis un template literal :
 * - generate/route.ts : `\`sessions/${sessionId}/...\` as R2Key`
 * - supabase.ts       : `row.background_url as R2Key`
 * - storage.ts        : les clés construites dans `uploadPack` et `uploadFile`
 *
 * Pattern recommandé pour créer une R2Key valide :
 * ```ts
 * function toR2Key(path: string): R2Key { return path as R2Key }
 * ```
 */
export type R2Key = string & { readonly _brand: 'R2Key' }

/** Alias sémantique UUID — distingue sessionId, transactionId dans les signatures. */
export type UuidString = string

// ─────────────────────────────────────────────────────────────────────────────
// ÉVÉNEMENTS & STYLES
// ─────────────────────────────────────────────────────────────────────────────

export type EventType = 'mariage' | 'bapteme' | 'anniversaire'

export type StyleMood =
  | 'chic_parisien'
  | 'boheme_naturel'
  | 'moderne_minimaliste'
  | 'colore_festif'
  | 'classique_elegant'
  | 'genie_libre'

// ─────────────────────────────────────────────────────────────────────────────
// BRIEF UTILISATEUR — Discriminated Union & Immutabilité
// ─────────────────────────────────────────────────────────────────────────────

export interface BaseBrief {
  readonly style:            StyleMood
  readonly date:             string
  readonly lieu:             string
  readonly message?:         string
  readonly couleurPreferee?: string
}

export interface MariageBrief extends BaseBrief {
  readonly eventType: 'mariage'
  readonly prenom1:   string
  readonly prenom2:   string
}

export interface BaptemeBrief extends BaseBrief {
  readonly eventType:    'bapteme'
  readonly prenomEnfant: string
}

export interface AnniversaireBrief extends BaseBrief {
  readonly eventType:    'anniversaire'
  readonly prenomEnfant: string
  readonly age?:         number
  /** Texte libre affiché sous le prénom (ex: "& ses amis", "& sa famille") */
  readonly ampersand?:   string
}

export type UserBrief = MariageBrief | BaptemeBrief | AnniversaireBrief

// ─────────────────────────────────────────────────────────────────────────────
// DESIGN GÉNÉRÉ PAR CLAUDE
// ─────────────────────────────────────────────────────────────────────────────

export type FontName     = string
export type PosterLayout = 'centered' | 'asymmetric' | 'minimal'

/**
 * Tuple immuable strict — exactement 5 mots-clés visuels.
 * Dans claude.ts, le cast `keywords.map(...) as VisualKeywords` est valide :
 * une mutable tuple `[string, string, string, string, string]` est structurellement
 * assignable à une readonly tuple `readonly [string, string, string, string, string]`.
 */
export type VisualKeywords = readonly [string, string, string, string, string]

export interface DesignPalette {
  readonly primary:   HexColor
  readonly secondary: HexColor
  readonly accent:    HexColor
  readonly text:      HexColor
}

export interface DesignTypography {
  readonly titleFont: FontName
  readonly bodyFont:  FontName
  readonly titleSize: number
}

export interface DesignParams {
  readonly palette:        DesignPalette
  readonly typography:     DesignTypography
  readonly visualKeywords: VisualKeywords
  readonly visualPrompt:   string
  /**
   * Prompt négatif pour le générateur d'images (FLUX).
   * Toujours présent : claude.ts le génère avec un fallback garanti dans
   * `validateNegativePrompt`. Marqué required pour forcer la validité du
   * DesignParams utilisé en aval.
   */
  readonly visualPromptNegative: string
  readonly layout: PosterLayout
}

// ─────────────────────────────────────────────────────────────────────────────
// COMPOSANTS DE TEMPLATE — Interfaces internes (non exportées)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Tailles typographiques fluides — toutes surchargeables via Handlebars.
 * Intégrée dans BaseTemplateVars via `extends`.
 */
interface FluidTypography {
  EYEBROW_SIZE?:   number
  DATE_SIZE?:      number
  LOCATION_SIZE?:  number
  MESSAGE_SIZE?:   number
  FRAME_INSET?:    number
  MAX_TEXT_WIDTH?: number
  NAME_SIZE?:      number
  AMPERSAND_SIZE?: number
}

/**
 * Coordonnées SVG du cadre architectural baptême.
 * Calculées par `computeBaptemeArchVars()` dans template-mapping.ts
 * en fonction des dimensions exactes de chaque format.
 * Tous les champs sont requis (sauf ARCH_INSET optionnel) — un oubli → arche déformée.
 */
interface SvgArchGeometry {
  ARCH_INSET?:             number
  ARCH_SPRING_Y:           number
  /** Départ du filet intérieur — légèrement au-dessus du filet extérieur */
  ARCH_SPRING_Y_INNER:     number
  ARCH_MID_X:              number
  POSTER_WIDTH_MINUS_82:   number
  POSTER_WIDTH_MINUS_100:  number
  POSTER_HEIGHT_MINUS_82:  number
  POSTER_HEIGHT_MINUS_100: number
  KEYSTONE_X:              number
  KEYSTONE_DIAMOND_X:      number
  KEYSTONE_DIAMOND_Y:      number
  KEYSTONE_CENTER_X:       number
  KEYSTONE_CENTER_Y:       number
  PLINTH_Y:                number
  PLINTH_Y_INNER:          number
  PLINTH_RIGHT_X:          number
  PLINTH_RIGHT_X_INNER:    number
}

/** Coordonnées SVG des médaillons de coins du template mariage. */
interface SvgCornersGeometry {
  POSTER_WIDTH_MINUS_80:  number
  POSTER_HEIGHT_MINUS_80: number
}

// ─────────────────────────────────────────────────────────────────────────────
// VARIABLES DE TEMPLATE — Contrat Handlebars / Puppeteer
// ─────────────────────────────────────────────────────────────────────────────

export interface BaseTemplateVars extends FluidTypography {
  /**
   * URL Google Fonts complète.
   * Cast requis dans fonts.ts : `buildGoogleFontsUrl(...) as HttpUrl`
   */
  GOOGLE_FONTS_URL: HttpUrl

  PRIMARY:    string
  SECONDARY:  string
  ACCENT:     string
  TEXT_COLOR: string
  TITLE_FONT: string
  BODY_FONT:  string

  /**
   * Image de fond encodée en Data URL Base64.
   * Le type `DataUrl` bloque toute URL distante à la compilation.
   * Cast requis dans template-mapping.ts :
   * `BACKGROUND_URL: backgroundDataUrl as DataUrl`
   */
  BACKGROUND_URL: DataUrl

  POSTER_WIDTH:  number
  POSTER_HEIGHT: number

  /** Classes CSS modificatrices — ex: "long-name no-msg". Jamais undefined en sortie de buildTemplateVars. */
  POSTER_CLASS: string

  DATE:  string
  LIEU:  string

  TOP_LABEL?:     string
  MESSAGE?:       string | null
  WATERMARK?:     boolean
  OVERLAY_TOP?:   string
  OVERLAY_MIDDLE?: string
  OVERLAY_BOTTOM?: string
}

export interface MariageTemplateVars extends BaseTemplateVars, SvgCornersGeometry {
  readonly templateName: 'mariage'
  PRENOM1:    string
  PRENOM2:    string
  AMPERSAND?: string | null
}

export interface BaptemeTemplateVars extends BaseTemplateVars, SvgArchGeometry {
  readonly templateName: 'bapteme'
  PRENOM_ENFANT: string
}

export interface AnniversaireTemplateVars extends BaseTemplateVars {
  readonly templateName: 'anniversaire'
  PRENOM_ENFANT: string
  /**
   * Âge célébré — `number | null` uniquement.
   * `template-mapping.ts` envoie `brief.age ?? null` (number | undefined → number | null).
   * Jamais une string : le type `string` a été retiré car il ne reflétait pas la réalité.
   */
  AGE?:       number | null
  AMPERSAND?: string | null
}

/** Union discriminée — seul type accepté par puppeteer.ts et template-mapping.ts */
export type TemplateVars =
  | MariageTemplateVars
  | BaptemeTemplateVars
  | AnniversaireTemplateVars

// ─────────────────────────────────────────────────────────────────────────────
// INFRASTRUCTURE & DOMAINE
// ─────────────────────────────────────────────────────────────────────────────

export type PosterFormatKey = 'poster' | 'story' | 'invitation' | 'whatsapp'

export type PackTier = 'essentiel' | 'complet'

/**
 * URLs de téléchargement signées du pack livré.
 * Ces champs sont des URLs signées R2 (toujours `https://...`), d'où `HttpUrl`.
 * `supabase.ts` utilise `as unknown as OutputUrls` pour bridger le type
 * depuis `Record<string, string>` retourné par `getPackDownloadUrls`.
 */
export interface OutputUrls {
  readonly poster:     HttpUrl
  readonly story:      HttpUrl
  readonly invitation: HttpUrl
  readonly whatsapp:   HttpUrl
}

export interface PreviewInfo {
  readonly previewUrl: HttpUrl
  /**
   * Clé R2 de la preview — ex: "sessions/xyz/preview.png".
   * Cast requis dans generate/route.ts :
   * `previewKey: \`sessions/${sessionId}/preview.png\` as R2Key`
   */
  readonly previewKey: R2Key
}

// ─────────────────────────────────────────────────────────────────────────────
// CYCLE DE VIE DE SESSION
// ─────────────────────────────────────────────────────────────────────────────

export type SessionStatus =
  | 'created'
  | 'design_generated'
  | 'background_generated'
  | 'preview_ready'
  | 'payment_pending'
  | 'paid'
  | 'delivering'
  | 'delivered'
  | 'error'

export type FailedStep =
  // ── Validation ──────────────────────────────
  | 'input_validation'

  // ── Pipeline generate ────────────────────────
  | 'session_creation'
  | 'design_generation'
  | 'background_generation'
  | 'background_upload'
  | 'template_mapping'
  | 'preview_render'
  | 'preview_upload'

  // ── Pipeline webhook / delivery ───────────────
  | 'payment_check'
  | 'session_fetch'
  | 'mark_paid'
  | 'background_fetch'
  | 'pack_render'
  | 'pack_upload'
  | 'url_signature'
  | 'email_delivery'
  | 'mark_delivered'

  // ── Legacy / catch-all ───────────────────────
  | 'payment'
  | 'delivery'
  | 'unknown'

// ─────────────────────────────────────────────────────────────────────────────
// ENTITÉ PRINCIPALE — GenerationSession (Root Aggregate)
// ─────────────────────────────────────────────────────────────────────────────

export interface CustomerInfo {
  readonly email:  string
  readonly name:   string
  readonly phone?: string
}

export interface SessionErrorInfo {
  readonly failedStep:   FailedStep
  readonly errorMessage: string
}

/**
 * Root Aggregate — état complet d'une session de génération.
 *
 * Règles d'immutabilité :
 * - `readonly` sur tout ce qui est défini UNE seule fois (sessionId, brief,
 * designParams, customerInfo, preview…). Toute écriture passe par supabase.ts.
 * - `status` et `updatedAt` sont mutables : ils représentent des transitions
 * d'état légitimes à chaque étape du pipeline.
 * - `outputUrls` et `packTier` sont mutables : définis lors de la livraison,
 * absents en preview. Ils ne changent qu'une seule fois en pratique.
 *
 * ⚠️ `backgroundKey` est une CLEF R2 (ex: "sessions/abc/background-source.png"),
 * PAS une URL signée ni une URL publique.
 * Le webhook appelle `downloadFileAsDataUrl(session.backgroundKey)`
 * pour reconstituer la Data URL avant le rendu Puppeteer.
 * Cast requis dans supabase.ts `rowToSession` :
 * `backgroundKey: row.background_url as R2Key`
 */
export interface GenerationSession {
  readonly sessionId: UuidString
  readonly brief:     UserBrief

  status: SessionStatus

  readonly designParams?:        DesignParams
  /** Clé R2 du fond source — FIX : Renommé depuis backgroundImageUrl */
  readonly backgroundKey?:       R2Key

  outputUrls?: OutputUrls
  packTier?:   PackTier

  readonly customerInfo?: CustomerInfo
  readonly preview?:      PreviewInfo
  readonly errorInfo?:    SessionErrorInfo

  readonly createdAt: string  // ISO 8601
  updatedAt:          string  // ISO 8601
}