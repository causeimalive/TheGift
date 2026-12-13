import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type TouchEvent as ReactTouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark as BookmarkIcon, ChevronLeft, ChevronRight, GripVertical, Loader2, PenLine, Pin, PinOff } from 'lucide-react'
import { findVerse, getAllVerses, loadBible, setYvToLocalMap } from './bible'
import { 
  fetchYouVersionPassage, 
  type YouVersionBook, 
  type YouVersionPassage, 
  type YouVersionVersion, 
} from './youversion'
import { fetchNltPassage, NLT_ATTRIBUTION } from './nlt'
import { fetchBibleApiPassage } from './bibleApiFallback'
import { fetchApiBiblePassage } from './apiBible'
import { API_BIBLE_VERSIONS, EXTRA_VERSIONS, LOCAL_KJV_VERSION, LOCAL_NLT_VERSION, canonVersionAbbr, type ApiBibleVersionEntry } from './apiBibleVersions'

import { resolveVersionSources } from './bibleSources'
import { reportDiagnostic } from './diagnostics'
import { EXCLUDED_VERSION_IDS } from './workingVersionIds'
import { Capacitor } from '@capacitor/core'
import { useBibleClient, useBooks, useChapters, useHighlights, useVersion, useYVAuth } from '@youversion/platform-react-hooks'
import {
  getPinnedVersionIds,
  getUserPreference,
  removeUserPreference,
  resolveVersionBrowseLanguagePreference,
  setPinnedVersionIds,
  setUserPreference,
  VERSION_BROWSE_LANGUAGE_CHANGED_EVENT,
  VERSION_PINNED_CHANGED_EVENT,
  getVersionBrowseLanguagePreference,
} from './userProfile'
import { transformBibleHtml, getHttpStatus, type BiblePassage, type BibleVersion } from '@youversion/platform-core'
import { ALL_VERSIONS_CACHE_KEY, ALL_VERSIONS_CACHE_UPDATED_EVENT, getCachedData, setCachedData } from './indexedStorage'
import { getTestamentForBook, type Testament } from './bookTaxonomy'
import { beginYouVersionSignIn, getYouVersionRedirectUrl } from './youversionRedirect'
import { applyRedLetterMarkup } from './redLetter'
import { applyEntityMarkup } from './entityMarkup'
import { applyHighlightsToHtml } from './htmlHighlights'
import { MarkMenu } from './MarkMenu'
import { NoteEditor } from './NoteEditor'
import { useEntityData } from './useEntityData'
import ComparePaneFrame from './ComparePaneFrame'
import ReaderBookList from './ReaderBookList'
import ReaderChapterList from './ReaderChapterList'
import ReaderPassageStack from './ReaderPassageStack'
import ReaderToolButtons from './ReaderToolButtons'
import ReaderVersionSelector from './ReaderVersionSelector'
import MobileReaderNav from './MobileReaderNav'
import { useI18n } from './i18n'
import { importYouVersionHighlights } from './storage'
import { osisToUsfm } from './usfm'
import type { Bookmark, Highlight, Note, ReaderView } from './types'

const READER_VERSION_KEY = 'bible-study-yv-version'
const READER_COMPARE_KEY = 'bible-study-yv-compare'
const READER_COMPARE_OPEN_KEY = 'bible-study-yv-compare-open'
const READER_BOOK_KEY = 'bible-study-yv-book'
const READER_CHAPTER_KEY = 'bible-study-yv-chapter'
const READER_POSITION_KEY = 'bible-study-yv-position'
const READER_VIEW_KEY = 'bible-study-yv-view'
const READER_INPUT_KEY = 'bible-study-yv-input'
const READER_COMMITTED_KEY = 'bible-study-yv-committed'
const READER_NAV_WIDTH_KEY = 'bible-study-yv-nav-width'
const READER_AUTOSCROLL_KEY = 'bible-study-yv-autoscroll'
const READER_RED_LETTER_KEY = 'bible-study-yv-red-letter'
const READER_ENTITY_HIGHLIGHTS_KEY = 'bible-study-yv-entity-highlights'
const READER_HOVER_HIGHLIGHT_KEY = 'bible-study-yv-hover-highlight'
const READER_FONT_SIZE_KEY = 'bible-study-yv-font-size'
const DEFAULT_NAV_WIDTH = 300
const MIN_NAV_WIDTH = 220
const MAX_NAV_WIDTH = 460
const INITIAL_BUFFER_SIZE = 3
const SCROLL_LOAD_THRESHOLD = 280
const COMPARE_SCROLL_LOAD_THRESHOLD = 120
const COMPARE_FOCUS_LINE = 140

// The full YouVersion Bible catalog (all languages) is ~1,500 versions,
// which takes ~15 paginated requests to fetch in full. The merged result is
// cached in IndexedDB under ALL_VERSIONS_CACHE_KEY (indexedStorage.ts) so
// this only runs once per data-cache generation. ALL_VERSIONS_CACHE_UPDATED_EVENT
// is dispatched so other components (settings count, Wayfinder sky, Forge
// pickers) can refresh without re-fetching.
// Local fallback versions (KJV + NLT) that always exist regardless of what
// YouVersion's catalog returns for this app key -- see LOCAL_KJV_VERSION and
// LOCAL_NLT_VERSION below. (LOCAL_FALLBACK_VERSION_COUNT lives in
// versionMeta.ts so App.tsx can lazy-load this tab.)
const VERSION_PAGE_DELAY_MS = 300
// YouVersion's rate limit for the Bibles endpoint is shared across every
// user of this app's key, not per-browser. It responded with a 300s
// Retry-After the first time it was tripped, so back off for noticeably
// longer than that -- and, critically, do NOT retry on 429. Retrying
// (even with exponential backoff) just adds more requests while the
// whole app is already locked out, which can keep re-extending the
// lockout window indefinitely. Instead, record a cooldown in
// localStorage (shared by every tab in this browser) and skip the
// network entirely until it passes.
const RATE_LIMIT_COOLDOWN_KEY = 'youversion-versions-rate-limited-until'
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function getRateLimitCooldownUntil(): number {
  const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(RATE_LIMIT_COOLDOWN_KEY) : null
  const parsed = raw ? Number(raw) : 0
  return Number.isFinite(parsed) ? parsed : 0
}

function setRateLimitCooldown(): void {
  try {
    localStorage.setItem(RATE_LIMIT_COOLDOWN_KEY, String(Date.now() + RATE_LIMIT_COOLDOWN_MS))
  } catch {
    // best-effort only
  }
}

class YouVersionRateLimitedError extends Error {
  constructor() {
    super('YouVersion is temporarily rate-limiting this app. Please try again in a few minutes.')
  }
}

async function fetchVersionsPage(
  bibleClient: ReturnType<typeof useBibleClient>,
  pageToken: string | undefined,
): Promise<{ data: BibleVersion[]; next_page_token?: string | null }> {
  const cooldownUntil = getRateLimitCooldownUntil()
  if (Date.now() < cooldownUntil) {
    throw new YouVersionRateLimitedError()
  }
  try {
    return await bibleClient.getVersions(['*'], undefined, { page_size: 99, page_token: pageToken, all_available: true })
  } catch (error) {
    if (getHttpStatus(error) === 429) {
      setRateLimitCooldown()
      throw new YouVersionRateLimitedError()
    }
    throw error
  }
}

// Fetches every page of the full (wildcard-language) version catalog,
// pausing briefly between requests so a single reader load doesn't burst
// ~15 requests at once against YouVersion's shared, app-key-wide rate
// limit. Calls onPage after each page so callers can render
// progressively instead of waiting for the entire (multi-second) fetch
// to finish.
async function fetchAllBibleVersions(
  bibleClient: ReturnType<typeof useBibleClient>,
  onPage?: (versionsSoFar: BibleVersion[]) => void,
): Promise<BibleVersion[]> {
  const results: BibleVersion[] = []
  let pageToken: string | undefined
  let isFirstPage = true
  do {
    if (!isFirstPage) await sleep(VERSION_PAGE_DELAY_MS)
    isFirstPage = false
    const page = await fetchVersionsPage(bibleClient, pageToken)
    results.push(...page.data)
    onPage?.(results.slice())
    pageToken = page.next_page_token ?? undefined
  } while (pageToken)
  return results
}

type TestamentFilter = 'all' | Testament

type ReaderReference = {
  bookId: string
  chapter: number
  verse?: number
  verseEnd?: number
}

type ReaderSection = {
  key: string
  bookId: string
  chapter: number
  reference: string
  passageId: string
  content: string
  plainText: string
  verses: VerseBlock[]
}

type VerseBlock = {
  verse: string
  html: string
  text: string
  strippedHtml: string
}

type CompareSection = {
  key: string
  bookId: string
  chapter: number
  reference: string
  currentPassage: BiblePassage
  comparePassage: BiblePassage | null
  compareSourceVersionId?: number
  compareUnavailable?: boolean
  currentHtml: string
  compareHtml: string
  currentVerses: VerseBlock[]
  compareVerses: VerseBlock[]
}

type ComparePaneSide = 'current' | 'compare'

function normalizeBookLabel(value: string): string {
  return value.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()
}

function getBookTitle(book: YouVersionBook): string {
  return book.full_title || book.title || book.abbreviation || book.id
}

function getBookSubtitle(book: YouVersionBook): string {
  const primary = getBookTitle(book)
  const subtitle = book.title && book.title !== primary ? book.title : book.abbreviation
  return subtitle && subtitle !== primary ? subtitle : ''
}

function getBookLabel(book: YouVersionBook): string {
  return book.title || book.abbreviation || book.full_title || book.id
}

function resolveBook(input: string, books: YouVersionBook[]): YouVersionBook | undefined {
  const target = normalizeBookLabel(input)
  if (!target) return undefined
  return books.find((book) => {
    const labels = [book.id, book.title, book.full_title, book.abbreviation].filter(Boolean) as string[]
    return labels.some((label) => normalizeBookLabel(label) === target || normalizeBookLabel(label).startsWith(target))
  })
}

function parseReaderReference(input: string, books: YouVersionBook[]): ReaderReference | undefined {
  const trimmed = input.trim()
  if (!trimmed) return undefined

  const usfm = trimmed.match(/^([1-3]?[A-Z]{2,3})\.(\d{1,3})(?:[.:](\d{1,3})(?:-(\d{1,3}))?)?$/)
  if (usfm) {
    const book = resolveBook(usfm[1], books)
    if (!book) return undefined
    const chapter = Number(usfm[2])
    const verse = usfm[3] ? Number(usfm[3]) : undefined
    const verseEnd = usfm[4] ? Number(usfm[4]) : verse
    return { bookId: book.id, chapter, verse, verseEnd }
  }

  const natural = trimmed.match(/^(.+?)\s+(\d{1,3})(?:[:.\s](\d{1,3})(?:\s?-\s?(\d{1,3}))?)?$/)
  if (natural) {
    const book = resolveBook(natural[1], books)
    if (!book) return undefined
    const chapter = Number(natural[2])
    const verse = natural[3] ? Number(natural[3]) : undefined
    const verseEnd = natural[4] ? Number(natural[4]) : verse
    return { bookId: book.id, chapter, verse, verseEnd }
  }

  return undefined
}

function parsePassageId(passageId: string): { bookId: string; chapter: number } | undefined {
  const match = passageId.match(/^([A-Z0-9]+)\.(\d+)(?:\..*)?$/)
  if (!match) return undefined
  return { bookId: match[1], chapter: Number(match[2]) }
}

const ACCESS_DENIED_MESSAGE =
  'This translation requires a YouVersion account or is not available in your region. Sign in to read it.'
const PASSAGE_NOT_FOUND_MESSAGE =
  "This passage isn't available in the selected version. Try a different version, book, or chapter."

function isCanonMissError(error: unknown): boolean {
  return (error as { canonMiss?: boolean } | null)?.canonMiss === true
}

function isAccessDeniedError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error)
  return text.includes('403') || /access denied/i.test(text) || /forbidden/i.test(text)
}

function isPassageNotFoundError(error: unknown): boolean {
  if (isCanonMissError(error)) return true
  const text = error instanceof Error ? error.message : String(error)
  return text.includes('404') || /not found/i.test(text) || /no such/i.test(text)
}

function formatPassageError(error: unknown): string {
  if (isCanonMissError(error)) {
    return error instanceof Error ? error.message : String(error)
  }
  if (isAccessDeniedError(error)) {
    return ACCESS_DENIED_MESSAGE
  }
  if (isPassageNotFoundError(error)) {
    return PASSAGE_NOT_FOUND_MESSAGE
  }
  return error instanceof Error ? error.message : String(error)
}

function isLocalVersionId(versionId: number | null): boolean {
  return versionId === LOCAL_KJV_VERSION_ID || versionId === LOCAL_NLT_VERSION_ID
}

function transformPassageForBrowser(
  content: string,
  bookId?: string,
  chapter?: number,
  tagPositionsByVerseId: Record<string, { wordIndex: number; tag: string }[]> = {},
  bookNumberById: Record<string, number> = {},
  entityHighlightsEnabled = false,
  isLocal = false,
): { html: string; text: string } {
  if (/^\s*Access denied/i.test(content)) {
    return {
      html: '<p style="padding: 1.5rem; text-align: center; color: var(--text-muted);">This translation requires a YouVersion account or is not available in your region. Sign in to read it.</p>',
      text: 'This translation requires a YouVersion account or is not available in your region. Sign in to read it.',
    }
  }
  let html = content
  if (!isLocal) {
    html = transformBibleHtml(content, {
      parseHtml: (value) => new DOMParser().parseFromString(value, 'text/html'),
      serializeHtml: (doc) => doc.body.innerHTML,
    }).html
  }
  let marked = bookId && chapter !== undefined ? applyRedLetterMarkup(html, bookId, chapter) : html
  if (bookId && chapter !== undefined && entityHighlightsEnabled && Object.keys(tagPositionsByVerseId).length > 0) {
    marked = applyEntityMarkup(marked, bookId, chapter, tagPositionsByVerseId, bookNumberById)
  }
  const text = new DOMParser().parseFromString(marked, 'text/html').body.textContent ?? ''
  return { html: marked, text }
}

function extractVerseBlocks(content: string): VerseBlock[] {
  const doc = new DOMParser().parseFromString(content, 'text/html')
  const verses = Array.from(doc.querySelectorAll<HTMLElement>('.yv-v'))

  return verses
    .map((verse) => {
      const html = verse.innerHTML.trim()
      const label = verse.querySelector<HTMLElement>('.yv-vlbl, .vn')?.textContent?.trim() ?? ''
      const verseNumber = (verse.getAttribute('v')?.trim() ?? label).replace(/\D+/g, '')
      return {
        verse: verseNumber,
        html,
        text: verse.textContent?.trim() ?? '',
        strippedHtml: stripVerseLabel(html),
      }
    })
    .filter((verse) => verse.verse)
    .reduce<VerseBlock[]>((blocks, verse) => {
      const last = blocks[blocks.length - 1]
      if (last && last.verse === verse.verse) {
        last.html += ` ${verse.html}`
        last.text += ` ${verse.text}`
        last.strippedHtml += ` ${verse.strippedHtml}`
      } else {
        blocks.push(verse)
      }
      return blocks
    }, [])
}

function getCompareScrollTop(pane: HTMLElement, target: HTMLElement, focusLine = COMPARE_FOCUS_LINE): number {
  const paneRect = pane.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const targetTop = pane.scrollTop + (targetRect.top - paneRect.top) + targetRect.height / 2 - focusLine
  const maxScrollTop = Math.max(0, pane.scrollHeight - pane.clientHeight)
  return Math.max(0, Math.min(maxScrollTop, targetTop))
}

function splitVerseKey(activeKey: string): { section: string; verse: string } | null {
  const idx = activeKey.lastIndexOf(':')
  if (idx <= 0) return null
  return { section: activeKey.slice(0, idx), verse: activeKey.slice(idx + 1) }
}

type VersionMenuEntry = {
  id: number
  title: string
  localized_title?: string
  abbreviation?: string
  localized_abbreviation?: string
  language_tag?: string | null
  copyright?: string | null
  youversion_deep_link?: string | null
}

function findCompareTarget(pane: HTMLElement, section: string, verse: string): HTMLElement | null {
  const exact = pane.querySelector(`[data-section="${CSS.escape(section)}"][data-verse="${CSS.escape(verse)}"]`) as HTMLElement | null
  if (exact) return exact

  const targetNumber = Number(verse)
  if (Number.isNaN(targetNumber)) return null

  const candidates = Array.from(pane.querySelectorAll(`[data-section="${CSS.escape(section)}"][data-verse]`)) as HTMLElement[]
  let closest: HTMLElement | null = null
  let closestDistance = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const candidateVerse = candidate.dataset.verse
    if (!candidateVerse) continue
    const candidateNumber = Number(candidateVerse)
    if (Number.isNaN(candidateNumber)) continue
    const distance = Math.abs(candidateNumber - targetNumber)
    if (distance < closestDistance) {
      closestDistance = distance
      closest = candidate
    }
  }

  return closest
}

function findVerseTarget(pane: HTMLElement, section: string, verse: string): HTMLElement | null {
  const article = pane.querySelector(`article[data-section="${CSS.escape(section)}"]`) as HTMLElement | null
  if (!article) return null

  const exact = article.querySelector(`.yv-v[v="${CSS.escape(verse)}"]`) as HTMLElement | null
  if (exact) return exact

  const targetNumber = Number(verse)
  if (Number.isNaN(targetNumber)) return null

  const candidates = Array.from(article.querySelectorAll('.yv-v[v]')) as HTMLElement[]
  let closest: HTMLElement | null = null
  let closestDistance = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const candidateVerse = candidate.getAttribute('v')
    if (!candidateVerse) continue
    const candidateNumber = Number(candidateVerse)
    if (Number.isNaN(candidateNumber)) continue
    const distance = Math.abs(candidateNumber - targetNumber)
    if (distance < closestDistance) {
      closestDistance = distance
      closest = candidate
    }
  }

  return closest
}

function findCompareVerseAtFocus(
  pane: HTMLElement,
  readerView: ReaderView,
  focusLine: number,
): { section: string; verse: string } | null {
  const paneRect = pane.getBoundingClientRect()
  const focusY = paneRect.top + focusLine

  const candidates =
    readerView === 'html'
      ? (Array.from(pane.querySelectorAll('.yv-v[v]')) as HTMLElement[])
      : (Array.from(pane.querySelectorAll('article[data-verse]')) as HTMLElement[])

  let best: HTMLElement | null = null
  let bestDistance = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect()
    const distance = Math.abs(rect.top + rect.height / 2 - focusY)
    if (distance < bestDistance) {
      bestDistance = distance
      best = candidate
    }
  }

  if (!best) return null

  const verse = readerView === 'html' ? best.getAttribute('v') ?? '' : best.dataset.verse ?? ''
  const section =
    readerView === 'html'
      ? best.closest('article[data-section]')?.getAttribute('data-section') ?? ''
      : best.dataset.section ?? ''

  return { section, verse }
}

function stripVerseLabel(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
  const root = doc.body.firstElementChild
  if (!root) return html

  root.querySelectorAll('.yv-vlbl, .vn, .yv-v-num').forEach((node) => node.remove())
  return root.innerHTML.trim()
}

function formatChapterMarker(book: YouVersionBook | undefined, chapter: number): string {
  const label = (book?.id || book?.abbreviation || '').trim().replace(/\./g, '').replace(/\s+/g, '')
  return label ? `${label.toUpperCase()}.${chapter}` : String(chapter)
}

function formatReference(bookId: string, chapter: number, verse?: number, verseEnd?: number): string {
  const chapterPart = `${bookId}.${chapter}`
  if (verse === undefined) return chapterPart
  if (verseEnd !== undefined && verseEnd !== verse) return `${chapterPart}.${verse}-${verseEnd}`
  return `${chapterPart}.${verse}`
}

function clampChapter(book: YouVersionBook | undefined, requested: number): number {
  const chapters = book?.chapters ?? []
  if (!chapters.length) return requested
  const chapterIds = chapters
    .map((chapter) => Number(chapter.id || chapter.title))
    .filter((value) => Number.isFinite(value))
  if (!chapterIds.length) return requested
  const min = Math.min(...chapterIds)
  const max = Math.max(...chapterIds)
  return Math.min(Math.max(requested, min), max)
}

function getChapterTitle(book: YouVersionBook | undefined, chapter: number): string {
  if (!book) return String(chapter)
  const match = book.chapters?.find((entry) => Number(entry.id || entry.title) === chapter)
  return match?.title || String(chapter)
}

function chapterNumbers(book: YouVersionBook | undefined): number[] {
  return (book?.chapters ?? [])
    .map((chapter) => Number(chapter.id || chapter.title))
    .filter((value) => Number.isFinite(value))
}

function formatVersionLabel(version: { title: string; localized_title?: string; abbreviation?: string; localized_abbreviation?: string; language_tag?: string | null } | undefined): { title: string; subtitle: string } {
  if (!version) {
    return { title: 'Choose a Bible version', subtitle: 'Open the menu to switch translations' }
  }

  const subtitleParts = [version.localized_abbreviation || version.abbreviation || '', version.language_tag || ''].filter(Boolean)

  return {
    title: version.localized_title || version.title,
    subtitle: subtitleParts.join(' · '),
  }
}

// KJV (-1, bundled) and NLT (-2, streamed from api.bible with Tyndale's
// api.nlt.to as a fallback until it shuts down 2027-01-01) are
// defined in ./apiBibleVersions so the reader picker and the Wayfinder sky
// share one source of truth for these synthetic entries.
const LOCAL_KJV_VERSION_ID = LOCAL_KJV_VERSION.id
const LOCAL_NLT_VERSION_ID = LOCAL_NLT_VERSION.id

type VersionLike = {
  id: number
  title?: string
  abbreviation?: string
  localized_title?: string
  localized_abbreviation?: string
  language_tag?: string | null
}

function isKjvVersion(version: VersionLike | undefined): boolean {
  if (!version) return false
  const title = `${version.localized_title || version.title || ''} ${version.abbreviation || ''} ${version.localized_abbreviation || ''}`.toLowerCase()
  return version.id === LOCAL_KJV_VERSION_ID || /king james version/.test(title) || /\bkjv\b/.test(title)
}

function isNltVersion(version: VersionLike | undefined): boolean {
  if (!version) return false
  const title = `${version.localized_title || version.title || ''} ${version.abbreviation || ''} ${version.localized_abbreviation || ''}`.toLowerCase()
  return version.id === LOCAL_NLT_VERSION_ID || /living translation/.test(title) || /\bnlt\b/.test(title)
}

// Any synthetic (non-YouVersion) catalog entry uses a negative id -- KJV,
// NLT, and the API.Bible-only extras below (CSB, NKJV). These have no
// YouVersion book/chapter list to fetch, so they all use the shared local
// book navigation data instead.
function isLocalFallbackVersion(version: VersionLike | undefined): boolean {
  return typeof version?.id === 'number' && version.id < 0
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// KJV and NLT share the same standard versification, so both local
// fallbacks can reuse this same book/chapter structure derived from the
// app's bundled KJV corpus.
function buildLocalFallbackBooks(): YouVersionBook[] {
  const books = new Map<string, { title: string; chapters: Map<number, string[]> }>()
  for (const verse of getAllVerses()) {
    const entry = books.get(verse.book) ?? { title: verse.bookName || verse.book, chapters: new Map<number, string[]>() }
    const chapterVerses = entry.chapters.get(verse.chapter) ?? []
    chapterVerses.push(verse.text)
    entry.chapters.set(verse.chapter, chapterVerses)
    books.set(verse.book, entry)
  }

  return Array.from(books.entries()).map(([id, entry]) => ({
    id,
    title: entry.title,
    full_title: entry.title,
    abbreviation: id,
    chapters: Array.from(entry.chapters.keys())
      .sort((a, b) => a - b)
      .map((chapter) => ({ id: String(chapter), title: String(chapter) })),
  }))
}

function buildLocalKjvPassage(reference: ReaderReference, books: YouVersionBook[]): BiblePassage | null {
  const verses = getAllVerses().filter((verse) => verse.book === reference.bookId && verse.chapter === reference.chapter)
  if (!verses.length) return null

  const book = books.find((entry) => entry.id === reference.bookId)
  const referenceLabel = `${book?.title || book?.full_title || reference.bookId} ${reference.chapter}`
  const content = verses
    .map(
      (verse) =>
        `<div class="yv-v" v="${verse.verse}"><span class="yv-vlbl">${verse.verse}</span>${escapeHtml(verse.text)} </div>`,
    )
    .join('')

  return {
    id: `${reference.bookId}.${reference.chapter}`,
    content,
    reference: referenceLabel,
  }
}

// Filters the version picker down to the selected browse language. A version
// matches if its language_tag equals the selected code, or if the base
// language (the part before the first "-", e.g. "es-419" -> "es") matches.
// This keeps exact matching but still includes regional/variant versions under
// their base language without accidentally matching unrelated short codes
// like "ena" for "en". `language === null` means "all languages", so no
// filtering happens. The
// currently active version and any pinned versions always stay visible so
// switching the language filter never hides what's already selected/pinned.
function orderVersionsForBrowse(
  versions: readonly VersionMenuEntry[],
  language: string | null,
  activeVersionId?: number | null,
  pinnedVersionIds: readonly number[] = [],
): VersionMenuEntry[] {
  const preferred = language?.toLowerCase().trim() ?? ''
  const pinned = new Set(pinnedVersionIds)

  const matchesLanguage = (entry: VersionMenuEntry): boolean => {
    if (!preferred) return true
    if (entry.id === activeVersionId || pinned.has(entry.id)) return true
    const entryTag = entry.language_tag?.toLowerCase().trim() ?? ''
    const entryBase = entryTag.split('-')[0]
    return entryTag === preferred || entryBase === preferred
  }

  const score = (entry: VersionMenuEntry): number => {
    if (isLocalFallbackVersion(entry)) return 0
    if (pinned.has(entry.id)) return 1
    if (entry.id === activeVersionId) return 2
    return 3
  }

  return versions
    .filter(matchesLanguage)
    .sort((a, b) => {
      const groupDiff = score(a) - score(b)
      if (groupDiff !== 0) return groupDiff
      const titleA = (a.localized_title || a.title || a.abbreviation || '').toLowerCase()
      const titleB = (b.localized_title || b.title || b.abbreviation || '').toLowerCase()
      return titleA.localeCompare(titleB) || String(a.id).localeCompare(String(b.id))
    })
}

function formatChapterNavDestination(book: YouVersionBook | undefined, reference: ReaderReference | undefined, fallback: string): string {
  if (!reference || !book) return fallback
  return `${getBookLabel(book)} ${getChapterTitle(book, reference.chapter)}`
}

function ChapterNavButton({
  direction,
  label,
  destination,
  disabled,
  onClick,
  compact = false,
}: {
  direction: 'previous' | 'next'
  label: string
  destination: string
  disabled?: boolean
  onClick: () => void
  compact?: boolean
}) {
  const isPrevious = direction === 'previous'
  const MainIcon = isPrevious ? ChevronLeft : ChevronRight

  return (
    <button
      type="button"
      className={`yv-reader-chapter-nav-button ${isPrevious ? 'previous' : 'next'} ${compact ? 'compact' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={`${label}: ${destination}`}
    >
      <span className="yv-reader-chapter-nav-icon" aria-hidden="true">
        <MainIcon size={16} />
      </span>
      {!compact ? (
        <>
          <span className="yv-reader-chapter-nav-copy">
            <small>{label}</small>
            <strong>{destination}</strong>
          </span>
          <span className="yv-reader-chapter-nav-chevron" aria-hidden="true">
            {isPrevious ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </span>
        </>
      ) : null}
    </button>
  )
}

function nextOrPreviousChapter(
  books: YouVersionBook[],
  currentBookId: string,
  currentChapter: number,
  direction: 'previous' | 'next',
  resolveChapterNumbers: (book: YouVersionBook) => Promise<number[]>,
): Promise<ReaderReference | undefined> {
  const bookIndex = books.findIndex((book) => book.id === currentBookId)
  if (bookIndex < 0) return Promise.resolve(undefined)

  const currentBook = books[bookIndex]
  return resolveChapterNumbers(currentBook).then(async (numbers) => {
    const chapterIndex = numbers.indexOf(currentChapter)

    if (direction === 'previous') {
      if (chapterIndex > 0) {
        return { bookId: currentBook.id, chapter: numbers[chapterIndex - 1] }
      }
      if (bookIndex > 0) {
        const previousBook = books[bookIndex - 1]
        const previousNumbers = await resolveChapterNumbers(previousBook)
        const last = previousNumbers[previousNumbers.length - 1]
        if (last !== undefined) {
          return { bookId: previousBook.id, chapter: last }
        }
      }
    } else {
      if (chapterIndex >= 0 && chapterIndex < numbers.length - 1) {
        return { bookId: currentBook.id, chapter: numbers[chapterIndex + 1] }
      }
      if (bookIndex >= 0 && bookIndex < books.length - 1) {
        const nextBook = books[bookIndex + 1]
        return { bookId: nextBook.id, chapter: 1 }
      }
    }

    return undefined
  })
}

type MarkButtonProps = {
  verseId: string
  yvPassageId: string
  isBookmarked: boolean
  isHighlighted: boolean
  highlightColor?: string
  hasNote?: boolean
  reference?: string
  subtitle?: string
  verseText?: string
  onToggleBookmark: (verseId: string, yvPassageId?: string) => void
  onToggleHighlight: (verseId: string, yvPassageId?: string, color?: string) => void
  onAddNote?: () => void
  onCopy?: () => void
  onShare?: () => void
}

function MarkButton({ hasNote, onAddNote }: MarkButtonProps) {
  // Touch devices use long-press only; fine pointers get the button, plus a
  // note shortcut when the verse has a note.
  const [isCoarse] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  )
  // The mark/highlighter button was removed — the right-click menu covers
  // bookmark/highlight/note. The pencil stays as the note indicator.
  if (isCoarse || !hasNote || !onAddNote) return null

  return (
    <div className='yv-reader-verse-mark'>
      <button
        type='button'
        className='yv-reader-verse-mark-button yv-reader-verse-note-button'
        title='Edit note'
        aria-label='Edit note'
        onClick={(e) => {
          e.stopPropagation()
          onAddNote()
        }}
      >
        <PenLine size={14} />
      </button>
    </div>
  )
}

export default function YouVersionReaderTab({
  selectedId,
  readerOpenSeq,
  readerTargetReference,
  readerTargetVersionId,
  sharedVersionId,
  onSelect,
  bookmarks,
  onToggleBookmark,
  highlights,
  onToggleHighlight,
  notes,
  onSaveNote,
  onAddToSermon,
  audioUrl,
  audioPlaying,
  audioLoading,
  audioTitle,
  onToggleAudio,
  onVersionChange,
  onLastReadChange,
}: {
  selectedId: string | null
  readerOpenSeq: number
  readerTargetReference: { bookId: string; chapter: number; verse: number } | null
  readerTargetVersionId: number | null
  // The app-wide selected translation (Wayfinder star picks live here).
  // Without it the reader initialized from its saved preference and
  // back-propped that over the Wayfinder's pick on every mount.
  sharedVersionId?: number | null
  onSelect: (id: string) => void
  bookmarks: Bookmark[]
  onToggleBookmark: (verseId: string, versionId?: string, versionAbbreviation?: string) => void
  highlights: Highlight[]
  onToggleHighlight: (verseId: string, versionId?: string, versionAbbreviation?: string, color?: string) => void
  notes?: Note[]
  onSaveNote?: (verseId: string, body: string) => void
  // Adds the verse to a sermon's trail in the Forge (picker opens upstream).
  onAddToSermon?: (verseId: string) => void
  audioUrl?: string
  audioPlaying?: boolean
  audioLoading?: boolean
  audioTitle?: string
  onToggleAudio?: () => void
  onVersionChange?: (version: { id: number; name: string; abbreviation: string }) => void
  onLastReadChange?: (bookId: string, chapter: number, bookName: string) => void
}) {
  const { t, language } = useI18n()
  const { tagPositionsByVerseId } = useEntityData()
  const hasEntityData = Object.keys(tagPositionsByVerseId).length > 0
  const { auth, signOut, userInfo } = useYVAuth()

  useEffect(() => {
    if (hasEntityData) {
      sectionCacheRef.current.clear()
    }
  }, [hasEntityData])
  const userId = userInfo?.userId
  const userIdRef = useRef<string | undefined>(userId)
  const [versionBrowseLanguagePreference, setVersionBrowseLanguagePreference] = useState(() => getVersionBrowseLanguagePreference(userId))
  const [pinnedVersionIds, setPinnedVersionIdsState] = useState<number[]>(() => getPinnedVersionIds(userId))

  useEffect(() => {
    userIdRef.current = userInfo?.userId
  }, [userInfo])

  useEffect(() => {
    const syncLanguagePreference = () => setVersionBrowseLanguagePreference(getVersionBrowseLanguagePreference(userIdRef.current))
    syncLanguagePreference()
    window.addEventListener(VERSION_BROWSE_LANGUAGE_CHANGED_EVENT, syncLanguagePreference as EventListener)
    window.addEventListener('storage', syncLanguagePreference)
    return () => {
      window.removeEventListener(VERSION_BROWSE_LANGUAGE_CHANGED_EVENT, syncLanguagePreference as EventListener)
      window.removeEventListener('storage', syncLanguagePreference)
    }
  }, [])

  useEffect(() => {
    const syncPinnedVersions = (event?: Event) => {
      if (event && event.type !== 'storage') {
        const detail = (event as CustomEvent<number[]>).detail
        if (Array.isArray(detail)) {
          setPinnedVersionIdsState(detail.filter((value) => Number.isFinite(value)))
          return
        }
      }
      setPinnedVersionIdsState(getPinnedVersionIds(userIdRef.current))
    }
    syncPinnedVersions()
    window.addEventListener(VERSION_PINNED_CHANGED_EVENT, syncPinnedVersions as EventListener)
    window.addEventListener('storage', syncPinnedVersions)
    return () => {
      window.removeEventListener(VERSION_PINNED_CHANGED_EVENT, syncPinnedVersions as EventListener)
      window.removeEventListener('storage', syncPinnedVersions)
    }
  }, [userId])

  const readerBodyRef = useRef<HTMLDivElement | null>(null)
  const versionMenuRef = useRef<HTMLDivElement | null>(null)
  const initialSelectedVerse = useMemo(() => (selectedId ? findVerse(selectedId) : undefined), [selectedId])
  // Last-read spot: persisted on scroll-settle so the reader reopens at the
  // chapter and verse the user was actually looking at.
  const restoredPosition = useMemo(() => {
    try {
      const raw = getUserPreference(userId, READER_POSITION_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as { bookId?: string; chapter?: number; verse?: number }
      return parsed.bookId && parsed.chapter ? { bookId: parsed.bookId, chapter: parsed.chapter, verse: parsed.verse } : null
    } catch {
      return null
    }
    // Mount-time snapshot only — the position is re-read when the reader remounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [localError, setLocalError] = useState('')
  const [versionId, setVersionId] = useState<number | null>(() => {
    // The shared app-wide pick comes first — openVerseInReader syncs it to
    // the explicit target on versioned opens, so a fresh target and the
    // shared id always agree; a STALE target must not outrank a newer
    // Wayfinder pick. Saved preference is only the last resort.
    if (sharedVersionId) return sharedVersionId
    if (readerTargetVersionId !== null && readerTargetVersionId !== 0) return readerTargetVersionId
    const saved = Number(getUserPreference(userId, READER_VERSION_KEY))
    return Number.isFinite(saved) && saved !== 0 ? saved : null
  })
  // Adopt external shared-version changes while mounted (no-op right after
  // our own onVersionChange back-prop, since the ids already agree).
  useEffect(() => {
    if (sharedVersionId) setVersionId((current) => (current === sharedVersionId ? current : sharedVersionId))
  }, [sharedVersionId])
  const [bookId, setBookId] = useState(() => initialSelectedVerse?.book ?? restoredPosition?.bookId ?? getUserPreference(userId, READER_BOOK_KEY) ?? '')
  const [chapter, setChapter] = useState(() => {
    const saved = initialSelectedVerse?.chapter ?? restoredPosition?.chapter ?? Number(getUserPreference(userId, READER_CHAPTER_KEY))
    return Number.isFinite(saved) && saved > 0 ? saved : 1
  })
  const [readerView, setReaderView] = useState<ReaderView>(() => {
    const saved = getUserPreference(userId, READER_VIEW_KEY) ?? getUserPreference(userId, 'bible-study-yv-mode')
    if (saved === 'html' || saved === 'chapter' || saved === 'verse') return saved
    if (saved === 'verseFlow') return 'verse'
    if (saved === 'text') return 'chapter'
    return 'html'
  })
  const [testamentFilter, setTestamentFilter] = useState<TestamentFilter>('all')
  const [referenceInput, setReferenceInput] = useState(() =>
    initialSelectedVerse ? `${initialSelectedVerse.bookName} ${initialSelectedVerse.chapter}:${initialSelectedVerse.verse}` : getUserPreference(userId, READER_INPUT_KEY) ?? '',
  )
  const [navWidth, setNavWidth] = useState<number>(() => {
    const saved = Number(getUserPreference(userId, READER_NAV_WIDTH_KEY))
    return Number.isFinite(saved) && saved >= MIN_NAV_WIDTH ? saved : DEFAULT_NAV_WIDTH
  })
  const [versionMenuOpen, setVersionMenuOpen] = useState(false)
  const [versionSearchQuery, setVersionSearchQuery] = useState('')
  const [compareVersionSearchQuery, setCompareVersionSearchQuery] = useState('')
  const [hoveredVerse, setHoveredVerse] = useState<{ section: string; verse: string } | null>(null)
  const [compareOpen, setCompareOpen] = useState(() => getUserPreference(userId, READER_COMPARE_OPEN_KEY) === 'true')
  const [autoScrollEnabled, setAutoScrollEnabled] = useState(() => {
    const saved = getUserPreference(userId, READER_AUTOSCROLL_KEY)
    return saved === null ? !compareOpen : saved === 'true'
  })
  const [redLetterEnabled, setRedLetterEnabled] = useState(() => {
    const saved = getUserPreference(userId, READER_RED_LETTER_KEY)
    return saved === null ? true : saved === 'true'
  })
  const [entityHighlightsEnabled, setEntityHighlightsEnabled] = useState(() => {
    const saved = getUserPreference(userId, READER_ENTITY_HIGHLIGHTS_KEY)
    return saved === null ? false : saved === 'true'
  })
  useEffect(() => {
    const saved = getUserPreference(userId, READER_ENTITY_HIGHLIGHTS_KEY)
    setEntityHighlightsEnabled(saved === null ? false : saved === 'true')
  }, [userId])
  const [hoverHighlightEnabled, setHoverHighlightEnabled] = useState(() => {
    const saved = getUserPreference(userId, READER_HOVER_HIGHLIGHT_KEY)
    return saved === 'true'
  })
  const [compareVersionMenuOpen, setCompareVersionMenuOpen] = useState(false)
  const [compareVersionId, setCompareVersionId] = useState<number | null>(() => {
    const saved = Number(getUserPreference(userId, READER_COMPARE_KEY))
    return Number.isFinite(saved) && saved !== 0 ? saved : null
  })

  // YouVersion's auth state can briefly flicker (userInfo -> undefined ->
  // userInfo again) during silent token refreshes, without the user actually
  // signing out. userId is keyed into every stored preference, so naively
  // re-running this hydration on every userId change would snap the reader
  // back to whatever was last saved under the *other* bucket (e.g. the
  // anonymous bucket's old book/chapter) mid-read, then back again on the
  // next flicker -- visible as the reader repeatedly jumping between two
  // books/chapters. Only hydrate once per distinct userId value actually
  // seen, so a value flickering back to one we've already processed is a
  // no-op instead of another reset.
  const hydratedUserIdsRef = useRef<Set<string | undefined>>(new Set([userId]))
  useEffect(() => {
    if (hydratedUserIdsRef.current.has(userId)) return
    hydratedUserIdsRef.current.add(userId)

    const savedVersion = Number(getUserPreference(userId, READER_VERSION_KEY))
    setVersionId(Number.isFinite(savedVersion) && savedVersion !== 0 ? savedVersion : null)
    const savedView = getUserPreference(userId, READER_VIEW_KEY) ?? getUserPreference(userId, 'bible-study-yv-mode')
    setReaderView(
      savedView === 'html' || savedView === 'chapter' || savedView === 'verse'
        ? savedView
        : savedView === 'verseFlow'
          ? 'verse'
          : savedView === 'text'
            ? 'chapter'
            : 'html',
    )
    const savedNavWidth = Number(getUserPreference(userId, READER_NAV_WIDTH_KEY))
    setNavWidth(Number.isFinite(savedNavWidth) && savedNavWidth >= MIN_NAV_WIDTH ? savedNavWidth : DEFAULT_NAV_WIDTH)
    const savedCompareOpen = getUserPreference(userId, READER_COMPARE_OPEN_KEY) === 'true'
    setCompareOpen(savedCompareOpen)
    const savedAutoScroll = getUserPreference(userId, READER_AUTOSCROLL_KEY)
    setAutoScrollEnabled(savedAutoScroll === null ? !savedCompareOpen : savedAutoScroll === 'true')
    const savedRedLetter = getUserPreference(userId, READER_RED_LETTER_KEY)
    setRedLetterEnabled(savedRedLetter === null ? true : savedRedLetter === 'true')
    const savedEntity = getUserPreference(userId, READER_ENTITY_HIGHLIGHTS_KEY)
    setEntityHighlightsEnabled(savedEntity === null ? false : savedEntity === 'true')
    const savedHover = getUserPreference(userId, READER_HOVER_HIGHLIGHT_KEY)
    setHoverHighlightEnabled(savedHover === 'true')
    const savedCompareVersion = Number(getUserPreference(userId, READER_COMPARE_KEY))
    setCompareVersionId(Number.isFinite(savedCompareVersion) ? savedCompareVersion : null)
  }, [userId])

  const [compareSections, setCompareSections] = useState<CompareSection[]>([])
  const compareCurrentPassage = useMemo(() => compareSections[0]?.currentPassage ?? null, [compareSections])
  const comparePassage = useMemo(() => compareSections[0]?.comparePassage ?? null, [compareSections])
  const compareSourceVersionId = useMemo(() => compareSections[0]?.compareSourceVersionId ?? compareVersionId, [compareSections, compareVersionId])
  const [compareLoading, setCompareLoading] = useState(false)
  const [compareError, setCompareError] = useState('')
  const [bookIntroOpen, setBookIntroOpen] = useState(false)
  const [bookIntroHtml, setBookIntroHtml] = useState('')
  const [bookIntroLoading, setBookIntroLoading] = useState(false)
  const [bookIntroError, setBookIntroError] = useState('')
  const [bookIntroReference, setBookIntroReference] = useState('')
  const compareCurrentPaneRef = useRef<HTMLElement | null>(null)
  const compareComparePaneRef = useRef<HTMLElement | null>(null)
  const compareVersionMenuRef = useRef<HTMLDivElement | null>(null)
  const compareLoadingMoreRef = useRef(false)
  // Tracks the verseId we just asked the parent to select via onSelect(), so
  // the effect below can tell "this selectedVerse update is the round-trip
  // for our own navigation" apart from "the parent's selectedVerse prop just
  // hasn't caught up yet". Without this, an in-flight (stale) selectedVerse
  // from a previous, unrelated selection could get misread as confirmation
  // of the new one and get written into referenceInput -- which then poisons
  // anchorReference/navigationReference (used for prev/next chapter nav)
  // with the wrong book/chapter even though the visible passage content
  // (driven by bookId/chapter state directly) already updated correctly.
  const pendingReaderSelectionIdRef = useRef<string | null>(null)
  const lastSelectedVerseIdRef = useRef<string | null>(null)
  const compareSelectionScrollKeyRef = useRef('')

  const bibleClient = useBibleClient()
  const chapterNumbersCacheRef = useRef<Map<string, number[]>>(new Map())
  const sectionCacheRef = useRef<Map<string, ReaderSection>>(new Map())
  const passageShellRef = useRef<HTMLDivElement | null>(null)
  const fontSizeRef = useRef<number>(1.02)
  const pinchStartRef = useRef<{ dist: number; size: number }>({ dist: 0, size: 1.02 })
  const sectionRefs = useRef<Map<string, HTMLElement | null>>(new Map())
  const loadingMoreRef = useRef(false)
  const hasPrimedScrollRef = useRef(false)
  const persistPositionTimerRef = useRef<number | null>(null)
  const isSyncingScrollRef = useRef(false)
  const suppressChromeHideUntilRef = useRef(0)
  const [sections, setSections] = useState<ReaderSection[]>([])
  const [focusedSectionKey, setFocusedSectionKey] = useState('')
  const [focusedPassage, setFocusedPassage] = useState<{ bookId: string; chapter: number } | null>(null)
  const [focusedVerseLabel, setFocusedVerseLabel] = useState('')
  const [isLoadingSections, setIsLoadingSections] = useState(false)
  const [targetVerse, setTargetVerse] = useState<{ bookId: string; chapter: number; verse: number } | null>(() =>
    restoredPosition?.verse
      ? { bookId: restoredPosition.bookId, chapter: restoredPosition.chapter, verse: restoredPosition.verse }
      : null,
  )
  const [availableVersions, setAvailableVersions] = useState<BibleVersion[]>([])
  const [versionsLoading, setVersionsLoading] = useState(true)
  const [versionsError, setVersionsError] = useState<Error | null>(null)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      setVersionsLoading(true)
      setVersionsError(null)
      try {
        const cached = await getCachedData<BibleVersion[]>(ALL_VERSIONS_CACHE_KEY)
        if (cached?.length) {
          if (!cancelled) {
            setAvailableVersions(cached)
            setVersionsLoading(false)
          }
          return
        }
      } catch {
        // IndexedDB is optional; fall through to a live fetch.
      }
      let versionsFetchedSoFar: BibleVersion[] = []
      try {
        const all = await fetchAllBibleVersions(bibleClient, (versionsSoFar) => {
          versionsFetchedSoFar = versionsSoFar
          if (cancelled) return
          setAvailableVersions(versionsSoFar)
          // Let the reader render as soon as the first page arrives instead
          // of blocking on the full multi-second, multi-page fetch.
          setVersionsLoading(false)
        })
        if (cancelled) return
        setAvailableVersions(all)
        void setCachedData(ALL_VERSIONS_CACHE_KEY, all)
          .then(() => window.dispatchEvent(new CustomEvent(ALL_VERSIONS_CACHE_UPDATED_EVENT, { detail: all.length })))
          .catch(() => {})
      } catch (error) {
        if (!cancelled && !versionsFetchedSoFar.length) {
          setVersionsError(error instanceof Error ? error : new Error(String(error)))
        }
      } finally {
        if (!cancelled) setVersionsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bibleClient])
  useEffect(() => {
    if (!versionMenuOpen) return

    const onClick = (event: MouseEvent) => {
      const menu = versionMenuRef.current
      if (!menu || menu.contains(event.target as Node)) return
      setVersionMenuOpen(false)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setVersionMenuOpen(false)
    }

    window.addEventListener('click', onClick)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('click', onClick)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [versionMenuOpen])

  useEffect(() => {
    if (!versionMenuOpen) setVersionSearchQuery('')
  }, [versionMenuOpen])

  useEffect(() => {
    if (!compareVersionMenuOpen) setCompareVersionSearchQuery('')
  }, [compareVersionMenuOpen])

  useEffect(() => {
    if (compareOpen) {
      setVersionMenuOpen(false)
    }
  }, [compareOpen])

  useEffect(() => {
    if (!compareOpen) {
      setCompareVersionMenuOpen(false)
    }
  }, [compareOpen])

  useEffect(() => {
    if (!compareVersionMenuOpen) return

    const menu = compareVersionMenuRef.current

    const onClick = (event: MouseEvent) => {
      if (!menu || menu.contains(event.target as Node)) return
      setCompareVersionMenuOpen(false)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCompareVersionMenuOpen(false)
    }

    window.addEventListener('click', onClick)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('click', onClick)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [compareVersionMenuOpen])

  const localFallbackBooks = useMemo(() => buildLocalFallbackBooks(), [])
  // Only versions explicitly confirmed broken (partial-Bible translations
  // missing books/chapters, verified directly against the API) are hidden.
  // Untested versions -- e.g. every non-English translation, since the probe
  // only checks English -- are shown and rely on resolveVersionSources plus
  // the reader's per-passage/per-pane error handling at read time.
  const excludedVersionIdSet = useMemo(() => new Set(EXCLUDED_VERSION_IDS), [])
  const catalogVersions = useMemo(() => {
    const all = [
      LOCAL_KJV_VERSION,
      LOCAL_NLT_VERSION,
      ...EXTRA_VERSIONS,
      ...availableVersions.filter(
        (entry) => !isLocalFallbackVersion(entry) && !excludedVersionIdSet.has(entry.id),
      ),
    ] as VersionMenuEntry[]
    // Collapse the same translation arriving under two ids (synthetic extra
    // vs catalog entry — NIV vs NIV11, GNV vs enggnv, …) on canonical
    // abbreviation; the catalog entry wins ties since it supports
    // highlights/sync. Extras with no catalog twin stay. Scoped to language:
    // the wildcard catalog's Thai "KJV" (175) and Luo "NLT" (2652) are
    // different bibles and must not evict the English KJV/NLT.
    const byAbbr = new Map<string, VersionMenuEntry>()
    for (const entry of all) {
      const canon = canonVersionAbbr(entry.localized_abbreviation ?? entry.abbreviation ?? '')
      const lang = (entry.language_tag ?? '').toLowerCase().split('-')[0]
      const bucket = canon ? `${lang}:${canon}` : `id:${entry.id}`
      const prev = byAbbr.get(bucket)
      if (!prev || (prev.id < 0 && entry.id > 0)) byAbbr.set(bucket, entry)
    }
    const deduped = [...byAbbr.values()]
    return deduped.sort((a, b) => {
      const aLabel = (a.localized_title || a.title || a.abbreviation || '').toLowerCase()
      const bLabel = (b.localized_title || b.title || b.abbreviation || '').toLowerCase()
      return aLabel.localeCompare(bLabel)
    })
  }, [availableVersions, excludedVersionIdSet])
  const pinnedVersionIdSet = useMemo(() => new Set(pinnedVersionIds), [pinnedVersionIds])
  const resolvedBrowseLanguage = resolveVersionBrowseLanguagePreference(versionBrowseLanguagePreference, language)
  const browseVersions = useMemo(
    () => orderVersionsForBrowse(catalogVersions, resolvedBrowseLanguage, versionId, pinnedVersionIds),
    [catalogVersions, pinnedVersionIds, resolvedBrowseLanguage, versionId],
  )

  useEffect(() => {
    if (!browseVersions.length) return
    setVersionId((current) => {
      if (current && browseVersions.some((entry) => entry.id === current)) return current
      return browseVersions[0].id
    })
  }, [browseVersions])

  const resolvedVersionId = useMemo(
    () => {
      const preferred = versionId ?? browseVersions[0]?.id ?? catalogVersions[0]?.id ?? 111
      return catalogVersions.find((v) => v.id === preferred)?.id ?? browseVersions[0]?.id ?? catalogVersions[0]?.id ?? preferred
    },
    [browseVersions, catalogVersions, versionId],
  )
  const selectedVersion = useMemo(
    () => catalogVersions.find((entry) => entry.id === resolvedVersionId) ?? browseVersions[0] ?? catalogVersions[0],
    [browseVersions, catalogVersions, resolvedVersionId],
  )
  const isLocalFallbackSelected = isLocalFallbackVersion(selectedVersion)
  const { version, loading: versionLoading, error: versionError } = useVersion(resolvedVersionId ?? 1, {
    enabled: resolvedVersionId !== null && !isLocalFallbackSelected,
  })
  const selectedVersionLabel = useMemo(() => {
    if (!selectedVersion) return ''
    return selectedVersion.localized_abbreviation || selectedVersion.abbreviation || selectedVersion.localized_title || selectedVersion.title
  }, [selectedVersion])
  useEffect(() => {
    if (selectedVersion && onVersionChange) {
      onVersionChange({ id: selectedVersion.id, name: selectedVersion.localized_title || selectedVersion.title, abbreviation: selectedVersionLabel })
    }
  }, [selectedVersion, onVersionChange, selectedVersionLabel])
  const compareBrowseVersions = useMemo(
    () => orderVersionsForBrowse(catalogVersions, resolvedBrowseLanguage, compareVersionId, pinnedVersionIds),
    [catalogVersions, pinnedVersionIds, resolvedBrowseLanguage, compareVersionId],
  )
  const compareVersion = useMemo(
    () => catalogVersions.find((entry) => entry.id === compareVersionId),
    [catalogVersions, compareVersionId],
  )
  const compareAvailableVersions = catalogVersions
  const { books: booksCollection, loading: booksLoading, error: booksError } = useBooks(resolvedVersionId ?? 1, {
    enabled: resolvedVersionId !== null && !isLocalFallbackSelected,
  })
  const books = useMemo(() => {
    if (!isLocalFallbackSelected) return booksCollection?.data ?? []
    const canon = (selectedVersion as ApiBibleVersionEntry | undefined)?.canon
    if (canon === 'ot') return localFallbackBooks.slice(0, 39)
    if (canon === 'nt') return localFallbackBooks.slice(39)
    return localFallbackBooks
  }, [isLocalFallbackSelected, localFallbackBooks, booksCollection?.data, selectedVersion])
  const currentBook = useMemo(() => books.find((book) => book.id === bookId) ?? books[0], [books, bookId])
  const currentBookWithChapters = useMemo(
    () => (currentBook ? { ...currentBook, chapters: currentBook.chapters ?? [] } : undefined),
    [currentBook],
  )
  const { chapters: chaptersCollection, loading: chaptersLoading, error: chaptersError } = useChapters(
    resolvedVersionId ?? 1,
    currentBook?.id ?? '',
    {
      enabled: resolvedVersionId !== null && Boolean(currentBook?.id) && !isLocalFallbackSelected,
    },
  )
  const resolvedChapters = useMemo(
    () => (!chaptersLoading && chaptersCollection?.data ? chaptersCollection.data : currentBookWithChapters?.chapters ?? []),
    [chaptersCollection?.data, chaptersLoading, currentBookWithChapters?.chapters],
  )
  const currentIndexBook = useMemo(
    () => (currentBookWithChapters ? { ...currentBookWithChapters, chapters: resolvedChapters } : books[0]),
    [books, currentBookWithChapters, resolvedChapters],
  )
  useEffect(() => {
    setBookIntroOpen(false)
    setBookIntroHtml('')
    setBookIntroError('')
    setBookIntroReference('')
  }, [currentIndexBook?.id, resolvedVersionId])
  const currentChapter = useMemo(() => clampChapter(currentIndexBook, chapter), [currentIndexBook, chapter])
  const parsedReference = useMemo(() => parseReaderReference(referenceInput, books), [referenceInput, books])
  const versionTitle = selectedVersion?.localized_title || selectedVersion?.title || version?.localized_title || version?.title || 'Bible Reader'
  const passageLabel = currentIndexBook ? `${getBookLabel(currentIndexBook)} ${getChapterTitle(currentIndexBook, currentChapter)}` : 'Choose a book'
  const currentVersionLabel = formatVersionLabel(selectedVersion)
  const anchorReference = useMemo<ReaderReference | undefined>(
    () => parsedReference ?? (currentIndexBook ? { bookId: currentIndexBook.id, chapter: currentChapter } : undefined),
    [parsedReference, currentIndexBook, currentChapter],
  )
  const anchorReferenceKey = useMemo(
    () => (anchorReference ? formatReference(anchorReference.bookId, anchorReference.chapter, anchorReference.verse, anchorReference.verseEnd) : ''),
    [anchorReference],
  )
  const currentReference = anchorReferenceKey
  const highlightsPassageId = useMemo(
    () => (anchorReference ? `${anchorReference.bookId}.${anchorReference.chapter}` : ''),
    [anchorReference],
  )
  const compareVersionLabel = formatVersionLabel(compareVersion)
  const highlightsEnabled = auth.isAuthenticated && resolvedVersionId !== null && highlightsPassageId !== '' && !isLocalFallbackSelected
  const {
    highlights: remoteHighlights,
    loading: highlightsLoading,
    error: highlightsError,
    refetch: refetchHighlights,
    createHighlight,
    deleteHighlight,
  } = useHighlights(
    {
      version_id: resolvedVersionId ?? 1,
      passage_id: highlightsPassageId || 'GEN.1',
    },
    { enabled: highlightsEnabled },
  )
  const targetReference = readerTargetReference
  const targetVerseId = useMemo(() => {
    if (!targetReference) return null
    return `${targetReference.bookId}.${targetReference.chapter}.${targetReference.verse}`
  }, [targetReference])
  const activeSection = useMemo(
    () => sections.find((section) => section.key === focusedSectionKey) ?? sections[0] ?? null,
    [focusedSectionKey, sections],
  )

  const [allVerses, setAllVerses] = useState<ReturnType<typeof getAllVerses>>(() => getAllVerses())
  useEffect(() => {
    const handle = () => setAllVerses(getAllVerses())
    window.addEventListener('bible-loaded', handle)
    if (getAllVerses().length === 0) {
      void loadBible().then(handle)
    } else {
      handle()
    }
    return () => window.removeEventListener('bible-loaded', handle)
  }, [])

  const bookCodeById = useMemo(() => {
    const nameToCode = new Map<string, string>()
    const usfmToCode = new Map<string, string>()
    for (const verse of allVerses) {
      if (!nameToCode.has(verse.bookName)) {
        nameToCode.set(verse.bookName, verse.book)
      }
      if (!usfmToCode.has(verse.book.toUpperCase())) {
        usfmToCode.set(verse.book.toUpperCase(), verse.book)
      }
    }
    return Object.fromEntries(
      books.map((book) => {
        const code =
          nameToCode.get(book.title) ||
          (book.abbreviation ? nameToCode.get(book.abbreviation) : undefined) ||
          usfmToCode.get(book.id.toUpperCase()) ||
          book.id
        return [book.id, code]
      }),
    )
  }, [books, allVerses])
  useEffect(() => {
    setYvToLocalMap(bookCodeById)
  }, [bookCodeById])
  const yvBookByCode = useMemo(() => {
    const map: Record<string, string> = {}
    for (const [yv, code] of Object.entries(bookCodeById)) {
      if (!map[code]) map[code] = yv
    }
    return map
  }, [bookCodeById])
  const bookNumberById = useMemo(() => {
    const canonicalByCode = new Map<string, number>()
    const seen = new Set<string>()
    for (const v of allVerses) {
      if (seen.has(v.book)) continue
      seen.add(v.book)
      canonicalByCode.set(v.book, seen.size)
    }
    const map: Record<string, number> = {}
    for (const [id, code] of Object.entries(bookCodeById)) {
      const number = canonicalByCode.get(code)
      if (number) map[id] = number
    }
    return map
  }, [allVerses, bookCodeById])
  const selectedVerse = useMemo(() => {
    if (!selectedId) return undefined
    const direct = findVerse(selectedId)
    if (direct) return direct
    const [book, ...rest] = selectedId.split('.')
    const alt = bookCodeById?.[book] || yvBookByCode?.[book]
    if (alt && alt !== book) return findVerse(`${alt}.${rest.join('.')}`)
    return undefined
  }, [selectedId, bookCodeById, yvBookByCode])
  const readerVersionId = versionId ? String(versionId) : ''
  const bookmarkedIds = useMemo(() => {
    const set = new Set<string>()
    for (const b of bookmarks) {
      if (b.versionId !== readerVersionId) continue
      const [book, ...rest] = b.verseId.split('.')
      const chapterVerse = rest.join('.')
      set.add(b.verseId)
      const alt = bookCodeById?.[book] || yvBookByCode?.[book]
      if (alt && alt !== book) set.add(`${alt}.${chapterVerse}`)
    }
    return set
  }, [bookmarks, readerVersionId, bookCodeById, yvBookByCode])
  const highlightedVerseIds = useMemo(() => {
    const set = new Set<string>()
    for (const h of highlights) {
      if (h.versionId !== readerVersionId) continue
      const [book, ...rest] = h.verseId.split('.')
      const chapterVerse = rest.join('.')
      set.add(h.verseId)
      const alt = bookCodeById?.[book] || yvBookByCode?.[book]
      if (alt && alt !== book) set.add(`${alt}.${chapterVerse}`)
    }
    return set
  }, [highlights, readerVersionId, bookCodeById, yvBookByCode])
  const highlightColors = useMemo(() => {
    const map: Record<string, string> = {}
    for (const h of highlights) {
      if (h.versionId !== readerVersionId) continue
      const [book, ...rest] = h.verseId.split('.')
      const chapterVerse = rest.join('.')
      map[h.verseId] = h.color
      const alt = bookCodeById?.[book] || yvBookByCode?.[book]
      if (alt && alt !== book) map[`${alt}.${chapterVerse}`] = h.color
    }
    return map
  }, [highlights, readerVersionId, bookCodeById, yvBookByCode])
  const noteByVerseId = useMemo(() => {
    const map: Record<string, string> = {}
    for (const n of notes ?? []) map[n.verseId] = n.body
    return map
  }, [notes])
  const bookNameById = useMemo(
    () => Object.fromEntries(books.map((book) => [book.id, book.title || book.abbreviation || book.id])),
    [books],
  )

  // Shared verse-mark plumbing for the compare/detail menus — same shape as
  // ReaderPassageStack so every mark menu shows reference, passage text,
  // and the same action set app-wide.
  const [yvNoteEdit, setYvNoteEdit] = useState<{ localVerseId: string; body: string; reference: string; verseText?: string } | null>(null)
  const [yvCopiedToast, setYvCopiedToast] = useState(false)

  const yvVersionLabel = selectedVersionLabel || versionTitle
  const yvReferenceFor = (yvPassageId?: string) => {
    if (!yvPassageId) return undefined
    const parts = yvPassageId.split('.')
    const book = parts.shift() ?? ''
    return `${bookNameById[book] ?? bookCodeById[book] ?? book} ${parts.join(':')}`
  }
  const yvToLocalVerseId = (yvPassageId: string) => {
    const parts = yvPassageId.split('.')
    const book = parts.shift() ?? ''
    return `${bookCodeById[book] ?? book}.${parts.join('.')}`
  }
  const yvCopyVerse = (text: string, ref?: string) => {
    const body = `${text}\n— ${ref ?? ''}${yvVersionLabel ? ` (${yvVersionLabel})` : ''}`
    void navigator.clipboard?.writeText(body).catch(() => {})
    setYvCopiedToast(true)
    window.setTimeout(() => setYvCopiedToast(false), 1600)
  }
  const yvShareVerse = (text: string, ref?: string) => {
    const body = `${text}\n— ${ref ?? ''}${yvVersionLabel ? ` (${yvVersionLabel})` : ''}`
    if (navigator.share) {
      void navigator.share({ text: body }).catch(() => {})
    } else {
      yvCopyVerse(text, ref)
    }
  }
  const openYvNoteEditor = (localVerseId: string, yvPassageId?: string, verseText?: string) => {
    setYvNoteEdit({
      localVerseId,
      body: noteByVerseId[localVerseId] ?? '',
      reference: yvReferenceFor(yvPassageId) ?? localVerseId,
      verseText,
    })
  }

  const compareSectionsHtml = useMemo(
    () =>
      compareSections.map((section) => ({
        ...section,
        currentHtml: applyHighlightsToHtml(
          section.currentHtml,
          section.bookId,
          section.chapter,
          bookCodeById,
          highlightedVerseIds,
          bookmarkedIds,
          highlightColors,
        ),
        compareHtml: applyHighlightsToHtml(
          section.compareHtml,
          section.bookId,
          section.chapter,
          bookCodeById,
          highlightedVerseIds,
          bookmarkedIds,
          highlightColors,
        ),
      })),
    [compareSections, bookCodeById, highlightedVerseIds, bookmarkedIds, highlightColors],
  )

  useEffect(() => {
    if (!remoteHighlights?.data?.length || !resolvedVersionId) return
    const all = getAllVerses()
    if (!all.length) return
    const versionId = String(resolvedVersionId)
    const unseen: { verseId: string; color?: string }[] = []
    for (const h of remoteHighlights.data) {
      const parts = h.passage_id.split('.')
      const bookId = parts[0]
      const chapter = Number(parts[1])
      const verse = Number(parts[2]?.split('-')[0])
      if (!bookId || !Number.isFinite(chapter) || !Number.isFinite(verse)) continue
      const localBookCode = bookCodeById[bookId.toUpperCase()] ?? bookId.toUpperCase()
      const match = all.find((v) => v.book === localBookCode && v.chapter === chapter && v.verse === verse)
      if (!match || highlightedVerseIds.has(match.id)) continue
      unseen.push({ verseId: match.id, color: h.color })
    }
    if (!unseen.length) return
    try {
      importYouVersionHighlights(unseen, versionId, selectedVersionLabel || versionTitle)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err))
    }
  }, [remoteHighlights, resolvedVersionId, selectedVersionLabel, highlightedVerseIds, getAllVerses().length])

  const activeBookId = anchorReference?.bookId ?? currentIndexBook?.id ?? ''
  const activeChapter = anchorReference?.chapter ?? currentChapter
  const activeBook = useMemo(
    () => books.find((book) => book.id === activeBookId) ?? currentIndexBook,
    [activeBookId, books, currentIndexBook],
  )

  useEffect(() => {
    if (!activeBookId || typeof window === 'undefined') return
    localStorage.setItem('bible-study-yv-book', activeBookId)
    if (Number.isFinite(activeChapter) && activeChapter > 0) {
      localStorage.setItem('bible-study-yv-chapter', String(activeChapter))
    }
    onLastReadChange?.(activeBookId, activeChapter, currentIndexBook ? getBookLabel(currentIndexBook) : activeBookId)
  }, [activeBookId, activeChapter, onLastReadChange])

  // Keep last-read tracking honest when the buffered stack carries the user
  // into the next/previous chapter — the section in view is the truth.
  useEffect(() => {
    if (!focusedPassage || typeof window === 'undefined') return
    localStorage.setItem('bible-study-yv-book', focusedPassage.bookId)
    localStorage.setItem('bible-study-yv-chapter', String(focusedPassage.chapter))
    setUserPreference(userIdRef.current, READER_BOOK_KEY, focusedPassage.bookId)
    setUserPreference(userIdRef.current, READER_CHAPTER_KEY, String(focusedPassage.chapter))
    const focusedBook = books.find((book) => book.id === focusedPassage.bookId)
    onLastReadChange?.(focusedPassage.bookId, focusedPassage.chapter, focusedBook ? getBookLabel(focusedBook) : focusedPassage.bookId)
  }, [focusedPassage, books, onLastReadChange])

  const [mobileChromeVisible, setMobileChromeVisible] = useState(false)
  // Portal/Windows dock scale — dragged via the corner grip, persisted so
  // the preferred size survives reloads. Zoom scales the whole pill
  // (buttons, pills, gaps) uniformly without touching the layout rules.
  const DOCK_SCALE_MIN = 0.7
  const DOCK_SCALE_MAX = 1.4
  const DOCK_SCALE_KEY = 'abide-reader-dock-scale'
  const [dockScale, setDockScale] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem(DOCK_SCALE_KEY))
      return Number.isFinite(saved) && saved > 0 ? Math.min(DOCK_SCALE_MAX, Math.max(DOCK_SCALE_MIN, saved)) : 1
    } catch {
      return 1
    }
  })
  useEffect(() => {
    try {
      window.localStorage.setItem(DOCK_SCALE_KEY, String(dockScale))
    } catch {
      /* private mode */
    }
  }, [dockScale, DOCK_SCALE_KEY])
  const dockDragRef = useRef<{ startX: number; startY: number; startScale: number } | null>(null)
  const onDockResizePointerDown = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    dockDragRef.current = { startX: e.clientX, startY: e.clientY, startScale: dockScale }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* capture unsupported */
    }
  }, [dockScale])
  const onDockResizePointerMove = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dockDragRef.current
    if (!drag) return
    const delta = e.clientX - drag.startX + (drag.startY - e.clientY)
    setDockScale(Math.min(DOCK_SCALE_MAX, Math.max(DOCK_SCALE_MIN, drag.startScale + delta / 320)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [DOCK_SCALE_MIN, DOCK_SCALE_MAX])
  const onDockResizePointerUp = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    dockDragRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* noop */
    }
  }, [])
  const [isCompactMobile, setIsCompactMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches)
  const focusedPassageTitle = useMemo(() => {
    const bookId = focusedPassage?.bookId ?? activeBookId
    const chapter = focusedPassage?.chapter ?? activeChapter
    const book = books.find((b) => b.id === bookId) ?? currentIndexBook
    return book ? `${getBookLabel(book)} ${getChapterTitle(book, chapter)}` : passageLabel
  }, [activeBookId, activeChapter, books, currentIndexBook, focusedPassage, passageLabel])
  const focusedReferenceLabel = focusedVerseLabel || activeSection?.reference || anchorReferenceKey
  const navigationReference = anchorReference
  const copyright = (isLocalFallbackSelected ? selectedVersion?.copyright : version?.copyright)?.trim() ?? ''
  const catalogError = versionsError?.message || ''
  const readerError =
    localError ||
    (!isLocalFallbackSelected ? versionError?.message || booksError?.message || chaptersError?.message || highlightsError?.message || '' : '')
  const isHighlightsPermissionError = Boolean(
    highlightsError &&
      (highlightsError.message?.includes('NOT_PERMITTED') ||
        highlightsError.message?.toLowerCase().includes('permit') ||
        highlightsError.message?.toLowerCase().includes('not permitted') ||
        (highlightsError as { reason?: string }).reason === 'NOT_PERMITTED'),
  )
  const visibleBooks = useMemo(
    () => books.filter((book) => testamentFilter === 'all' || getTestamentForBook(book.id) === testamentFilter),
    [books, testamentFilter],
  )

  const mobileBookOptions = useMemo(
    () =>
      visibleBooks.map((book) => {
        const title = book.full_title || book.title || book.abbreviation || book.id
        const subtitle = book.title && book.title !== title ? book.title : book.abbreviation || ''
        return { value: book.id, label: title, subtitle: subtitle !== title ? subtitle : '' }
      }),
    [visibleBooks],
  )

  const mobileChapterOptions = useMemo(() => {
    const numbers = (activeBook?.chapters ?? [])
      .map((chapter) => Number(chapter.id || chapter.title))
      .filter((value) => Number.isFinite(value))
    return numbers.map((chapter) => ({ value: chapter, label: chapter.toString(), subtitle: 'Chapter' }))
  }, [activeBook])

  const mobileVerseOptions = useMemo(() => {
    const section = sections.find((s) => s.bookId === activeBookId && s.chapter === activeChapter)
    const numbers = section?.verses.map((verse) => Number(verse.verse)).filter(Number.isFinite) ?? []
    return numbers.map((verse) => ({ value: verse, label: verse.toString(), subtitle: 'Verse' }))
  }, [activeBookId, activeChapter, sections])

  const mobileVersionOptions = useMemo(
    () =>
      browseVersions.map((entry) => {
        const label = formatVersionLabel(entry)
        return { value: entry.id, label: label.title, subtitle: label.subtitle }
      }),
    [browseVersions],
  )

  const mobileCompareVersionOptions = useMemo(
    () =>
      compareBrowseVersions.map((entry) => {
        const label = formatVersionLabel(entry)
        return { value: entry.id, label: label.title, subtitle: label.subtitle }
      }),
    [compareBrowseVersions],
  )

  const activeVerseNumber = useMemo(() => {
    if (!selectedVerse) return 1
    const bookCode = bookCodeById[activeBookId] ?? activeBookId
    if (selectedVerse.book !== bookCode || selectedVerse.chapter !== activeChapter) return 1
    return selectedVerse.verse
  }, [selectedVerse, activeBookId, activeChapter, bookCodeById])

  useEffect(() => {
    setMobileChromeVisible(true)
    // Cover the whole programmatic scroll after a nav selection so the
    // chrome isn't yanked away mid-jump.
    suppressChromeHideUntilRef.current = Date.now() + 1200
  }, [activeBookId, activeChapter, resolvedVersionId, compareVersionId, compareOpen, readerView])

  // When the reader chrome retreats on phones, the app header and bottom
  // tab bar retreat with it so the passage claims the whole screen —
  // everything returns when the chrome reappears on scroll-up.
  useEffect(() => {
    document.body.classList.toggle('yv-reader-immersive', !mobileChromeVisible)
    return () => document.body.classList.remove('yv-reader-immersive')
  }, [mobileChromeVisible])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)')
    const update = () => setIsCompactMobile(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (!isCompactMobile || !compareOpen) return
    setCompareOpen(false)
    setCompareVersionMenuOpen(false)
  }, [compareOpen, isCompactMobile])

  useEffect(() => {
    const shell = passageShellRef.current
    if (!shell || compareOpen) return

    const appMain = shell.closest<HTMLElement>('.app-main')
    const scrollTargets = [shell, appMain].filter(Boolean) as HTMLElement[]
    if (!scrollTargets.length) return

    const lastScrollTops = new Map<HTMLElement, number>(scrollTargets.map((target) => [target, target.scrollTop]))
    let raf = 0

    const updateChromeVisibility = (source: HTMLElement) => {
      const currentScrollTop = source.scrollTop
      const lastScrollTop = lastScrollTops.get(source) ?? currentScrollTop
      const delta = currentScrollTop - lastScrollTop

      if (Date.now() < suppressChromeHideUntilRef.current) {
        lastScrollTops.set(source, currentScrollTop)
        return
      }

      if (currentScrollTop <= 12) {
        setMobileChromeVisible(false)
        lastScrollTops.set(source, currentScrollTop)
        return
      }

      if (Math.abs(delta) < 16) return

      setMobileChromeVisible(delta < 0)
      lastScrollTops.set(source, currentScrollTop)
    }

    const handlers = scrollTargets.map((target) => {
      const onScroll = () => {
        cancelAnimationFrame(raf)
        raf = window.requestAnimationFrame(() => updateChromeVisibility(target))
      }

      target.addEventListener('scroll', onScroll, { passive: true })
      return { target, onScroll }
    })

    return () => {
      handlers.forEach(({ target, onScroll }) => target.removeEventListener('scroll', onScroll))
      cancelAnimationFrame(raf)
    }
  }, [compareOpen, sections.length])

  useEffect(() => {
    const shell = passageShellRef.current
    if (!shell) return

    const saved = Number(getUserPreference(userId, READER_FONT_SIZE_KEY))
    if (Number.isFinite(saved) && saved > 0) {
      fontSizeRef.current = saved
    }
    shell.style.setProperty('--reader-font-size', `${fontSizeRef.current.toFixed(3)}rem`)

    const getDistance = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY)

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t1 = e.touches[0]
        const t2 = e.touches[1]
        pinchStartRef.current = {
          dist: getDistance(t1, t2),
          size: fontSizeRef.current,
        }
      }
    }

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || pinchStartRef.current.dist <= 0) return
      e.preventDefault()
      const t1 = e.touches[0]
      const t2 = e.touches[1]
      const dist = getDistance(t1, t2)
      const scale = dist / pinchStartRef.current.dist
      const next = Math.min(Math.max(pinchStartRef.current.size * scale, 0.85), 1.7)
      fontSizeRef.current = next
      shell.style.setProperty('--reader-font-size', `${next.toFixed(3)}rem`)
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchStartRef.current.dist > 0 && e.touches.length < 2) {
        window.dispatchEvent(new CustomEvent('reader:font-size', { detail: fontSizeRef.current }))
        pinchStartRef.current = { dist: 0, size: fontSizeRef.current }
      }
    }

    // Ctrl + mouse wheel zooms the text on desktop/portal — the same scale
    // the pinch gesture uses on touch.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.06 : 1 / 1.06
      const next = Math.min(Math.max(fontSizeRef.current * factor, 0.85), 1.7)
      fontSizeRef.current = next
      shell.style.setProperty('--reader-font-size', `${next.toFixed(3)}rem`)
      window.dispatchEvent(new CustomEvent('reader:font-size', { detail: next }))
    }
    shell.addEventListener('wheel', onWheel, { passive: false })

    const isNative = Capacitor.isNativePlatform()
    if (isNative) {
      shell.addEventListener('touchstart', onTouchStart, { passive: true })
      shell.addEventListener('touchmove', onTouchMove, { passive: false })
      shell.addEventListener('touchend', onTouchEnd, { passive: true })
    }

    return () => {
      shell.removeEventListener('wheel', onWheel)
      if (isNative) {
        shell.removeEventListener('touchstart', onTouchStart)
        shell.removeEventListener('touchmove', onTouchMove)
        shell.removeEventListener('touchend', onTouchEnd)
      }
    }
  }, [compareOpen, sections.length])

  useEffect(() => {
    const onChange = (e: Event) => {
      const size = (e as CustomEvent<number>).detail
      if (typeof size !== 'number') return
      fontSizeRef.current = size
      setUserPreference(userIdRef.current, READER_FONT_SIZE_KEY, String(size))
      const shell = passageShellRef.current
      shell?.style.setProperty('--reader-font-size', `${size.toFixed(3)}rem`)
    }
    window.addEventListener('reader:font-size', onChange)
    return () => window.removeEventListener('reader:font-size', onChange)
  }, [])

  const signedInLabel = userInfo?.name || userInfo?.email || 'YouVersion user'
  const currentPassageLabel = currentReference || passageLabel
  const passageReferenceLabel = focusedReferenceLabel || currentPassageLabel
  const currentVersionTitle = currentVersionLabel.title || versionTitle || 'Choose a version'
  const currentVersionSubtitle = currentVersionLabel.subtitle || copyright || 'Select a version'
  const compareVersionTitle = compareVersionLabel.title || 'Choose a compare version'
  const compareVersionSubtitle = compareVersionLabel.subtitle || 'Select a version'
  const comparePassageLabel = compareCurrentPassage?.reference || currentPassageLabel
  const currentBookMetadata = currentIndexBook as YouVersionBook | undefined
  const currentBookInfoUrl = selectedVersion?.youversion_deep_link?.trim() || ''
  const currentBookInfoLabel = currentBookMetadata?.intro
    ? (currentBookMetadata.intro.title?.trim() || 'Book intro')
    : (currentBookInfoUrl ? 'Open book info' : '')
  const handleSetReaderView = useCallback((view: ReaderView) => {
    setReaderView(view)
  }, [readerView])
  const handleToggleCompare = useCallback(() => {
    setCompareOpen((current) => {
      const next = !current
      if (!next) setCompareVersionMenuOpen(false)
      return next
    })
  }, [])
  const handleToggleAutoScroll = useCallback(() => setAutoScrollEnabled((current) => !current), [])
  const handleToggleRedLetter = useCallback(() => setRedLetterEnabled((current) => !current), [])
  const handleToggleEntityHighlights = useCallback(() => setEntityHighlightsEnabled((current) => !current), [])
  const handleToggleHoverHighlight = useCallback(() => setHoverHighlightEnabled((current) => !current), [])
  const handleToggleVersionMenu = useCallback(() => setVersionMenuOpen((current) => !current), [])
  const handleToggleCompareVersionMenu = useCallback(
    () => setCompareVersionMenuOpen((current) => !current),
    [],
  )
  const handleSelectCurrentVersion = useCallback((id: number) => {
    setVersionId(id)
    setVersionMenuOpen(false)
  }, [])
  const handleSelectCompareVersion = useCallback((id: number) => {
    setCompareVersionId(id)
    setCompareVersionMenuOpen(false)
  }, [])
  const handleTogglePinVersion = useCallback(
    (entry: VersionMenuEntry) => {
      const next = pinnedVersionIds.includes(entry.id)
        ? pinnedVersionIds.filter((id) => id !== entry.id)
        : [...pinnedVersionIds, entry.id]
      setPinnedVersionIdsState(next)
      setPinnedVersionIds(userIdRef.current, next)
    },
    [pinnedVersionIds],
  )
  const handleOpenBookSource = useCallback(() => {
    if (!currentBookInfoUrl) return
    window.open(currentBookInfoUrl, '_blank', 'noopener,noreferrer')
  }, [currentBookInfoUrl])
  const handleOpenBookInfo = useCallback(async () => {
    if (!currentBookMetadata) return

    const introPassageId = currentBookMetadata.intro?.passage_id?.trim() ?? ''
    if (introPassageId && resolvedVersionId !== null) {
      if (bookIntroOpen && bookIntroReference === introPassageId && bookIntroHtml) {
        setBookIntroOpen((current) => !current)
        return
      }

      setBookIntroLoading(true)
      setBookIntroError('')
      try {
        const passage = await fetchYouVersionPassage(resolvedVersionId, introPassageId, { format: 'html', includeHeadings: true, includeNotes: true })
        const ref = parsePassageId(passage.id) ?? parsePassageId(introPassageId)
        const transformed = transformPassageForBrowser(
          passage.content,
          ref?.bookId ?? currentBookMetadata.id,
          ref?.chapter,
          tagPositionsByVerseId,
          bookNumberById,
          entityHighlightsEnabled,
        )
        setBookIntroHtml(transformed.html)
        setBookIntroReference(introPassageId)
        setBookIntroOpen(true)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('404')) {
          // Some versions (e.g. KJV) do not have book intros; ignore the 404.
          setBookIntroError('')
          setBookIntroOpen(false)
        } else {
          setBookIntroError(message)
          setBookIntroOpen(true)
        }
      } finally {
        setBookIntroLoading(false)
      }
      return
    }

    if (currentBookInfoUrl) {
      handleOpenBookSource()
    }
  }, [bookIntroHtml, bookIntroOpen, bookIntroReference, bookNumberById, currentBookInfoUrl, currentBookMetadata, entityHighlightsEnabled, handleOpenBookSource, resolvedVersionId, tagPositionsByVerseId])
  const handleToggleBookmark = useCallback(async (verseId: string, yvPassageId?: string) => {
    onToggleBookmark(yvPassageId ?? verseId, selectedVersion ? String(selectedVersion.id) : '', selectedVersionLabel || versionTitle)
    if (!auth.isAuthenticated || resolvedVersionId === null || isLocalFallbackSelected) return
    const highlightPassageId = yvPassageId ?? verseId
    try {
      await deleteHighlight(highlightPassageId, { version_id: resolvedVersionId })
    } catch {
      // Remote highlight removal is best-effort.
    }
  }, [auth.isAuthenticated, deleteHighlight, onToggleBookmark, resolvedVersionId, selectedVersion, selectedVersionLabel])

  const handleToggleHighlight = useCallback(async (verseId: string, yvPassageId?: string, color?: string) => {
    const isSaved = highlightedVerseIds.has(verseId)
    onToggleHighlight(yvPassageId ?? verseId, selectedVersion ? String(selectedVersion.id) : '', selectedVersionLabel || versionTitle, color)
    if (!auth.isAuthenticated || resolvedVersionId === null || isLocalFallbackSelected) return
    const highlightPassageId = yvPassageId ?? verseId
    setLocalError('')
    try {
      if (isSaved) {
        await deleteHighlight(highlightPassageId, { version_id: resolvedVersionId })
      }
      if (color) {
        await createHighlight({
          version_id: resolvedVersionId,
          passage_id: highlightPassageId,
          color: color.replace(/^#/, ''),
        })
      }
      refetchHighlights()
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : String(error))
    }
  }, [auth.isAuthenticated, createHighlight, deleteHighlight, highlightedVerseIds, onToggleHighlight, refetchHighlights, resolvedVersionId, selectedVersion, selectedVersionLabel])

  const handleYouVersionSignIn = useCallback(async () => {
    const redirectUrl = getYouVersionRedirectUrl()
    await beginYouVersionSignIn(redirectUrl, ['openid', 'profile'], ['highlights'])
  }, [])


  useEffect(() => {
    if (compareVersionId === null) {
      removeUserPreference(userIdRef.current, READER_COMPARE_KEY)
      return
    }

    setUserPreference(userIdRef.current, READER_COMPARE_KEY, String(compareVersionId))
  }, [compareVersionId])

  useEffect(() => {
    if (!compareOpen || (compareVersionId !== null && compareVersionId !== 0) || !catalogVersions.length || resolvedVersionId === null) return
    const fallbackCompare = browseVersions.find((entry) => entry.id !== resolvedVersionId) ?? catalogVersions.find((entry) => entry.id !== resolvedVersionId)
    if (fallbackCompare) {
      setCompareVersionId(fallbackCompare.id)
    }
  }, [browseVersions, catalogVersions, compareOpen, compareVersionId, resolvedVersionId])

  useEffect(() => {
    if (!compareOpen || compareVersionId === null || compareVersionId === 0 || resolvedVersionId === null) return
    if (compareVersionId !== resolvedVersionId) return

    const fallbackCompare = browseVersions.find((entry) => entry.id !== resolvedVersionId) ?? catalogVersions.find((entry) => entry.id !== resolvedVersionId)
    if (fallbackCompare) {
      setCompareVersionId(fallbackCompare.id)
    }
  }, [browseVersions, catalogVersions, compareOpen, compareVersionId, resolvedVersionId])

  const resolveChapterNumbers = useCallback(
    async (book: YouVersionBook): Promise<number[]> => {
      const cached = chapterNumbersCacheRef.current.get(book.id)
      if (cached?.length) return cached

      const inMemoryNumbers = chapterNumbers(book)
      if (inMemoryNumbers.length) {
        chapterNumbersCacheRef.current.set(book.id, inMemoryNumbers)
        return inMemoryNumbers
      }

      if (resolvedVersionId === null) return []

      try {
        const chaptersResult = await bibleClient.getChapters(resolvedVersionId, book.id)
        const numbers = (chaptersResult.data ?? [])
          .map((chapterEntry) => Number(chapterEntry.id || chapterEntry.title))
          .filter((value) => Number.isFinite(value))
        if (numbers.length) {
          chapterNumbersCacheRef.current.set(book.id, numbers)
        }
        return numbers
      } catch {
        return []
      }
    },
    [bibleClient, resolvedVersionId, tagPositionsByVerseId, hasEntityData, bookNumberById, entityHighlightsEnabled],
  )

  const loadPassageForVersion = useCallback(
    async (versionId: number, reference: ReaderReference): Promise<BiblePassage | null> => {
      const version = catalogVersions.find((entry) => entry.id === versionId)
      if (!version) return null

      // API.Bible synthetics can be canon-restricted (JPS is OT-only, TCENT/F35
      // NT-only). Fail fast with a specific message instead of letting the
      // fetch 404 into the generic "does not contain" fallback.
      const apiBibleEntry = API_BIBLE_VERSIONS.find((entry) => entry.id === versionId)
      const passageTestament = getTestamentForBook(reference.bookId)
      if (apiBibleEntry?.canon && passageTestament && apiBibleEntry.canon.toUpperCase() !== passageTestament) {
        const label = apiBibleEntry.abbreviation || apiBibleEntry.title
        const testamentName = apiBibleEntry.canon === 'ot' ? 'Old Testament' : 'New Testament'
        const error = new Error(
          `${label} only contains the ${testamentName} — pick a different testament's book or switch versions.`,
        ) as Error & { canonMiss?: boolean }
        error.canonMiss = true
        throw error
      }

      const sources = await resolveVersionSources(version)
      if (sources.length === 0) {
        throw new Error('This version is not available for this passage.')
      }

      let lastError: unknown = null
      for (const source of sources) {
        try {
          if (source.kind === 'localKjv') {
            const passage = buildLocalKjvPassage(reference, localFallbackBooks)
            if (passage) return passage
          } else if (source.kind === 'localNlt') {
            return await fetchNltPassage(reference.bookId, reference.chapter)
          } else if (source.kind === 'apiBible') {
            const passage = await fetchApiBiblePassage(source.bibleId, reference)
            if (passage) return passage
          } else if (source.kind === 'bibleApi') {
            const passage = await fetchBibleApiPassage(version, reference)
            if (passage) return passage
          } else if (source.kind === 'youversion') {
            // YouVersion's passage endpoint requires the exact-case USFM book
            // code (e.g. "PSA", "1SA", "NAM"). Our internal reference.bookId
            // can be OSIS-style mixed case (e.g. "Ps", "1Sam") when it comes
            // from the local KJV/NLT fallback data, so normalize it here.
            const chapterReference = formatReference(osisToUsfm(reference.bookId), reference.chapter)
            return await bibleClient.getPassage(versionId, chapterReference, 'html', true, true)
          }
        } catch (error) {
          if (!isAccessDeniedError(error) && !isPassageNotFoundError(error)) {
            reportDiagnostic('passage-load', `v${versionId}/${source.kind}: ${error instanceof Error ? error.message : String(error)}`)
            throw error
          }
          lastError = error
        }
      }

      reportDiagnostic('passage-load', `v${versionId}: ${lastError instanceof Error ? lastError.message : String(lastError ?? 'all sources returned empty')}`)
      throw lastError ?? new Error(
        `${version.abbreviation || version.title} did not return this passage — the version may not include this book or chapter.`,
      )
    },
    [bibleClient, catalogVersions, localFallbackBooks],
  )

  const loadSectionForVersion = useCallback(
    async (versionId: number, reference: ReaderReference): Promise<ReaderSection | null> => {
      const chapterReference = formatReference(reference.bookId, reference.chapter)
      const cacheKey = `${versionId}:${chapterReference}:${hasEntityData ? '1' : '0'}:${entityHighlightsEnabled ? '1' : '0'}`
      const cached = sectionCacheRef.current.get(cacheKey)
      if (cached) return cached

      const passage = await loadPassageForVersion(versionId, reference)
      if (!passage) return null
      const transformed = transformPassageForBrowser(
        passage.content,
        reference.bookId,
        reference.chapter,
        tagPositionsByVerseId,
        bookNumberById,
        entityHighlightsEnabled,
        isLocalVersionId(versionId),
      )

      const section: ReaderSection = {
        key: chapterReference,
        bookId: reference.bookId,
        chapter: reference.chapter,
        reference: passage.reference || chapterReference,
        passageId: passage.id,
        content: transformed.html,
        plainText: transformed.text,
        verses: extractVerseBlocks(transformed.html),
      }

      sectionCacheRef.current.set(cacheKey, section)
      return section
    },
    [loadPassageForVersion, tagPositionsByVerseId, hasEntityData, bookNumberById, entityHighlightsEnabled],
  )

  const loadSection = useCallback(
    async (reference: ReaderReference): Promise<ReaderSection | null> => {
      if (resolvedVersionId === null) return null
      return loadSectionForVersion(resolvedVersionId, reference)
    },
    [loadSectionForVersion, resolvedVersionId],
  )

  const loadCompareSectionForVersion = useCallback(
    async (currentVersionId: number, nextCompareVersionId: number, reference: ReaderReference): Promise<CompareSection | null> => {
      const chapterReference = formatReference(reference.bookId, reference.chapter)
      const currentPassage = await loadPassageForVersion(currentVersionId, reference)
      if (!currentPassage) return null

      const currentTransformed = transformPassageForBrowser(
        currentPassage.content,
        reference.bookId,
        reference.chapter,
        tagPositionsByVerseId,
        bookNumberById,
        entityHighlightsEnabled,
        isLocalVersionId(currentVersionId),
      )

      let comparePassage: BiblePassage | null = null
      let compareUnavailable = false
      try {
        comparePassage = await loadPassageForVersion(nextCompareVersionId, reference)
      } catch (error) {
        if (!isAccessDeniedError(error) && !isPassageNotFoundError(error)) throw error
      }
      if (!comparePassage) compareUnavailable = true

      const compareTransformed = comparePassage
        ? transformPassageForBrowser(
            comparePassage.content,
            reference.bookId,
            reference.chapter,
            tagPositionsByVerseId,
            bookNumberById,
            entityHighlightsEnabled,
            isLocalVersionId(nextCompareVersionId),
          )
        : { html: '', text: '' }

      return {
        key: chapterReference,
        bookId: reference.bookId,
        chapter: reference.chapter,
        reference: currentPassage.reference || comparePassage?.reference || chapterReference,
        currentPassage,
        comparePassage,
        compareSourceVersionId: nextCompareVersionId,
        compareUnavailable,
        currentHtml: currentTransformed.html,
        compareHtml: compareTransformed.html,
        currentVerses: extractVerseBlocks(currentTransformed.html),
        compareVerses: extractVerseBlocks(compareTransformed.html),
      }
    },
    [loadPassageForVersion, tagPositionsByVerseId, bookNumberById, entityHighlightsEnabled],
  )

  const loadCompareSection = useCallback(
    async (reference: ReaderReference): Promise<CompareSection | null> => {
      if (resolvedVersionId === null || compareVersionId === null || compareVersionId === 0) return null
      return loadCompareSectionForVersion(resolvedVersionId, compareVersionId, reference)
    },
    [compareVersionId, loadCompareSectionForVersion, resolvedVersionId],
  )

  useEffect(() => {
    for (const book of books) {
      const numbers = chapterNumbers(book)
      if (numbers.length) {
        chapterNumbersCacheRef.current.set(book.id, numbers)
      }
    }
    if (currentIndexBook) {
      const currentNumbers = chapterNumbers(currentIndexBook)
      if (currentNumbers.length) {
        chapterNumbersCacheRef.current.set(currentIndexBook.id, currentNumbers)
      }
    }
  }, [books, currentIndexBook])

  useEffect(() => {
    const currentBookIndex = books.findIndex((book) => book.id === currentIndexBook?.id)
    if (resolvedVersionId === null || currentBookIndex < 0) return

    const adjacentBooks = [books[currentBookIndex - 1], books[currentBookIndex + 1]].filter(Boolean) as YouVersionBook[]

    void Promise.all(adjacentBooks.map((book) => resolveChapterNumbers(book))).catch(() => {
      // best-effort cache warmup only
    })
  }, [books, currentIndexBook?.id, resolveChapterNumbers, resolvedVersionId])

  useEffect(() => {
    if (!visibleBooks.length) return
    if (visibleBooks.some((book) => book.id === bookId)) return
    // If the current book exists but is merely filtered out of the visible
    // list, widen the filter instead of rewriting bookId — rewriting it
    // ping-pongs with the selectedVerse effect (React #185, maximum update
    // depth) and used to crash the whole reader onto a blank screen.
    if (books.some((book) => book.id === bookId)) {
      if (testamentFilter !== 'all') setTestamentFilter('all')
      return
    }
    const fallback = visibleBooks[0]
    if (!fallback) return
    setBookId(fallback.id)
    setChapter(clampChapter(fallback, 1))
  }, [bookId, books, visibleBooks, testamentFilter])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_VIEW_KEY, readerView)
  }, [readerView])

  useEffect(() => {
    if (!currentIndexBook) return
    const currentTestament = getTestamentForBook(currentIndexBook.id)
    if (!currentTestament) return
    if (testamentFilter === 'all') return
    if (currentTestament === testamentFilter) return
    setTestamentFilter(currentTestament)
  }, [currentIndexBook, testamentFilter])

  useEffect(() => {
    if (!books.length) return
    if (testamentFilter === 'all') return
    if (!visibleBooks.length) {
      setTestamentFilter('all')
    }
  }, [books, visibleBooks, testamentFilter])

  const setBookAndChapter = useCallback((nextBookId: string, nextChapter: number) => {
    setBookId(nextBookId)
    setChapter(nextChapter)
    const testament = getTestamentForBook(nextBookId)
    if (testament) setTestamentFilter(testament)
  }, [setBookId, setChapter, setTestamentFilter])

  const appendNextSection = useCallback(async () => {
    if (loadingMoreRef.current || !sections.length || !books.length) return

    const last = sections[sections.length - 1]
    const next = await nextOrPreviousChapter(books, last.bookId, last.chapter, 'next', resolveChapterNumbers)
    if (!next) return

    loadingMoreRef.current = true
    setIsLoadingSections(true)
    try {
      const section = await loadSection(next)
      if (!section) return
      setSections((current) => (current.some((entry) => entry.key === section.key) ? current : [...current, section]))
    } catch (loadError) {
      setLocalError(formatPassageError(loadError))
    } finally {
      loadingMoreRef.current = false
      setIsLoadingSections(false)
    }
  }, [books, loadSection, readerView, resolveChapterNumbers, sections])

  const prependPreviousSection = useCallback(async () => {
    if (loadingMoreRef.current || !sections.length || !books.length) return

    const shell = passageShellRef.current
    const previousScrollTop = shell?.scrollTop ?? 0
    const previousScrollHeight = shell?.scrollHeight ?? 0

    const first = sections[0]
    const previous = await nextOrPreviousChapter(books, first.bookId, first.chapter, 'previous', resolveChapterNumbers)
    if (!previous) return

    loadingMoreRef.current = true
    setIsLoadingSections(true)
    try {
      const section = await loadSection(previous)
      if (!section) return
      setSections((current) => (current.some((entry) => entry.key === section.key) ? current : [section, ...current]))
      window.requestAnimationFrame(() => {
        const nextScrollHeight = shell?.scrollHeight ?? previousScrollHeight
        if (!shell) return
        // The compensation jump is not a user scroll — without suppression
        // the chrome handler reads it as a huge downward scroll and hides
        // the bottom dock mid-scroll-up (the flashing).
        suppressChromeHideUntilRef.current = Date.now() + 900
        shell.scrollTop = previousScrollTop + (nextScrollHeight - previousScrollHeight)
      })
    } catch (loadError) {
      setLocalError(formatPassageError(loadError))
    } finally {
      loadingMoreRef.current = false
      setIsLoadingSections(false)
    }
  }, [books, loadSection, resolveChapterNumbers, sections])

  const appendNextCompareSection = useCallback(async () => {
    if (
      compareLoadingMoreRef.current ||
      !compareSections.length ||
      !books.length ||
      resolvedVersionId === null ||
      compareVersionId === null
    ) {
      return
    }

    const last = compareSections[compareSections.length - 1]
    const next = await nextOrPreviousChapter(books, last.bookId, last.chapter, 'next', resolveChapterNumbers)
    if (!next) return

    compareLoadingMoreRef.current = true
    setCompareLoading(true)
    try {
      const section = await loadCompareSection(next)
      if (!section) return
      setCompareSections((current) => (current.some((entry) => entry.key === section.key) ? current : [...current, section]))
    } catch (loadError) {
      setCompareError(formatPassageError(loadError))
    } finally {
      compareLoadingMoreRef.current = false
      setCompareLoading(false)
    }
  }, [books, compareSections, compareVersionId, loadCompareSection, resolveChapterNumbers, resolvedVersionId])

  const prependPreviousCompareSection = useCallback(async () => {
    if (
      compareLoadingMoreRef.current ||
      !compareSections.length ||
      !books.length ||
      resolvedVersionId === null ||
      compareVersionId === null
    ) {
      return
    }

    const shell = compareCurrentPaneRef.current
    const previousScrollTop = shell?.scrollTop ?? 0
    const previousScrollHeight = shell?.scrollHeight ?? 0

    const first = compareSections[0]
    const previous = await nextOrPreviousChapter(books, first.bookId, first.chapter, 'previous', resolveChapterNumbers)
    if (!previous) return

    compareLoadingMoreRef.current = true
    setCompareLoading(true)
    try {
      const section = await loadCompareSection(previous)
      if (!section) return
      setCompareSections((current) => (current.some((entry) => entry.key === section.key) ? current : [section, ...current]))
      window.requestAnimationFrame(() => {
        const nextScrollHeight = shell?.scrollHeight ?? previousScrollHeight
        if (!shell) return
        shell.scrollTop = previousScrollTop + (nextScrollHeight - previousScrollHeight)
      })
    } catch (loadError) {
      setCompareError(formatPassageError(loadError))
    } finally {
      compareLoadingMoreRef.current = false
      setCompareLoading(false)
    }
  }, [books, compareSections, compareVersionId, loadCompareSection, resolveChapterNumbers, resolvedVersionId])

  useEffect(() => {
    if (!resolvedVersionId || !bookId) {
      setSections((current) => (current.length ? [] : current))
      setFocusedSectionKey((current) => (current ? '' : current))
      setFocusedVerseLabel((current) => (current ? '' : current))
      return
    }

    let cancelled = false

    async function loadBufferedSections() {
      const book = books.find((b) => b.id === bookId)
      if (!book) return

      loadingMoreRef.current = true
      setIsLoadingSections(true)
      setLocalError('')

      const numbers = await resolveChapterNumbers(book)
      const preferredChapter = targetReference?.chapter ?? chapter
      const clampedChapter = numbers.includes(preferredChapter) ? preferredChapter : numbers[0] ?? preferredChapter
      const firstReference: ReaderReference = { bookId: book.id, chapter: clampedChapter, verse: targetReference?.verse }

      try {
        const firstSection = await loadSection(firstReference)
        if (!firstSection) {
          if (!cancelled) {
            setSections([])
            setFocusedSectionKey('')
            setFocusedVerseLabel('')
          }
          return
        }

        if (cancelled) return

        setSections([firstSection])
        sectionRefs.current = new Map()
        setFocusedSectionKey(firstSection.key)
        setFocusedVerseLabel(formatChapterMarker(book, firstSection.chapter))
        setUserPreference(userIdRef.current, READER_COMMITTED_KEY, firstSection.reference)
        if (firstReference.verse !== undefined) {
          setTargetVerse({ bookId: firstReference.bookId, chapter: firstReference.chapter, verse: firstReference.verse })
        }

        const builtSections: ReaderSection[] = [firstSection]
        let nextReference = await nextOrPreviousChapter(books, firstSection.bookId, firstSection.chapter, 'next', resolveChapterNumbers)

        for (let index = 1; index < INITIAL_BUFFER_SIZE && nextReference; index++) {
          const section = await loadSection(nextReference)
          if (!section) break
          builtSections.push(section)
          nextReference = await nextOrPreviousChapter(books, section.bookId, section.chapter, 'next', resolveChapterNumbers)
        }

        if (cancelled) return

        setSections(builtSections)
      } catch (loadError) {
        if (!cancelled) {
          setLocalError(formatPassageError(loadError))
        }
      } finally {
        loadingMoreRef.current = false
        setIsLoadingSections(false)
      }
    }

    void loadBufferedSections().catch((loadError) => {
      if (cancelled) return
      setLocalError(formatPassageError(loadError))
      loadingMoreRef.current = false
      setIsLoadingSections(false)
    })

    return () => {
      cancelled = true
    }
  }, [bookId, chapter, books, loadSection, resolvedVersionId, resolveChapterNumbers, localFallbackBooks, readerTargetReference])

  useEffect(() => {
    if (!compareOpen || !resolvedVersionId || !currentIndexBook || compareVersionId === null) {
      setCompareSections((current) => (current.length ? [] : current))
      return
    }

    let cancelled = false

    async function loadBufferedCompareSections() {
      compareLoadingMoreRef.current = true
      setIsLoadingSections(true)
      setLocalError('')
      setCompareError('')

      const builtSections: CompareSection[] = []
      const bufferSize = INITIAL_BUFFER_SIZE
      let nextReference: ReaderReference | undefined = { bookId: currentIndexBook.id, chapter: currentChapter }

      try {
        for (let index = 0; index < bufferSize && nextReference; index++) {
          const section = await loadCompareSection(nextReference)
          if (!section) break
          builtSections.push(section)
          nextReference = await nextOrPreviousChapter(books, section.bookId, section.chapter, 'next', resolveChapterNumbers)
        }

        if (cancelled) return

        setCompareSections(builtSections)
      } catch (loadError) {
        if (cancelled) return
        throw loadError
      } finally {
        compareLoadingMoreRef.current = false
        setIsLoadingSections(false)
      }
    }

    void loadBufferedCompareSections().catch((loadError) => {
      if (cancelled) return
      const message = formatPassageError(loadError)
      setCompareError(message)
      compareLoadingMoreRef.current = false
      setIsLoadingSections(false)
    })

    return () => {
      cancelled = true
    }
  }, [books, compareOpen, compareVersionId, currentChapter, currentIndexBook, loadCompareSection, resolvedVersionId, resolveChapterNumbers])

  useEffect(() => {
    const shell = passageShellRef.current
    if (!shell || !sections.length) return

    hasPrimedScrollRef.current = false
    let raf = 0

    const updateFocus = () => {
      const shellRect = shell.getBoundingClientRect()
      const focusLine = shellRect.top

      let focusedSection: ReaderSection | null = null
      let closestDistance = Number.POSITIVE_INFINITY

      for (const s of sections) {
        const element = sectionRefs.current.get(s.key)
        if (!element) continue

        const rect = element.getBoundingClientRect()
        if (rect.bottom < shellRect.top + 40 || rect.top > shellRect.bottom) continue

        const header = element.querySelector('.yv-reader-section-header') as HTMLElement | null
        const headerRect = header?.getBoundingClientRect()
        if (header && headerRect) {
          header.classList.toggle('stuck', headerRect.top <= shellRect.top + 1)
        }
        const headerTop = headerRect?.top ?? rect.top
        const distance = Math.abs(headerTop - focusLine)
        if (distance < closestDistance) {
          focusedSection = s
          closestDistance = distance
        }
      }

      const section = focusedSection ?? sections[0]
      if (!section) return

      setFocusedSectionKey(section.key)
      setFocusedPassage({ bookId: section.bookId, chapter: section.chapter })

      const sectionBook = books.find((book) => book.id === section.bookId)
      setFocusedVerseLabel(formatChapterMarker(sectionBook, section.chapter))

      // Persist the last-read spot once the scroll settles: the chapter in
      // view plus the topmost visible verse, so reopening the reader lands
      // on the exact verse the user was reading.
      if (persistPositionTimerRef.current !== null) {
        window.clearTimeout(persistPositionTimerRef.current)
      }
      persistPositionTimerRef.current = window.setTimeout(() => {
        persistPositionTimerRef.current = null
        const sectionEl =
          sectionRefs.current.get(section.key) ??
          (shell.querySelector(
            `.yv-reader-section[data-book-id="${CSS.escape(section.bookId)}"][data-chapter="${section.chapter}"]`,
          ) as HTMLElement | null)
        let verse: number | undefined
        if (sectionEl) {
          const verseEls = sectionEl.querySelectorAll<HTMLElement>('[data-verse], .yv-v[v]')
          for (const el of verseEls) {
            const r = el.getBoundingClientRect()
            if (r.bottom > shellRect.top + 8) {
              verse = Number(el.getAttribute('data-verse') ?? el.getAttribute('v')) || undefined
              break
            }
          }
        }
        setUserPreference(
          userIdRef.current,
          READER_POSITION_KEY,
          JSON.stringify({ bookId: section.bookId, chapter: section.chapter, ...(verse ? { verse } : {}) }),
        )
      }, 350)

      const nearTop = shell.scrollTop <= SCROLL_LOAD_THRESHOLD
      const nearBottom = shell.scrollTop + shell.clientHeight >= shell.scrollHeight - SCROLL_LOAD_THRESHOLD
      const hasOverflow = shell.scrollHeight > shell.clientHeight + SCROLL_LOAD_THRESHOLD

      if (!hasPrimedScrollRef.current) {
        hasPrimedScrollRef.current = true
        return
      }

      if (!hasOverflow) return

      if (nearTop) {
        void prependPreviousSection()
      } else if (nearBottom) {
        void appendNextSection()
      }
    }

    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = window.requestAnimationFrame(updateFocus)
    }

    shell.addEventListener('scroll', onScroll, { passive: true })
    updateFocus()

    return () => {
      shell.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(raf)
      if (persistPositionTimerRef.current !== null) {
        window.clearTimeout(persistPositionTimerRef.current)
        persistPositionTimerRef.current = null
      }
    }
  }, [appendNextSection, books, prependPreviousSection, sections])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_VERSION_KEY, String(versionId ?? ''))
  }, [versionId])

  useEffect(() => {
    if (compareVersionId === null) {
      removeUserPreference(userIdRef.current, READER_COMPARE_KEY)
      return
    }

    setUserPreference(userIdRef.current, READER_COMPARE_KEY, String(compareVersionId))
  }, [compareVersionId])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_BOOK_KEY, bookId)
  }, [bookId])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_CHAPTER_KEY, String(chapter))
  }, [chapter])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_INPUT_KEY, referenceInput)
  }, [referenceInput])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_NAV_WIDTH_KEY, String(navWidth))
  }, [navWidth])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_AUTOSCROLL_KEY, String(autoScrollEnabled))
  }, [autoScrollEnabled])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_COMPARE_OPEN_KEY, String(compareOpen))
  }, [compareOpen])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_RED_LETTER_KEY, String(redLetterEnabled))
  }, [redLetterEnabled])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_ENTITY_HIGHLIGHTS_KEY, String(entityHighlightsEnabled))
  }, [entityHighlightsEnabled])

  useEffect(() => {
    setUserPreference(userIdRef.current, READER_HOVER_HIGHLIGHT_KEY, String(hoverHighlightEnabled))
  }, [hoverHighlightEnabled])

  useLayoutEffect(() => {
    lastSelectedVerseIdRef.current = null
    pendingReaderSelectionIdRef.current = null
  }, [readerOpenSeq])

  useLayoutEffect(() => {
    if (!selectedVerse || !books.length) return

    const selectedVerseId = selectedVerse.id
    if (pendingReaderSelectionIdRef.current) {
      if (selectedVerseId !== pendingReaderSelectionIdRef.current) {
        // Parent hasn't propagated our navigation yet -- this is a stale
        // prop update from before it. Ignore it rather than treating it as
        // confirmation, so we don't overwrite referenceInput with the wrong
        // (previous) book/chapter.
        return
      }
      pendingReaderSelectionIdRef.current = null
      setReferenceInput(`${selectedVerse.bookName} ${selectedVerse.chapter}:${selectedVerse.verse}`)
      lastSelectedVerseIdRef.current = selectedVerseId
      return
    }

    if (lastSelectedVerseIdRef.current === selectedVerseId) return
    lastSelectedVerseIdRef.current = selectedVerseId

    const nextBook =
      books.find((book) => book.id === selectedVerse.book) || resolveBook(selectedVerse.bookName, books)
    if (!nextBook) return
    const isSameLocation = nextBook.id === bookId && selectedVerse.chapter === chapter

    if (!isSameLocation) {
      setBookAndChapter(nextBook.id, selectedVerse.chapter)
      if (readerView !== 'verse') {
        setReaderView('chapter')
      }
    }

    setReferenceInput(`${selectedVerse.bookName} ${selectedVerse.chapter}:${selectedVerse.verse}`)
    setTargetVerse({ bookId: nextBook.id, chapter: selectedVerse.chapter, verse: selectedVerse.verse })
  }, [bookId, books, chapter, compareOpen, readerOpenSeq, readerView, selectedVerse, setBookAndChapter, setReaderView, setTargetVerse])

  const handleReaderVerseSelect = useCallback(
    (verseId: string) => {
      pendingReaderSelectionIdRef.current = verseId
      onSelect(verseId)
    },
    [onSelect],
  )

  useLayoutEffect(() => {
    if (!targetVerse) return

    if (compareOpen) {
      const compareSection = compareSections.find(
        (s) => s.bookId === targetVerse.bookId && s.chapter === targetVerse.chapter,
      )
      if (compareSection) {
        const panes = [compareCurrentPaneRef.current, compareComparePaneRef.current]
        const verse = String(targetVerse.verse)
        for (const pane of panes) {
          if (!pane) continue
          const target =
            readerView === 'html'
              ? findVerseTarget(pane, compareSection.key, verse)
              : findCompareTarget(pane, compareSection.key, verse)
          if (target) {
            pane.scrollTo({ top: getCompareScrollTop(pane, target), behavior: 'auto' })
          }
        }
        setTargetVerse(null)
        return
      }
    }

    const section = sections.find((s) => s.bookId === targetVerse.bookId && s.chapter === targetVerse.chapter)
    if (!section || section.key !== sections[0]?.key) return
    const shell = passageShellRef.current
    if (!shell) return
    const sectionEl =
      sectionRefs.current.get(section.key) ??
      (shell.querySelector(
        `.yv-reader-section[data-book-id="${CSS.escape(section.bookId)}"][data-chapter="${section.chapter}"]`,
      ) as HTMLElement | null)
    if (!sectionEl) return
    const verseEl =
      (sectionEl.querySelector(`[data-verse="${targetVerse.verse}"]`) as HTMLElement | null) ??
      (sectionEl.querySelector(`.yv-v[v="${targetVerse.verse}"]`) as HTMLElement | null)
    const header = sectionEl.querySelector('.yv-reader-section-header') as HTMLElement | null
    const headerHeight = header?.clientHeight ?? 48
    if (verseEl) {
      shell.style.scrollPaddingTop = `${headerHeight + 12}px`
      verseEl.scrollIntoView({ block: 'start', behavior: 'auto', inline: 'nearest' })
    } else {
      shell.style.scrollPaddingTop = ''
      sectionEl.scrollIntoView({ block: 'start', behavior: 'auto', inline: 'nearest' })
    }
    setTargetVerse(null)
  }, [compareOpen, compareSections, readerView, sections, targetVerse])

  const compareSelection = useMemo(() => {
    if (!compareOpen || !selectedId) return null

    const parts = selectedId.split('.')
    const verse = parts.pop() ?? ''
    const chapter = Number(parts.pop())
    const bookCode = parts.join('.')
    if (!verse || Number.isNaN(chapter)) return null

    const section = compareSections.find((entry) => (entry.bookId === bookCode || (bookCodeById[entry.bookId] ?? entry.bookId) === bookCode) && entry.chapter === chapter)
    if (!section) return null

    return {
      sectionKey: section.key,
      verse,
      key: `${section.key}:${verse}`,
    }
  }, [bookCodeById, compareOpen, compareSections, selectedId])

  const compareHtmlMarkInfo = useMemo(() => {
    if (!compareOpen || !compareSelection || readerView !== 'html') return null
    const section = compareSections.find((entry) => entry.key === compareSelection.sectionKey)
    if (!section) return null
    const verseId = `${section.bookId}.${section.chapter}.${compareSelection.verse}`
    const text =
      section.currentVerses?.find((v) => v.verse === compareSelection.verse)?.text ??
      section.compareVerses?.find((v) => v.verse === compareSelection.verse)?.text
    return { verseId, yvPassageId: verseId, text }
  }, [bookCodeById, compareOpen, compareSelection, compareSections, readerView])

  const [compareHtmlMarkTops, setCompareHtmlMarkTops] = useState<{ current: number | null; compare: number | null }>({
    current: null,
    compare: null,
  })

  useLayoutEffect(() => {
    const panes: [ComparePaneSide, HTMLElement | null][] = [
      ['current', compareCurrentPaneRef.current],
      ['compare', compareComparePaneRef.current],
    ]
    for (const [, pane] of panes) {
      pane?.querySelectorAll('.yv-reader-passage-html .yv-v.selected').forEach((el) => el.classList.remove('selected'))
    }
    if (!compareOpen || !compareSelection) {
      setCompareHtmlMarkTops({ current: null, compare: null })
      return
    }

    const tops: { current: number | null; compare: number | null } = { current: null, compare: null }
    for (const [side, pane] of panes) {
      if (!pane) continue
      const htmlVerse = pane.querySelector(
        `article[data-section="${CSS.escape(compareSelection.sectionKey)}"] .yv-v[v="${CSS.escape(compareSelection.verse)}"]`,
      ) as HTMLElement | null
      if (!htmlVerse) continue
      htmlVerse.classList.add('selected')
      if (readerView === 'html') {
        const body = pane.querySelector('.yv-reader-compare-pane-body') as HTMLElement | null
        if (body) {
          tops[side] = htmlVerse.getBoundingClientRect().top - body.getBoundingClientRect().top
        }
      }
    }
    setCompareHtmlMarkTops(tops)
  }, [compareOpen, compareSelection, compareCurrentPaneRef, compareComparePaneRef, readerView, compareSections, highlightedVerseIds, bookmarkedIds, highlightColors, bookCodeById])



  useLayoutEffect(() => {
    const panes = [compareCurrentPaneRef.current, compareComparePaneRef.current]
    for (const pane of panes) {
      pane?.querySelectorAll('.verse-hover').forEach((el) => el.classList.remove('verse-hover'))
    }
    if (!hoverHighlightEnabled || !compareOpen || !hoveredVerse) return

    const { section, verse } = hoveredVerse
    for (const pane of panes) {
      if (!pane) continue
      pane.querySelectorAll(`article[data-section="${CSS.escape(section)}"] .yv-v[v="${CSS.escape(verse)}"]`).forEach((el) => {
        el.classList.add('verse-hover')
        el.closest('p')?.classList.add('verse-hover')
      })
      pane.querySelectorAll(`article[data-section="${CSS.escape(section)}"][data-verse="${CSS.escape(verse)}"]`).forEach((el) => el.classList.add('verse-hover'))
    }
  }, [hoveredVerse, compareOpen, hoverHighlightEnabled, compareCurrentPaneRef, compareComparePaneRef])

  useLayoutEffect(() => {
    if (!compareOpen || !autoScrollEnabled) {
      compareSelectionScrollKeyRef.current = ''
      return
    }

    if (!compareSelection) return

    const { sectionKey, verse } = compareSelection

    const selectionKey = `${sectionKey}:${verse}`
    if (compareSelectionScrollKeyRef.current === selectionKey) return
    compareSelectionScrollKeyRef.current = selectionKey

    const panes = [compareCurrentPaneRef.current, compareComparePaneRef.current]
    for (const pane of panes) {
      if (!pane) continue
      const target = findCompareTarget(pane, sectionKey, verse)
      if (!target) continue

      const paneRect = pane.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const alreadyInView = Math.abs((targetRect.top + targetRect.height / 2 - paneRect.top) - COMPARE_FOCUS_LINE) < 8
      if (!alreadyInView) {
        pane.scrollTo({ top: getCompareScrollTop(pane, target), behavior: 'auto' })
      }
    }
  }, [autoScrollEnabled, compareOpen, compareSelection, compareCurrentPaneRef, compareComparePaneRef])


  const navBook = useMemo(
    () => visibleBooks.find((book) => book.id === activeBookId) ?? visibleBooks[0] ?? currentIndexBook,
    [activeBookId, currentIndexBook, visibleBooks],
  )

  // Deliberately NOT using navigationReference/anchorReference here: those
  // can reflect a free-text reference-input parse rather than the passage
  // actually on screen. currentIndexBook/currentChapter are the same state
  // that drives the visible passage content, so prev/next chapter nav can
  // never point somewhere different than what's currently displayed.
  const chapterNavigationBookId = currentIndexBook?.id ?? bookId
  const chapterNavigationChapter = currentChapter

  const resolveAdjacentReference = useMemo(() => {
    if (!chapterNavigationBookId) return { previous: undefined, next: undefined }

    const currentBook = currentIndexBook ?? books.find((book) => book.id === chapterNavigationBookId)
    const currentNumbers = currentBook ? chapterNumbers(currentBook) : []
    const chapterIndex = currentNumbers.indexOf(chapterNavigationChapter)
    const bookIndex = books.findIndex((book) => book.id === chapterNavigationBookId)

    let previous: ReaderReference | undefined
    if (chapterIndex > 0 && currentBook) {
      previous = { bookId: currentBook.id, chapter: currentNumbers[chapterIndex - 1] }
    } else if (bookIndex > 0) {
      const previousBook = books[bookIndex - 1]
      const previousNumbers = chapterNumbersCacheRef.current.get(previousBook.id) ?? chapterNumbers(previousBook)
      const last = previousNumbers[previousNumbers.length - 1]
      if (last !== undefined) previous = { bookId: previousBook.id, chapter: last }
    }

    let next: ReaderReference | undefined
    if (chapterIndex >= 0 && chapterIndex < currentNumbers.length - 1 && currentBook) {
      next = { bookId: currentBook.id, chapter: currentNumbers[chapterIndex + 1] }
    } else if (bookIndex >= 0 && bookIndex < books.length - 1) {
      const nextBook = books[bookIndex + 1]
      next = { bookId: nextBook.id, chapter: 1 }
    }

    return { previous, next }
  }, [books, chapterNavigationBookId, chapterNavigationChapter, currentIndexBook])

  const goToReference = useCallback((reference: ReaderReference) => {
    setFocusedSectionKey('')
    setBookAndChapter(reference.bookId, reference.chapter)
    setTargetVerse({ bookId: reference.bookId, chapter: reference.chapter, verse: reference.verse ?? 1 })
    setReferenceInput(formatReference(reference.bookId, reference.chapter, reference.verse, reference.verseEnd))
    const bookCode = bookCodeById[reference.bookId] ?? reference.bookId
    const verseNum = reference.verse ?? 1
    const selectedVerseId = `${bookCode}.${reference.chapter}.${verseNum}`
    pendingReaderSelectionIdRef.current = selectedVerseId
    onSelect(selectedVerseId)
  }, [bookCodeById, onSelect, setBookAndChapter, setFocusedSectionKey, setReferenceInput, setTargetVerse])

  const handleSelectBook = useCallback(
    (bookId: string) => goToReference({ bookId, chapter: 1 }),
    [goToReference],
  )
  const handleSelectChapter = useCallback(
    (bookId: string, chapterNumber: number) => goToReference({ bookId, chapter: chapterNumber }),
    [goToReference],
  )
  const handleSelectVerse = useCallback(
    (verseNumber: number) => {
      if (!activeBookId) return
      goToReference({ bookId: activeBookId, chapter: activeChapter, verse: verseNumber })
    },
    [activeBookId, activeChapter, goToReference],
  )

  const goAdjacentChapter = useCallback(
    async (direction: 'previous' | 'next') => {
      if (!chapterNavigationBookId || !currentIndexBook) return

      setIsLoadingSections(true)
      try {
        const adjacent = await nextOrPreviousChapter(
          books,
          chapterNavigationBookId,
          chapterNavigationChapter,
          direction,
          resolveChapterNumbers,
        )

        if (adjacent) {
          goToReference(adjacent)
        }
      } finally {
        setIsLoadingSections(false)
      }
    },
    [books, chapterNavigationBookId, chapterNavigationChapter, currentIndexBook, resolveChapterNumbers],
  )

  const onSubmitReference = () => {
    const resolved = parseReaderReference(referenceInput, books)
    if (!resolved) {
      setLocalError('Enter a reference like “John 3:16” or “JHN.3.16”.')
      return
    }
    setLocalError('')
    goToReference(resolved)
  }

  const previousReference = resolveAdjacentReference.previous
  const nextReference = resolveAdjacentReference.next

  const goPrevious = useCallback(() => {
    if (previousReference) goToReference(previousReference)
  }, [goToReference, previousReference])

  const goNext = useCallback(() => {
    if (nextReference) goToReference(nextReference)
  }, [goToReference, nextReference])

  const previousChapterBook = useMemo(
    () => previousReference ? books.find((book) => book.id === previousReference.bookId) : undefined,
    [books, previousReference],
  )

  const nextChapterBook = useMemo(
    () => nextReference ? books.find((book) => book.id === nextReference.bookId) : undefined,
    [books, nextReference],
  )

  const navigationBook = useMemo(
    () => (navigationReference ? books.find((book) => book.id === navigationReference.bookId) : undefined),
    [books, navigationReference],
  )

  const previousChapterDestination = formatChapterNavDestination(previousChapterBook, previousReference, 'No previous chapter')
  const nextChapterDestination = formatChapterNavDestination(nextChapterBook, nextReference, 'No next chapter')
  const currentChapterLabel = focusedPassageTitle
  // Reading-location bookmarks — one ribbon per book ("end on Exodus 1,
  // resume at Exodus 2"), saved to localStorage.
  const LOC_MARKS_KEY = 'abide-reader-loc-marks'
  // Keys are normalized to UPPERCASE book ids so a mark survives version
  // switches (YouVersion "GEN" vs local "gen") and header/toolbar paths.
  const [locMarks, setLocMarks] = useState<Record<string, { chapter: number; label: string; at: number }>>(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(LOC_MARKS_KEY) ?? '{}')
      return Object.fromEntries(
        Object.entries(raw)
          .filter(([, v]) => v && typeof (v as { chapter?: unknown }).chapter === 'number')
          .map(([k, v]) => [k.toUpperCase(), v as { chapter: number; label: string; at: number }]),
      )
    } catch {
      return {}
    }
  })
  useEffect(() => {
    try {
      window.localStorage.setItem(LOC_MARKS_KEY, JSON.stringify(locMarks))
    } catch {
      /* private mode */
    }
  }, [locMarks])
  // Mark state follows the chapter actually in view (focusedPassage tracks
  // scroll), not just the last navigated reference — otherwise the pill
  // never reappears when you scroll past a mark.
  const markAnchorBookId = focusedPassage?.bookId ?? anchorReference?.bookId
  const markAnchorChapter = focusedPassage?.chapter ?? anchorReference?.chapter
  const markAnchor = useMemo(
    () => (markAnchorBookId && markAnchorChapter ? { bookId: markAnchorBookId, chapter: markAnchorChapter } : undefined),
    [markAnchorBookId, markAnchorChapter],
  )
  const locationMark = markAnchor ? locMarks[markAnchor.bookId.toUpperCase()] : undefined
  const locationMarkedHere = !!locationMark && !!markAnchor && locationMark.chapter === markAnchor.chapter
  // The Resume chip prefers the current book's ribbon — reading Genesis
  // with marks on Gen 1 and Exo 1 offers Gen 1 until you cross into Exodus.
  // Only when this book has no mark (or you're standing on it) does it fall
  // back to the most recently placed ribbon in another book.
  const resumeTarget = useMemo(() => {
    if (locationMarkedHere || !markAnchor) return undefined
    if (locationMark) {
      return { bookId: markAnchor.bookId, chapter: locationMark.chapter, label: locationMark.label }
    }
    const entries = Object.entries(locMarks)
    if (!entries.length) return undefined
    const [bookId, mark] = entries.sort((a, b) => b[1].at - a[1].at)[0]
    return { bookId, chapter: mark.chapter, label: mark.label }
  }, [locMarks, locationMark, locationMarkedHere, markAnchor])
  const toggleLocMarkAt = useCallback((bookId: string, chapter: number, label: string) => {
    const key = bookId.toUpperCase()
    setLocMarks((prev) => {
      const next = { ...prev }
      if (prev[key]?.chapter === chapter) delete next[key]
      else next[key] = { chapter, label, at: Date.now() }
      return next
    })
  }, [])
  const removeLocMark = useCallback((bookId: string) => {
    const key = bookId.toUpperCase()
    setLocMarks((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])
  // All ribbons, newest first — feeds the bookmarks list popover.
  const locationMarksList = useMemo(
    () =>
      Object.entries(locMarks)
        .map(([bookId, m]) => ({ bookId, chapter: m.chapter, label: m.label, at: m.at }))
        .sort((a, b) => b.at - a.at),
    [locMarks],
  )
  const markAnchorRef = useRef(markAnchor)
  markAnchorRef.current = markAnchor
  const toggleLocationMark = useCallback(() => {
    const anchor = markAnchorRef.current
    if (!anchor) return
    const book = books.find((b) => b.id === anchor.bookId)
    const label = book ? formatChapterMarker(book, anchor.chapter) : currentChapterLabel
    toggleLocMarkAt(anchor.bookId, anchor.chapter, label)
  }, [books, currentChapterLabel, toggleLocMarkAt])
  const mobileCompareOpen = compareOpen && !isCompactMobile
  const jumpToLocMark = useCallback(
    (bookId: string, chapter: number) => {
      goToReference({ bookId: resolveBook(bookId, books)?.id ?? bookId, chapter })
    },
    [goToReference, books],
  )
  const readerToolButtons = useMemo(
    () => (
      <ReaderToolButtons
        readerView={readerView}
        compareOpen={compareOpen}
        autoScrollEnabled={autoScrollEnabled}
        redLetterEnabled={redLetterEnabled}
        hoverHighlightEnabled={hoverHighlightEnabled}
        entityHighlightsEnabled={entityHighlightsEnabled}
        onSetReaderView={handleSetReaderView}
        onToggleCompare={handleToggleCompare}
        onToggleAutoScroll={handleToggleAutoScroll}
        onToggleRedLetter={handleToggleRedLetter}
        onToggleEntityHighlights={handleToggleEntityHighlights}
        onToggleHoverHighlight={handleToggleHoverHighlight}
        onOpenBookInfo={handleOpenBookInfo}
        bookInfoLabel={currentBookInfoLabel}
        bookInfoOpen={bookIntroOpen}
        chapterLabel={isCompactMobile ? '' : currentChapterLabel}
        locationMarked={locationMarkedHere}
        locationMarkLabel={locationMark?.label}
        onToggleLocationMark={toggleLocationMark}
        locationMarks={locationMarksList}
        onJumpLocationMark={jumpToLocMark}
        onRemoveLocationMark={removeLocMark}
        hideCompareButton={isCompactMobile}
        hideAutoScrollButton={isCompactMobile}
        hideHoverButton={isCompactMobile}
        hideAudioButton
        audioUrl={audioUrl}
        audioPlaying={audioPlaying}
        audioLoading={audioLoading}
        onToggleAudio={onToggleAudio}
      />
    ),
    [readerView, compareOpen, autoScrollEnabled, redLetterEnabled, hoverHighlightEnabled, entityHighlightsEnabled, currentBookInfoLabel, bookIntroOpen, handleOpenBookInfo, handleSetReaderView, handleToggleCompare, handleToggleAutoScroll, handleToggleRedLetter, handleToggleEntityHighlights, handleToggleHoverHighlight, isCompactMobile, audioUrl, audioPlaying, audioLoading, onToggleAudio, currentChapterLabel, locationMarkedHere, locationMark?.label, toggleLocationMark, locationMarksList, jumpToLocMark, removeLocMark],
  )
  const readerToolButtonsDesktop = useMemo(
    () => (
      <ReaderToolButtons
        readerView={readerView}
        compareOpen={compareOpen}
        autoScrollEnabled={autoScrollEnabled}
        redLetterEnabled={redLetterEnabled}
        hoverHighlightEnabled={hoverHighlightEnabled}
        entityHighlightsEnabled={entityHighlightsEnabled}
        onSetReaderView={handleSetReaderView}
        onToggleCompare={handleToggleCompare}
        onToggleAutoScroll={handleToggleAutoScroll}
        onToggleRedLetter={handleToggleRedLetter}
        onToggleEntityHighlights={handleToggleEntityHighlights}
        onToggleHoverHighlight={handleToggleHoverHighlight}
        onOpenBookInfo={handleOpenBookInfo}
        bookInfoLabel={currentBookInfoLabel}
        bookInfoOpen={bookIntroOpen}
        chapterLabel={currentChapterLabel}
        locationMarked={locationMarkedHere}
        locationMarkLabel={locationMark?.label}
        onToggleLocationMark={toggleLocationMark}
        locationMarks={locationMarksList}
        onJumpLocationMark={jumpToLocMark}
        onRemoveLocationMark={removeLocMark}
        splitLayout
        hideAudioButton
        audioUrl={audioUrl}
        audioPlaying={audioPlaying}
        audioLoading={audioLoading}
        onToggleAudio={onToggleAudio}
      />
    ),
    [
      readerView,
      compareOpen,
      autoScrollEnabled,
      redLetterEnabled,
      hoverHighlightEnabled,
      entityHighlightsEnabled,
      currentBookInfoLabel,
      bookIntroOpen,
      currentChapterLabel,
      handleOpenBookInfo,
      handleSetReaderView,
      handleToggleCompare,
      handleToggleAutoScroll,
      handleToggleRedLetter,
      handleToggleEntityHighlights,
      handleToggleHoverHighlight,
      audioUrl,
      audioPlaying,
      audioLoading,
      onToggleAudio,
      locationMarkedHere,
      locationMark?.label,
      toggleLocationMark,
      locationMarksList,
      jumpToLocMark,
      removeLocMark,
    ],
  )

  // The picker row (book / chapter / verse / version / audio) — rendered
  // inside the auto-hiding overlay chrome on phones and inside the
  // persistent desktop footer on portal/Windows.
  const mobileReaderNav = (
    <MobileReaderNav
      bookOptions={mobileBookOptions}
      chapterOptions={mobileChapterOptions}
      verseOptions={mobileVerseOptions}
      versionOptions={mobileVersionOptions}
      compareVersionOptions={mobileCompareOpen ? mobileCompareVersionOptions : undefined}
      activeBookId={activeBookId}
      activeChapter={activeChapter}
      activeVerse={activeVerseNumber}
      activeVersionId={resolvedVersionId}
      activeCompareVersionId={compareVersionId}
      audioAvailable={Boolean(audioUrl)}
      audioLoading={audioLoading}
      audioPlaying={audioPlaying}
      compareOpen={mobileCompareOpen}
      onSelectBook={handleSelectBook}
      onSelectChapter={(chapter) => handleSelectChapter(activeBookId, chapter)}
      onSelectVerse={handleSelectVerse}
      onSelectVersion={handleSelectCurrentVersion}
      onSelectCompareVersion={handleSelectCompareVersion}
      onToggleAudio={onToggleAudio}
    />
  )

  const compareCurrentPassageHtml = useMemo(() => {
    if (!compareCurrentPassage) return ''
    const ref = parsePassageId(compareCurrentPassage.id)
    return transformPassageForBrowser(
      compareCurrentPassage.content,
      ref?.bookId,
      ref?.chapter,
      tagPositionsByVerseId,
      bookNumberById,
      entityHighlightsEnabled,
      isLocalVersionId(resolvedVersionId),
    ).html
  }, [compareCurrentPassage, tagPositionsByVerseId, bookNumberById, entityHighlightsEnabled, resolvedVersionId])
  const compareCurrentVerses = useMemo(
    () => (compareCurrentPassageHtml ? extractVerseBlocks(compareCurrentPassageHtml) : []),
    [compareCurrentPassageHtml],
  )
  const comparePassageHtml = useMemo(() => {
    if (!comparePassage) return ''
    const ref = parsePassageId(comparePassage.id)
    return transformPassageForBrowser(
      comparePassage.content,
      ref?.bookId,
      ref?.chapter,
      tagPositionsByVerseId,
      bookNumberById,
      entityHighlightsEnabled,
      isLocalVersionId(compareSourceVersionId),
    ).html
  }, [comparePassage, tagPositionsByVerseId, bookNumberById, entityHighlightsEnabled, compareSourceVersionId])
  const comparePassageVerses = useMemo(
    () => (comparePassageHtml ? extractVerseBlocks(comparePassageHtml) : []),
    [comparePassageHtml],
  )
  const compareVerseRows = useMemo(() => {
    const rows: Array<{ verse: string; current?: VerseBlock; compare?: VerseBlock }> = []
    const compareMap = new Map(comparePassageVerses.map((verse) => [verse.verse, verse]))
    const currentMap = new Map(compareCurrentVerses.map((verse) => [verse.verse, verse]))
    const seen = new Set<string>()

    for (const verse of compareCurrentVerses) {
      rows.push({ verse: verse.verse, current: verse, compare: compareMap.get(verse.verse) })
      seen.add(verse.verse)
    }

    for (const verse of comparePassageVerses) {
      if (seen.has(verse.verse)) continue
      rows.push({ verse: verse.verse, current: currentMap.get(verse.verse), compare: verse })
    }

    return rows
  }, [compareCurrentVerses, comparePassageVerses])

  const handleComparePaneScroll = useCallback(
    (side: ComparePaneSide) => {
      // Kill any pending long-press — pane movement under a held finger must
      // not open the mark menu.
      compareScrollingRef.current = true
      if (compareTouchTimerRef.current) {
        window.clearTimeout(compareTouchTimerRef.current)
        compareTouchTimerRef.current = null
        compareTouchStartRef.current = null
      }
      if (compareScrollSettleTimerRef.current) {
        window.clearTimeout(compareScrollSettleTimerRef.current)
      }
      compareScrollSettleTimerRef.current = window.setTimeout(() => {
        compareScrollSettleTimerRef.current = null
        compareScrollingRef.current = false
      }, 220)
      const pane = side === 'current' ? compareCurrentPaneRef.current : compareComparePaneRef.current
      if (!pane || !compareOpen || !compareSections.length || compareLoadingMoreRef.current) return

      const nearTop = pane.scrollTop <= COMPARE_SCROLL_LOAD_THRESHOLD
      const nearBottom = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - COMPARE_SCROLL_LOAD_THRESHOLD

      if (nearTop) {
        void prependPreviousCompareSection()
      } else if (nearBottom) {
        void appendNextCompareSection()
      }

      if (!autoScrollEnabled || isSyncingScrollRef.current) return
      isSyncingScrollRef.current = true

      const sync = findCompareVerseAtFocus(pane, readerView, COMPARE_FOCUS_LINE)
      if (sync) {
        const otherPane = side === 'current' ? compareComparePaneRef.current : compareCurrentPaneRef.current
        if (otherPane) {
          const target =
            readerView === 'html'
              ? findVerseTarget(otherPane, sync.section, sync.verse)
              : findCompareTarget(otherPane, sync.section, sync.verse)
          if (target) {
            otherPane.scrollTo({ top: getCompareScrollTop(otherPane, target), behavior: 'auto' })
          }
        }
      }

      window.setTimeout(() => { isSyncingScrollRef.current = false }, 80)
    },
    [appendNextCompareSection, autoScrollEnabled, compareOpen, compareSections.length, prependPreviousCompareSection, readerView],
  )

  const handleCurrentPaneScroll = useCallback(
    () => handleComparePaneScroll('current'),
    [handleComparePaneScroll],
  )
  const handleComparePaneScrollSide = useCallback(
    () => handleComparePaneScroll('compare'),
    [handleComparePaneScroll],
  )

  const handleComparePaneMouseOver = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!hoverHighlightEnabled) return
      const target = event.target as HTMLElement
      const directVerseEl = target.closest('.yv-v[v]') as HTMLElement | null
      const verseFromP = target.closest('p')?.querySelector('.yv-v[v]') as HTMLElement | null
      const verseEl = directVerseEl ?? verseFromP
      if (verseEl) {
        const section = verseEl.closest('article[data-section]')?.getAttribute('data-section') ?? ''
        const verse = verseEl.getAttribute('v') ?? ''
        if (section && verse) setHoveredVerse({ section, verse })
        return
      }
      const cardEl = target.closest('article[data-verse]') as HTMLElement | null
      if (cardEl) {
        const section = cardEl.getAttribute('data-section') ?? ''
        const verse = cardEl.getAttribute('data-verse') ?? ''
        if (section && verse) setHoveredVerse({ section, verse })
      }
    },
    [hoverHighlightEnabled, setHoveredVerse],
  )

  const handleComparePaneMouseLeave = useCallback(() => {
    if (!hoverHighlightEnabled) return
    setHoveredVerse(null)
  }, [hoverHighlightEnabled, setHoveredVerse])

  const handleCompareVerseClick = useCallback(
    (activeKey: string) => {
      const parsed = splitVerseKey(activeKey)
      if (!parsed) return
      const { section, verse } = parsed

      const chapterParts = section.split('.')
      const rawBookId = chapterParts[0]
      const chapter = chapterParts[1]
      if (rawBookId && chapter) {
        const bookCode = bookCodeById[rawBookId] ?? rawBookId
        const selectedVerseId = `${rawBookId}.${chapter}.${verse}`
        pendingReaderSelectionIdRef.current = selectedVerseId
        compareSelectionScrollKeyRef.current = activeKey
        onSelect(selectedVerseId)
        setReferenceInput(`${bookCode} ${chapter}:${verse}`)
      }
    },
    [bookCodeById, onSelect],
  )

  const handleCompareHtmlVerseClick = useCallback(
    (e: ReactMouseEvent<HTMLElement>, section: CompareSection) => {
      const targetEl = (e.target as HTMLElement).closest('.yv-v[v]') as HTMLElement | null
      if (!targetEl) return
      const verseAttr = targetEl.getAttribute('v')
      if (!verseAttr) return
      handleCompareVerseClick(`${section.key}:${verseAttr}`)
    },
    [handleCompareVerseClick],
  )

  const renderComparePaneContent = useCallback(
    (side: ComparePaneSide): ReactNode => {
      const isCurrent = side === 'current'
      const isFlow = readerView === 'verse'
      const selectedCompareVersion = catalogVersions.find((entry) => entry.id === compareVersionId)
      const paneVersionTitle = isCurrent ? currentVersionTitle : compareVersionTitle
      const paneVersionSubtitle = isCurrent ? currentVersionSubtitle : compareVersionSubtitle
      const compareUnavailableNotice = (
        <div className="yv-reader-compare-fallback-notice">
          {selectedCompareVersion?.title ?? 'This version'} is not available for this passage.
        </div>
      )

      if (readerView === 'html') {
        if (!compareSections.length) {
          return <div className="empty yv-reader-compare-empty">Select a comparison version to see the passage side-by-side.</div>
        }

        const markTop = side === 'current' ? compareHtmlMarkTops.current : compareHtmlMarkTops.compare
        return (
          <>
            {compareSectionsHtml.map((section) => (
              <article
                key={`${side}-${section.key}`}
                className="yv-reader-passage yv-reader-passage-html yv-reader-section yv-reader-compare-section"
                data-section={section.key}
                onClick={(e) => handleCompareHtmlVerseClick(e, section)}
              >
                <div className="yv-reader-section-header yv-reader-section-header-split">
                  <div className="yv-reader-section-header-split-main">
                    <strong>{section.reference}</strong>
                    <span>{isCurrent ? section.currentPassage.id : section.comparePassage?.id ?? ''}</span>
                    {!isCurrent && section.compareUnavailable && compareUnavailableNotice}
                  </div>
                  <div className="yv-reader-section-header-version">
                    <strong>{paneVersionTitle}</strong>
                    <span>{paneVersionSubtitle}</span>
                  </div>
                </div>
                {(isCurrent || !section.compareUnavailable) && (
                  <div dangerouslySetInnerHTML={{ __html: isCurrent ? section.currentHtml : section.compareHtml }} />
                )}
              </article>
            ))}
            {markTop !== null && compareHtmlMarkInfo && (
              <div className="yv-reader-verse-mark-float" style={{ top: markTop }}>
                <MarkButton
                  verseId={compareHtmlMarkInfo.verseId}
                  yvPassageId={compareHtmlMarkInfo.yvPassageId}
                  isBookmarked={bookmarkedIds.has(compareHtmlMarkInfo.verseId)}
                  isHighlighted={highlightedVerseIds.has(compareHtmlMarkInfo.verseId)}
                  highlightColor={highlightedVerseIds.has(compareHtmlMarkInfo.verseId) ? (highlightColors[compareHtmlMarkInfo.verseId] ?? '#F5E98A') : undefined}
                  hasNote={Boolean(noteByVerseId[yvToLocalVerseId(compareHtmlMarkInfo.verseId)])}
                  reference={yvReferenceFor(compareHtmlMarkInfo.yvPassageId)}
                  subtitle={yvVersionLabel}
                  verseText={compareHtmlMarkInfo.text}
                  onToggleBookmark={handleToggleBookmark}
                  onToggleHighlight={handleToggleHighlight}
                  onAddNote={onSaveNote ? () => openYvNoteEditor(yvToLocalVerseId(compareHtmlMarkInfo.verseId), compareHtmlMarkInfo.yvPassageId, compareHtmlMarkInfo.text) : undefined}
                  onCopy={compareHtmlMarkInfo.text ? () => yvCopyVerse(compareHtmlMarkInfo.text!, yvReferenceFor(compareHtmlMarkInfo.yvPassageId)) : undefined}
                  onShare={compareHtmlMarkInfo.text ? () => yvShareVerse(compareHtmlMarkInfo.text!, yvReferenceFor(compareHtmlMarkInfo.yvPassageId)) : undefined}
                />
              </div>
            )}
          </>
        )
      }

      return (
        <>
          {compareSections.map((section) => {
            const sectionVerses = isCurrent ? section.currentVerses : section.compareVerses
            if (!isCurrent && section.compareUnavailable) {
              return (
                <div
                  key={`${side}-${section.key}`}
                  className="yv-reader-section yv-reader-compare-section"
                  data-section={section.key}
                >
                  <div className="yv-reader-section-header yv-reader-section-header-split">
                    <div className="yv-reader-section-header-split-main">
                      <strong>{section.reference}</strong>
                      {compareUnavailableNotice}
                    </div>
                    <div className="yv-reader-section-header-version">
                      <strong>{paneVersionTitle}</strong>
                      <span>{paneVersionSubtitle}</span>
                    </div>
                  </div>
                </div>
              )
            }
            if (!sectionVerses.length) return null
            return (
              <div
                key={`${side}-${section.key}`}
                className="yv-reader-section yv-reader-compare-section"
                data-section={section.key}
              >
                <div className="yv-reader-section-header yv-reader-section-header-split">
                  <div className="yv-reader-section-header-split-main">
                    <strong>{section.reference}</strong>
                    <span>{isCurrent ? section.currentPassage.id : section.comparePassage?.id ?? ''}</span>
                  </div>
                  <div className="yv-reader-section-header-version">
                    <strong>{paneVersionTitle}</strong>
                    <span>{paneVersionSubtitle}</span>
                  </div>
                </div>
                <div className={isFlow ? 'yv-reader-verse-flow yv-reader-compare-verse-flow' : 'yv-reader-compare-verse-stack'}>
                  {sectionVerses.map((verse) => {
                    const activeKey = `${section.key}:${verse.verse}`
                    const isSelected = compareSelection?.key === activeKey
                    const verseId = `${bookCodeById[section.bookId] ?? section.bookId}.${section.chapter}.${verse.verse}`
                    const yvPassageId = `${section.bookId}.${section.chapter}.${verse.verse}`
                    const isSaved = bookmarkedIds.has(verseId)
                    const isHighlighted = highlightedVerseIds.has(verseId)
                    const highlightColor = isHighlighted ? (highlightColors[verseId] ?? '#F5E98A') : undefined
                    const articleClass = isFlow
                      ? `yv-reader-verse-flow-item yv-reader-compare-verse-flow-item ${isSelected ? 'selected' : ''} ${isSaved ? 'bookmarked' : ''} ${isHighlighted ? 'highlighted' : ''}`
                      : `yv-reader-compare-verse-card ${isSelected ? 'selected' : ''} ${isSaved ? 'bookmarked' : ''} ${isHighlighted ? 'highlighted' : ''}`

                    return (
                      <article
                        key={`${side}-${activeKey}`}
                        className={articleClass}
                        data-section={section.key}
                        data-verse={verse.verse}
                        style={isHighlighted ? { ['--yv-verse-highlight' as any]: highlightColor } : undefined}
                        onClick={() => handleCompareVerseClick(activeKey)}
                      >
                        <div className="yv-reader-compare-verse-number">{verse.verse}</div>
                        <div
                          className={isFlow ? 'yv-reader-verse-flow-content yv-reader-compare-verse-content' : 'yv-reader-compare-verse-content'}
                          dangerouslySetInnerHTML={{ __html: verse.strippedHtml }}
                        />
                        {isSelected && (
                          <MarkButton
                            verseId={verseId}
                            yvPassageId={yvPassageId}
                            isBookmarked={isSaved}
                            isHighlighted={isHighlighted}
                            highlightColor={highlightColor}
                            hasNote={Boolean(noteByVerseId[verseId])}
                            reference={yvReferenceFor(yvPassageId)}
                            subtitle={yvVersionLabel}
                            verseText={verse.text}
                            onToggleBookmark={handleToggleBookmark}
                            onToggleHighlight={handleToggleHighlight}
                            onAddNote={onSaveNote ? () => openYvNoteEditor(verseId, yvPassageId, verse.text) : undefined}
                            onCopy={verse.text ? () => yvCopyVerse(verse.text, yvReferenceFor(yvPassageId)) : undefined}
                            onShare={verse.text ? () => yvShareVerse(verse.text, yvReferenceFor(yvPassageId)) : undefined}
                          />
                        )}
                      </article>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </>
      )
    },
    [compareSections, compareSectionsHtml, compareSelection, handleCompareVerseClick, handleCompareHtmlVerseClick, compareHtmlMarkTops, compareHtmlMarkInfo, readerView, bookmarkedIds, highlightedVerseIds, highlightColors, handleToggleBookmark, handleToggleHighlight, catalogVersions, compareVersionId, noteByVerseId, yvVersionLabel, onSaveNote],
  )

  const [compareContextMenu, setCompareContextMenu] = useState<{ verseId: string; yvPassageId: string; x: number; y: number; text?: string } | null>(null)
  const compareTouchTimerRef = useRef<number | null>(null)
  const compareTouchStartRef = useRef<{ x: number; y: number } | null>(null)
  const compareLongPressFiredRef = useRef(false)
  const compareScrollingRef = useRef(false)
  const compareScrollSettleTimerRef = useRef<number | null>(null)
  const compareGestureFromScrollRef = useRef(false)

  const stripLeadingVerseNumber = (text: string, verse: string) => {
    const trimmed = text.trim()
    if (!trimmed.startsWith(verse)) return trimmed
    const rest = trimmed.slice(verse.length)
    return (/^\s/.test(rest) || /^[\p{L}]/u.test(rest)) ? rest.trim() : trimmed
  }

  const resolveCompareVerseFromNode = (node: EventTarget | HTMLElement | null) => {
    const target = node as HTMLElement | null
    if (!target?.closest) return null
    const verseEl = target.closest('.yv-v[v]') as HTMLElement | null
    if (verseEl) {
      const verse = verseEl.getAttribute('v')
      const article = verseEl.closest('article[data-section]') as HTMLElement | null
      const sectionKey = article?.getAttribute('data-section')
      if (!verse || !sectionKey) return null
      const section = compareSections.find((s) => s.key === sectionKey)
      if (!section) return null
      const yvPassageId = `${section.bookId}.${section.chapter}.${verse}`
      const clone = verseEl.cloneNode(true) as HTMLElement
      clone.querySelectorAll('.yv-vlbl, .vn, .yv-v-num').forEach((n) => n.remove())
      return { verseId: yvPassageId, yvPassageId, text: stripLeadingVerseNumber(clone.textContent ?? '', verse) || undefined }
    }
    const card = target.closest('article[data-verse][data-section]') as HTMLElement | null
    if (card) {
      const verse = card.getAttribute('data-verse')
      const sectionKey = card.getAttribute('data-section')
      if (!verse || !sectionKey) return null
      const section = compareSections.find((s) => s.key === sectionKey)
      if (!section) return null
      const yvPassageId = `${section.bookId}.${section.chapter}.${verse}`
      const rawText = card.querySelector('.yv-reader-compare-verse-content')?.textContent ?? card.textContent ?? ''
      const text = stripLeadingVerseNumber(rawText, verse) || undefined
      return { verseId: yvPassageId, yvPassageId, text }
    }
    return null
  }

  const handleCompareContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    // Suppress the native Android contextmenu that fires on scroll-stop holds.
    if (compareScrollingRef.current || compareGestureFromScrollRef.current) return
    const info = resolveCompareVerseFromNode(e.target)
    if (!info) return
    e.preventDefault()
    setCompareContextMenu({ ...info, x: e.clientX, y: e.clientY })
  }

  const LONG_PRESS_MS = 600
  const LONG_PRESS_MOVE_PX = 10

  const handleCompareTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    compareGestureFromScrollRef.current = compareScrollingRef.current
    if (compareGestureFromScrollRef.current) return
    const info = resolveCompareVerseFromNode(e.target)
    if (!info) return
    const touch = e.touches[0]
    compareLongPressFiredRef.current = false
    compareTouchStartRef.current = { x: touch.clientX, y: touch.clientY }
    if (compareTouchTimerRef.current) window.clearTimeout(compareTouchTimerRef.current)
    compareTouchTimerRef.current = window.setTimeout(() => {
      compareTouchTimerRef.current = null
      compareTouchStartRef.current = null
      compareLongPressFiredRef.current = true
      setCompareContextMenu({ ...info, x: touch.clientX, y: touch.clientY })
    }, LONG_PRESS_MS)
  }

  const handleCompareTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!compareTouchStartRef.current || !compareTouchTimerRef.current) return
    const touch = e.touches[0]
    const dx = touch.clientX - compareTouchStartRef.current.x
    const dy = touch.clientY - compareTouchStartRef.current.y
    if (Math.sqrt(dx * dx + dy * dy) > LONG_PRESS_MOVE_PX) {
      window.clearTimeout(compareTouchTimerRef.current)
      compareTouchTimerRef.current = null
      compareTouchStartRef.current = null
      compareLongPressFiredRef.current = false
    }
  }

  const handleCompareTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (compareTouchTimerRef.current) window.clearTimeout(compareTouchTimerRef.current)
    compareTouchTimerRef.current = null
    compareTouchStartRef.current = null
    if (compareLongPressFiredRef.current) {
      compareLongPressFiredRef.current = false
      e.preventDefault()
    }
    compareGestureFromScrollRef.current = false
  }

  const cancelCompareLongPress = () => {
    if (compareTouchTimerRef.current) window.clearTimeout(compareTouchTimerRef.current)
    compareTouchTimerRef.current = null
    compareTouchStartRef.current = null
  }

  const compareGrid = useMemo(
    () => (
      <div
        className="yv-reader-compare-grid"
        aria-label="Split-screen Bible comparison"
        onContextMenu={handleCompareContextMenu}
        onTouchStart={handleCompareTouchStart}
        onTouchMove={handleCompareTouchMove}
        onTouchEnd={handleCompareTouchEnd}
        onTouchCancel={cancelCompareLongPress}
        onScroll={cancelCompareLongPress}
      >
        <ComparePaneFrame
          paneRef={compareCurrentPaneRef}
          onScroll={handleCurrentPaneScroll}
          onMouseOver={handleComparePaneMouseOver}
          onMouseLeave={handleComparePaneMouseLeave}
        >
          {renderComparePaneContent('current')}
        </ComparePaneFrame>
        <ComparePaneFrame
          paneRef={compareComparePaneRef}
          onScroll={handleComparePaneScrollSide}
          onMouseOver={handleComparePaneMouseOver}
          onMouseLeave={handleComparePaneMouseLeave}
        >
          {renderComparePaneContent('compare')}
        </ComparePaneFrame>

        {compareContextMenu && handleToggleBookmark && handleToggleHighlight && (
          <MarkMenu
            isBookmarked={bookmarkedIds.has(compareContextMenu.verseId)}
            isHighlighted={highlightedVerseIds.has(compareContextMenu.verseId)}
            highlightColor={highlightColors[compareContextMenu.verseId]}
            onToggleBookmark={() => {
              handleToggleBookmark(compareContextMenu.verseId, compareContextMenu.yvPassageId)
              setCompareContextMenu(null)
            }}
            onToggleHighlight={(color) => {
              handleToggleHighlight(compareContextMenu.verseId, compareContextMenu.yvPassageId, color)
              setCompareContextMenu(null)
            }}
            hasNote={Boolean(noteByVerseId[yvToLocalVerseId(compareContextMenu.verseId)])}
            reference={yvReferenceFor(compareContextMenu.yvPassageId)}
            subtitle={yvVersionLabel}
            verseText={compareContextMenu.text}
            onAddNote={onSaveNote ? () => openYvNoteEditor(yvToLocalVerseId(compareContextMenu.verseId), compareContextMenu.yvPassageId, compareContextMenu.text) : undefined}
            onCopy={compareContextMenu.text ? () => yvCopyVerse(compareContextMenu.text!, yvReferenceFor(compareContextMenu.yvPassageId)) : undefined}
            onShare={compareContextMenu.text ? () => yvShareVerse(compareContextMenu.text!, yvReferenceFor(compareContextMenu.yvPassageId)) : undefined}
            onClose={() => setCompareContextMenu(null)}
            style={{ position: 'fixed', top: compareContextMenu.y, left: compareContextMenu.x, right: 'auto' }}
          />
        )}
      </div>
    ),
    [
      renderComparePaneContent,
      handleCurrentPaneScroll,
      handleComparePaneScrollSide,
      handleComparePaneMouseOver,
      handleComparePaneMouseLeave,
      compareContextMenu,
      handleCompareContextMenu,
      handleCompareTouchStart,
      handleCompareTouchMove,
      handleCompareTouchEnd,
      compareSections,
      bookmarkedIds,
      highlightedVerseIds,
      highlightColors,
      handleToggleBookmark,
      handleToggleHighlight,
      noteByVerseId,
      yvVersionLabel,
      onSaveNote,
    ],
  )

  const renderVersionMenu = useCallback(
    (
      ariaLabel: string,
      activeVersionId: number | null,
      onSelect: (id: number) => void,
      versions: readonly VersionMenuEntry[],
      searchVersions: readonly VersionMenuEntry[] = versions,
      menuClassName = '',
      searchQuery = '',
      onSearchQueryChange?: (value: string) => void,
    ) => {
      const trimmedQuery = searchQuery.trim().toLowerCase()
      const filteredVersions = trimmedQuery
        ? searchVersions.filter((entry) => {
            const haystack = [
              entry.title,
              entry.localized_title,
              entry.abbreviation,
              entry.localized_abbreviation,
              entry.language_tag,
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
            return haystack.includes(trimmedQuery)
          })
        : versions
      const pinnedVersions = filteredVersions.filter((entry) => pinnedVersionIdSet.has(entry.id))
      const visibleVersions = filteredVersions.filter((entry) => !pinnedVersionIdSet.has(entry.id))

      const renderEntry = (entry: VersionMenuEntry, badge?: string) => {
        const entryLabel = formatVersionLabel(entry)
        const isActive = entry.id === activeVersionId
        const isPinned = pinnedVersionIdSet.has(entry.id)
        const pinLabel = isPinned ? `Unpin ${entryLabel.title}` : `Pin ${entryLabel.title}`
        return (
          <div key={entry.id} className={`yv-reader-version-menu-item ${isActive ? 'active' : ''}`}>
            <button
              type="button"
              className="yv-reader-version-menu-item-primary"
              onClick={(event) => {
                event.stopPropagation()
                onSelect(entry.id)
              }}
            >
              <span className="yv-reader-version-menu-item-main">
                <strong>{entryLabel.title}</strong>
                <span>{badge || entryLabel.subtitle || 'Bible translation'}</span>
              </span>
            </button>
            <button
              type="button"
              className="yv-reader-version-menu-item-action"
              title={pinLabel}
              aria-label={pinLabel}
              onClick={(event) => {
                event.stopPropagation()
                handleTogglePinVersion(entry)
              }}
            >
              {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
          </div>
        )
      }

      return (
        <div className={`yv-reader-selector-menu ${menuClassName}`.trim()} role="menu" aria-label={ariaLabel}>
          {onSearchQueryChange && (
            <input
              type="text"
              className="yv-reader-version-menu-search"
              placeholder="Search versions or languages…"
              value={searchQuery}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              autoFocus
            />
          )}
          {pinnedVersions.length > 0 && (
            <>
              <div className="yv-reader-version-menu-empty" style={{ marginBottom: '0.35rem' }}>
                Pinned versions
              </div>
              {pinnedVersions.map((entry) =>
                renderEntry(
                  entry,
                  entry.id === LOCAL_KJV_VERSION_ID
                    ? 'Public-domain KJV fallback'
                    : entry.id === LOCAL_NLT_VERSION_ID
                      ? 'Via API.Bible'
                      : undefined,
                ),
              )}
              {visibleVersions.length > 0 && <div className="yv-reader-version-menu-divider" />}
            </>
          )}
          {visibleVersions.map((entry) =>
            renderEntry(
              entry,
              entry.id === LOCAL_KJV_VERSION_ID
                ? 'Public-domain KJV fallback'
                : entry.id === LOCAL_NLT_VERSION_ID
                  ? 'Via API.Bible'
                  : undefined,
            ),
          )}
        </div>
      )
    },
    [handleTogglePinVersion, pinnedVersionIdSet],
  )

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const body = readerBodyRef.current
      if (!body) return

      event.preventDefault()
      const { width } = body.getBoundingClientRect()
      const maxWidth = Math.min(MAX_NAV_WIDTH, Math.max(MIN_NAV_WIDTH, Math.floor(width * 0.45)))
      const startX = event.clientX
      const startWidth = navWidth

      const updateWidth = (clientX: number) => {
        const nextWidth = Math.min(Math.max(startWidth + (clientX - startX), MIN_NAV_WIDTH), maxWidth)
        setNavWidth(nextWidth)
      }

      const onPointerMove = (moveEvent: PointerEvent) => {
        updateWidth(moveEvent.clientX)
      }

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
      }

      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
    },
    [navWidth],
  )

  const readerStyle = useMemo(
    () => ({ '--yv-nav-width': `${navWidth}px` }) as CSSProperties,
    [navWidth],
  )

  // Only show the full-screen loader for the very first load. A version
  // switch drops `version` to undefined while refetching, which used to
  // unmount the whole reader into a dark loading panel — looking like a
  // freeze. Once any version has loaded, keep the current passage on
  // screen while the new one fetches.
  const hasLoadedVersionRef = useRef(false)
  if (version) {
    hasLoadedVersionRef.current = true
  }
  const initialLoading = !hasLoadedVersionRef.current && (versionsLoading || (resolvedVersionId !== null && (versionLoading || booksLoading) && !version))

  if (initialLoading) {
    return (
      <div className="panel empty" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <Loader2 className="spin" size={20} /> Loading YouVersion reader...
      </div>
    )
  }

  if (readerError && !version) {
    return <div className="panel empty yv-reader-error">{readerError}</div>
  }

  return (
    <div className="panel yv-reader-panel">
      <div className="yv-reader" style={readerStyle}>
        {(catalogError || readerError) && (
          <div className="yv-reader-error-banner" role="alert">
            {catalogError && <div>{catalogError}</div>}
            {readerError && <div>{readerError}</div>}
            {isHighlightsPermissionError && (
              <button
                type="button"
                className="secondary"
                style={{ marginTop: '0.5rem' }}
                onClick={() => void handleYouVersionSignIn()}
              >
                Grant highlights access
              </button>
            )}
          </div>
        )}
        <div className="yv-reader-body" ref={readerBodyRef}>
          <aside className="yv-reader-nav">
            {mobileCompareOpen ? (
              <div className="yv-reader-compare-nav-header">
                <ReaderVersionSelector
                  wrapperClassName="yv-reader-selector-shell yv-reader-nav-header-selector"
                  selectorClassName="yv-reader-selector yv-reader-reader-selector yv-reader-nav-header-selector-inner"
                  buttonClassName="yv-reader-version-button yv-reader-nav-header-version-button"
                  menuOpen={versionMenuOpen}
                  onToggleMenu={handleToggleVersionMenu}
                  title={currentVersionTitle}
                  subtitle={currentVersionSubtitle}
                  chevronSize={14}
                  menuRef={versionMenuRef}
                  menu={renderVersionMenu('Bible version selection', resolvedVersionId, handleSelectCurrentVersion, browseVersions, catalogVersions, '', versionSearchQuery, setVersionSearchQuery)}
                />
                <ReaderVersionSelector
                  wrapperClassName="yv-reader-selector-shell yv-reader-nav-header-selector"
                  selectorClassName="yv-reader-selector yv-reader-reader-selector yv-reader-nav-header-selector-inner"
                  buttonClassName="yv-reader-version-button yv-reader-nav-header-version-button"
                  menuOpen={compareVersionMenuOpen}
                  onToggleMenu={handleToggleCompareVersionMenu}
                  title={compareVersionTitle}
                  subtitle={compareVersionSubtitle}
                  chevronSize={14}
                  menuRef={compareVersionMenuRef}
                  menu={renderVersionMenu('Compare Bible version selection', compareVersionId, handleSelectCompareVersion, compareBrowseVersions, catalogVersions, '', compareVersionSearchQuery, setCompareVersionSearchQuery)}
                />
              </div>
            ) : (
              <ReaderVersionSelector
                wrapperClassName="yv-reader-selector-shell yv-reader-nav-header-selector"
                selectorClassName="yv-reader-selector yv-reader-reader-selector yv-reader-nav-header-selector-inner"
                buttonClassName="yv-reader-version-button yv-reader-nav-header-version-button"
                menuOpen={versionMenuOpen}
                onToggleMenu={handleToggleVersionMenu}
                title={currentVersionTitle}
                subtitle={currentVersionSubtitle}
                chevronSize={14}
                menuRef={versionMenuRef}
                menu={renderVersionMenu('Bible version selection', resolvedVersionId, handleSelectCurrentVersion, browseVersions, catalogVersions, '', versionSearchQuery, setVersionSearchQuery)}
              />
            )}

            <div className="yv-reader-nav-stack">
              <ReaderBookList
                visibleBooks={visibleBooks}
                activeBookId={activeBookId}
                onSelectBook={handleSelectBook}
                isLoading={!isLocalFallbackSelected && booksLoading}
                error={booksError?.message}
              />

              <ReaderChapterList
                navBook={navBook}
                activeChapter={activeChapter}
                onSelectChapter={handleSelectChapter}
              />
            </div>

          </aside>

          <button
            type="button"
            className="yv-reader-resize-handle"
            aria-label="Resize book list"
            title="Resize book list"
            onPointerDown={startResize}
          >
            <GripVertical size={16} />
          </button>

          <section className={`yv-reader-reader ${redLetterEnabled ? 'red-letter' : ''} ${hoverHighlightEnabled ? 'hover-highlight' : ''}`}>

            <div className={`yv-reader-mobile-chrome ${mobileChromeVisible ? 'visible' : ''}`}>
              {mobileReaderNav}

              <div className="yv-reader-footer yv-reader-mobile-footer">
                <div className="yv-reader-footer-nav yv-reader-mobile-footer-nav" aria-label="Chapter navigation">
                  <ChapterNavButton
                    direction="previous"
                    label={t('previousChapter')}
                    destination={previousChapterDestination}
                    disabled={!previousReference}
                    onClick={goPrevious}
                    compact
                  />
                  <div className="yv-reader-mobile-tools" aria-label="Current chapter">
                    {readerToolButtons}
                  </div>
                  <ChapterNavButton
                    direction="next"
                    label={t('nextChapter')}
                    destination={nextChapterDestination}
                    disabled={!nextReference}
                    onClick={goNext}
                    compact
                  />
                </div>
              </div>
            </div>

            {(bookIntroOpen || bookIntroLoading || Boolean(bookIntroError) || Boolean(bookIntroHtml)) && (
              <div className="yv-reader-book-intro" role="region" aria-label="Book introduction">
                <div className="yv-reader-book-intro-header">
                  <div className="yv-reader-book-intro-title-wrap">
                    <span>Book intro</span>
                    <strong>{currentBookMetadata?.intro?.title || currentBookMetadata?.full_title || currentBookMetadata?.title || 'YouVersion book'}</strong>
                  </div>
                  <div className="yv-reader-book-intro-actions">
                    {currentBookInfoUrl && (
                      <button type="button" className="secondary" onClick={handleOpenBookSource}>
                        Source
                      </button>
                    )}
                    <button type="button" className="secondary" onClick={() => setBookIntroOpen(false)}>
                      Close
                    </button>
                  </div>
                </div>
                {bookIntroLoading ? (
                  <div className="empty yv-reader-book-intro-empty">Loading book intro…</div>
                ) : bookIntroError ? (
                  <div className="yv-reader-error" style={{ margin: 0 }}>
                    {bookIntroError}
                  </div>
                ) : (
                  <div className="yv-reader-book-intro-content" dangerouslySetInnerHTML={{ __html: bookIntroHtml }} />
                )}
              </div>
            )}

            {mobileCompareOpen ? (
              <div className="yv-reader-compare-shell">
                {compareError ? (
                  <div className="empty yv-reader-error yv-reader-compare-empty">
                    {compareError}
                    {compareError === ACCESS_DENIED_MESSAGE && !auth.isAuthenticated && (
                      <button
                        type="button"
                        className="secondary"
                        style={{ marginTop: '0.75rem' }}
                        onClick={() => void handleYouVersionSignIn()}
                      >
                        Sign in with YouVersion
                      </button>
                    )}
                  </div>
                ) : !compareVerseRows.length ? (
                  <div className="empty yv-reader-compare-empty">Select a comparison version to see the passage side-by-side.</div>
                ) : (
                  <>
                    {compareGrid}
                  </>
                )}
              </div>
            ) : (
              <ReaderPassageStack
                passageShellRef={passageShellRef}
                sectionRefs={sectionRefs}
                sections={sections}
                readerView={readerView}
                focusedSectionKey={focusedSectionKey}
                isLoadingSections={isLoadingSections}
                selectedId={selectedId}
                onSelectVerse={handleReaderVerseSelect}
                onToggleBookmark={handleToggleBookmark}
                onToggleHighlight={handleToggleHighlight}
                bookmarkedVerseIds={bookmarkedIds}
                highlightedVerseIds={highlightedVerseIds}
                highlightColors={highlightColors}
                bookCodeById={bookCodeById}
                bookNameById={bookNameById}
                versionLabel={selectedVersionLabel || versionTitle}
                versionSubtitle={currentVersionSubtitle}
                noteByVerseId={noteByVerseId}
                onSaveNote={onSaveNote}
                onAddToSermon={onAddToSermon}
                locMarkByBook={locMarks}
                onToggleLocMark={toggleLocMarkAt}
              />
            )}

            {isNltVersion(selectedVersion) && (
              <div className="yv-reader-attribution" style={{ padding: '0.5rem 1rem', fontSize: '0.75rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                {NLT_ATTRIBUTION}
              </div>
            )}

            <div
              className={`yv-reader-footer yv-reader-desktop-footer ${mobileChromeVisible ? 'visible' : ''}`}
              aria-label="Chapter navigation"
              style={{ zoom: dockScale } as CSSProperties}
            >
              <button
                type="button"
                className="yv-reader-dock-resize"
                aria-label="Resize navigation bar"
                title="Drag to resize"
                onPointerDown={onDockResizePointerDown}
                onPointerMove={onDockResizePointerMove}
                onPointerUp={onDockResizePointerUp}
                onPointerCancel={onDockResizePointerUp}
              />
              {mobileReaderNav}
              <div className="yv-reader-footer-nav" aria-label="Chapter navigation">
                <ChapterNavButton
                  direction="previous"
                  label={t('previousChapter')}
                  destination={previousChapterDestination}
                  disabled={!previousReference}
                  onClick={goPrevious}
                />
                {readerToolButtonsDesktop}
                <ChapterNavButton
                  direction="next"
                  label={t('nextChapter')}
                  destination={nextChapterDestination}
                  disabled={!nextReference}
                  onClick={goNext}
                />
              </div>
            </div>
          </section>
        </div>
      </div>

      {yvCopiedToast && createPortal(<div className='yv-copied-toast'>Copied to clipboard</div>, document.body)}

      {resumeTarget && createPortal(
        <button
          type='button'
          className='yv-loc-resume'
          onClick={() => goToReference({ bookId: resolveBook(resumeTarget.bookId, books)?.id ?? resumeTarget.bookId, chapter: resumeTarget.chapter })}
        >
          <BookmarkIcon size={14} fill='currentColor' /> Resume — {resumeTarget.label}
        </button>,
        document.body,
      )}

      {yvNoteEdit && (
        <NoteEditor
          localVerseId={yvNoteEdit.localVerseId}
          reference={yvNoteEdit.reference}
          subtitle={yvVersionLabel}
          verseText={yvNoteEdit.verseText}
          initialBody={yvNoteEdit.body}
          onSave={(body) => onSaveNote?.(yvNoteEdit.localVerseId, body)}
          onDelete={() => onSaveNote?.(yvNoteEdit.localVerseId, '')}
          onClose={() => setYvNoteEdit(null)}
        />
      )}
    </div>
  )
}
