import { DATA_CACHE_VERSION, deleteCachedData, fetchCachedJson } from './indexedStorage'

export type LemmaEntry = {
  l: string // lemma in original script
  t: string // transliteration
  d: string // Strong's definition
  r: string[] // KJV renderings — the semantic range
  b: Record<string, number> // by-book usage counts
}

let lemmasByCode = new Map<string, LemmaEntry>()
let wordsByVerse = new Map<string, string[]>()
let morphGlosses = new Map<string, string>()
let morphByVerse = new Map<string, Map<string, string>>()
let loadPromise: Promise<void> | null = null

function isNonEmptyObject(o: unknown): boolean {
  return !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o as object).length > 0
}

function isStringMap(o: unknown): boolean {
  if (!isNonEmptyObject(o)) return false
  return Object.values(o as Record<string, unknown>).every((v) => typeof v === 'string')
}

// A corrupt/stale cached payload (empty object, wrong shape, array values
// where CSV strings are expected) would otherwise be served forever and
// silently blank the Words tab — validate, drop the cache entry, refetch.
async function fetchValidJson<T>(url: string, key: string, validate: (o: unknown) => boolean): Promise<T> {
  const data = await fetchCachedJson<T>(url, key)
  if (validate(data)) return data
  console.warn(`Invalid cached payload for ${key} — refetching`, data)
  await deleteCachedData(`${key}@${DATA_CACHE_VERSION}`)
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.statusText}`)
  return (await response.json()) as T
}

export async function loadLemmas(): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    try {
      const [lemmas, words, glosses, vmorph] = await Promise.all([
        fetchValidJson<Record<string, LemmaEntry>>('/data/lemmas.json', 'lemmas', isNonEmptyObject),
        fetchValidJson<Record<string, string>>('/data/verse-words.json', 'verse-words', isStringMap),
        fetchValidJson<Record<string, string>>('/data/morph.json', 'morph-glosses', isStringMap),
        fetchValidJson<Record<string, string>>('/data/verse-morph.json', 'verse-morph', isStringMap),
      ])
      lemmasByCode = new Map(Object.entries(lemmas))
      wordsByVerse = new Map(
        Object.entries(words).map(([k, v]) => [k, v.split(',')] as const),
      )
      morphGlosses = new Map(Object.entries(glosses))
      morphByVerse = new Map(
        Object.entries(vmorph).map(([k, v]) => [
          k,
          // TAGNT/TOTHT codes are zero-padded (G0025); verse-words + lemmas
          // are not (G25) — normalize so lookups line up.
          new Map(v.split(',').map((pair) => {
            const [strong, morph] = pair.split(':')
            return [strong.replace(/^([HG])0+(?=\d)/, '$1'), morph] as [string, string]
          })),
        ] as const),
      )
    } catch {
      // Clear the latch so a later mount retries — one transient failure
      // must not blank the Words tab for the rest of the session.
      loadPromise = null
    }
  })()
  return loadPromise
}

export function getLemma(code: string): LemmaEntry | null {
  return lemmasByCode.get(code) ?? null
}

export function getVerseLemmas(verseId: string): string[] {
  return wordsByVerse.get(verseId) ?? []
}

export type VerseLemma = { code: string; entry: LemmaEntry; morph?: { code: string; gloss: string } }

export function getVerseLemmaEntries(verseId: string): VerseLemma[] {
  const morphs = morphByVerse.get(verseId)
  return (wordsByVerse.get(verseId) ?? [])
    .map((code): VerseLemma | null => {
      const entry = lemmasByCode.get(code)
      if (!entry) return null
      const mc = morphs?.get(code)
      const gloss = mc ? glossMorphCode(mc) : undefined
      return { code, entry, morph: mc && gloss ? { code: mc, gloss } : undefined }
    })
    .filter((x): x is VerseLemma => !!x)
}

/** Expand a morph code to plain English; compounds "A+B" gloss each part. */
export function glossMorphCode(code: string): string | undefined {
  const one = (c: string) => morphGlosses.get(c)
  if (code.includes('+')) {
    const parts = code.split('+').map((p) => one(p) ?? p)
    return parts.join(' + ')
  }
  return one(code)
}

/** Normalize a query to a Strong's code, e.g. "g1343" / "1343" / "H7225" */
export function normalizeStrongCode(q: string): string | null {
  const m = q.trim().match(/^([HGhg])?\s*0*(\d{1,5})$/)
  if (!m) return null
  const n = parseInt(m[2], 10)
  const prefix = m[1]?.toUpperCase() ?? (n <= 8674 ? 'H' : 'G')
  return lemmasByCode.has(prefix + n) ? prefix + n : null
}

export function searchLemmas(query: string, limit = 12): { code: string; entry: LemmaEntry }[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const code = normalizeStrongCode(q)
  const hits: { code: string; entry: LemmaEntry; score: number }[] = []
  for (const [c, e] of lemmasByCode) {
    if (c === code) return [{ code: c, entry: e }]
    let score = 0
    if (e.t.toLowerCase().includes(q)) score = e.t.toLowerCase().startsWith(q) ? 3 : 2
    else if (e.r.some((r) => r.toLowerCase() === q)) score = 2
    else if (e.r.some((r) => r.toLowerCase().startsWith(q))) score = 1
    if (score) hits.push({ code: c, entry: e, score })
    if (hits.length >= limit * 4) break
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ code: c, entry }) => ({ code: c, entry }))
}

/** Lazily-inverted verse index — built on first use, ~31k entries. */
let versesByLemma: Map<string, string[]> | null = null
export function getLemmaVerses(code: string, limit = 30): string[] {
  if (!versesByLemma) {
    versesByLemma = new Map()
    for (const [verseId, codes] of wordsByVerse) {
      for (const c of codes) {
        const arr = versesByLemma.get(c)
        if (arr) arr.push(verseId)
        else versesByLemma.set(c, [verseId])
      }
    }
  }
  return (versesByLemma.get(code) ?? []).slice(0, limit)
}

/** Total occurrences across all books */
export function lemmaTotal(entry: LemmaEntry): number {
  return Object.values(entry.b).reduce((a, n) => a + n, 0)
}

/** Top books by usage count */
export function lemmaTopBooks(entry: LemmaEntry, limit = 6): [string, number][] {
  return Object.entries(entry.b)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
}
