import type { Verse } from './types'
import { getAllVerses } from './bible'
import { fetchApiBiblePassage } from './apiBible'
import {
  API_BIBLE_VERSIONS,
  EXTRA_VERSIONS,
  LOCAL_KJV_VERSION,
  LOCAL_NLT_VERSION,
  canonVersionAbbr,
} from './apiBibleVersions'
import { fetchBibleApiPassage } from './bibleApiFallback'
import { resolveVersionSources, type VersionMenuEntry } from './bibleSources'
import { fetchNltPassage } from './nlt'
import { osisToUsfm } from './usfm'
import { fetchYouVersionPassage, loadVersionCatalog } from './youversion'
import { EXCLUDED_VERSION_IDS } from './workingVersionIds'

export type ArcVersionEntry = VersionMenuEntry

function versionLabel(version: VersionMenuEntry): string {
  return version.localized_title || version.title || version.abbreviation || `Version ${version.id}`
}

export function arcVersionAbbr(version: VersionMenuEntry | undefined): string {
  return (version?.localized_abbreviation || version?.abbreviation || version?.title || 'kjv').toLowerCase()
}

/** Merge the local/synthetic fallbacks with the licensed YouVersion catalog,
 *  using the same language-scoped abbreviation dedupe rule as the reader. */
function mergeArcVersionCatalog(youversion: VersionMenuEntry[]): ArcVersionEntry[] {
  const excluded = new Set(EXCLUDED_VERSION_IDS)
  const all = [
    LOCAL_KJV_VERSION,
    LOCAL_NLT_VERSION,
    ...EXTRA_VERSIONS,
    ...youversion.filter((entry) => entry.id > 0 && !excluded.has(entry.id)),
  ] as VersionMenuEntry[]

  const byAbbr = new Map<string, VersionMenuEntry>()
  for (const entry of all) {
    const canon = canonVersionAbbr(entry.localized_abbreviation ?? entry.abbreviation ?? '')
    const lang = (entry.language_tag ?? '').toLowerCase().split('-')[0]
    const bucket = canon ? `${lang}:${canon}` : `id:${entry.id}`
    const previous = byAbbr.get(bucket)
    if (!previous || (previous.id < 0 && entry.id > 0)) byAbbr.set(bucket, entry)
  }

  return [...byAbbr.values()].sort((a, b) => {
    const aEnglish = (a.language_tag ?? '').toLowerCase().startsWith('en') ? 0 : 1
    const bEnglish = (b.language_tag ?? '').toLowerCase().startsWith('en') ? 0 : 1
    return aEnglish - bEnglish || versionLabel(a).localeCompare(versionLabel(b))
  })
}

export async function loadArcVersionCatalog(
  onProgress?: (versions: ArcVersionEntry[]) => void,
): Promise<ArcVersionEntry[]> {
  let youversion: VersionMenuEntry[] = []
  try {
    youversion = (await loadVersionCatalog((page) => {
      onProgress?.(mergeArcVersionCatalog(page as VersionMenuEntry[]))
    })) as VersionMenuEntry[]
  } catch {
    youversion = []
  }

  return mergeArcVersionCatalog(youversion)
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Extract verse-numbered plain text from the `.yv-v` HTML shapes produced by
 *  YouVersion, API.Bible, bible-api.com, and the NLT normalizer. API.Bible and
 *  the fallbacks wrap each verse in `.yv-v`; YouVersion instead emits an empty
 *  `.yv-v` milestone with the verse label and text as following siblings. */
export function extractArcPassageVerses(html: string): { verse: number; text: string }[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const markers = Array.from(doc.querySelectorAll<HTMLElement>('.yv-v[v]'))
    .filter((element) => !element.parentElement?.closest('.yv-v'))

  const cleanFragment = (container: HTMLElement | DocumentFragment): string => {
    container.querySelectorAll('.yv-vlbl, sup, .yv-fn, .yv-note, .notes, .crossrefs').forEach((node) => node.remove())
    container.querySelectorAll('br, p, div, li, h1, h2, h3, h4, h5, h6').forEach((node) => {
      node.appendChild(doc.createTextNode(' '))
    })
    return normalizeWhitespace(container.textContent ?? '')
  }

  return markers
    .map((marker, markerIndex) => {
      const verse = Number(marker.getAttribute('v') ?? marker.querySelector('.yv-vlbl')?.textContent ?? '')
      const wrappedClone = marker.cloneNode(true) as HTMLElement
      wrappedClone.querySelectorAll('.yv-vlbl').forEach((node) => node.remove())
      const wrapsVerseText = normalizeWhitespace(wrappedClone.textContent ?? '').length > 0

      let text = ''
      if (wrapsVerseText) {
        text = cleanFragment(marker.cloneNode(true) as HTMLElement)
      } else {
        const range = doc.createRange()
        range.setStartAfter(marker)
        const nextMarker = markers[markerIndex + 1]
        if (nextMarker) {
          range.setEndBefore(nextMarker)
        } else {
          range.setEndAfter(doc.body.lastChild ?? marker)
        }
        text = cleanFragment(range.cloneContents())
      }

      return { verse, text }
    })
    .filter((entry) => Number.isFinite(entry.verse) && entry.verse > 0 && entry.text.length > 0)
    .sort((a, b) => a.verse - b.verse)
}

function localKjvChapter(book: string, chapter: number): { verse: number; text: string }[] {
  return getAllVerses()
    .filter((verse) => verse.book === book && verse.chapter === chapter)
    .sort((a, b) => a.verse - b.verse)
    .map((verse) => ({ verse: verse.verse, text: verse.text }))
}

/** Fetch one chapter for any version the app knows how to resolve, then return
 *  plain verse text suitable for immutable passage-study nodes. */
export async function fetchArcChapterVerses(
  version: VersionMenuEntry,
  book: string,
  chapter: number,
): Promise<{ verse: number; text: string }[]> {
  const sources = await resolveVersionSources(version)
  let lastError: unknown = null

  for (const source of sources) {
    try {
      if (source.kind === 'localKjv') {
        const verses = localKjvChapter(book, chapter)
        if (verses.length) return verses
      } else if (source.kind === 'localNlt') {
        const passage = await fetchNltPassage(book, chapter)
        const verses = extractArcPassageVerses(passage.content)
        if (verses.length) return verses
      } else if (source.kind === 'apiBible') {
        const passage = await fetchApiBiblePassage(source.bibleId, { bookId: book, chapter })
        const verses = passage ? extractArcPassageVerses(passage.content) : []
        if (verses.length) return verses
      } else if (source.kind === 'bibleApi') {
        const passage = await fetchBibleApiPassage(version, { bookId: book, chapter })
        const verses = passage ? extractArcPassageVerses(passage.content) : []
        if (verses.length) return verses
      } else if (source.kind === 'youversion') {
        const passage = await fetchYouVersionPassage(
          version.id,
          `${osisToUsfm(book)}.${chapter}`,
          { format: 'html', includeHeadings: false, includeNotes: false },
        )
        const verses = extractArcPassageVerses(passage.content)
        if (verses.length) return verses
      }
    } catch (error) {
      lastError = error
    }
  }

  const label = version.abbreviation || version.title || 'This version'
  throw lastError instanceof Error
    ? lastError
    : new Error(`${label} did not return ${book} ${chapter}.`)
}

/** Build app-shaped verses for a range using local verses as canonical book
 *  metadata while replacing the text/translation with the selected version. */
export function arcVersesFromFetchedText(
  localRange: Verse[],
  fetchedChapter: { verse: number; text: string }[],
  translation: string,
): Verse[] {
  const byNumber = new Map(fetchedChapter.map((verse) => [verse.verse, verse.text]))
  return localRange
    .map((local) => {
      const text = byNumber.get(local.verse)?.trim()
      return text ? { ...local, text, translation } : null
    })
    .filter((verse): verse is Verse => Boolean(verse))
}

export function arcVersionSearchText(version: VersionMenuEntry): string {
  return [
    version.abbreviation,
    version.localized_abbreviation,
    version.title,
    version.localized_title,
    version.language_tag,
  ].filter(Boolean).join(' ').toLowerCase()
}

export function arcVersionDisplay(version: VersionMenuEntry | undefined): string {
  if (!version) return 'Choose version'
  const abbr = (version.localized_abbreviation || version.abbreviation || '').toUpperCase()
  return abbr ? `${abbr} — ${versionLabel(version)}` : versionLabel(version)
}

export function arcVersionIsCanonRestricted(version: VersionMenuEntry | undefined): boolean {
  return Boolean(API_BIBLE_VERSIONS.find((entry) => entry.id === version?.id)?.canon)
}
