import { fetchCachedJson } from './indexedStorage'

export type PlaceDictSource = 'easton' | 'smith' | 'hastings' | 'schaff' | 'hitchcock'
export type PlaceDictionaryEntry = Partial<Record<PlaceDictSource, string[]>>

export const PLACE_DICT_SOURCES: { id: PlaceDictSource; label: string }[] = [
  { id: 'easton', label: "Easton's Bible Dictionary (1897)" },
  { id: 'smith', label: "Smith's Bible Dictionary (1863)" },
  { id: 'hastings', label: "Hastings' Dictionary of the Bible" },
  { id: 'schaff', label: 'New Schaff–Herzog Encyclopedia' },
  { id: 'hitchcock', label: "Hitchcock's Bible Names" },
]

let entries: Record<string, PlaceDictionaryEntry> = {}
let loadPromise: Promise<void> | null = null

export async function loadPlaceDictionary(): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    try {
      entries = await fetchCachedJson<Record<string, PlaceDictionaryEntry>>(
        '/data/place-dictionary.json',
        'place-dictionary',
      )
    } catch {
      entries = {}
    }
  })()
  return loadPromise
}

export function getPlaceDictionaryEntry(placeId: string): PlaceDictionaryEntry | null {
  const e = entries[placeId]
  return e && Object.keys(e).length ? e : null
}
