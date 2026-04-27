// app/preview/[sessionId]/page.tsx
'use client'

import { useEffect, useState, useCallback } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { PackTier, UserBrief } from '@/types'
import { PACK_PRICES }         from '@/lib/constants'

// ─── Types ────────────────────────────────────────────────────────────────────

interface LocalSession {
  sessionId: string
  brief:     UserBrief
  paidTier?: PackTier
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getDisplayName(brief: UserBrief): string {
  if (brief.eventType === 'mariage') return `${brief.prenom1} & ${brief.prenom2}`
  return brief.prenomEnfant
}

function getEventLabel(brief: UserBrief): string {
  if (brief.eventType === 'mariage')      return 'Mariage'
  if (brief.eventType === 'bapteme')      return 'Baptême'
  if (brief.eventType === 'anniversaire') return 'Anniversaire'
  return ''
}

const PACK_DESCRIPTIONS: Record<PackTier, { formats: string; detail: string }> = {
  essentiel: {
    formats: 'Affiche A4 · Story Instagram',
    detail:  '2 formats HD',
  },
  complet: {
    formats: 'Affiche A4 · Story · Invitation · WhatsApp',
    detail:  '4 formats HD — pack complet',
  },
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function PreviewPage() {
  const params       = useParams()
  const searchParams = useSearchParams()
  const sessionId    = params.sessionId as string
  const isPaid       = searchParams.get('paid') === 'true'

  // Session & brief
  const [initDone, setInitDone] = useState(false)
  const [session, setSession]   = useState<LocalSession | null>(null)

  // Formulaire
  const [email,        setEmail]        = useState('')
  const [name,         setName]         = useState('')
  const [tier,         setTier]         = useState<PackTier>('complet')
  const [isGenerating, setIsGenerating] = useState(false)
  const [error,        setError]        = useState<string | null>(null)
  
  // Image Loading State
  const [imgLoaded,    setImgLoaded]    = useState(false)
  const [imgError,     setImgError]     = useState(false)

  // Chargement de la session locale sécurisé
  useEffect(() => {
    const raw = localStorage.getItem(`eclat_session_${sessionId}`)
    if (raw) {
      try { 
        const parsed = JSON.parse(raw) as LocalSession
        setSession(parsed)
        // Restauration du tier sélectionné avant le paiement pour l'état de succès
        if (parsed.paidTier) setTier(parsed.paidTier)
      } catch {}
    }
    setInitDone(true)
  }, [sessionId])

  const brief       = session?.brief
  const displayName = brief ? getDisplayName(brief) : '...'
  const eventLabel  = brief ? getEventLabel(brief) : ''

  // ─── Paiement ───────────────────────────────────────────────────────────────

  const handlePay = useCallback(async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    
    const trimmedEmail = email.trim()
    if (!trimmedEmail) {
      setError('Votre email est requis pour recevoir le pack.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Adresse email invalide.')
      return
    }

    setIsGenerating(true)
    setError(null)

    // Sauvegarde du tier choisi avant la redirection vers CinetPay
    const stored = localStorage.getItem(`eclat_session_${sessionId}`)
    const parsed = stored ? JSON.parse(stored) : {}
    localStorage.setItem(`eclat_session_${sessionId}`, JSON.stringify({ 
      ...parsed, 
      paidTier: tier 
    }))

    try {
      const res = await fetch('/api/payment/initiate', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          tier,
          customerEmail: trimmedEmail,
          customerName:  name.trim() || trimmedEmail,
          description:   `Pack ${eventLabel} — ${displayName}`,
        }),
      })

      const data = await res.json()

      if (!res.ok) throw new Error(data.error ?? "Erreur lors de l'initiation du paiement.")

      window.location.href = data.paymentUrl

    } catch (err) {
      setError(err instanceof Error ? err.message : 'Une erreur est survenue.')
      setIsGenerating(false)
    }
  }, [email, name, tier, sessionId, eventLabel, displayName])

  // ─── État post-paiement (Success) ────────────────────────────────────────────

  if (isPaid) {
    return (
      <main className="preview-page preview-page--success">
        <div className="eclat-noise" aria-hidden="true" />
        <div className="success-inner animate-fade-up">
          <div className="success-mark" aria-hidden="true">✦</div>
          <h1 className="success-title">Votre pack est en route</h1>
          <p className="success-sub">
            Vous allez recevoir un email avec vos {tier === 'complet' ? '4' : '2'} formats
            dans quelques instants.<br />
            Vérifiez aussi vos spams si nécessaire.
          </p>
          <Link href="/create" className="btn-ghost" prefetch={true}>
            Créer une autre affiche
          </Link>
        </div>
        {/* L'attribut `href` permet à React 19 de hisser (hoist) le style dans le <head> 
            avec déduplication automatique. Sous React 18, il est silencieusement ignoré. */}
        <style href="page-preview">{CSS}</style>
      </main>
    )
  }

  // ─── État Erreur / Session Introuvable ───────────────────────────────────────

  if (initDone && !session) {
    return (
      <main className="preview-page preview-page--success">
        <div className="eclat-noise" aria-hidden="true" />
        <div className="success-inner animate-fade-up">
          <h1 className="success-title">Session expirée</h1>
          <p className="success-sub">
            Cette session de création n'est plus disponible sur cet appareil.<br />
            Veuillez recommencer la création de votre affiche.
          </p>
          <Link href="/create" className="btn-primary" prefetch={true}>
            Créer une affiche
            <span className="btn-arrow" aria-hidden="true">→</span>
          </Link>
        </div>
        <style href="page-preview">{CSS}</style>
      </main>
    )
  }

  // ─── Vue principale ──────────────────────────────────────────────────────────

  return (
    <main className="preview-page">
      <div className="eclat-noise" aria-hidden="true" />

      {/* Header */}
      <header className="preview-header">
        <Link href="/" className="logo" aria-label="Retour à l'accueil">Éclat</Link>
        {brief && (
          <p className="preview-header__title">
            {eventLabel} · {displayName}
          </p>
        )}
      </header>

      <div className="preview-grid">

        {/* Colonne gauche : aperçu */}
        <section className="poster-col" aria-label="Aperçu de votre affiche">
          <p className="eclat-eyebrow col-label">Aperçu</p>
          <div className="poster-wrap">
            <div className={`poster-skeleton ${imgError ? 'poster-skeleton--error' : ''}`} aria-hidden="true">
              <span className="poster-skeleton__text">
                {imgError ? 'Aperçu indisponible' : "Chargement de l'aperçu…"}
              </span>
            </div>
            
            <img
              src={`/api/preview/${sessionId}`}
              alt={`Aperçu de l'affiche pour le ${eventLabel} de ${displayName}`}
              className="poster-img"
              data-loaded={imgLoaded}
              onLoad={()  => setImgLoaded(true)}
              onError={() => setImgError(true)}
              fetchPriority="high"
            />

            {imgLoaded && (
              <div className="poster-watermark-badge" aria-label="Filigrane de protection">
                Aperçu · filigrane retiré après paiement
              </div>
            )}
          </div>
        </section>

        {/* Colonne droite : paiement */}
        <section className="payment-col" aria-label="Validation et paiement">
          <p className="eclat-eyebrow col-label">Votre pack</p>

          {brief && (
            <header className="brief-recap">
              <h1 className="brief-recap__name">{displayName}</h1>
              <p className="brief-recap__details">
                {brief.date} · {brief.lieu}
              </p>
            </header>
          )}

          <form className="payment-form" onSubmit={handlePay}>
            
            {/* Sélection du tier */}
            <fieldset className="tier-list">
              <legend className="sr-only">Choix du pack</legend>
              {(Object.entries(PACK_PRICES) as [PackTier, number][]).map(([t, price]) => {
                const desc = PACK_DESCRIPTIONS[t as PackTier]
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={tier === t}
                    className={`tier-card ${tier === t ? 'tier-card--active' : ''}`}
                    onClick={() => setTier(t as PackTier)}
                  >
                    <div className="tier-card__top">
                      <span className="tier-card__name">Pack {t}</span>
                      <span className="tier-card__price">{price.toFixed(2)} €</span>
                    </div>
                    <p className="tier-card__formats">{desc.formats}</p>
                    <p className="tier-card__detail">{desc.detail}</p>
                  </button>
                )
              })}
            </fieldset>

            {/* Email & nom */}
            <fieldset className="form-fields">
              <legend className="sr-only">Vos informations</legend>
              <div className="form-field">
                <label className="form-label" htmlFor="email">
                  Email <span className="req" aria-hidden="true">*</span>
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  className="form-input"
                  placeholder="votre@email.com"
                  value={email}
                  onChange={e => { setEmail(e.target.value); setError(null) }}
                  autoComplete="email"
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="name">Votre nom (optionnel)</label>
                <input
                  id="name"
                  type="text"
                  className="form-input"
                  placeholder="Prénom Nom"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  autoComplete="name"
                />
              </div>
            </fieldset>

            {error && (
              <div className="pay-error" role="alert" aria-live="assertive">
                {error}
              </div>
            )}

            {/* CTA */}
            <button
              type="submit"
              className="btn-pay"
              aria-disabled={isGenerating || !email.trim()}
              disabled={isGenerating || !email.trim()}
            >
              {isGenerating ? (
                <span className="loading-row">
                  <span className="eclat-spinner" aria-hidden="true" />
                  Redirection sécurisée…
                </span>
              ) : (
                <>
                  Payer {PACK_PRICES[tier].toFixed(2)} € et recevoir mon pack
                  <span className="btn-arrow" aria-hidden="true">→</span>
                </>
              )}
            </button>

            <p className="pay-note">
              Paiement sécurisé · Orange Money · MTN · Moov · Visa · Mastercard
            </p>
          </form>
        </section>

      </div>

      <style href="page-preview">{CSS}</style>
    </main>
  )
}

const CSS = `
  .preview-page {
    min-height: 100vh;
    display: flex; flex-direction: column;
    position: relative; 
  }

  /* Header */
  .preview-header {
    position: relative; z-index: 10;
    display: flex; align-items: center; justify-content: space-between;
    padding: var(--eclat-space-6) var(--eclat-space-12);
    border-bottom: 1px solid var(--eclat-gold-dim);
  }
  .logo {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-lg); font-weight: 400;
    letter-spacing: 0.15em; text-transform: uppercase;
    color: var(--eclat-gold); text-decoration: none;
  }
  .preview-header__title {
    font-size: var(--eclat-text-xs); letter-spacing: 0.15em;
    text-transform: uppercase; color: var(--eclat-cream-muted);
  }

  /* Grid */
  .preview-grid {
    position: relative; z-index: 1;
    display: grid; grid-template-columns: 1fr 420px;
    gap: 0; flex: 1;
    min-height: calc(100vh - var(--eclat-header-height));
  }

  /* Poster column */
  .poster-col {
    padding: var(--eclat-space-12);
    border-right: 1px solid var(--eclat-gold-dim);
    display: flex; flex-direction: column;
    background: rgba(201,169,110,0.02);
  }

  .col-label {
    margin-bottom: var(--eclat-space-6);
  }

  /* Stacking CSS Grid pour éviter le Layout Shift */
  .poster-wrap {
    display: grid;
    max-width: 420px; margin: 0 auto;
    width: 100%;
  }

  .poster-skeleton, .poster-img, .poster-watermark-badge {
    grid-area: 1 / 1;
  }

  .poster-skeleton {
    width: 100%; aspect-ratio: 2480 / 3508;
    background: var(--eclat-ink-mid);
    border: 1px solid var(--eclat-gold-dim); border-radius: var(--eclat-radius-md);
    display: flex; align-items: center; justify-content: center;
  }
  .poster-skeleton--error { border-color: var(--eclat-error-border); }
  .poster-skeleton__text {
    font-size: var(--eclat-text-sm); letter-spacing: 0.1em;
    text-transform: uppercase; color: var(--eclat-cream-muted);
  }

  .poster-img {
    width: 100%; height: auto;
    display: block; border-radius: var(--eclat-radius-md);
    box-shadow: var(--eclat-shadow-lg);
    opacity: 0;
    transition: opacity var(--eclat-duration-reveal) var(--eclat-ease);
  }
  .poster-img[data-loaded="true"] {
    opacity: 1;
  }

  .poster-watermark-badge {
    align-self: end;
    justify-self: center;
    margin-bottom: var(--eclat-space-4);
    background: rgba(15, 13, 10, 0.65);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    border: 1px solid rgba(255, 255, 255, 0.05);
    color: var(--eclat-cream-muted);
    font-size: var(--eclat-text-xs); letter-spacing: 0.12em;
    text-transform: uppercase;
    padding: 8px var(--eclat-space-4); border-radius: var(--eclat-radius-pill);
    white-space: nowrap;
    box-shadow: var(--eclat-shadow-sm);
  }

  /* Payment column */
  .payment-col {
    padding: var(--eclat-space-12) var(--eclat-space-10);
    display: flex; flex-direction: column; gap: var(--eclat-space-8);
    overflow-y: auto;
  }

  .brief-recap {
    display: flex; flex-direction: column; gap: var(--eclat-space-1);
    padding-bottom: var(--eclat-space-6);
    border-bottom: 1px solid var(--eclat-gold-dim);
  }
  .brief-recap__name {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-2xl); font-weight: 300;
    color: var(--eclat-cream);
  }
  .brief-recap__details {
    font-size: var(--eclat-text-sm); letter-spacing: 0.08em;
    color: var(--eclat-cream-muted);
  }

  /* Sémantique CSS : reset des fieldsets natifs */
  fieldset { border: none; padding: 0; margin: 0; min-width: 0; }
  legend { padding: 0; display: table; }

  .payment-form {
    display: flex; flex-direction: column; gap: var(--eclat-space-8);
  }

  /* Tier cards */
  .tier-list { display: flex; flex-direction: column; gap: 10px; }

  .tier-card {
    text-align: left; padding: 18px 20px;
    border: 1px solid var(--eclat-gold-dim); border-radius: var(--eclat-radius-md);
    background: transparent; color: var(--eclat-cream);
    cursor: pointer; transition: all var(--eclat-duration-fast) var(--eclat-ease);
    display: flex; flex-direction: column; gap: 6px;
  }
  .tier-card:hover, .tier-card:focus-visible { 
    border-color: rgba(201,169,110,0.45); background: var(--eclat-cream-ghost); outline: none; 
  }
  .tier-card--active { border-color: var(--eclat-gold); background: var(--eclat-gold-glow); }

  .tier-card__top {
    display: flex; justify-content: space-between; align-items: baseline;
  }
  .tier-card__name {
    font-size: var(--eclat-text-sm); font-weight: 400;
    letter-spacing: 0.06em; text-transform: capitalize;
  }
  .tier-card__price {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-xl); font-weight: 300;
    color: var(--eclat-gold);
  }
  .tier-card__formats {
    font-size: var(--eclat-text-sm); color: var(--eclat-cream-muted);
    letter-spacing: 0.04em;
  }
  .tier-card__detail {
    font-size: var(--eclat-text-xs); letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--eclat-cream-dim);
  }

  /* Form */
  .form-fields { display: flex; flex-direction: column; gap: var(--eclat-space-5); }

  .form-field { display: flex; flex-direction: column; gap: 8px; }
  .form-label {
    font-size: var(--eclat-text-xs); letter-spacing: 0.2em;
    text-transform: uppercase; color: var(--eclat-gold); cursor: pointer;
  }
  .req { color: rgba(201,169,110,0.5); }

  .form-input {
    background: transparent;
    border: 0; border-bottom: 1px solid var(--eclat-gold-dim);
    color: var(--eclat-cream);
    font-family: var(--eclat-font-body); font-size: var(--eclat-text-lg); font-weight: 300;
    padding: 10px 0; outline: none; width: 100%;
    transition: border-color var(--eclat-duration-fast);
  }
  .form-input::placeholder { color: var(--eclat-cream-dim); }
  .form-input:focus { border-bottom-color: var(--eclat-gold); }

  /* Error */
  .pay-error {
    font-size: var(--eclat-text-sm); color: var(--eclat-error);
    padding: 10px 14px;
    border: 1px solid var(--eclat-error-border); border-radius: var(--eclat-radius-md);
    background: var(--eclat-error-bg);
  }

  /* Bouton Primaire unifié */
  .btn-primary {
    display: inline-flex; align-items: center; gap: var(--eclat-space-3);
    background-color: var(--eclat-gold); color: var(--eclat-ink);
    border: none;
    border-radius: var(--eclat-radius-pill);
    font-family: var(--eclat-font-body); font-size: var(--eclat-text-xs);
    font-weight: 400; letter-spacing: var(--eclat-tracking-wider);
    text-transform: uppercase;
    padding: var(--eclat-space-4) var(--eclat-space-10);
    transition: transform var(--eclat-duration-base) var(--eclat-ease-spring),
                box-shadow var(--eclat-duration-base) var(--eclat-ease);
    text-decoration: none;
    cursor: pointer;
    width: fit-content;
  }
  .btn-primary:hover, .btn-primary:focus-visible {
    transform: translateY(-2px);
    box-shadow: var(--eclat-shadow-gold);
    outline: none;
  }
  .btn-primary .btn-arrow { transition: transform var(--eclat-duration-fast); }
  .btn-primary:hover .btn-arrow, .btn-primary:focus-visible .btn-arrow { transform: translateX(4px); }

  /* Pay button */
  .btn-pay {
    display: flex; align-items: center; justify-content: center; gap: 12px;
    width: 100%; padding: 16px 24px; border-radius: var(--eclat-radius-pill);
    background: var(--eclat-gold); color: var(--eclat-ink);
    font-family: var(--eclat-font-body); font-size: var(--eclat-text-xs);
    font-weight: 400; letter-spacing: 0.18em; text-transform: uppercase;
    border: 0; cursor: pointer;
    transition: transform var(--eclat-duration-fast), box-shadow var(--eclat-duration-base), opacity var(--eclat-duration-fast);
  }
  .btn-pay:hover:not([aria-disabled="true"]), .btn-pay:focus-visible:not([aria-disabled="true"]) {
    transform: translateY(-2px);
    box-shadow: var(--eclat-shadow-gold);
    outline: none;
  }
  .btn-pay[aria-disabled="true"] { opacity: 0.5; cursor: not-allowed; pointer-events: none; }
  
  .btn-arrow { font-size: var(--eclat-text-md); transition: transform var(--eclat-duration-fast); }
  .btn-pay:hover:not([aria-disabled="true"]) .btn-arrow { transform: translateX(4px); }

  .loading-row { display: flex; align-items: center; gap: 10px; }

  .pay-note {
    font-size: var(--eclat-text-xs); letter-spacing: 0.06em;
    color: var(--eclat-cream-dim); text-align: center;
  }

  /* ─── Success / Empty State ─── */
  .preview-page--success {
    align-items: center; justify-content: center;
    min-height: 100vh;
  }
  .success-inner {
    position: relative; z-index: 1;
    max-width: 480px; text-align: center;
    padding: var(--eclat-space-12) var(--eclat-space-6);
    display: flex; flex-direction: column; align-items: center;
  }
  .success-mark {
    font-size: 48px; color: var(--eclat-gold);
    margin-bottom: var(--eclat-space-8); display: block;
    animation: eclat-pulse-gold 2s ease-in-out infinite;
    will-change: opacity;
  }
  .success-title {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-3xl); font-weight: 300;
    color: var(--eclat-cream); margin-bottom: var(--eclat-space-5);
  }
  .success-sub {
    font-size: var(--eclat-text-base); line-height: 1.8;
    color: var(--eclat-cream-muted); margin-bottom: var(--eclat-space-10);
  }
  .btn-ghost {
    display: inline-flex; align-items: center;
    font-family: var(--eclat-font-body); font-size: var(--eclat-text-xs);
    letter-spacing: 0.2em; text-transform: uppercase;
    color: var(--eclat-cream-muted); text-decoration: none;
    border: 1px solid var(--eclat-gold-dim); background: transparent;
    padding: 12px 28px; border-radius: var(--eclat-radius-pill);
    transition: color var(--eclat-duration-fast), border-color var(--eclat-duration-fast);
  }
  .btn-ghost:hover, .btn-ghost:focus-visible { 
    color: var(--eclat-cream); border-color: rgba(201,169,110,0.5); outline: none;
  }

  .animate-fade-up {
    opacity: 0;
    animation: eclat-fade-up var(--eclat-duration-reveal) var(--eclat-ease-out) forwards;
  }

  /* Responsive */
  @media (max-width: 860px) {
    .preview-grid { grid-template-columns: 1fr; min-height: auto; }
    .poster-col  { padding: var(--eclat-space-8) var(--eclat-space-6); border-right: 0; border-bottom: 1px solid var(--eclat-gold-dim); }
    .payment-col { padding: var(--eclat-space-8) var(--eclat-space-6); }
    .preview-header { padding: 20px 24px; }
    .preview-header__title { display: none; }
  }

  @media (prefers-reduced-motion: reduce) {
    .success-mark { animation: none; }
    .animate-fade-up { animation: none; opacity: 1; }
    .poster-img { transition: none; }
  }
`