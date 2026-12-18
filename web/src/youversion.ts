import {
  ALL_VERSIONS_CACHE_KEY,
  ALL_VERSIONS_CACHE_UPDATED_EVENT,
  LEGACY_VERSIONS_CACHE_KEY,
  getCachedData,
  setCachedData,
} from './indexedStorage'
import { reportDiagnostic } from './diagnostics'

export const YOUVERSION_API_BASE = 'https://rootedinchrist.faith/api/youversion/v1'
// SDK apiHost format: bare host + path, no scheme. Must stay in sync with the
// proxy above — providers that omit it default to api.youversion.com, which
// some clients (e.g. Edge Tracking Prevention) block outright.
export const YOUVERSION_API_HOST = 'rootedinchrist.faith/api/youversion'
export const DEFAULT_YOUVERSION_LANGUAGE_RANGES = 'en'

export interface YouVersionVersion {
  id: number
  abbreviation?: string
  localized_abbreviation?: string
  title: string
  localized_title?: string
  language_tag?: string
  copyright?: string
  books?: string[]
  publisher_url?: string
  youversion_deep_link?: string
}

export interface YouVersionVerseRef {
  id: string
  passage_id?: string
  title: string
}

export interface YouVersionChapter {
  id: string
  passage_id?: string
  title: string
  verses?: YouVersionVerseRef[]
}

export interface YouVersionBook {
  id: string
  title: string
  full_title?: string
  abbreviation?: string
  canon?: string
  intro?: {
    id: string
    passage_id?: string
    title: string
  }
  chapters?: YouVersionChapter[]
}

export interface YouVersionPassage {
  id: string
  content: string
  reference: string
}

export interface YouVersionLanguage {
  id: string
  language: string
  script?: string
  script_name?: string
  localized_name?: string
  aliases?: string[]
  display_names?: Record<string, string>
  countries?: string[]
  text_direction?: 'ltr' | 'rtl'
  default_bible_id?: number
}

export interface YouVersionIndex {
  books: YouVersionBook[]
}

export interface YouVersionPassageOptions {
  format?: 'text' | 'html'
  includeHeadings?: boolean
  includeNotes?: boolean
}

export interface YouVersionLanguageOptions {
  country: string
  page_size?: number
  page_token?: string
}

function getAppKey(): string {
  const fromVite = typeof import.meta.env !== 'undefined' ? (import.meta.env.VITE_YVP_APP_KEY?.trim() as string | undefined) : undefined
  const fromProcess = typeof process !== 'undefined' ? process.env?.VITE_YVP_APP_KEY?.trim() : undefined
  const key = fromVite ?? fromProcess
  if (!key) {
    throw new Error('Missing VITE_YVP_APP_KEY. Add your YouVersion app key to the web app environment.')
  }
  return key
}

function buildUrl(path: string, query?: Record<string, string | number | boolean | undefined>): string {
  const url = new URL(`${YOUVERSION_API_BASE}${path}`)
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === '') continue
      url.searchParams.set(key, String(value))
    }
  }
  return url.toString()
}

function fetchWithTimeout(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = 15000, ...rest } = init
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { ...rest, signal: controller.signal })
    .finally(() => clearTimeout(timeout))
    .catch((error) => {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error(`Request timed out after ${timeoutMs}ms`)
      }
      throw error
    })
}

async function requestYouVersion<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const response = await fetchWithTimeout(buildUrl(path, query), {
    headers: {
      'X-YVP-App-Key': getAppKey(),
    },
  })

  if (!response.ok) {
    const message = await response.text().catch(() => '')
    const error = new Error(`YouVersion request failed (${response.status}): ${message || response.statusText}`) as Error & { status?: number }
    error.status = response.status
    throw error
  }

  return response.json() as Promise<T>
}

export async function fetchYouVersionVersions(languageRanges = DEFAULT_YOUVERSION_LANGUAGE_RANGES): Promise<YouVersionVersion[]> {
  // The API requires the language_ranges[] bracket param and paginates via
  // next_page_token (the wildcard catalog is ~1,500 entries across many
  // pages) — a bare `language_ranges` value 422s.
  const results: YouVersionVersion[] = []
  let pageToken: string | undefined
  const seenTokens = new Set<string>()
  let pages = 0
  do {
    const response = await requestYouVersion<{ data?: YouVersionVersion[]; next_page_token?: string | null } | YouVersionVersion[]>('/bibles', {
      'language_ranges[]': languageRanges,
      page_token: pageToken,
      page_size: 99,
    })
    if (Array.isArray(response)) {
      results.push(...response)
      break
    }
    results.push(...(response.data ?? []))
    const next = response.next_page_token ?? undefined
    // Guard against a looping/duplicate page token stalling the catalog load.
    pageToken = next && !seenTokens.has(next) && pages < 40 ? next : undefined
    if (next) seenTokens.add(next)
    pages += 1
  } while (pageToken)
  return results
}

export async function fetchYouVersionVersion(versionId: number): Promise<YouVersionVersion> {
  return requestYouVersion<YouVersionVersion>(`/bibles/${versionId}`)
}

export async function fetchYouVersionBooks(versionId: number): Promise<YouVersionBook[]> {
  const response = await requestYouVersion<{ data?: YouVersionBook[] } | YouVersionBook[]>(`/bibles/${versionId}/books`)
  return Array.isArray(response) ? response : response.data ?? []
}

export async function fetchYouVersionBook(versionId: number, book: string): Promise<YouVersionBook> {
  return requestYouVersion<YouVersionBook>(`/bibles/${versionId}/books/${encodeURIComponent(book)}`)
}

export async function fetchYouVersionChapters(versionId: number, book: string): Promise<YouVersionChapter[]> {
  const response = await requestYouVersion<{ data?: YouVersionChapter[] } | YouVersionChapter[]>(
    `/bibles/${versionId}/books/${encodeURIComponent(book)}/chapters`,
  )
  return Array.isArray(response) ? response : response.data ?? []
}

export async function fetchYouVersionChapter(versionId: number, book: string, chapter: number): Promise<YouVersionChapter> {
  return requestYouVersion<YouVersionChapter>(`/bibles/${versionId}/books/${encodeURIComponent(book)}/chapters/${chapter}`)
}

export async function fetchYouVersionVerses(versionId: number, book: string, chapter: number): Promise<YouVersionVerseRef[]> {
  const response = await requestYouVersion<{ data?: YouVersionVerseRef[] } | YouVersionVerseRef[]>(
    `/bibles/${versionId}/books/${encodeURIComponent(book)}/chapters/${chapter}/verses`,
  )
  return Array.isArray(response) ? response : response.data ?? []
}

export async function fetchYouVersionVerse(versionId: number, book: string, chapter: number, verse: number): Promise<YouVersionVerseRef> {
  return requestYouVersion<YouVersionVerseRef>(
    `/bibles/${versionId}/books/${encodeURIComponent(book)}/chapters/${chapter}/verses/${verse}`,
  )
}

export async function fetchYouVersionPassage(
  versionId: number,
  usfm: string,
  options: YouVersionPassageOptions = {},
): Promise<YouVersionPassage> {
  return requestYouVersion<YouVersionPassage>(`/bibles/${versionId}/passages/${encodeURIComponent(usfm)}`, {
    format: options.format ?? 'html',
    include_headings: options.includeHeadings ?? true,
    include_notes: options.includeNotes ?? true,
  })
}

export async function fetchYouVersionIndex(versionId: number): Promise<YouVersionIndex> {
  return requestYouVersion<YouVersionIndex>(`/bibles/${versionId}/index`)
}

export async function fetchYouVersionLanguages(options: YouVersionLanguageOptions): Promise<YouVersionLanguage[]> {
  const all: YouVersionLanguage[] = []
  let pageToken: string | undefined = options.page_token
  do {
    const response = await requestYouVersion<{ data?: YouVersionLanguage[]; next_page_token?: string | null } | YouVersionLanguage[]>('/languages', {
      country: options.country,
      page_size: options.page_size ?? 99,
      page_token: pageToken,
    } as unknown as Record<string, string | number | boolean | undefined>)
    if (Array.isArray(response)) {
      all.push(...response)
      break
    }
    all.push(...(response.data ?? []))
    pageToken = response.next_page_token ?? undefined
  } while (pageToken)
  return all
}

async function requestYouVersionLegacy<T>(
  base: string,
  path: string,
  query?: Record<string, string | number | boolean | undefined>,
): Promise<T> {
  const host = new URL(base).host
  const url = new URL('/api/youversion' + path, 'https://rootedinchrist.faith')
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === '') continue
      url.searchParams.set(key, String(value))
    }
  }
  url.searchParams.set('host', host)
  const response = await fetchWithTimeout(url.toString(), {
    timeoutMs: 10000,
    headers: { 'X-YVP-App-Key': getAppKey() },
  })
  if (!response.ok) {
    const message = await response.text().catch(() => '')
    throw new Error(`YouVersion request failed (${response.status}): ${message || response.statusText}`)
  }
  return response.json() as Promise<T>
}

export interface YouVersionAudioDownloadUrls {
  format_mp3_32k?: string
  format_mp3_64k?: string
  format_mp3_128k?: string
  format_aac_32k?: string
  format_aac_64k?: string
  format_aac_128k?: string
}

export interface YouVersionAudioTiming {
  usfm?: string
  start?: number
  end?: number
}

export interface YouVersionAudioEntry {
  id: number
  version_id: number
  title?: string
  default?: boolean
  download_urls?: YouVersionAudioDownloadUrls
  timing?: YouVersionAudioTiming[]
}

export interface YouVersionAudioChapter {
  reference?: {
    usfm?: string[]
    human?: string
    version_id?: number
  }
  audio?: YouVersionAudioEntry[]
}

interface YouVersionLegacyEnvelope<T> {
  response: {
    code: number
    data: T
    buildtime?: string
  }
}

export async function fetchYouVersionAudioChapter(
  versionId: number,
  reference: string,
): Promise<YouVersionAudioChapter | YouVersionAudioEntry[]> {
  // chapter.json returns response.data as a BARE ARRAY of audio entries,
  // not an object with an `audio` key — accept both shapes.
  const result = await requestYouVersionLegacy<YouVersionLegacyEnvelope<YouVersionAudioChapter | YouVersionAudioEntry[]>>(
    'https://audio-bible.youversionapi.com',
    '/3.1/chapter.json',
    { version_id: versionId, reference },
  )
  if (result.response.code !== 200) {
    throw new Error(`Audio request failed: ${result.response.code}`)
  }
  return result.response.data
}

export interface YouVersionVotd {
  day: number
  passage_id: string
  image_id?: string | null
}

export interface YouVersionImage {
  id: string
  image_url: string
  [key: string]: unknown
}

function dayOfYear(date = new Date()): number {
  const start = Date.UTC(date.getFullYear(), 0, 0)
  return Math.floor((date.getTime() - start) / 86400000)
}

export async function fetchYouVersionVotd(day?: number, languageRanges = 'en'): Promise<YouVersionVotd> {
  const d = day ?? dayOfYear()
  const query = languageRanges ? { 'language_ranges[]': languageRanges } : undefined
  return requestYouVersion<YouVersionVotd>(`/verse-of-the-days/${d}`, query)
}

export async function fetchYouVersionImage(imageId: string): Promise<YouVersionImage> {
  return requestYouVersion<YouVersionImage>(`/images/${encodeURIComponent(imageId)}`)
}

// ---- Shared version catalog loader -------------------------------------
// One fetch feeds every surface (Reader, Wayfinder, Forge). The wildcard
// catalog is ~15 paginated requests; a naive burst 429s mid-pagination and
// previously left pickers EMPTY (the swallowed-catch path in Wayfinder).
// This loader paces pages, shares a 10-minute cooldown with the reader's
// SDK path (same localStorage slot), single-flights concurrent callers,
// and degrades to the legacy cache snapshot rather than empty when the
// network fetch fails outright.
const VERSIONS_RATE_LIMIT_KEY = 'youversion-versions-rate-limited-until'
const VERSIONS_RATE_LIMIT_MS = 10 * 60 * 1000
const VERSION_CATALOG_PAGE_DELAY_MS = 180

function versionsRateLimitedUntil(): number {
  const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(VERSIONS_RATE_LIMIT_KEY) : null
  const parsed = raw ? Number(raw) : 0
  return Number.isFinite(parsed) ? parsed : 0
}

function markVersionsRateLimited(): void {
  try {
    localStorage.setItem(VERSIONS_RATE_LIMIT_KEY, String(Date.now() + VERSIONS_RATE_LIMIT_MS))
  } catch {
    // best-effort only
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Catalog entries arrive in two shapes depending on the fetch path: REST
// `/bibles` uses title/localized_title, the SDK's BibleVersion uses `name`.
// Consumers filter on `name` — normalize so the cached shape always has it.
function normalizeCatalogEntry(v: YouVersionVersion): YouVersionVersion & { name: string } {
  return { ...v, name: (v as { name?: string }).name ?? v.localized_title ?? v.title ?? '' }
}

type CatalogPageSubscriber = (versions: (YouVersionVersion & { name: string })[]) => void
const catalogSubscribers = new Set<CatalogPageSubscriber>()
let versionCatalogPromise: Promise<(YouVersionVersion & { name: string })[]> | null = null

async function fetchVersionCatalogPages(): Promise<{ items: (YouVersionVersion & { name: string })[]; complete: boolean }> {
  const results: YouVersionVersion[] = []
  let pageToken: string | undefined
  let isFirstPage = true
  let complete = false
  const seenTokens = new Set<string>()
  let pages = 0
  do {
    if (!isFirstPage) await sleep(VERSION_CATALOG_PAGE_DELAY_MS)
    isFirstPage = false
    if (Date.now() < versionsRateLimitedUntil()) {
      // Cooldown mid-run: serve what pages we already have rather than nothing.
      if (results.length) return { items: results.map(normalizeCatalogEntry), complete: false }
      throw new Error('YouVersion rate-limit cooldown active')
    }
    let page: { data?: YouVersionVersion[]; next_page_token?: string | null } | YouVersionVersion[]
    try {
      page = await requestYouVersion('/bibles', {
        'language_ranges[]': '*',
        page_token: pageToken,
        page_size: 99,
      })
    } catch (error) {
      if ((error as { status?: number }).status === 429) markVersionsRateLimited()
      // A dead page mid-pagination must not erase everything already
      // fetched — a partial catalog still fills the sky/pickers, and it is
      // deliberately NOT cached so the next session retries the full list.
      if (results.length) return { items: results.map(normalizeCatalogEntry), complete: false }
      throw error
    }
    if (Array.isArray(page)) {
      results.push(...page)
      complete = true
      break
    }
    results.push(...(page.data ?? []))
    const snapshot = results.map(normalizeCatalogEntry)
    catalogSubscribers.forEach((cb) => {
      try { cb(snapshot) } catch { /* subscriber errors must not break pagination */ }
    })
    const next = page.next_page_token ?? undefined
    pageToken = next && !seenTokens.has(next) && pages < 40 ? next : undefined
    if (next) seenTokens.add(next)
    pages += 1
  } while (pageToken)
  return { items: results.map(normalizeCatalogEntry), complete: complete || !pageToken }
}

function fetchVersionCatalog(): Promise<(YouVersionVersion & { name: string })[]> {
  if (!versionCatalogPromise) {
    versionCatalogPromise = fetchVersionCatalogPages()
      .then(async ({ items, complete }) => {
        if (complete) {
          try {
            await setCachedData(ALL_VERSIONS_CACHE_KEY, items)
            window.dispatchEvent(new CustomEvent(ALL_VERSIONS_CACHE_UPDATED_EVENT, { detail: items.length }))
          } catch {
            // cache write is best-effort
          }
        }
        return items
      })
      .finally(() => {
        versionCatalogPromise = null
        catalogSubscribers.clear()
      })
  }
  return versionCatalogPromise
}

// The single entry point every surface should use: fresh namespaced cache
// hit → shared live fetch → legacy snapshot → error. onPage subscribers get
// progressive snapshots as pages arrive.
export async function loadVersionCatalog(
  onPage?: CatalogPageSubscriber,
): Promise<(YouVersionVersion & { name: string })[]> {
  try {
    const cached = await getCachedData<(YouVersionVersion & { name: string })[]>(ALL_VERSIONS_CACHE_KEY)
    if (cached?.length) return cached
  } catch {
    // IndexedDB is optional; fall through to the network.
  }
  if (onPage) catalogSubscribers.add(onPage)
  try {
    return await fetchVersionCatalog()
  } catch (error) {
    try {
      const legacy = await getCachedData<(YouVersionVersion & { name: string })[]>(LEGACY_VERSIONS_CACHE_KEY)
      if (legacy?.length) return legacy
    } catch {
      // ignore — rethrow the real error below
    }
    reportDiagnostic('version-catalog', error instanceof Error ? error.message : String(error))
    throw error
  }
}
