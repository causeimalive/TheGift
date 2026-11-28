export interface Verse {
  id: string
  book: string
  bookName: string
  chapter: number
  verse: number
  text: string
  translation: string
}
export interface Keyword {
  term: string
  meaning: string
}

export type Tab = 'search' | 'reader' | 'wayfinder' | 'map'
export type ReaderView = 'html' | 'chapter' | 'verse'

export interface Verse {
  id: string
  verseId: string
  body: string
  updatedAt: string
}

export interface SearchResult {
  verse: Verse
  score: number
}

export interface Note {
  id: string
  verseId: string
  body: string
  updatedAt: string
}

export interface Bookmark {
  id: string
  verseId: string
  label: string
  createdAt: string
  versionId?: string
  versionAbbreviation?: string
  color?: string
}

export interface Highlight {
  id: string
  verseId: string
  label?: string
  createdAt: string
  updatedAt?: string
  versionId?: string
  versionAbbreviation?: string
  color: string
}

export type MemoryType = 'note' | 'prayer' | 'highlight' | 'photo' | 'bookmark'
export type ShareLevel = 'private' | 'friends' | 'public'

export interface PublicMemory extends Memory {
  ownerUserId: string
  // Uids allowed to read this doc — owner + their friends at share time.
  // The Firestore rule and the friends-feed query both key on this array.
  audience?: string[]
}

export interface Memory {
  id: string
  verseId: string
  type: MemoryType
  body?: string
  color?: string
  tags?: string[]
  mood?: string
  photoUrl?: string
  photoThumbUrl?: string
  shareLevel: ShareLevel
  createdAt: string
  updatedAt?: string
}

export interface Friend {
  id: string
  userId: string
  displayName?: string
  createdAt: string
}

export type ReactionType = 'like' | 'pray' | 'amen'

export interface Comment {
  id: string
  memoryId: string
  userId: string
  authorName?: string
  body: string
  createdAt: string
  updatedAt?: string
}

export interface Reaction {
  id: string
  memoryId: string
  userId: string
  type: ReactionType
  createdAt: string
}

export type KnowledgeGraphAnchorKind = 'originalWord' | 'topic' | 'doctrine'

export interface KnowledgeGraphAnchor {
  id: string
  kind: KnowledgeGraphAnchorKind
  label: string
  detail: string
  count: number
  verseIds: string[]
}

export interface GraphAnalysisItem {
  label: string
  count: number
}

export interface GraphAnalysisSummary {
  computedAt: string
  verseCount: number
  bookCount: number
  uniqueTermCount: number
  averageUniqueTermsPerVerse: number
  topBooks: GraphAnalysisItem[]
  topTerms: GraphAnalysisItem[]
  topVerses: Array<{
    verseId: string
    reference: string
    score: number
  }>
}

export interface RecentSearch {
  id: string
  query: string
  verseId: string
  reference: string
  createdAt: string
  versionId?: string
  versionAbbreviation?: string
}

export interface LexiconEntry {
  word: string
  kjvMeaning: string
  modernMeaning: string
  historicalContext: string
}

export interface PassageMatch {
  book: string
  startChapter: number
  endChapter?: number
  startVerse?: number
  endVerse?: number
}

export interface Place {
  id: string
  name: string
  aliases?: string[]
  region: string
  lat: number
  lng: number
  description: string
  passages: PassageMatch[]
  category?: 'settlement' | 'region' | 'natural' | 'road' | 'uncertain' | string
  modernName?: string
  uncertainty?: number
  sources?: string[]
  openbibleId?: string
  pleiadesId?: string
}

export interface CharacterEventDateView {
  label: string
  approxDate: string
  notes?: string
}

export interface CharacterEvent {
  order: number
  placeId: string
  passages: PassageMatch[]
  label: string
  approxDate?: string
  dateViews?: CharacterEventDateView[]
}

export interface Character {
  id: string
  name: string
  aliases?: string[]
  era: string
  approxDateRange?: string
  summary: string
  events: CharacterEvent[]
}

export interface Region {
  id: string
  name: string
  aliases?: string[]
  era?: string
  description?: string
  passages: PassageMatch[]
  color?: string
}
