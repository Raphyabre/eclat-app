// lib/constants.ts
import type { PackTier, PosterFormatKey } from '@/types'

// ─── PRIX DES PACKS ──────────────────────────────────────────────────────────
// Utilisé par lib/cinetpay.ts et les routes API de paiement

export const PACK_PRICES: Record<PackTier, number> = {
  essentiel: 4.99,
  complet:   7.99,
}

// ─── DIMENSIONS DES RENDUS ───────────────────────────────────────────────────
// Utilisé par lib/puppeteer.ts pour dimensionner le Chromium headless

export const FORMAT_DIMENSIONS: Record<PosterFormatKey, { width: number; height: number }> = {
  poster:     { width: 2480, height: 3508 }, // A4 @ 300dpi (Haute Qualité Print)
  story:      { width: 1080, height: 1920 }, // 9:16 (Instagram, TikTok, WhatsApp Status)
  invitation: { width: 1920, height: 1080 }, // 16:9 (Paysage classique)
  whatsapp:   { width: 1600, height: 400  }, // FIX : Format 4:1 pour le bandeau de groupe WhatsApp
}

// ─── ORDRE DES FORMATS (PACK COMPLET) ────────────────────────────────────────
// Centralise la liste et l'ordre des formats générés pour la livraison.
// Utilisé par le webhook (génération), le storage (zip/r2) et l'emailing.

export const ORDERED_FORMATS: PosterFormatKey[] = [
  'poster',
  'story',
  'invitation',
  'whatsapp'
]

// ─── EXPIRATION DES LIENS DE TÉLÉCHARGEMENT ──────────────────────────────────
// Utilisé par lib/storage.ts (Cloudflare R2) et lib/email.ts (Resend)
// Garantit que le client voit la même durée dans l'email que la réalité du serveur.

export const SIGNED_URL_EXPIRY_SECONDS = 172_800 // 48 heures en secondes
export const SIGNED_URL_EXPIRY_DAYS = Math.round(SIGNED_URL_EXPIRY_SECONDS / 86400)