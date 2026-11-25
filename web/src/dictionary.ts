import { fetchCachedJson } from './indexedStorage'

export type DictSource = 'easton' | 'smith' | 'isbe' | 'hastings' | 'schaff' | 'hitchcock'
export type DictionaryEntry = Partial<Record<DictSource, string[]>>

export const DICT_SOURCES: { id: DictSource; label: string }[] = [
  { id: 'easton', label: "Easton's Bible Dictionary (1897)" },
  { id: 'smith', label: "Smith's Bible Dictionary (1863)" },
  { id: 'isbe', label: 'International Standard Bible Encyclopedia (1939)' },
  { id: 'hastings', label: "Hastings' Dictionary of the Bible" },
  { id: 'schaff', label: 'New Schaff–Herzog Encyclopedia' },
  { id: 'hitchcock', label: "Hitchcock's Bible Names" },
]

let placeEntries: Record<string, DictionaryEntry> = {}
let characterEntries: Record<string, DictionaryEntry> = {}
let loadPromise: Promise<void> | null = null

export async function loadDictionary(): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    try {
      placeEntries = await fetchCachedJson<Record<string, DictionaryEntry>>(
        '/data/place-dictionary.json',
        'place-dictionary',
      )
    } catch {
      placeEntries = {}
    }
    try {
      characterEntries = await fetchCachedJson<Record<string, DictionaryEntry>>(
        '/data/character-dictionary.json',
        'character-dictionary',
      )
    } catch {
      characterEntries = {}
    }
  })()
  return loadPromise
}

function pick(map: Record<string, DictionaryEntry>, id: string): DictionaryEntry | null {
  const e = map[id]
  return e && Object.keys(e).length ? e : null
}

export function getPlaceDictionaryEntry(placeId: string): DictionaryEntry | null {
  return pick(placeEntries, placeId)
}

export function getCharacterDictionaryEntry(characterId: string): DictionaryEntry | null {
  return pick(characterEntries, characterId)
}
