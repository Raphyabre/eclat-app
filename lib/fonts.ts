// lib/fonts.ts
//
// SOURCE DE VÉRITÉ UNIQUE — Polices Google Fonts utilisées par Éclat.
//
// Ce fichier est la SEULE référence pour :
//   1. La balise <link> Google Fonts injectée dans chaque template HTML
//   2. Les polices autorisées dans le SYSTEM_PROMPT de claude.ts
//   3. La validation des DesignParams retournés par Claude
//
// ⚠️  Pour ajouter ou retirer une police :
//     1. Modifier ECLAT_FONTS dans ce fichier UNIQUEMENT.
//     2. Aucune modification manuelle de claude.ts ou des templates HTML n'est nécessaire.
//     3. Relancer les tests d'intégrité : `pnpm test fonts`

import { StyleMood, HttpUrl } from '@/types' // FIX 4 : Import de HttpUrl

// ─── Types ────────────────────────────────────────────────────────────────────

interface FontDefinition {
  /** Nom exact tel qu'utilisé dans CSS `font-family` et dans DesignParams.typography */
  family:      string
  /** Paramètre brut de l'API Google Fonts v2 — sans le préfixe `family=` */
  googleParam: string
  /** Rôle dans le système de design */
  role:        'display' | 'body'
  /** Description courte injectée dans le SYSTEM_PROMPT de Claude */
  description: string
}

type FontRole = FontDefinition['role']

interface StyleSpec {
  label:       string
  palette:     string
  /**
   * Police recommandée pour ce style.
   * Pour 'genie_libre', ce champ est null — Claude choisit librement
   * parmi ALLOWED_TITLE_FONTS.
   */
  titleFont:   string | null
  description: string
}

// ─── Registre des polices ─────────────────────────────────────────────────────

export const ECLAT_FONTS: readonly FontDefinition[] = [
  {
    family:      'Bodoni Moda',
    googleParam: 'Bodoni+Moda:ital,opsz,wght@0,6..96,400;0,6..96,500;1,6..96,300;1,6..96,400',
    role:        'display',
    description: 'Serif haute couture, axes optiques — mariage, chic parisien, classique élégant',
  },
  {
    family:      'EB Garamond',
    googleParam: 'EB+Garamond:ital,wght@0,400;0,500;1,400;1,500',
    role:        'display',
    description: 'Garamond humaniste, très lisible en grand corps — baptême, bohème naturel',
  },
  {
    family:      'Cinzel',
    googleParam: 'Cinzel:wght@400;500',
    role:        'display',
    description: 'Capitales romaines gravées — moderne minimaliste, labels solennels',
  },
  {
    family:      'Josefin Sans',
    googleParam: 'Josefin+Sans:wght@100;200;300;400',
    role:        'body',
    description: 'Sans-serif géométrique ultra-léger — corps de texte, eyebrows, locations',
  },
] as const

// ─── Map interne pour lookups O(1) ───────────────────────────────────────────

/**
 * Index par `family` — construit une seule fois au chargement du module.
 * Toutes les fonctions qui cherchent une police l'utilisent au lieu de `.find()`.
 */
const FONT_REGISTRY: ReadonlyMap<string, FontDefinition> = new Map(
  ECLAT_FONTS.map(f => [f.family, f])
)

// ─── Dérivés calculés à la définition du module ───────────────────────────────

/** Noms de polices display autorisés pour `typography.titleFont` */
export const ALLOWED_TITLE_FONTS: ReadonlySet<string> = new Set(
  ECLAT_FONTS.filter(f => f.role === 'display').map(f => f.family)
)

/** Noms de polices body autorisés pour `typography.bodyFont` */
export const ALLOWED_BODY_FONTS: ReadonlySet<string> = new Set(
  ECLAT_FONTS.filter(f => f.role === 'body').map(f => f.family)
)

/**
 * Police body obligatoire.
 * Throw au démarrage si le registre ne contient pas exactement une police body
 * — fail fast avant la première requête.
 *
 * Réutilise ALLOWED_BODY_FONTS déjà calculé (pas de double filtre sur ECLAT_FONTS).
 */
export const REQUIRED_BODY_FONT: string = (() => {
  const bodyFamilies = [...ALLOWED_BODY_FONTS]

  if (bodyFamilies.length === 0) {
    throw new Error('[fonts.ts] Aucune police "body" dans ECLAT_FONTS. Ajoutez-en une.')
  }
  if (bodyFamilies.length > 1) {
    throw new Error(
      `[fonts.ts] Plusieurs polices "body" trouvées : ${bodyFamilies.join(', ')}. ` +
      `Utilisez ALLOWED_BODY_FONTS si vous souhaitez plusieurs options.`
    )
  }

  return bodyFamilies[0]
})()

// ─── Construction de l'URL Google Fonts ──────────────────────────────────────

/**
 * Construit l'URL Google Fonts v2 depuis le registre.
 * Exportée séparément pour les tests unitaires.
 *
 * La validation des `googleParam` est déléguée à `assertFontsIntegrity`
 * (exécutée au démarrage) — pas besoin de re-valider ici à chaque requête.
 */
export function buildGoogleFontsUrl(fonts: readonly FontDefinition[]): HttpUrl { // FIX 4 : Retourne HttpUrl
  if (fonts.length === 0) {
    throw new Error('[fonts.ts] buildGoogleFontsUrl : aucune police fournie.')
  }

  const params = fonts.map(f => `family=${f.googleParam}`).join('&')
  return `https://fonts.googleapis.com/css2?${params}&display=swap` as HttpUrl // FIX 4 : Cast en HttpUrl
}

/**
 * Balise <link> Google Fonts complète à injecter dans les templates HTML.
 * Calculée une seule fois au démarrage.
 */
export const GOOGLE_FONTS_LINK_TAG: string = (() => {
  const url = buildGoogleFontsUrl(ECLAT_FONTS)
  return [
    `<link rel="preconnect" href="https://fonts.googleapis.com">`,
    `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>`,
    `<link href="${url}" rel="stylesheet">`,
  ].join('\n')
})()

// ─── Blocs pour le SYSTEM_PROMPT de Claude ────────────────────────────────────

/**
 * Liste des polices display injectée dans le SYSTEM_PROMPT.
 * Auto-générée depuis ECLAT_FONTS — toujours synchronisée.
 */
export const FONTS_PROMPT_BLOCK: string = (() => {
  const displayList = ECLAT_FONTS
    .filter(f => f.role === 'display')
    .map(f => `- "${f.family}" — ${f.description}`)
    .join('\n')

  return [
    `POLICES TITRES AUTORISÉES (titleFont doit être l'une de ces valeurs exactes) :`,
    displayList,
    ``,
    `POLICE CORPS OBLIGATOIRE :`,
    `- bodyFont doit être exactement "${REQUIRED_BODY_FONT}"`,
    `  (toute autre valeur provoquera un fallback Arial dans Puppeteer)`,
  ].join('\n')
})()

// ─── Guide stylistique ────────────────────────────────────────────────────────

/**
 * Association style → police titre recommandée.
 * Toutes les valeurs non-null de `titleFont` sont dans ALLOWED_TITLE_FONTS.
 * Ce contrat est vérifié par assertFontsIntegrity().
 */
export const STYLE_SPECS: Record<StyleMood, StyleSpec> = {
  chic_parisien: {
    label:       'Chic Parisien',
    palette:     'crème, champagne, or doux',
    titleFont:   'Bodoni Moda',
    description: 'Typographie haute couture, élégance parisienne sobre',
  },
  boheme_naturel: {
    label:       'Bohème Naturel',
    palette:     'terracotta, vert sauge, blanc cassé',
    titleFont:   'EB Garamond',
    description: 'Sérif humaniste, matières naturelles, lumière dorée',
  },
  moderne_minimaliste: {
    label:       'Moderne Minimaliste',
    palette:     'noir, blanc, touche vive',
    titleFont:   'Cinzel',
    description: 'Capitales architecturales, espace négatif, contrastes forts',
  },
  colore_festif: {
    label:       'Coloré Festif',
    palette:     'couleurs vives, contrastées, joyeuses',
    titleFont:   'Bodoni Moda',
    description: 'Bodoni en italique pour le mouvement, palette saturée',
  },
  classique_elegant: {
    label:       'Classique Élégant',
    palette:     'bordeaux, or, crème',
    titleFont:   'EB Garamond',
    description: 'Garamond en corps généreux, or comme accent, sobriété royale',
  },
  genie_libre: {
    label:       'Génie Libre',
    titleFont:   null, // Claude choisit librement parmi ALLOWED_TITLE_FONTS
    palette:     'au choix — la combinaison la plus forte et la plus premium',
    description: 'Liberté totale parmi les polices disponibles, audace maximale',
  },
}

/**
 * Bloc du guide stylistique pour le SYSTEM_PROMPT.
 * Auto-généré depuis STYLE_SPECS — toujours synchronisé.
 *
 * Le padding d'alignement est calculé dynamiquement depuis la longueur max
 * des clés réelles — plus de magic number qui se désynchronise si un style est ajouté.
 */
export const STYLE_GUIDE_PROMPT_BLOCK: string = (() => {
  const entries = Object.entries(STYLE_SPECS)
  const maxKeyLength = Math.max(...entries.map(([key]) => key.length))

  return entries
    .map(([key, spec]) => {
      const fontInstruction = spec.titleFont !== null
        ? `${spec.titleFont} + ${REQUIRED_BODY_FONT}`
        : `choix libre parmi : ${[...ALLOWED_TITLE_FONTS].join(', ')} + ${REQUIRED_BODY_FONT}`
      const pad = ' '.repeat(maxKeyLength - key.length)
      return `- ${key}${pad} : ${spec.palette} — ${fontInstruction}`
    })
    .join('\n')
})()

// ─── Utilitaires ──────────────────────────────────────────────────────────────

/**
 * Retourne la définition d'une police par son nom exact, ou `undefined`.
 * Lookup O(1) via FONT_REGISTRY (Map).
 */
export function getFontByFamily(family: string): FontDefinition | undefined {
  return FONT_REGISTRY.get(family)
}

/**
 * Variante stricte de `getFontByFamily`.
 * À utiliser dans les callsites qui garantissent que la police est dans le registre
 * (ex : après validation par ALLOWED_TITLE_FONTS). Lève une erreur explicite sinon.
 */
export function getFontByFamilyOrThrow(family: string): FontDefinition {
  const font = FONT_REGISTRY.get(family)
  if (!font) {
    throw new Error(
      `[fonts.ts] Police introuvable dans le registre : "${family}". ` +
      `Valeurs connues : ${[...FONT_REGISTRY.keys()].join(', ')}.`
    )
  }
  return font
}

/**
 * Retourne toutes les polices d'un rôle donné.
 * Utile dans les tests et dans la génération de prompts dynamiques.
 */
export function getFontsByRole(role: FontRole): readonly FontDefinition[] {
  return ECLAT_FONTS.filter(f => f.role === role)
}

// ─── Intégrité du registre ────────────────────────────────────────────────────

/**
 * Vérifie la cohérence interne complète du registre au démarrage.
 * À appeler explicitement dans les tests CI (`pnpm test fonts`).
 *
 * Vérifications :
 * 1. Pas de doublon de `family` dans ECLAT_FONTS
 * 2. Pas de `googleParam` vide ou blank
 * 3. Tous les `role` sont des valeurs valides ('display' | 'body')
 * 4. Tous les `titleFont` non-null de STYLE_SPECS existent dans ALLOWED_TITLE_FONTS
 */
export function assertFontsIntegrity(): void {
  const errors: string[] = []
  const VALID_ROLES = new Set<FontRole>(['display', 'body'])

  // ── 1. Doublons de `family` ──────────────────────────────────────────────
  const seenFamilies = new Set<string>()
  for (const font of ECLAT_FONTS) {
    if (seenFamilies.has(font.family)) {
      errors.push(`Doublon détecté dans ECLAT_FONTS : "${font.family}"`)
    }
    seenFamilies.add(font.family)
  }

  // ── 2. `googleParam` non-vide ────────────────────────────────────────────
  for (const font of ECLAT_FONTS) {
    if (!font.googleParam.trim()) {
      errors.push(`googleParam vide pour la police "${font.family}".`)
    }
  }

  // ── 3. Rôles valides ─────────────────────────────────────────────────────
  for (const font of ECLAT_FONTS) {
    if (!VALID_ROLES.has(font.role)) {
      errors.push(`Rôle invalide pour "${font.family}" : "${font.role}". Attendu : 'display' | 'body'.`)
    }
  }

  // ── 4. STYLE_SPECS → ALLOWED_TITLE_FONTS ────────────────────────────────
  for (const [style, spec] of Object.entries(STYLE_SPECS)) {
    if (spec.titleFont === null) continue // genie_libre : skip intentionnel

    if (!ALLOWED_TITLE_FONTS.has(spec.titleFont)) {
      errors.push(
        `STYLE_SPECS["${style}"].titleFont = "${spec.titleFont}" n'est pas dans ECLAT_FONTS. ` +
        `Valeurs acceptées : ${[...ALLOWED_TITLE_FONTS].join(', ')}.`
      )
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `[fonts.ts] ${errors.length} problème(s) d'intégrité détecté(s) :\n` +
      errors.map((e, i) => `  ${i + 1}. ${e}`).join('\n') + '\n' +
      `Corrigez ECLAT_FONTS ou STYLE_SPECS.`
    )
  }
}

// Exécution automatique en dev ET en test — les désynchs doivent être
// détectées en CI, pas seulement en local.
if (process.env.NODE_ENV !== 'production') {
  assertFontsIntegrity()
}