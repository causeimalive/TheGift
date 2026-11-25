import { fetchCachedJson } from './indexedStorage'
import type { Verse } from './types'

export type ViewpointView = {
  tradition: string
  summary: string
  verses: string[]
  voices: string[]
}

export type ViewpointPassage = {
  id: string
  title: string
  ref: string
  book: string
  chapter: number
  chapterEnd?: number
  views: ViewpointView[]
}

let passages: ViewpointPassage[] = []
let loadPromise: Promise<void> | null = null

export async function loadViewpoints(): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    try {
      const data = await fetchCachedJson<{ passages: ViewpointPassage[] }>(
        '/data/viewpoints.json',
        'viewpoints',
      )
      passages = data.passages ?? []
    } catch {
      passages = []
    }
  })()
  return loadPromise
}

/** Viewpoint matrix for the verse's chapter, if this passage is curated. */
export function getViewpointForVerse(verse: Verse): ViewpointPassage | null {
  return (
    passages.find(
      (p) =>
        p.book === verse.book &&
        verse.chapter >= p.chapter &&
        verse.chapter <= (p.chapterEnd ?? p.chapter),
    ) ?? null
  )
}
