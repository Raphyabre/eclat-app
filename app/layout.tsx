// app/layout.tsx
import type { Metadata, Viewport } from 'next'
import { Bodoni_Moda, EB_Garamond, Cinzel, Josefin_Sans } from 'next/font/google'
import { preconnect, prefetchDNS } from 'react-dom'
import './globals.css'

// ─────────────────────────────────────────────────────────────────────────────
// POLICES — Self-hosted via next/font, zéro CLS, subset francophone
// ─────────────────────────────────────────────────────────────────────────────

const bodoniModa = Bodoni_Moda({
  subsets:  ['latin', 'latin-ext'],
  axes:     ['opsz'],
  weight:   'variable',
  style:    ['normal', 'italic'],
  variable: '--font-bodoni',
  display:  'swap',
  preload:  false,
  fallback: ['Georgia', 'serif'], // Fallback natif pour zéro CLS
})

const ebGaramond = EB_Garamond({
  subsets:  ['latin', 'latin-ext'],
  weight:   ['400', '500'],
  style:    ['normal', 'italic'],
  variable: '--font-garamond',
  display:  'swap',
  preload:  false,
  fallback: ['Georgia', 'serif'],
})

const cinzel = Cinzel({
  subsets:  ['latin', 'latin-ext'],
  weight:   ['400', '500'],
  variable: '--font-cinzel',
  display:  'swap',
  preload:  false,
  fallback: ['Georgia', 'serif'],
})

const josefinSans = Josefin_Sans({
  subsets:  ['latin', 'latin-ext'],
  weight:   ['100', '200', '300', '400'],
  variable: '--font-josefin',
  display:  'swap',
  preload:  true, // Seule police LCP critique
  fallback: ['Helvetica Neue', 'system-ui', 'sans-serif'],
})

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTES
// ─────────────────────────────────────────────────────────────────────────────

const APP_URL       = (process.env.NEXT_PUBLIC_APP_URL ?? 'https://eclat.app').replace(/\/+$/, '')
const SITE_NAME     = 'Éclat'
const DEFAULT_TITLE = 'Éclat — Votre affiche événementielle en 3 minutes'
const DEFAULT_DESC  =
  'Créez une affiche professionnelle pour votre mariage, baptême ou anniversaire ' +
  'en quelques minutes. 4 formats HD livrés par email. ' +
  'Mobile Money · Orange Money · MTN · Visa.'

// ─────────────────────────────────────────────────────────────────────────────
// METADATA
// ─────────────────────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),

  title: {
    default:  DEFAULT_TITLE,
    template: `%s · ${SITE_NAME}`,
  },

  description: DEFAULT_DESC,

  keywords: [
    'affiche mariage', 'invitation mariage', 'faire-part numérique',
    'affiche baptême', 'affiche anniversaire',
    'graphiste événementiel IA', 'affiche africaine premium',
    'Orange Money', 'MTN Mobile Money', 'Wave',
    "Côte d'Ivoire", 'Sénégal', 'Cameroun', 'Maroc',
    'invitation digitale', 'affiche HD', '4 formats',
  ],

  authors:   [{ name: SITE_NAME, url: APP_URL }],
  creator:   SITE_NAME,
  publisher: SITE_NAME,
  referrer:  'origin-when-cross-origin', // Optimisation sécurité/tracking

  formatDetection: {
    telephone: false,
    date:      false,
    address:   false,
    email:     false,
  },

  robots: {
    index:  true,
    follow: true,
    googleBot: {
      index:               true,
      follow:              true,
      'max-image-preview': 'large',
      'max-snippet':       -1,
    },
  },

  openGraph: {
    type:        'website',
    locale:      'fr_FR',
    url:         APP_URL,
    siteName:    SITE_NAME,
    title:       DEFAULT_TITLE,
    description: DEFAULT_DESC,
    images: [
      {
        url:    `${APP_URL}/og-image.jpg`,
        width:  1200,
        height: 630,
        alt:    `${SITE_NAME} — Affiches événementielles premium`,
        type:   'image/jpeg',
      },
    ],
  },

  twitter: {
    card:        'summary_large_image',
    site:        '@eclat_app',
    creator:     '@eclat_app',
    title:       DEFAULT_TITLE,
    description: 'Mariage, baptême, anniversaire. Affiche professionnelle en quelques minutes.',
    // Enrichissement avec Alt text pour accessibilité Twitter
    images: [{
      url: `${APP_URL}/og-image.jpg`,
      alt: `${SITE_NAME} — Affiches événementielles premium`,
    }],
  },

  icons: {
    icon: [
      { url: '/favicon.ico',       sizes: 'any' },
      { url: '/icon.svg',          type:  'image/svg+xml' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-96x96.png', sizes: '96x96', type: 'image/png' },
    ],
    apple:    [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
    shortcut: '/favicon-32x32.png',
  },

  manifest: '/site.webmanifest',

  alternates: {
    canonical: APP_URL,
    languages: {
      'fr-FR':     APP_URL,
      'fr':        APP_URL,
      'x-default': APP_URL, // Indispensable pour le référencement international multi-régions
    },
  },

  appleWebApp: {
    capable:        true,
    statusBarStyle: 'black-translucent',
    title:          SITE_NAME,
  },

  category: 'lifestyle',
}

// ─────────────────────────────────────────────────────────────────────────────
// VIEWPORT
// ─────────────────────────────────────────────────────────────────────────────

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)',  color: '#0F0D0A' },
    { media: '(prefers-color-scheme: light)', color: '#FAF8F5' },
  ],
  colorScheme:  'dark light',
  width:        'device-width',
  initialScale: 1,
  // maximumScale intentionnellement omis : le bloquer à 1 viole WCAG 1.4.4
  // (les utilisateurs malvoyants doivent pouvoir zoomer jusqu'à 200%).
  viewportFit:  'cover',
}

// ─────────────────────────────────────────────────────────────────────────────
// DONNÉES STRUCTURÉES — Schema.org / JSON-LD
// ─────────────────────────────────────────────────────────────────────────────

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type':   'Organization',
      '@id':     `${APP_URL}/#organization`,
      name:      SITE_NAME,
      url:       APP_URL,
      logo: {
        '@type': 'ImageObject',
        url:     `${APP_URL}/icon.svg`,
        width:   512,
        height:  512,
      },
      sameAs: [],
    },
    {
      '@type':       'WebSite',
      '@id':         `${APP_URL}/#website`,
      url:           APP_URL,
      name:          SITE_NAME,
      description:   DEFAULT_DESC,
      publisher:     { '@id': `${APP_URL}/#organization` },
      inLanguage:    'fr-FR',
    },
    {
      '@type':       'Service',
      '@id':         `${APP_URL}/#service`,
      name:          `${SITE_NAME} — Création d'affiches événementielles`,
      provider:      { '@id': `${APP_URL}/#organization` },
      description:   DEFAULT_DESC,
      serviceType:   'Graphic Design',
      areaServed:    [
        { '@type': 'Country', name: "Côte d'Ivoire" },
        { '@type': 'Country', name: 'Sénégal' },
        { '@type': 'Country', name: 'Cameroun' },
        { '@type': 'Country', name: 'Maroc' },
        { '@type': 'Country', name: 'France' },
      ],
      offers: {
        '@type':        'AggregateOffer',
        priceCurrency:  'EUR',
        lowPrice:       '4.99',
        highPrice:      '7.99',
        offerCount:     2,
      },
    },
  ],
}

/**
 * Sérialise le JSON-LD de manière sûre pour injection dans un bloc <script>.
 */
function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data)
    .replace(/</g,  '\\u003c')
    .replace(/>/g,  '\\u003e')
    .replace(/&/g,  '\\u0026')
}

// ─────────────────────────────────────────────────────────────────────────────
// PRECONNECT — R2 Public CDN
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Valide que la variable d'env est une URL https avant de preconnecter.
 */
function resolveR2Origin(): string | null {
  const raw = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// LAYOUT
// ─────────────────────────────────────────────────────────────────────────────

// Typage strict React 19 pour les Server Components
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // Preconnect au CDN R2 si l'origine est valide — hissé dans <head> par React 19
  const r2Origin = resolveR2Origin()
  if (r2Origin) {
    preconnect(r2Origin, { crossOrigin: 'anonymous' })
    prefetchDNS(r2Origin)
  }

  return (
    <html
      lang="fr"
      dir="ltr"
      className={[
        bodoniModa.variable,
        ebGaramond.variable,
        cinzel.variable,
        josefinSans.variable,
      ].join(' ')}
      suppressHydrationWarning
    >
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      </head>

      {/* Le <body> est libéré de tout style inline ! 
          Le rendu visuel (couleurs, typo, overscroll) est piloté nativement 
          par le @layer base défini dans globals.css */}
      <body>
        <a href="#main-content" className="skip-link">
          Aller au contenu principal
        </a>

        <div id="app-root">
          <main id="main-content" tabIndex={-1} style={{ outline: 'none' }}>
            {children}
          </main>
        </div>

        <div id="portal-root" aria-live="polite" aria-atomic="false" />
      </body>
    </html>
  )
}