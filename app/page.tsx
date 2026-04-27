// app/page.tsx
import Link from 'next/link'

export default function LandingPage() {
  return (
    <main className="eclat-landing">
      {/* Texture de fond */}
      <div className="eclat-noise" aria-hidden="true" />

      {/* Header */}
      <header className="header" role="banner">
        <span className="logo" aria-label="Éclat Accueil">Éclat</span>
        <nav className="nav" aria-label="Navigation principale">
          <a href="#comment">Comment ça marche</a>
          <a href="#formats">Formats</a>
          <Link href="/create" className="nav-cta" prefetch={true}>
            Créer une affiche
          </Link>
        </nav>
      </header>

      {/* Hero Section */}
      <section className="hero" aria-label="Introduction">
        <div className="hero-inner">
          <p className="eclat-eyebrow animate-fade-up delay-1">
            Graphiste personnel · Disponible maintenant
          </p>

          {/* LCP CRITIQUE : Pas de délai d'animation ici. 
            Lighthouse doit enregistrer ce texte comme peint immédiatement. 
          */}
          <h1 className="headline animate-fade-up delay-0">
            Votre affiche<br />
            <em>parfaite</em><br />
            en 3 minutes
          </h1>

          <p className="subline animate-fade-up delay-2">
            Mariage, baptême, anniversaire — une identité visuelle complète
            générée par l'IA, livrée en 4 formats HD.
          </p>

          <div className="hero-actions animate-fade-up delay-3">
            <Link href="/create" className="btn-primary" prefetch={true}>
              Créer mon affiche
              {/* Accessibilité : description explicite de l'action */}
              <span className="sr-only"> (commencer la création)</span>
              <span className="btn-arrow" aria-hidden="true">→</span>
            </Link>
            <p className="hero-note">Aperçu gratuit · Pack complet à partir de 4,99 €</p>
          </div>
        </div>

        {/* Décoration Hero */}
        <div className="hero-deco animate-fade-in delay-4" aria-hidden="true">
          <div className="deco-ring deco-ring--1" />
          <div className="deco-ring deco-ring--2" />
          <div className="deco-pill">
            <span>Mariage</span>
            <span>Baptême</span>
            <span>Anniversaire</span>
          </div>
        </div>
      </section>

      {/* Section : Comment ça marche */}
      <section className="section content-visibility-auto" id="comment" aria-labelledby="comment-title">
        <p className="eclat-eyebrow section-label">Processus</p>
        <h2 id="comment-title" className="section-title">Simple comme bonjour</h2>
        
        <ol className="steps">
          {STEPS.map((step, i) => (
            <li key={step.title} className="step">
              <article>
                <span className="step-num" aria-hidden="true">0{i + 1}</span>
                <h3 className="step-title">{step.title}</h3>
                <p className="step-desc">{step.desc}</p>
              </article>
            </li>
          ))}
        </ol>
      </section>

      {/* Section : Formats */}
      <section className="section content-visibility-auto" id="formats" aria-labelledby="formats-title">
        <p className="eclat-eyebrow section-label">Ce que vous recevez</p>
        <h2 id="formats-title" className="section-title">4 formats, une seule session</h2>
        
        <ul className="formats">
          {FORMATS.map(f => (
            <li key={f.label} className="format-card" tabIndex={0}>
              <article>
                <div className="format-dims">{f.dims}</div>
                <h3 className="format-label">{f.label}</h3>
                <p className="format-use">{f.use}</p>
              </article>
            </li>
          ))}
        </ul>
      </section>

      {/* CTA final */}
      <section className="section section--cta content-visibility-auto" aria-labelledby="cta-title">
        <h2 id="cta-title" className="cta-title">Prêt à créer quelque chose de beau ?</h2>
        <Link href="/create" className="btn-primary btn-primary--large" prefetch={true}>
          Commencer maintenant
          <span className="sr-only"> (accéder au formulaire)</span>
          <span className="btn-arrow" aria-hidden="true">→</span>
        </Link>
      </section>

      {/* Footer */}
      <footer className="footer content-visibility-auto" role="contentinfo">
        <span className="logo logo--sm" aria-hidden="true">Éclat</span>
        <p>Paiement sécurisé · Orange Money · MTN · Visa · Mastercard</p>
      </footer>

      {/* Styles Inlines Hissés par React 19 */}
      <style href="page-landing">{CSS}</style>
    </main>
  )
}

const STEPS = [
  {
    title: 'Choisissez votre événement',
    desc:  'Mariage, baptême ou anniversaire. Sélectionnez l\'ambiance qui vous ressemble.',
  },
  {
    title: 'Renseignez vos informations',
    desc:  'Prénoms, date, lieu, couleur préférée. Six questions, deux minutes.',
  },
  {
    title: 'L\'IA compose votre affiche',
    desc:  'Claude et FLUX génèrent une affiche professionnelle unique en 30 secondes.',
  },
  {
    title: 'Téléchargez votre pack HD',
    desc:  'Après paiement, quatre formats haute résolution vous sont envoyés par email.',
  },
]

const FORMATS = [
  { label: 'Affiche A4',         dims: '2480 × 3508 px', use: 'Impression · Partage' },
  { label: 'Story Instagram',    dims: '1080 × 1920 px', use: 'Réseaux sociaux' },
  { label: 'Invitation digitale',dims: '1920 × 1080 px', use: 'Email · WhatsApp' },
  { label: 'Header WhatsApp',    dims: '1600 × 400 px',  use: 'Groupe de l\'événement' },
]

const CSS = `
  /* ─── Base & Navigation Fluide ─── */
  html {
    scroll-behavior: smooth; /* Navigation intra-page fluide sans JS */
  }

  .eclat-landing {
    position: relative;
    overflow-x: clip; 
  }

  /* ─── Optimisation GPU et Rendu Différé ─── */
  .content-visibility-auto {
    content-visibility: auto;
    contain-intrinsic-size: 500px; 
  }

  /* ─── Animations (Core Web Vitals Safe) ─── */
  .animate-fade-up {
    opacity: 0;
    animation: eclat-fade-up var(--eclat-duration-reveal) var(--eclat-ease-out) forwards;
  }
  .animate-fade-in {
    opacity: 0;
    animation: eclat-fade-in 1s var(--eclat-ease-out) forwards;
  }
  
  /* LCP = delay-0. Les autres éléments s'enchaînent après. */
  .delay-0 { animation-delay: 0ms; }
  .delay-1 { animation-delay: 100ms; }
  .delay-2 { animation-delay: 200ms; }
  .delay-3 { animation-delay: 350ms; }
  .delay-4 { animation-delay: 500ms; }

  /* ─── Header ─── */
  .header {
    position: relative; 
    z-index: 10;
    display: flex; 
    align-items: center; 
    justify-content: space-between;
    padding: var(--eclat-space-6) var(--eclat-space-12);
    border-bottom: 1px solid var(--eclat-gold-dim);
  }

  .logo {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-xl); 
    font-weight: 400;
    letter-spacing: 0.15em;
    color: var(--eclat-gold);
    text-transform: uppercase;
  }
  .logo--sm { font-size: var(--eclat-text-md); }

  .nav {
    display: flex; 
    align-items: center; 
    gap: var(--eclat-space-8);
    font-size: var(--eclat-text-sm); 
    letter-spacing: 0.18em; 
    text-transform: uppercase;
  }
  .nav a { 
    color: var(--eclat-cream-muted); 
    transition: color var(--eclat-duration-fast); 
  }
  .nav a:hover,
  .nav a:focus-visible { 
    color: var(--eclat-cream); 
    outline: none; /* Remplacé par le changement de couleur */
  }

  .nav-cta {
    color: var(--eclat-gold) !important;
    border: 1px solid var(--eclat-gold-dim);
    padding: var(--eclat-space-2) var(--eclat-space-6); 
    border-radius: var(--eclat-radius-pill);
    transition: background var(--eclat-duration-fast), color var(--eclat-duration-fast), box-shadow var(--eclat-duration-fast) !important;
  }
  .nav-cta:hover,
  .nav-cta:focus-visible { 
    background: var(--eclat-gold); 
    color: var(--eclat-ink) !important; 
    outline: none;
    box-shadow: 0 0 0 4px var(--eclat-gold-glow);
  }

  /* ─── Hero ─── */
  .hero {
    position: relative; 
    z-index: 1;
    min-height: 88vh;
    display: grid; 
    grid-template-columns: 1fr 1fr;
    align-items: center;
    padding: var(--eclat-space-20) var(--eclat-space-12);
    gap: var(--eclat-space-12);
    contain: paint;
  }

  .hero-inner { max-width: 560px; }

  .headline {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-hero);
    font-weight: 300; 
    line-height: 1.0;
    color: var(--eclat-cream); 
    margin-bottom: var(--eclat-space-6);
  }
  .headline em { font-style: italic; color: var(--eclat-gold); }

  .subline {
    font-size: var(--eclat-text-md); 
    line-height: 1.8;
    color: var(--eclat-cream-muted); 
    max-width: 440px;
    margin-bottom: var(--eclat-space-12);
  }

  .hero-actions { 
    display: flex; 
    flex-direction: column; 
    gap: var(--eclat-space-4); 
  }

  .hero-note {
    font-size: var(--eclat-text-sm); 
    letter-spacing: 0.1em;
    color: var(--eclat-cream-dim);
  }

  /* Bouton Primaire */
  .btn-primary {
    display: inline-flex; 
    align-items: center; 
    gap: var(--eclat-space-3);
    background: var(--eclat-gold); 
    color: var(--eclat-ink);
    padding: var(--eclat-space-4) var(--eclat-space-8); 
    border-radius: var(--eclat-radius-pill);
    font-family: var(--eclat-font-body);
    font-size: var(--eclat-text-sm); 
    font-weight: 400;
    letter-spacing: 0.2em; 
    text-transform: uppercase;
    transition: transform var(--eclat-duration-fast), box-shadow var(--eclat-duration-base);
    width: fit-content;
  }
  .btn-primary:hover,
  .btn-primary:focus-visible {
    transform: translateY(-2px);
    box-shadow: var(--eclat-shadow-gold);
    outline: none;
  }
  .btn-primary--large { 
    padding: var(--eclat-space-5) var(--eclat-space-12); 
    font-size: var(--eclat-text-sm); 
  }

  .btn-arrow {
    font-size: var(--eclat-text-md);
    transition: transform var(--eclat-duration-fast);
  }
  .btn-primary:hover .btn-arrow,
  .btn-primary:focus-visible .btn-arrow { 
    transform: translateX(4px); 
  }

  /* Hero decoration - GPU HACKS */
  .hero-deco {
    position: relative;
    display: flex; 
    align-items: center; 
    justify-content: center;
    height: 500px;
  }

  .deco-ring {
    position: absolute; 
    border-radius: 50%;
    border: 1px solid var(--eclat-gold-dim);
    animation: eclat-spin 40s linear infinite;
    
    /* Hack Safari : Empêche le scintillement (flickering) lors des rotations lentes.
      Force le navigateur à isoler la couche sur le processeur graphique.
    */
    will-change: transform;
    transform: translate3d(0, 0, 0);
    backface-visibility: hidden;
  }
  .deco-ring--1 { width: 400px; height: 400px; animation-duration: 40s; }
  .deco-ring--2 {
    width: 280px; height: 280px;
    border-style: dashed;
    animation-direction: reverse;
    animation-duration: 30s;
  }

  .deco-pill {
    display: flex; 
    flex-direction: column; 
    gap: var(--eclat-space-3);
    align-items: center;
  }
  .deco-pill span {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-sm); 
    font-weight: 300;
    font-style: italic;
    letter-spacing: 0.12em;
    color: var(--eclat-gold);
    padding: var(--eclat-space-2) var(--eclat-space-6);
    border: 1px solid var(--eclat-gold-dim);
    border-radius: var(--eclat-radius-pill);
    background: var(--eclat-ink-mid);
    box-shadow: var(--eclat-shadow-sm);
  }

  /* ─── Sections ─── */
  .section {
    position: relative; 
    z-index: 1;
    padding: 100px var(--eclat-space-12);
    border-top: 1px solid var(--eclat-gold-dim);
  }

  .section-title {
    font-family: var(--eclat-font-display);
    font-size: clamp(36px, 4vw, 56px);
    font-weight: 300; 
    line-height: 1.1;
    color: var(--eclat-cream); 
    margin-bottom: var(--eclat-space-16);
  }

  /* Steps */
  .steps {
    display: grid; 
    grid-template-columns: repeat(4, 1fr);
    gap: var(--eclat-space-12);
    list-style: none;
  }

  .step-num {
    display: block;
    font-family: var(--eclat-font-display);
    font-size: 48px; 
    font-weight: 300;
    color: var(--eclat-gold-dim);
    margin-bottom: var(--eclat-space-5);
    line-height: 1;
  }
  .step-title {
    font-size: var(--eclat-text-md); 
    font-weight: 400;
    letter-spacing: 0.05em;
    color: var(--eclat-cream); 
    margin-bottom: var(--eclat-space-3);
  }
  .step-desc {
    font-size: var(--eclat-text-sm); 
    line-height: 1.7;
    color: var(--eclat-cream-muted);
  }

  /* Formats */
  .formats {
    display: grid; 
    grid-template-columns: repeat(4, 1fr);
    gap: 2px;
    list-style: none;
  }

  .format-card {
    padding: var(--eclat-space-8) var(--eclat-space-6);
    background: var(--eclat-cream-ghost);
    border: 1px solid var(--eclat-gold-dim);
    border-radius: var(--eclat-radius-md);
    transition: background var(--eclat-duration-base), box-shadow var(--eclat-duration-fast);
  }
  .format-card:hover { 
    background: var(--eclat-gold-glow); 
  }
  .format-card:focus-visible {
    outline: none;
    box-shadow: 0 0 0 2px var(--eclat-gold);
    background: var(--eclat-gold-glow);
  }

  .format-dims {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-xl); 
    font-weight: 300; 
    font-style: italic;
    color: var(--eclat-gold); 
    margin-bottom: var(--eclat-space-4);
    line-height: 1.2;
  }
  .format-label {
    font-size: var(--eclat-text-sm); 
    font-weight: 400;
    color: var(--eclat-cream); 
    margin-bottom: var(--eclat-space-2);
    letter-spacing: 0.05em;
  }
  .format-use {
    font-size: var(--eclat-text-xs); 
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--eclat-cream-dim);
  }

  /* ─── CTA final ─── */
  .section--cta {
    text-align: center;
    padding: 120px var(--eclat-space-12);
    background: radial-gradient(ellipse at center, var(--eclat-gold-glow) 0%, transparent 70%);
  }
  .cta-title {
    font-family: var(--eclat-font-display);
    font-size: clamp(36px, 4vw, 60px);
    font-weight: 300; 
    font-style: italic;
    color: var(--eclat-cream); 
    margin-bottom: var(--eclat-space-12);
  }

  /* ─── Footer ─── */
  .footer {
    position: relative; 
    z-index: 1;
    display: flex; 
    align-items: center; 
    justify-content: space-between;
    padding: var(--eclat-space-6) var(--eclat-space-12);
    border-top: 1px solid var(--eclat-gold-dim);
  }
  .footer p {
    font-size: var(--eclat-text-sm); 
    letter-spacing: 0.1em;
    color: var(--eclat-cream-dim);
  }

  /* ─── Responsive ─── */
  @media (max-width: 900px) {
    .header { padding: var(--eclat-space-5) var(--eclat-space-6); }
    .nav a:not(.nav-cta) { display: none; }
    .hero { grid-template-columns: 1fr; padding: 60px var(--eclat-space-6); min-height: auto; }
    .hero-deco { display: none; }
    .steps { grid-template-columns: 1fr 1fr; }
    .formats { grid-template-columns: 1fr 1fr; }
    .section { padding: 72px var(--eclat-space-6); }
    .footer { flex-direction: column; gap: var(--eclat-space-3); text-align: center; padding: var(--eclat-space-6); }
  }

  @media (max-width: 520px) {
    .steps { grid-template-columns: 1fr; }
    .formats { grid-template-columns: 1fr; }
  }

  /* ─── Accessibilité (Reduced Motion) ─── */
  @media (prefers-reduced-motion: reduce) {
    html { scroll-behavior: auto; }
    .deco-ring { animation: none; }
    .animate-fade-up, .animate-fade-in { animation: none; opacity: 1; }
  }
`