import type { Place } from './types'

export type MapEra = 'patriarchs' | 'exodus' | 'kingdom' | 'exile' | 'jesus' | 'acts'

export const MAP_ERAS: { id: MapEra; label: string; blurb: string }[] = [
  { id: 'patriarchs', label: 'Patriarchs', blurb: 'Genesis — creation, Abraham, Isaac, Jacob, and Joseph.' },
  { id: 'exodus', label: 'Exodus', blurb: 'Exodus–Deuteronomy — Egypt, the Red Sea, Sinai, and the wilderness.' },
  { id: 'kingdom', label: 'Kingdom', blurb: 'Joshua–Chronicles — conquest, judges, David, and the kings.' },
  { id: 'exile', label: 'Exile & Return', blurb: 'Prophets and restoration — Babylon, Daniel, Ezra, and Nehemiah.' },
  { id: 'jesus', label: 'Jesus', blurb: 'Matthew–John — the life, death, and resurrection of Jesus.' },
  { id: 'acts', label: 'Acts & Letters', blurb: 'Acts–Revelation — the early church and its mission.' },
]

const BOOK_ERA: Record<string, MapEra> = {
  Genesis: 'patriarchs',
  Exodus: 'exodus', Leviticus: 'exodus', Numbers: 'exodus', Deuteronomy: 'exodus',
  Joshua: 'kingdom', Judges: 'kingdom', Ruth: 'kingdom',
  '1 Samuel': 'kingdom', '2 Samuel': 'kingdom', '1 Kings': 'kingdom', '2 Kings': 'kingdom',
  '1 Chronicles': 'kingdom', '2 Chronicles': 'kingdom',
  Ezra: 'exile', Nehemiah: 'exile', Esther: 'exile',
  Isaiah: 'exile', Jeremiah: 'exile', Lamentations: 'exile', Ezekiel: 'exile', Daniel: 'exile',
  Hosea: 'exile', Joel: 'exile', Amos: 'exile', Obadiah: 'exile', Jonah: 'exile',
  Micah: 'exile', Nahum: 'exile', Habakkuk: 'exile', Zephaniah: 'exile',
  Haggai: 'exile', Zechariah: 'exile', Malachi: 'exile',
  Matthew: 'jesus', Mark: 'jesus', Luke: 'jesus', John: 'jesus',
  Acts: 'acts',
  Romans: 'acts', '1 Corinthians': 'acts', '2 Corinthians': 'acts', Galatians: 'acts',
  Ephesians: 'acts', Philippians: 'acts', Colossians: 'acts',
  '1 Thessalonians': 'acts', '2 Thessalonians': 'acts',
  '1 Timothy': 'acts', '2 Timothy': 'acts', Titus: 'acts', Philemon: 'acts', Hebrews: 'acts',
  James: 'acts', '1 Peter': 'acts', '2 Peter': 'acts',
  '1 John': 'acts', '2 John': 'acts', '3 John': 'acts', Jude: 'acts', Revelation: 'acts',
}

const normalizeBook = (book: string) => book.trim().replace(/\s+/g, ' ').toLowerCase()
const ERA_BY_NORMALIZED_NAME = new Map(Object.entries(BOOK_ERA).map(([name, era]) => [normalizeBook(name), era]))

// A place can belong to several eras — Jerusalem and Damascus are not only
// "kingdom" or "Acts" places. Include every era its passages touch.
export function erasForPlace(place: Place): Set<MapEra> {
  const eras = new Set<MapEra>()
  for (const passage of place.passages) {
    const era = ERA_BY_NORMALIZED_NAME.get(normalizeBook(passage.book))
    if (era) eras.add(era)
  }
  return eras
}
