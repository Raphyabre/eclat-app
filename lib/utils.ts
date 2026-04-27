// lib/utils.ts
//
// Utilitaires génériques partagés entre les modules du projet.
// Aucune dépendance métier — rien de spécifique à FAL, Puppeteer ou R2.

// ─────────────────────────────────────────────────────────────────────────────
// CONCURRENCE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Exécute un tableau de thunks async avec une concurrence maximale de `limit`.
 *
 * Pourquoi ne pas utiliser `Promise.all` directement ?
 * `Promise.all` lance toutes les tâches simultanément. Pour des opérations
 * lourdes en mémoire (rendu Puppeteer, upload R2, buffers d'images), cela
 * crée un pic RAM proportionnel à N tâches — dangereux sur Vercel (1024 Mo max).
 *
 * `runWithConcurrency(tasks, 2)` maintient exactement 2 tâches en vol,
 * quelle que soit la longueur du tableau — pic mémoire constant.
 *
 * Garanties :
 * - L'ordre des résultats correspond à l'ordre des tâches (comme `Promise.all`)
 * - Thread-safe : JS est mono-thread, l'incrémentation de `index` ne peut pas
 *   être interrompue entre deux `await` — pas de race condition possible
 * - Si une tâche rejette, l'erreur se propage immédiatement (fail-fast)
 *
 * Usage typique dans le route handler :
 * ```ts
 * const buffers = await runWithConcurrency(
 *   ORDERED_FORMATS.map(formatKey => async () => {
 *     const vars = buildTemplateVars(brief, design, background, formatKey)
 *     return renderPoster({ templateName, variables: vars, watermark: false, formatKey })
 *   }),
 *   2 // 2 Puppeteer en parallèle max — bon compromis latence / RAM sur Vercel
 * )
 * ```
 *
 * @param tasks       Tableau de fonctions retournant une Promise (thunks)
 * @param limit       Nombre maximum de tâches exécutées simultanément (≥ 1)
 * @returns           Résultats dans le même ordre que les tâches
 */
export async function runWithConcurrency<T>(
  tasks:  Array<() => Promise<T>>,
  limit:  number
): Promise<T[]> {
  if (tasks.length === 0) return []

  const concurrency = Math.max(1, Math.floor(limit))
  const results: T[] = new Array(tasks.length)
  let index = 0

  async function worker(): Promise<void> {
    while (index < tasks.length) {
      const current = index++
      results[current] = await tasks[current]()
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, worker)
  )

  return results
}

// ─────────────────────────────────────────────────────────────────────────────
// TIMING
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Attend `ms` millisecondes.
 * Résout immédiatement si `ms <= 0` — pas de timer inutile.
 */
export function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve()
}

// ─────────────────────────────────────────────────────────────────────────────
// STRINGS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Normalise les espaces dans une string (collapse + trim).
 * Retourne `""` pour tout ce qui n'est pas une string — jamais `"null"` ou `"undefined"`.
 */
export function safeString(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

/**
 * Trim une valeur et retourne `undefined` si vide.
 * Utile pour les champs optionnels dans les briefs et les métadonnées.
 */
export function trimOrUndefined(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  return v || undefined
}

// ─────────────────────────────────────────────────────────────────────────────
// ENVIRONNEMENT & LOGGING
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Récupère une variable d'environnement et lève une erreur explicite si absente.
 * Centralise la vérification pour tout le projet.
 */
export function requireEnv(key: string): string {
  const v = process.env[key]
  if (!v?.trim()) throw new Error(`Variable d'environnement manquante : ${key}`)
  return v.trim()
}

type LogLevel = 'info' | 'warn' | 'error'

/**
 * Crée une fonction de logging structurée (JSON) pré-configurée pour un module spécifique.
 */
export function createLogger(moduleName: string) {
  return function log(level: LogLevel, message: string, context: Record<string, unknown> = {}): void {
    const entry = JSON.stringify({
      level, message, ...context,
      ts:     new Date().toISOString(),
      module: moduleName,
    })
    if (level === 'error')      console.error(entry)
    else if (level === 'warn')  console.warn(entry)
    else                        console.info(entry)
  }
}