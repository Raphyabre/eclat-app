// lib/template-mapping.ts
import { DesignParams, TemplateVars, BaseTemplateVars, UserBrief, DataUrl, HttpUrl } from '@/types'
import { getFontByFamilyOrThrow, buildGoogleFontsUrl } from '@/lib/fonts'

// ─────────────────────────────────────────────────────────────────────────────
// ERREURS MÉTIER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Erreur de validation du mapping.
 * Distingue un 400 (input invalide) d'un 500 (erreur interne) côté route handler.
 */
export class MappingError extends Error {
  constructor(
    message: string,
    public readonly context: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'MappingError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────

/** Seuils pour les modificateurs CSS de typographie fluide */
const NAME_LENGTH = {
  LONG:      13,
  VERY_LONG: 18,
} as const

/** Marge de l'arche baptême — identique à --arch-inset dans bapteme.html */
const BAPTEME_ARCH_INSET = 82 as const
const BAPTEME_ARCH_INNER = 100 as const

// ─────────────────────────────────────────────────────────────────────────────
// TYPES INTERNES
// ─────────────────────────────────────────────────────────────────────────────

/** Métadonnées statiques par type d'événement */
interface EventMeta {
  /** Label affiché en eyebrow sur l'affiche */
  topLabel: string
}

interface Dimensions {
  width:  number
  height: number
}

/** Coordonnées SVG calculées pour le cadre architectural du baptême */
interface BaptemeArchVars {
  ARCH_SPRING_Y:           number
  ARCH_MID_X:              number
  ARCH_SPRING_Y_INNER:     number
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

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Garantit qu'un champ requis est présent et non-nul.
 * Utilisé en runtime pour les champs conditionnels non couverts par le type TS.
 * Conservé de manière défensive pour protéger les appels directs hors flow Supabase.
 */
function assertField<T>(
  value: T | null | undefined,
  fieldName: string,
  eventType: string
): asserts value is NonNullable<T> {
  if (value == null) {
    throw new MappingError(
      `Mapping "${eventType}" impossible : champ requis "${fieldName}" absent`,
      { eventType, fieldName }
    )
  }
}

/**
 * Valide que `backgroundDataUrl` est bien une Data URL image.
 * Une URL distante (https://...) serait bloquée par Puppeteer en mode offline.
 */
function assertBackgroundDataUrl(value: string): void {
  if (!value.startsWith('data:image/')) {
    throw new MappingError(
      'backgroundDataUrl doit être une Data URL (data:image/...). ' +
      'Une URL distante ne sera pas chargée par Puppeteer en mode sandboxé.',
      { receivedPrefix: value.slice(0, 30) }
    )
  }
}

/**
 * Valide les rôles typographiques via le registre fonts.ts.
 * Garantit qu'aucune police "body" ne se retrouve en titre (et vice-versa).
 */
function assertFontRoles(titleFont: string, bodyFont: string): void {
  const titleDef = getFontByFamilyOrThrow(titleFont)
  const bodyDef  = getFontByFamilyOrThrow(bodyFont)

  if (titleDef.role !== 'display') {
    throw new MappingError(
      `typography.titleFont "${titleFont}" a le rôle "${titleDef.role}" — seules les polices "display" sont autorisées en titre`,
      { font: titleFont, role: titleDef.role }
    )
  }

  if (bodyDef.role !== 'body') {
    throw new MappingError(
      `typography.bodyFont "${bodyFont}" a le rôle "${bodyDef.role}" — seules les polices "body" sont autorisées en corps`,
      { font: bodyFont, role: bodyDef.role }
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS MÉTIER
// ─────────────────────────────────────────────────────────────────────────────

interface PosterClassOptions {
  /** Texte le plus long (prénom principal ou prénom 1 du mariage) */
  primaryText:    string
  /** Texte secondaire (prénom 2 du mariage) */
  secondaryText?: string | null
  /** Message optionnel */
  message?:       string | null
  /** Âge (anniversaire) — null si absent */
  age?:           number | null
}

/**
 * Calcule les modificateurs CSS en fonction de la longueur des noms
 * et de la présence/absence de certains blocs optionnels.
 *
 * Ces classes doivent correspondre exactement aux sélecteurs dans les templates HTML.
 */
function computePosterClass({
  primaryText,
  secondaryText,
  message,
  age,
}: PosterClassOptions): string {
  const maxLen = Math.max(primaryText.length, secondaryText?.length ?? 0)
  const classes: string[] = []

  if (maxLen >= NAME_LENGTH.VERY_LONG)                         classes.push('very-long-name')
  else if (maxLen >= NAME_LENGTH.LONG)                         classes.push('long-name')
  if (!message?.trim())                                        classes.push('no-msg')
  if (age == null)                                             classes.push('no-age')

  return classes.join(' ')
}

/**
 * Moteur géométrique SVG pour le cadre architectural du template baptême.
 *
 * Toutes les coordonnées sont calculées à partir des dimensions réelles du format
 * (A4, Story, Invitation…) — jamais hardcodées.
 *
 * `springY` : point de départ de l'arc sur les piliers. Positionné à 52% de la hauteur
 * pour garantir une arche équilibrée sur tous les ratios (portrait et paysage).
 */
function computeBaptemeArchVars(width: number, height: number): BaptemeArchVars {
  const I     = BAPTEME_ARCH_INSET   // 82
  const N     = BAPTEME_ARCH_INNER   // 100
  const midX  = Math.round(width / 2)
  const springY      = Math.round(height * 0.52)
  const springYInner = Math.round(height * 0.52 + (N - I)) // légèrement plus haut

  return {
    // Arc principal
    ARCH_SPRING_Y:           springY,
    ARCH_MID_X:              midX,
    ARCH_SPRING_Y_INNER:     springYInner,

    // Miroirs horizontaux (piliers droits)
    POSTER_WIDTH_MINUS_82:   width - I,
    POSTER_WIDTH_MINUS_100:  width - N,

    // Lignes de base
    POSTER_HEIGHT_MINUS_82:  height - I,
    POSTER_HEIGHT_MINUS_100: height - N,

    // Clé de voûte (keystone) — rectangle accent au sommet
    KEYSTONE_X:              midX - 21,        // centre - demi-largeur du rect (42px)
    KEYSTONE_DIAMOND_X:      midX - 4,         // centre - demi-largeur du losange (8px)
    KEYSTONE_DIAMOND_Y:      I - 8,            // légèrement au-dessus du filet
    KEYSTONE_CENTER_X:       midX,
    KEYSTONE_CENTER_Y:       I + 1,

    // Socles des piliers (plinthes)
    PLINTH_Y:                height - I - 6,
    PLINTH_Y_INNER:          height - I - 3,
    PLINTH_RIGHT_X:          width - I - 34,   // aligné sur le pilier droit (34px de largeur)
    PLINTH_RIGHT_X_INNER:    width - I - 30,
  }
}

/**
 * Calcule les coordonnées des médaillons de coins pour le template mariage.
 * Symétrie parfaite — chaque coin est une transformation scale de TL.
 */
function computeMariageCornersVars(width: number, height: number) {
  const I = 80 // frame-inset du mariage
  return {
    POSTER_WIDTH_MINUS_80:   width  - I,
    POSTER_HEIGHT_MINUS_80:  height - I,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// VARIABLES DE BASE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Construit les variables communes à tous les templates.
 * Lance les validations structurelles avant tout traitement.
 */
function buildBaseVariables(
  brief: UserBrief,
  design: DesignParams,
  backgroundDataUrl: DataUrl, // FIX 3: Type DataUrl strict
  { width, height }: Dimensions
): Omit<BaseTemplateVars, 'POSTER_CLASS' | 'TOP_LABEL'> {
  assertBackgroundDataUrl(backgroundDataUrl)
  assertFontRoles(design.typography.titleFont, design.typography.bodyFont)

  const titleFontDef = getFontByFamilyOrThrow(design.typography.titleFont)
  const bodyFontDef  = getFontByFamilyOrThrow(design.typography.bodyFont)

  // Déduplication si titleFont === bodyFont (cas théorique mais défensif)
  const uniqueFontDefs = titleFontDef.family === bodyFontDef.family
    ? [titleFontDef]
    : [titleFontDef, bodyFontDef]

  return {
    PRIMARY:          design.palette.primary,
    SECONDARY:        design.palette.secondary,
    ACCENT:           design.palette.accent,
    TEXT_COLOR:       design.palette.text,
    TITLE_FONT:       design.typography.titleFont,
    BODY_FONT:        design.typography.bodyFont,
    GOOGLE_FONTS_URL: buildGoogleFontsUrl(uniqueFontDefs) as HttpUrl, // FIX 4: Cast HttpUrl strict
    BACKGROUND_URL:   backgroundDataUrl,
    POSTER_WIDTH:     width,
    POSTER_HEIGHT:    height,
    DATE:             brief.date,
    LIEU:             brief.lieu,
    MESSAGE:          brief.message ?? null,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// BUILDERS PAR ÉVÉNEMENT
// ─────────────────────────────────────────────────────────────────────────────

function buildMariageVars(
  brief:  Extract<UserBrief, { eventType: 'mariage' }>,
  base:   Omit<BaseTemplateVars, 'POSTER_CLASS' | 'TOP_LABEL'>,
  design: DesignParams,
  meta:   EventMeta,
  dims:   Dimensions
): TemplateVars {
  assertField(brief.prenom1, 'prenom1', 'mariage')
  assertField(brief.prenom2, 'prenom2', 'mariage')

  // cornerVars injectées dans MariageTemplateVars via SvgCornersGeometry (types/index.ts)
  const cornerVars = computeMariageCornersVars(dims.width, dims.height)

  return {
    templateName:  'mariage',
    ...base,
    ...cornerVars,
    TOP_LABEL:     meta.topLabel,
    PRENOM1:       brief.prenom1,
    PRENOM2:       brief.prenom2,
    AMPERSAND:     '&',
    NAME_SIZE:     design.typography.titleSize,
    POSTER_CLASS:  computePosterClass({
      primaryText:   brief.prenom1,
      secondaryText: brief.prenom2,
      message:       brief.message,
    }),
  }
}

function buildBaptemeVars(
  brief:  Extract<UserBrief, { eventType: 'bapteme' }>,
  base:   Omit<BaseTemplateVars, 'POSTER_CLASS' | 'TOP_LABEL'>,
  design: DesignParams,
  meta:   EventMeta,
  dims:   Dimensions
): TemplateVars {
  assertField(brief.prenomEnfant, 'prenomEnfant', 'bapteme')

  return {
    templateName:  'bapteme',
    ...base,
    ...computeBaptemeArchVars(dims.width, dims.height),
    TOP_LABEL:     meta.topLabel,
    PRENOM_ENFANT: brief.prenomEnfant,
    NAME_SIZE:     design.typography.titleSize,
    POSTER_CLASS:  computePosterClass({
      primaryText: brief.prenomEnfant,
      message:     brief.message,
    }),
  }
}

function buildAnniversaireVars(
  brief:  Extract<UserBrief, { eventType: 'anniversaire' }>,
  base:   Omit<BaseTemplateVars, 'POSTER_CLASS' | 'TOP_LABEL'>,
  design: DesignParams,
  meta:   EventMeta,
  dims:   Dimensions   // FIX : Intégré pour la cohérence des signatures du registry
): TemplateVars {
  assertField(brief.prenomEnfant, 'prenomEnfant', 'anniversaire')

  return {
    templateName:  'anniversaire',
    ...base,
    TOP_LABEL:     meta.topLabel,
    PRENOM_ENFANT: brief.prenomEnfant,
    AGE:           brief.age   ?? null,
    AMPERSAND:     brief.ampersand ?? null,
    NAME_SIZE:     design.typography.titleSize,
    POSTER_CLASS:  computePosterClass({
      primaryText: brief.prenomEnfant,
      message:     brief.message,
      age:         brief.age ?? null,
    }),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// REGISTRY
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Registry centralisé — ajouter un type d'événement = ajouter une entrée ici.
 * Le type `Record<UserBrief['eventType'], ...>` garantit l'exhaustivité à la compile.
 */
const EVENT_REGISTRY: Record<
  UserBrief['eventType'],
  EventMeta & {
    build: (
      brief:  UserBrief,
      base:   Omit<BaseTemplateVars, 'POSTER_CLASS' | 'TOP_LABEL'>,
      design: DesignParams,
      meta:   EventMeta,
      dims:   Dimensions
    ) => TemplateVars
  }
> = {
  mariage: {
    topLabel: 'Mariage de',
    build: (brief, base, design, meta, dims) => {
      // Narrowing : le brief est validé avant d'arriver ici, mais on type-guard pour TS
      if (brief.eventType !== 'mariage') {
        throw new MappingError('Type mismatch interne : attendu "mariage"', { received: brief.eventType })
      }
      return buildMariageVars(brief, base, design, meta, dims)
    },
  },
  bapteme: {
    topLabel: 'Baptême de',
    build: (brief, base, design, meta, dims) => {
      if (brief.eventType !== 'bapteme') {
        throw new MappingError('Type mismatch interne : attendu "bapteme"', { received: brief.eventType })
      }
      return buildBaptemeVars(brief, base, design, meta, dims)
    },
  },
  anniversaire: {
    topLabel: 'Anniversaire de',
    build: (brief, base, design, meta, dims) => {
      if (brief.eventType !== 'anniversaire') {
        throw new MappingError('Type mismatch interne : attendu "anniversaire"', { received: brief.eventType })
      }
      return buildAnniversaireVars(brief, base, design, meta, dims)
    },
  },
}

// ─────────────────────────────────────────────────────────────────────────────
// API PUBLIQUE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Construit l'objet `TemplateVars` complet, validé et prêt pour Puppeteer/Handlebars.
 *
 * Ordre des opérations :
 * 1. Résolution du builder via le registry (fail-fast si eventType inconnu)
 * 2. Validation structurelle (Data URL, rôles des polices)
 * 3. Construction des variables de base communes
 * 4. Construction des variables spécifiques à l'événement
 * 5. Calcul des variables géométriques SVG si nécessaire (baptême, mariage)
 *
 * @param brief             Brief utilisateur (union discriminée, déjà normalisé)
 * @param design            Paramètres de design générés par Claude
 * @param backgroundDataUrl Image de fond encodée en Base64 (data:image/...)
 * @param width             Largeur du format final en pixels
 * @param height            Hauteur du format final en pixels
 */
export function buildTemplateVars(
  brief:             UserBrief,
  design:            DesignParams,
  backgroundDataUrl: DataUrl, // FIX 3: Typé explicitement pour imposer la DataUrl
  width:             number,
  height:            number
): TemplateVars {
  const entry = EVENT_REGISTRY[brief.eventType]

  if (!entry) {
    throw new MappingError(
      `Type d'événement non supporté : "${brief.eventType}"`,
      { received: brief.eventType, accepted: Object.keys(EVENT_REGISTRY) }
    )
  }

  const dims = { width, height }
  const base = buildBaseVariables(brief, design, backgroundDataUrl, dims)
  const { build, ...meta } = entry

  return build(brief, base, design, meta, dims)
}