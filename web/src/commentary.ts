import { fetchCachedJson } from './indexedStorage'
import type { Verse } from './types'

export type CommentaryEntry = {
  book: string
  chapter: number
  verse: number
  title: string
  body: string
}

let entries: CommentaryEntry[] = []
let loadPromise: Promise<void> | null = null

export async function loadCommentary(): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    try {
      const data = await fetchCachedJson<{ entries: CommentaryEntry[] }>(
        '/data/commentary.json',
        'commentary',
      )
      entries = data.entries ?? []
    } catch {
      entries = []
    }
  })()
  return loadPromise
}

/** Curated exposition for this exact verse, if one exists. */
export function getCommentaryForVerse(verse: Verse): CommentaryEntry | null {
  return (
    entries.find(
      (e) => e.book === verse.book && e.chapter === verse.chapter && e.verse === verse.verse,
    ) ?? null
  )
}
