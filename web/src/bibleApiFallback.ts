import type { BiblePassage } from '@youversion/platform-core'
import { usfmToOsis } from './usfm'

export type ReaderReference = {
  bookId: string
  chapter: number
}

export type VersionMenuEntry = {
  id: number
  title: string
  localized_title?: string
  abbreviation?: string
  localized_abbreviation?: string
  language_tag?: string | null
  copyright?: string | null
  youversion_deep_link?: string | null
}

const BIBLE_API_TRANSLATIONS: Record<string, string> = {
  'american standard version': 'asv',
  'asv': 'asv',
  'king james version': 'kjv',
  'kjv': 'kjv',
  'world english bible': 'web',
  'web': 'web',
  'bible in basic english': 'bbe',
  'bbe': 'bbe',
  "young's literal translation": 'ylt',
  'ylt': 'ylt',
  'open english bible': 'oeb-us',
  'oeb': 'oeb-us',
  'douay-rheims 1899 american edition': 'dra',
  'dra': 'dra',
  'darby bible': 'darby',
  'darby': 'darby',
}

// Keyed by the app's canonical OSIS book codes (bookTaxonomy convention:
// 'Gen', 'Deut', '1Cor', 'Matt'). The previous map used a third, Sword-style
// convention ('Deu', '1Co', 'Mat') that most canonical ids never matched —
// BBE/OEB failed on most books with the generic "did not return" error.
// USFM ids from YouVersion ('GEN', 'MAT', 'JHN') normalize through
// usfmToOsis in resolveBookName below.
const BOOK_NAMES: Record<string, string> = {
  Gen: 'Genesis',
  Exod: 'Exodus',
  Lev: 'Leviticus',
  Num: 'Numbers',
  Deut: 'Deuteronomy',
  Josh: 'Joshua',
  Judg: 'Judges',
  Ruth: 'Ruth',
  '1Sam': '1 Samuel',
  '2Sam': '2 Samuel',
  '1Kgs': '1 Kings',
  '2Kgs': '2 Kings',
  '1Chr': '1 Chronicles',
  '2Chr': '2 Chronicles',
  Ezra: 'Ezra',
  Neh: 'Nehemiah',
  Esth: 'Esther',
  Job: 'Job',
  Ps: 'Psalms',
  Prov: 'Proverbs',
  Eccl: 'Ecclesiastes',
  Song: 'Song of Solomon',
  Isa: 'Isaiah',
  Jer: 'Jeremiah',
  Lam: 'Lamentations',
  Ezek: 'Ezekiel',
  Dan: 'Daniel',
  Hos: 'Hosea',
  Joel: 'Joel',
  Amos: 'Amos',
  Obad: 'Obadiah',
  Jonah: 'Jonah',
  Mic: 'Micah',
  Nah: 'Nahum',
  Hab: 'Habakkuk',
  Zeph: 'Zephaniah',
  Hag: 'Haggai',
  Zech: 'Zechariah',
  Mal: 'Malachi',
  Matt: 'Matthew',
  Mark: 'Mark',
  Luke: 'Luke',
  John: 'John',
  Acts: 'Acts',
  Rom: 'Romans',
  '1Cor': '1 Corinthians',
  '2Cor': '2 Corinthians',
  Gal: 'Galatians',
  Eph: 'Ephesians',
  Phil: 'Philippians',
  Col: 'Colossians',
  '1Thess': '1 Thessalonians',
  '2Thess': '2 Thessalonians',
  '1Tim': '1 Timothy',
  '2Tim': '2 Timothy',
  Titus: 'Titus',
  Phlm: 'Philemon',
  Heb: 'Hebrews',
  Jas: 'James',
  '1Pet': '1 Peter',
  '2Pet': '2 Peter',
  '1John': '1 John',
  '2John': '2 John',
  '3John': '3 John',
  Jude: 'Jude',
  Rev: 'Revelation',
}

function resolveBookName(bookId: string): string | undefined {
  return BOOK_NAMES[bookId] ?? BOOK_NAMES[usfmToOsis(bookId)]
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function getBibleApiTranslation(version: VersionMenuEntry): string | null {
  const keys = [
    version.title,
    version.localized_title,
    version.abbreviation,
    version.localized_abbreviation,
  ]
  for (const key of keys) {
    if (!key) continue
    const normalized = key.toLowerCase().trim()
    if (BIBLE_API_TRANSLATIONS[normalized]) return BIBLE_API_TRANSLATIONS[normalized]
  }
  return null
}

export function canUseBibleApi(version: VersionMenuEntry): boolean {
  return getBibleApiTranslation(version) !== null
}

export async function probeBibleApiPassage(version: VersionMenuEntry, reference: ReaderReference): Promise<boolean> {
  const translation = getBibleApiTranslation(version)
  if (!translation) return false

  const bookName = resolveBookName(reference.bookId)
  if (!bookName) return false

  const url = `https://bible-api.com/${encodeURIComponent(bookName)}+${reference.chapter}?translation=${translation}`
  const response = await fetch(url)
  if (!response.ok) return false

  const data = (await response.json()) as {
    verses?: Array<{ verse?: number }>
  } | null
  return Array.isArray(data?.verses) && data.verses.length > 0
}

export async function fetchBibleApiPassage(
  version: VersionMenuEntry,
  reference: ReaderReference,
): Promise<BiblePassage | null> {
  const translation = getBibleApiTranslation(version)
  if (!translation) return null

  const bookName = resolveBookName(reference.bookId)
  if (!bookName) {
    // Unknown book code is a real failure, not an empty passage — surface
    // it instead of collapsing into the generic "did not return" message.
    throw new Error(`bible-api.com: unrecognized book id "${reference.bookId}"`)
  }

  const url = `https://bible-api.com/${encodeURIComponent(bookName)}+${reference.chapter}?translation=${translation}`

  // Status-tagged errors (matching fetchApiBiblePassage) so the reader can
  // tell a canon miss (404) from an access/network failure instead of
  // collapsing every non-ok response into a null "does not contain".
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`bible-api.com ${response.status} for ${translation} ${bookName} ${reference.chapter}`)
  }

  const data = await response.json() as {
    reference?: string
    verses?: Array<{ book_name?: string; chapter?: number; verse?: number; text?: string }>
    translation_id?: string
    translation_name?: string
  } | null

  if (!data || !Array.isArray(data.verses) || !data.verses.length) {
    throw new Error(`bible-api.com 404: no verses for ${translation} ${bookName} ${reference.chapter}`)
  }

  const content = data.verses
    .map((verse) => {
      const verseNumber = Number(verse.verse)
      const text = escapeHtml(String(verse.text ?? '').trim())
      if (!Number.isFinite(verseNumber) || !text) return ''
      return `<div class="yv-v" v="${verseNumber}"><span class="yv-vlbl">${verseNumber}</span>${text} </div>`
    })
    .filter(Boolean)
    .join('')

  if (!content) return null

  return {
    id: `${reference.bookId}.${reference.chapter}`,
    content,
    reference: data.reference || `${bookName} ${reference.chapter}`,
  }
}
