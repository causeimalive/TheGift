import { fetchCachedJson } from './indexedStorage'

export interface PleiadesEntry {
  pid: string
  title: string
  uri: string
  snippet: string
}

export interface HlpEntry {
  url: string
}

let entries: Record<string, PleiadesEntry> = {}
let hlpEntries: Record<string, HlpEntry> = {}
let loadPromise: Promise<void> | null = null

export async function loadPleiades(): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    try {
      entries = await fetchCachedJson<Record<string, PleiadesEntry>>(
        '/data/place-pleiades.json',
        'place-pleiades',
      )
    } catch {
      entries = {}
    }
    try {
      hlpEntries = await fetchCachedJson<Record<string, HlpEntry>>(
        '/data/place-hlp.json',
        'place-hlp',
      )
    } catch {
      hlpEntries = {}
    }
  })()
  return loadPromise
}

export function getPleiadesEntry(placeId: string): PleiadesEntry | null {
  return entries[placeId] ?? null
}

export function getHlpEntry(placeId: string): HlpEntry | null {
  return hlpEntries[placeId] ?? null
}
