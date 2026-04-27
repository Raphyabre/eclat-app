// app/create/page.tsx
'use client'

import { useState, useRef, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  UserBrief,
  EventType,
  StyleMood,
  MariageBrief,
  BaptemeBrief,
  AnniversaireBrief,
} from '@/types'

// ─── Types internes ───────────────────────────────────────────────────────────

type StepId = 'event' | 'style' | 'identity' | 'datetime' | 'message'

interface StepMeta {
  id:    StepId
  label: string
}

// ─── Constantes ───────────────────────────────────────────────────────────────

const STEPS: StepMeta[] = [
  { id: 'event',    label: 'Événement' },
  { id: 'style',    label: 'Ambiance'  },
  { id: 'identity', label: 'Identité'  },
  { id: 'datetime', label: 'Date & lieu' },
  { id: 'message',  label: 'Message'   },
]

const EVENT_OPTIONS: Array<{ value: EventType; label: string; sub: string }> = [
  { value: 'mariage',      label: 'Mariage',      sub: 'Faire-part, annonce, invitation'    },
  { value: 'bapteme',      label: 'Baptême',       sub: 'Annonce de naissance ou cérémonie' },
  { value: 'anniversaire', label: 'Anniversaire',  sub: "Célébration, fête d'anniversaire"  },
]

const STYLE_OPTIONS: Array<{
  value:   StyleMood
  label:   string
  palette: string[]
  sub:     string
}> = [
  { value: 'chic_parisien',       label: 'Chic parisien',      palette: ['#F5EDD9','#C9A96E','#2C1810'], sub: 'Élégance intemporelle, tons crème et or'      },
  { value: 'boheme_naturel',      label: 'Bohème naturel',     palette: ['#E8D5C4','#C17A5A','#4A6741'], sub: 'Terracotta, végétal, lumière dorée'            },
  { value: 'moderne_minimaliste', label: 'Moderne minimaliste', palette: ['#F2F0EB','#1A1A1A','#E63946'], sub: 'Épuré, contrasté, typographie forte'          },
  { value: 'colore_festif',       label: 'Coloré festif',       palette: ['#FFD166','#EF476F','#06D6A0'], sub: 'Vibrant, joyeux, plein de vie'               },
  { value: 'classique_elegant',   label: 'Classique élégant',   palette: ['#F5F0E8','#C9A96E','#7B2D42'], sub: 'Bordeaux, or, crème — intemporel'             },
  { value: 'genie_libre',         label: 'Génie libre ✦',       palette: ['#E8E0FF','#9B72CF','#2D1B69'], sub: "L'IA choisit librement l'ambiance idéale" },
]

// ─── Utilitaires ──────────────────────────────────────────────────────────────

function buildBrief(
  eventType:  EventType,
  style:      StyleMood,
  nom1:       string,
  nom2:       string,
  prenomEnfant: string,
  age:        string,
  date:       string,
  lieu:       string,
  message:    string,
  couleurPreferee: string,
): UserBrief | null {
  const base = {
    style,
    date:            date.trim(),
    lieu:            lieu.trim(),
    message:         message.trim() || undefined,
    couleurPreferee: couleurPreferee.trim() || undefined,
  }

  if (eventType === 'mariage') {
    return { ...base, eventType: 'mariage', prenom1: nom1.trim(), prenom2: nom2.trim() } satisfies MariageBrief
  }

  if (eventType === 'bapteme') {
    return { ...base, eventType: 'bapteme', prenomEnfant: prenomEnfant.trim() } satisfies BaptemeBrief
  }

  if (eventType === 'anniversaire') {
    const parsedAge = age.trim() ? parseInt(age, 10) : undefined
    return {
      ...base,
      eventType:    'anniversaire',
      prenomEnfant: prenomEnfant.trim(),
      age:          Number.isFinite(parsedAge) && parsedAge! > 0 ? parsedAge : undefined,
    } satisfies AnniversaireBrief
  }

  return null
}

// ─── Composants atomiques ─────────────────────────────────────────────────────

function ProgressBar({ current, total }: { current: number; total: number }) {
  return (
    <div className="prog-track" role="progressbar" aria-valuenow={current} aria-valuemin={1} aria-valuemax={total} aria-label="Progression de la création">
      <div className="prog-fill" style={{ width: `${(current / total) * 100}%` }} />
    </div>
  )
}

function StepCounter({ current, total, label }: { current: number; total: number; label: string }) {
  return (
    <div className="step-counter" aria-live="polite" aria-atomic="true">
      <span className="step-counter__num" aria-hidden="true">{String(current).padStart(2, '0')} / {String(total).padStart(2, '0')}</span>
      <span className="sr-only">Étape {current} sur {total} : </span>
      <span className="step-counter__label">{label}</span>
    </div>
  )
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id} className="field__label">{label}</label>
      {children}
    </div>
  )
}

// ─── Page principale ──────────────────────────────────────────────────────────

export default function CreatePage() {
  const router  = useRouter()
  const [isPendingRoute, startTransition] = useTransition()

  // Navigation & Focus Management
  const [stepIdx, setStepIdx] = useState(0)
  const step                  = STEPS[stepIdx]
  const stepHeaderRef         = useRef<HTMLElement | null>(null)

  // Champs du brief
  const [eventType,       setEventType]       = useState<EventType | ''>('')
  const [style,           setStyle]           = useState<StyleMood | ''>('')
  const [nom1,            setNom1]            = useState('')
  const [nom2,            setNom2]            = useState('')
  const [prenomEnfant,    setPrenomEnfant]    = useState('')
  const [age,             setAge]             = useState('')
  const [date,            setDate]            = useState('')
  const [lieu,            setLieu]            = useState('')
  const [message,         setMessage]         = useState('')
  const [couleurPreferee, setCouleurPreferee] = useState('')

  // UI
  const [isGenerating, setIsGenerating] = useState(false)
  const [error,        setError]        = useState<string | null>(null)
  const [visible,      setVisible]      = useState(true)

  const isBusy = isGenerating || isPendingRoute

  // FIX 2: Simplification d'animateTransition pour exécuter une action arbitraire (setStepIdx avec prev)
  function animateTransition(action: () => void) {
    setVisible(false)
    setTimeout(() => {
      action()
      setVisible(true)
      // Focus management: On donne le temps au DOM de se mettre à jour
      setTimeout(() => {
        stepHeaderRef.current?.focus()
      }, 50)
    }, 200)
  }

  function goNext() {
    if (!canProceed()) return
    setError(null)
    animateTransition(() => setStepIdx(prev => Math.min(prev + 1, STEPS.length - 1)))
  }

  function goBack() {
    setError(null)
    animateTransition(() => setStepIdx(prev => Math.max(prev - 1, 0)))
  }

  function canProceed(): boolean {
    switch (step.id) {
      case 'event':    return eventType !== ''
      case 'style':    return style !== ''
      case 'identity':
        if (eventType === 'mariage') return nom1.trim() !== '' && nom2.trim() !== ''
        return prenomEnfant.trim() !== ''
      case 'datetime': return date.trim() !== '' && lieu.trim() !== ''
      case 'message':  return true
      default:         return false
    }
  }

  async function handleSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (!eventType || !style || isBusy || !canProceed()) return
    
    setIsGenerating(true)
    setError(null)

    const brief = buildBrief(
      eventType as EventType,
      style as StyleMood,
      nom1, nom2, prenomEnfant, age,
      date, lieu, message, couleurPreferee
    )

    if (!brief) {
      setError('Données invalides. Veuillez recommencer.')
      setIsGenerating(false)
      return
    }

    try {
      const res  = await fetch('/api/generate', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(brief),
      })

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error ?? 'Une erreur est survenue.')
      }

      // Nettoyage préventif des sessions expirées dans le LocalStorage
      Object.keys(localStorage).forEach(key => {
        if (key.startsWith('eclat_session_')) localStorage.removeItem(key)
      })

      // Sauvegarde sécurisée
      localStorage.setItem(`eclat_session_${data.sessionId}`, JSON.stringify({
        brief,
        sessionId: data.sessionId,
      }))

      // Transition React 19 : UI reste active pendant que Next prépare la route
      startTransition(() => {
        router.push(`/preview/${data.sessionId}`)
      })

    } catch (err) {
      setError(err instanceof Error ? err.message : 'Une erreur de connexion est survenue.')
      setIsGenerating(false)
    }
  }

  return (
    <main className="create-page">
      <div className="eclat-noise" aria-hidden="true" />

      {/* Header */}
      <header className="create-header">
        <Link href="/" className="logo" aria-label="Retour à l'accueil">Éclat</Link>
        <ProgressBar current={stepIdx + 1} total={STEPS.length} />
      </header>

      {/* Conteneur principal avec transition CSS */}
      <div className={`create-body ${visible ? 'create-body--visible' : 'create-body--hidden'}`}>
        <StepCounter
          current={stepIdx + 1}
          total={STEPS.length}
          label={step.label}
        />

        {/* Étape 1 — Événement (Fieldset sémantique) */}
        {step.id === 'event' && (
          <fieldset className="step-content">
            <legend className="step-q" ref={(el) => { stepHeaderRef.current = el }} tabIndex={-1}>Quel est votre événement ?</legend>
            <div className="choice-list" role="radiogroup" aria-label="Type d'événement">
              {EVENT_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={eventType === opt.value}
                  className={`choice-item ${eventType === opt.value ? 'choice-item--active' : ''}`}
                  onClick={() => { 
                    setEventType(opt.value)
                    // Léger délai pour le feedback visuel
                    setTimeout(goNext, 250) 
                  }}
                >
                  <span className="choice-item__label">{opt.label}</span>
                  <span className="choice-item__sub">{opt.sub}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {/* Étape 2 — Style (Fieldset sémantique) */}
        {step.id === 'style' && (
          <fieldset className="step-content">
            <legend className="step-q" ref={(el) => { stepHeaderRef.current = el }} tabIndex={-1}>Quelle ambiance vous ressemble ?</legend>
            <div className="style-grid" role="radiogroup" aria-label="Ambiance visuelle">
              {STYLE_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={style === opt.value}
                  className={`style-card ${style === opt.value ? 'style-card--active' : ''}`}
                  onClick={() => { 
                    setStyle(opt.value)
                    setTimeout(goNext, 250) 
                  }}
                >
                  <div className="style-card__swatches" aria-hidden="true">
                    {opt.palette.map(c => (
                      <span key={c} className="swatch" style={{ background: c }} />
                    ))}
                  </div>
                  <span className="style-card__label">{opt.label}</span>
                  <span className="style-card__sub">{opt.sub}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {/* Étape 3 — Identité */}
        {step.id === 'identity' && (
          <form className="step-content" onSubmit={(e) => { e.preventDefault(); goNext(); }}>
            <h1 className="step-q" ref={(el) => { stepHeaderRef.current = el }} tabIndex={-1}>
              {eventType === 'mariage'
                ? 'Les prénoms des mariés ?'
                : eventType === 'bapteme'
                ? "Le prénom de l'enfant ?"
                : 'Qui fête son anniversaire ?'}
            </h1>
            <div className="fields">
              {eventType === 'mariage' ? (
                <>
                  <Field label="Prénom 1" id="input-nom1">
                    <input id="input-nom1" className="input" placeholder="ex : Fatima" value={nom1} onChange={e => setNom1(e.target.value)} required autoFocus />
                  </Field>
                  <Field label="Prénom 2" id="input-nom2">
                    <input id="input-nom2" className="input" placeholder="ex : Karim" value={nom2} onChange={e => setNom2(e.target.value)} required />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Prénom" id="input-prenomEnfant">
                    <input id="input-prenomEnfant" className="input" placeholder="ex : Aïcha" value={prenomEnfant} onChange={e => setPrenomEnfant(e.target.value)} required autoFocus />
                  </Field>
                  {eventType === 'anniversaire' && (
                    <Field label="Âge (optionnel)" id="input-age">
                      <input id="input-age" className="input" placeholder="ex : 30" type="number" min={1} max={120} value={age} onChange={e => setAge(e.target.value)} />
                    </Field>
                  )}
                </>
              )}
              <Field label="Couleur préférée (optionnel)" id="input-couleur">
                <input id="input-couleur" className="input" placeholder="ex : rose poudré, terracotta…" value={couleurPreferee} onChange={e => setCouleurPreferee(e.target.value)} />
              </Field>
            </div>
            <button type="submit" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1} />
          </form>
        )}

        {/* Étape 4 — Date & lieu */}
        {step.id === 'datetime' && (
          <form className="step-content" onSubmit={(e) => { e.preventDefault(); goNext(); }}>
            <h1 className="step-q" ref={(el) => { stepHeaderRef.current = el }} tabIndex={-1}>La date et le lieu ?</h1>
            <div className="fields">
              <Field label="Date" id="input-date">
                <input id="input-date" className="input" placeholder="ex : Samedi 12 Juillet 2025" value={date} onChange={e => setDate(e.target.value)} required autoFocus />
              </Field>
              <Field label="Lieu" id="input-lieu">
                <input id="input-lieu" className="input" placeholder="ex : Abidjan, Côte d'Ivoire" value={lieu} onChange={e => setLieu(e.target.value)} required />
              </Field>
            </div>
            <button type="submit" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1} />
          </form>
        )}

        {/* Étape 5 — Message & Submit */}
        {step.id === 'message' && (
          <form className="step-content" onSubmit={handleSubmit}>
            <h1 className="step-q" ref={(el) => { stepHeaderRef.current = el }} tabIndex={-1}>Un message à faire figurer ?</h1>
            <div className="fields">
              <Field label="Message (optionnel)" id="input-message">
                <textarea
                  id="input-message"
                  className="input input--textarea"
                  placeholder="ex : Deux âmes, une seule histoire…"
                  rows={3}
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  autoFocus
                />
              </Field>
              <p className="hint">Laissez vide pour laisser l'IA composer le message parfait.</p>

              {/* Récapitulatif avant génération */}
              <div className="recap" aria-label="Récapitulatif de vos choix">
                <div className="recap__row">
                  <span>Événement</span>
                  <span className="capitalize">{eventType}</span>
                </div>
                <div className="recap__row">
                  <span>Ambiance</span>
                  <span>{STYLE_OPTIONS.find(s => s.value === style)?.label}</span>
                </div>
                {(nom1 || prenomEnfant) && (
                  <div className="recap__row">
                    <span>{eventType === 'mariage' ? 'Mariés' : 'Prénom'}</span>
                    <span>{nom2 ? `${nom1} & ${nom2}` : nom1 || prenomEnfant}</span>
                  </div>
                )}
                <div className="recap__row">
                  <span>Date</span>
                  <span>{date}</span>
                </div>
                <div className="recap__row">
                  <span>Lieu</span>
                  <span>{lieu}</span>
                </div>
              </div>
            </div>
            <button type="submit" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1} />
          </form>
        )}

        {/* Gestion des erreurs réseau/API */}
        {error && <div className="error-msg" role="alert">{error}</div>}

        {/* Barre de navigation basse */}
        <div className="step-nav">
          {stepIdx > 0 && (
            <button className="btn-back" onClick={goBack} aria-disabled={isBusy} disabled={isBusy}>
              ← Retour
            </button>
          )}
          {step.id !== 'event' && step.id !== 'style' && (
            step.id === 'message' ? (
              <button
                type="button"
                className="btn-next btn-next--primary"
                onClick={(e) => { e.preventDefault(); handleSubmit(); }}
                aria-disabled={!canProceed() || isBusy}
                disabled={!canProceed() || isBusy}
              >
                {isBusy ? (
                  <span className="loading-row">
                    <span className="eclat-spinner" aria-hidden="true" />
                    Génération en cours…
                  </span>
                ) : (
                  <>Générer mon affiche <span aria-hidden="true">→</span></>
                )}
              </button>
            ) : (
              <button
                type="button"
                className="btn-next btn-next--primary"
                onClick={goNext}
                aria-disabled={!canProceed()}
                disabled={!canProceed()}
              >
                Continuer <span aria-hidden="true">→</span>
              </button>
            )
          )}
        </div>
      </div>

      <style href="page-create">{CSS}</style>
    </main>
  )
}

const CSS = `
  .create-page {
    min-height: 100vh;
    display: flex; flex-direction: column;
    position: relative; 
  }

  /* ─── Header ─── */
  .create-header {
    position: relative; z-index: 10;
    display: flex; align-items: center; gap: var(--eclat-space-8);
    padding: var(--eclat-space-6) var(--eclat-space-12);
    border-bottom: 1px solid var(--eclat-gold-dim);
  }

  .logo {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-lg); 
    font-weight: 400; 
    /* FIX 1 : Cohérence des tokens */
    letter-spacing: var(--eclat-tracking-wider);
    color: var(--eclat-gold); 
    text-transform: uppercase; 
    flex-shrink: 0;
  }

  /* ─── ProgressBar ─── */
  .prog-track {
    flex: 1; height: 1px;
    background: var(--eclat-cream-ghost);
    border-radius: 1px; overflow: hidden;
  }
  .prog-fill {
    height: 100%; 
    background: var(--eclat-gold);
    transition: width 0.5s var(--eclat-ease-spring);
  }

  /* ─── Body & Transitions ─── */
  .create-body {
    position: relative; z-index: 1;
    flex: 1; display: flex; flex-direction: column;
    max-width: 640px; width: 100%;
    margin: 0 auto;
    padding: var(--eclat-space-16) var(--eclat-space-6) var(--eclat-space-12);
    transition: opacity var(--eclat-duration-base) var(--eclat-ease), transform var(--eclat-duration-base) var(--eclat-ease);
  }
  .create-body--visible  { opacity: 1; transform: translateY(0); }
  .create-body--hidden   { opacity: 0; transform: translateY(12px); }

  /* ─── Step counter ─── */
  .step-counter {
    display: flex; align-items: center; gap: var(--eclat-space-4);
    margin-bottom: var(--eclat-space-10);
  }
  .step-counter__num {
    font-family: var(--eclat-font-display);
    font-size: var(--eclat-text-base); font-weight: 300;
    color: var(--eclat-gold); 
    letter-spacing: var(--eclat-tracking-wide); /* FIX 1 */
  }
  .step-counter__label {
    font-size: var(--eclat-text-xs); 
    letter-spacing: var(--eclat-tracking-widest); /* FIX 1 */
    text-transform: uppercase;
    color: var(--eclat-cream-muted);
  }

  /* Sémantique CSS : reset des fieldsets natifs */
  fieldset { border: none; padding: 0; margin: 0; min-width: 0; }
  legend { padding: 0; display: table; }

  .step-content { flex: 1; width: 100%; }

  /* ─── Question (h1 / legend) ─── */
  .step-q {
    font-family: var(--eclat-font-display);
    font-size: clamp(28px, 4vw, 44px);
    font-weight: 300; line-height: 1.15;
    color: var(--eclat-cream); 
    margin-bottom: var(--eclat-space-10);
    outline: none;
  }

  /* ─── Choix : Événement ─── */
  .choice-list { display: flex; flex-direction: column; gap: var(--eclat-space-3); }

  .choice-item {
    display: flex; flex-direction: column; gap: var(--eclat-space-1); text-align: left;
    padding: var(--eclat-space-5) var(--eclat-space-6); border-radius: var(--eclat-radius-md);
    border: 1px solid var(--eclat-gold-dim);
    color: var(--eclat-cream);
    transition: all var(--eclat-duration-fast) var(--eclat-ease);
  }
  .choice-item:hover, .choice-item:focus-visible { 
    border-color: rgba(201,169,110,0.5); background: var(--eclat-cream-ghost);
  }
  .choice-item--active { border-color: var(--eclat-gold); background: var(--eclat-gold-glow); }
  .choice-item__label { 
    font-size: var(--eclat-text-md); font-weight: 400; 
    letter-spacing: var(--eclat-tracking-normal); /* FIX 1 */
  }
  .choice-item__sub   { font-size: var(--eclat-text-sm); color: var(--eclat-cream-muted); }

  /* ─── Choix : Ambiance ─── */
  .style-grid {
    display: grid; grid-template-columns: 1fr 1fr;
    gap: var(--eclat-space-3);
  }

  .style-card {
    display: flex; flex-direction: column; gap: var(--eclat-space-2); text-align: left;
    padding: var(--eclat-space-5); border-radius: var(--eclat-radius-md);
    border: 1px solid var(--eclat-gold-dim);
    color: var(--eclat-cream);
    transition: all var(--eclat-duration-fast) var(--eclat-ease);
  }
  .style-card:hover, .style-card:focus-visible { 
    border-color: rgba(201,169,110,0.5); background: var(--eclat-cream-ghost); 
  }
  .style-card--active { border-color: var(--eclat-gold); background: var(--eclat-gold-glow); }

  .style-card__swatches {
    display: flex; gap: 4px; margin-bottom: 4px;
  }
  .swatch {
    width: 14px; height: 14px; border-radius: 50%;
    border: 1px solid rgba(255,255,255,0.1);
  }
  .style-card__label { 
    font-size: var(--eclat-text-sm); font-weight: 400; 
    letter-spacing: var(--eclat-tracking-normal); /* FIX 1 */
  }
  .style-card__sub   { font-size: var(--eclat-text-xs); color: var(--eclat-cream-muted); line-height: 1.5; }

  /* ─── Formulaires texte ─── */
  .fields { display: flex; flex-direction: column; gap: var(--eclat-space-6); }

  .field { display: flex; flex-direction: column; gap: 10px; }
  .field__label {
    font-size: var(--eclat-text-xs); 
    letter-spacing: var(--eclat-tracking-widest); /* FIX 1 */
    text-transform: uppercase;
    color: var(--eclat-gold); cursor: pointer;
  }

  .input {
    border-bottom: 1px solid var(--eclat-gold-dim);
    color: var(--eclat-cream);
    font-family: var(--eclat-font-body); font-size: var(--eclat-text-lg); font-weight: 300;
    padding: 10px 0; outline: none; resize: none; width: 100%;
    transition: border-color var(--eclat-duration-fast);
  }
  .input::placeholder { color: var(--eclat-cream-dim); }
  .input:focus { border-bottom-color: var(--eclat-gold); }
  .input--textarea { line-height: 1.6; }

  .hint { font-size: var(--eclat-text-sm); color: var(--eclat-cream-dim); margin-top: -12px; }

  /* ─── Récapitulatif ─── */
  .recap {
    border: 1px solid var(--eclat-gold-dim); border-radius: var(--eclat-radius-md);
    padding: var(--eclat-space-5) var(--eclat-space-6);
    display: flex; flex-direction: column; gap: 14px;
    margin-top: 8px;
  }
  .recap__row {
    display: flex; justify-content: space-between;
    font-size: var(--eclat-text-sm);
  }
  .recap__row span:first-child { color: var(--eclat-cream-muted); }
  .recap__row span:last-child  { font-weight: 400; text-align: right; max-width: 60%; }
  .capitalize { text-transform: capitalize; }

  /* ─── Gestion des Erreurs ─── */
  .error-msg {
    font-size: var(--eclat-text-sm); color: var(--eclat-error);
    margin-top: var(--eclat-space-5); padding: var(--eclat-space-3) var(--eclat-space-4);
    border: 1px solid var(--eclat-error-border); border-radius: var(--eclat-radius-md);
    background: var(--eclat-error-bg);
  }

  /* ─── Navigation Basse ─── */
  .step-nav {
    display: flex; justify-content: space-between; align-items: center;
    margin-top: var(--eclat-space-12); gap: var(--eclat-space-4);
  }

  .btn-back {
    font-family: var(--eclat-font-body); font-size: var(--eclat-text-sm);
    letter-spacing: var(--eclat-tracking-wide); /* FIX 1 */
    text-transform: uppercase;
    color: var(--eclat-cream-muted); 
    padding: 12px 0;
    transition: color var(--eclat-duration-fast);
  }
  .btn-back:hover:not(:disabled), .btn-back:focus-visible { color: var(--eclat-cream); }
  .btn-back:disabled { opacity: 0.5; cursor: not-allowed; }

  .btn-next--primary {
    margin-left: auto;
    display: inline-flex; align-items: center; gap: 12px;
    background: var(--eclat-gold); color: var(--eclat-ink);
    padding: 14px 32px; border-radius: var(--eclat-radius-pill);
    font-family: var(--eclat-font-body); font-size: var(--eclat-text-xs);
    font-weight: 400; 
    letter-spacing: var(--eclat-tracking-wider); /* FIX 1 */
    text-transform: uppercase;
    transition: transform var(--eclat-duration-fast), box-shadow var(--eclat-duration-base), opacity var(--eclat-duration-fast);
  }
  .btn-next--primary:hover:not(:disabled), .btn-next--primary:focus-visible:not(:disabled) {
    transform: translateY(-2px);
    box-shadow: var(--eclat-shadow-gold);
    outline: none;
  }
  .btn-next--primary:disabled { opacity: 0.5; cursor: not-allowed; pointer-events: none; }

  .loading-row { display: flex; align-items: center; gap: 10px; }

  /* Responsive */
  @media (max-width: 640px) {
    .create-header { padding: 20px; }
    .create-body   { padding: 48px 20px 32px; }
    .style-grid    { grid-template-columns: 1fr; }
  }

  @media (prefers-reduced-motion: reduce) {
    .create-body { transition: none; }
  }
`