import { createPortal } from 'react-dom'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import {
  BookOpen,
  Map as MapIcon,
  Search,
  Share2,
  Bookmark,
  Loader2,
  X,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Moon,
  Sun,
  Cog,
  Palette,
  Highlighter,
  Play,
  Pause,
  Users,
  Check,
  PenLine,
  Copy,
  Sparkles,
  Flame,
  Link2,
  MapPin,
  ExternalLink,
  FileDown,
  Info,
  Languages,
  Library,
  Scale,
  GitBranch,
  Footprints,
  Database,
} from 'lucide-react'
import { GoogleMap, Marker, Polyline, useJsApiLoader } from '@react-google-maps/api'
import MapMarkers from './MapMarkers'
import MapRegionLegend from './MapRegionLegend'
import MapRegions from './MapRegions'
import MapRoutes from './MapRoutes'
import MapRouteLegend from './MapRouteLegend'
import MapGeoData from './MapGeoData'
import MapPulse from './MapPulse'
import EntityDock from './EntityDock'
import { getCharacterDictionaryEntry, getPlaceDictionaryEntry, loadDictionary } from './dictionary'
import { getHlpEntry, getPleiadesEntry } from './pleiades'
import DictionaryCard from './DictionaryCard'
import { MAP_ERAS, erasForPlace, type MapEra } from './mapEra'
import { shareMapCard } from './mapShareCard'
import { YouVersionProvider } from '@youversion/platform-react-ui'
import {
  findVerse,
  extractNetworkThemes as deriveNetworkThemes,
  getAllVerses,
  getCrossReferences,
  getCrossReferenceMatches,
  getYvToLocalMap,
  loadBible,
  lookupLexicon,
  parseVerseReference,
  searchBible,
  searchLexicon,
  type NetworkTheme,
  type VerseMatch,
} from './bible'
import { getVerseLemmaEntries, lemmaTopBooks, lemmaTotal } from './lemmas'
import { getViewpointForVerse } from './viewpoints'
import { getCommentaryForVerse } from './commentary'
import { buildKnowledgeGraphSeed } from './knowledgeGraph'
import { redLetterVerseHtml } from './redLetter'
import { useEntityData } from './useEntityData'
import {
  fetchYouVersionAudioChapter,
  fetchYouVersionPassage,
  YOUVERSION_API_HOST,
  type YouVersionAudioChapter,
  type YouVersionAudioEntry,
  type YouVersionAudioTiming,
  type YouVersionBook,
  type YouVersionPassage,
} from './youversion'
import {
  getAllPlaces,
  formatPassage,
  getPassagesForPlace,
  getPlace,
  getPlacesForVerse,
  loadPlaces,
  matchesPassage,
  searchPlaces,
} from './places'
import {
  getAllCharacters,
  getCharacter,
  getCharacterPath,
  getCharactersForVerse,
  loadCharacters,
  searchCharacters,
} from './characters'
import { BASE_LAYERS, getMapOptions, type MapBaseLayer } from './mapTileLayers'
import WikiMediaCard from './WikiMediaCard'
import { LexiconPage } from './LexiconTab'
import { PeopleTab } from './PeopleTab'
import { verseIdFor } from './verseRef'
import type { ArcSeed } from './arcs'
import SermonPicker from './SermonPicker'

import { addStopToSermon, createSermon } from './sermons'
import { LOCAL_FALLBACK_VERSION_COUNT } from './versionMeta'
import { ALL_VERSIONS_CACHE_KEY, ALL_VERSIONS_CACHE_UPDATED_EVENT, clearDataCache, getCachedData } from './indexedStorage'
import { getSkyMode, setSkyMode, getSkyDeviceReport, isLowSpecDevice } from './skyMode'
import type { BibleVersion } from '@youversion/platform-core'
import SyncVersionMenu from './SyncVersionMenu'
const NetworkThreeScene = lazy(() => import('./NetworkThreeScene'))
// The three heavy tabs load on demand — reader (~2MB of code), sermons,
// and the Wayfinder sky don't belong in the entry chunk.
const WayfinderTab = lazy(() => import('./WayfinderTab'))
const JourneyTab = lazy(() => import('./JourneyTab'))
const SermonTab = lazy(() => import('./SermonTab'))
const YouVersionReaderTab = lazy(() => import('./YouVersionReaderTab'))
import { SCENE_PALETTE, scenePalette } from './relationshipGraph/palette'
import { AuthSignOutButton } from './AuthGate'
import {
  addRecentSearch,
  clearCurrentUser,
  deleteHighlight,
  deleteMemory,
  getBookmarks,
  getCurrentUserId,
  getFriends,
  getHighlights,
  getMemories,
  getNotes,
  getRecentSearches,
  saveFriend,
  saveNote,
  deleteNote,
  deleteFriend,
  getYouVersionAccessToken,
  importAllYouVersionHighlights,
  isBookmarked,
  saveMemory,
  syncUserData,
  toggleBookmark,
  toggleHighlight,
} from './storage'
import { linkYouVersionToFirebase } from './youversionFirebaseBridge'
import { getSharedMemories } from './cloudStorage'
import { OUTBOX_CHANGED_EVENT, outboxStatus, retryDeadOps } from './syncOutbox'
import { auth } from './firebase'
import { Bookmark as BookmarkType, type Highlight as HighlightType, type Note as NoteType, Memory, PublicMemory, Verse, type LexiconEntry, type Place, type RecentSearch, type Friend, type KnowledgeGraphAnchor, type GraphAnalysisSummary } from './types'
import type { Character } from './types'
import { useI18n } from './i18n'
import ErrorBoundary from './ErrorBoundary'
import { AiStudyCompanion } from './AiStudyCompanion'
import { NoteEditor } from './NoteEditor'
import { NoteBody } from './NoteBody'
import { getNoteBacklinks, noteBodyText, type ResolvedNoteLink } from './noteLinks'
import { downloadStudySessionMarkdown } from './studyExport'
import {
  getUserPreference,
  setUserPreference,
  getVersionBrowseLanguagePreference,
  setVersionBrowseLanguagePreference,
  VERSION_BROWSE_LANGUAGE_CHANGED_EVENT,
  type VersionBrowseLanguagePreference,
  markVersionRead,
  TRAIL_PULSE_KEY,
  TRAIL_PULSE_CHANGED_EVENT,
  TRAIL_SPEED_KEY,
  TRAIL_SPEED_CHANGED_EVENT,
  AMBIENCE_KEY,
  AMBIENCE_CHANGED_EVENT,
  AMBIENCE_PREVIEW_EVENT,
} from './userProfile'
import { applyReadingFont, getReadingFontOption, READING_FONT_KEY, READING_FONT_OPTIONS, normalizeReadingFontId } from './readingFonts'
import type { CometMode } from './NetworkThreeScene'
// Single source of truth for the settings row — ids mirror CometMode in
// NetworkThreeScene; kept local so the 3D chunk stays lazy.
const TRAIL_PULSE_OPTIONS: { id: CometMode; label: string; icon: string }[] = [
  { id: 'off', label: 'Off', icon: '🚫' },
  { id: 'sprites', label: 'Comet', icon: '☄️' },
  { id: 'wave', label: 'Wave', icon: '🌊' },
  { id: 'wake', label: 'Wake', icon: '💫' },
  { id: 'ribbon', label: 'Ribbon', icon: '🎀' },
  { id: 'filament', label: 'Filament', icon: '⚡' },
  { id: 'spark', label: 'Spark', icon: '🎇' },
  { id: 'beads', label: 'Beads', icon: '📿' },
  { id: 'ripple', label: 'Ripple', icon: '🌀' },
  { id: 'burst', label: 'Burst', icon: '💥' },
  { id: 'braid', label: 'Braid', icon: '🧬' },
]
// Trail animation speed — ids map to tempo multipliers inside
// NetworkThreeScene (TRAIL_SPEEDS); 'steady' is the default.
const TRAIL_SPEED_OPTIONS: { id: string; label: string; icon: string }[] = [
  { id: 'calm', label: 'Calm', icon: '🐢' },
  { id: 'steady', label: 'Steady', icon: '🚶' },
  { id: 'swift', label: 'Swift', icon: '🚀' },
]
type AmbienceMode = 'off' | 'subtle' | 'full'
const AMBIENCE_OPTIONS: { id: AmbienceMode; label: string; icon: string }[] = [
  { id: 'off', label: 'Off', icon: '🚫' },
  { id: 'subtle', label: 'Subtle', icon: '🌙' },
  { id: 'full', label: 'Full', icon: '✨' },
]
import { buildLanguageOptions, type LanguageOption } from './languageCatalog'
import LanguageSearchDropdown from './LanguageSearchDropdown'
import { useYVAuth } from '@youversion/platform-react-hooks'
import { getYouVersionRedirectUrl } from './youversionRedirect'
import {
  buildBibleHierarchyNodes,
  buildNetworkEdges,
  buildNetworkNodes,
  clamp,
  clampScale,
  fibonacciSpherePoint,
  hashString,
} from './graphFactories'

type Tab = 'search' | 'reader' | 'wayfinder' | 'journey' | 'map' | 'people' | 'lexicon' | 'arcing' | 'forge'

const USFM_BOOK_NORMALIZE: Record<string, string> = {
  genesis: 'Gen', exodus: 'Exod', leviticus: 'Lev', numbers: 'Num', deuteronomy: 'Deut',
  joshua: 'Josh', judges: 'Judg', ruth: 'Ruth', '1 samuel': '1Sam', '2 samuel': '2Sam',
  '1 kings': '1Kgs', '2 kings': '2Kgs', '1 chronicles': '1Chr', '2 chronicles': '2Chr',
  ezra: 'Ezra', nehemiah: 'Neh', esther: 'Esth', job: 'Job', psalm: 'Ps', psalms: 'Ps',
  proverbs: 'Prov', ecclesiastes: 'Eccl', 'song of solomon': 'Song', isaiah: 'Isa', jeremiah: 'Jer',
  lamentations: 'Lam', ezekiel: 'Ezek', daniel: 'Dan', hosea: 'Hos', joel: 'Joel', amos: 'Amos',
  obadiah: 'Obad', jonah: 'Jonah', micah: 'Mic', nahum: 'Nah', habakkuk: 'Hab', zephaniah: 'Zeph',
  haggai: 'Hag', zechariah: 'Zech', malachi: 'Mal', matthew: 'Matt', mark: 'Mark', luke: 'Luke',
  john: 'John', acts: 'Acts', romans: 'Rom', '1 corinthians': '1Cor', '2 corinthians': '2Cor',
  galatians: 'Gal', ephesians: 'Eph', philippians: 'Phil', colossians: 'Col', '1 thessalonians': '1Thess',
  '2 thessalonians': '2Thess', '1 timothy': '1Tim', '2 timothy': '2Tim', titus: 'Titus',
  philemon: 'Phlm', hebrews: 'Heb', james: 'Jas', '1 peter': '1Pet', '2 peter': '2Pet',
  '1 john': '1John', '2 john': '2John', '3 john': '3John', jude: 'Jude', revelation: 'Rev',
}

function normalizeBookName(name: string): string {
  const lower = name.toLowerCase().replace(/\./g, '').trim()
  if (USFM_BOOK_NORMALIZE[lower]) return USFM_BOOK_NORMALIZE[lower]
  // Try OSIS-style input like "1Sam" or "Gen"
  const osis = lower.replace(/\b(\d)\s*(\w)/g, '$1$2').replace(/^\w/, (c) => c.toUpperCase())
  return osis.charAt(0).toUpperCase() + osis.slice(1)
}

function findLocalVerseIdFromReference(reference: string): string | undefined {
  const clean = reference.replace(/\u2013/g, '-').replace(/\u2014/g, '-')
  const match = clean.match(/^((?:\d\s)?[A-Za-z\.]+)\s+(\d+)(?::(\d+)(?:\s*-\s*\d+)?)?$/)
  if (!match) return undefined
  const bookName = normalizeBookName(match[1])
  const chapter = Number(match[2])
  const verse = match[3] ? Number(match[3]) : 1
  const verses = getAllVerses()
  const found = verses.find((v) => v.book === bookName && v.chapter === chapter && v.verse === verse)
  return found?.id
}

const OSIS_TO_USFM: Record<string, string> = {
  Gen: 'GEN', Exod: 'EXO', Lev: 'LEV', Num: 'NUM', Deut: 'DEU', Josh: 'JOS',
  Judg: 'JDG', Ruth: 'RUT', '1Sam': '1SA', '2Sam': '2SA', '1Kgs': '1KI',
  '2Kgs': '2KI', '1Chr': '1CH', '2Chr': '2CH', Ezra: 'EZR', Neh: 'NEH',
  Esth: 'EST', Job: 'JOB', Ps: 'PSA', Prov: 'PRO', Eccl: 'ECC', Song: 'SNG',
  Isa: 'ISA', Jer: 'JER', Lam: 'LAM', Ezek: 'EZE', Dan: 'DAN', Hos: 'HOS',
  Joel: 'JOL', Amos: 'AMO', Obad: 'OBA', Jonah: 'JON', Mic: 'MIC', Nah: 'NAM',
  Hab: 'HAB', Zeph: 'ZEP', Hag: 'HAG', Zech: 'ZEC', Mal: 'MAL', Matt: 'MAT',
  Mark: 'MRK', Luke: 'LUK', John: 'JHN', Acts: 'ACT', Rom: 'ROM', '1Cor': '1CO',
  '2Cor': '2CO', Gal: 'GAL', Eph: 'EPH', Phil: 'PHP', Col: 'COL', '1Thess': '1TH',
  '2Thess': '2TH', '1Tim': '1TI', '2Tim': '2TI', Titus: 'TIT', Phlm: 'PHM',
  Heb: 'HEB', Jas: 'JAS', '1Pet': '1PE', '2Pet': '2PE', '1John': '1JN',
  '2John': '2JN', '3John': '3JN', Jude: 'JUD', Rev: 'REV',
}

// Accepts OSIS-style names ('1John'), raw uppercase variants ('1JOHN'), and
// already-correct USFM ids ('1JN') — the audio API 500s on anything else.
const USFM_BY_UPPER_BOOK: Record<string, string> = Object.fromEntries(
  Object.entries(OSIS_TO_USFM).flatMap(([osis, usfm]) => [[osis.toUpperCase(), usfm], [usfm, usfm]]),
)

function audioUsfmBook(book: string): string {
  return OSIS_TO_USFM[book] ?? USFM_BY_UPPER_BOOK[book.toUpperCase()] ?? book.toUpperCase()
}

function chapterReferenceForAudio(verse: Pick<Verse, 'book' | 'chapter'>): string {
  return `${audioUsfmBook(verse.book)}.${verse.chapter}`
}

function verseReferenceForAudio(verse: Pick<Verse, 'book' | 'chapter' | 'verse'>): string {
  return `${audioUsfmBook(verse.book)}.${verse.chapter}.${verse.verse}`
}

function proxyMediaUrl(url: string): string {
  try {
    const u = new URL(url)
    // Concatenate rather than new URL(pathname, base): a leading-slash
    // pathname would REPLACE the /api/youversion prefix, routing the audio
    // request to the SPA fallback (text/html) — "no supported sources".
    const proxied = new URL(`https://rootedinchrist.faith/api/youversion${u.pathname}`)
    u.searchParams.forEach((value, key) => proxied.searchParams.set(key, value))
    proxied.searchParams.set('host', u.host)
    return proxied.toString()
  } catch {
    return url
  }
}

function pickAudioUrl(audio: YouVersionAudioChapter | YouVersionAudioEntry[]): { url: string; title: string; timing: YouVersionAudioTiming[] } | undefined {
  const entries = Array.isArray(audio) ? audio : audio.audio ?? []
  const entry = entries.find((e) => e.default) ?? entries[0]
  if (!entry) return undefined
  const urls = entry.download_urls ?? {}
  const url = urls.format_mp3_64k ?? urls.format_mp3_128k ?? urls.format_mp3_32k
    ?? urls.format_aac_64k ?? urls.format_aac_128k ?? urls.format_aac_32k
  if (!url) return undefined
  const secureUrl = url.startsWith('//') ? `https:${url}` : url.replace(/^http:/, 'https:')
  return { url: secureUrl, title: entry.title ?? 'Audio Bible', timing: entry.timing ?? [] }
}

const VERSE_PARAM = 'verse'

function parseHash(): { tab?: Tab; verseId?: string } {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  return {
    verseId: params.get(VERSE_PARAM) ?? undefined,
  }
}

function serializeHash(verseId: string | null | undefined): string {
  const params = new URLSearchParams()
  if (verseId) params.set(VERSE_PARAM, verseId)
  return params.toString()
}

const BRANDING_ASSET_VERSION = '20261118gift2'
const YOUVERSION_APP_KEY = import.meta.env.VITE_YVP_APP_KEY?.trim() ?? ''
const UI_SCALE_KEY = 'bible-study-ui-scale'
const TAB_ZOOM_KEY = (t: Tab) => `bible-study-tab-zoom-${t}`
const TAB_ZOOM_TABS: { id: Tab; label: string }[] = [
  { id: 'search', label: 'Search' },
  { id: 'reader', label: 'Reader' },
  { id: 'wayfinder', label: 'Wayfinder' },
  { id: 'journey', label: 'Journey' },
  { id: 'people', label: 'People' },
  { id: 'forge', label: 'Forge' },
]
const clampTabZoom = (n: number) => Math.min(Math.max(n, 0.8), 1.5)

function SettingsMenu({
  lastReadBook,
  userId: propsUserId,
  activeTab,
  onTabZoomChange,
  theme,
  onThemeChange,
}: {
  lastReadBook: string
  userId?: string | null
  activeTab: Tab
  onTabZoomChange?: () => void
  theme: 'dark' | 'black' | 'light'
  onThemeChange?: (theme: 'dark' | 'black' | 'light') => void
}) {
  const { auth, userInfo } = useYVAuth()
  const { language, setLanguage } = useI18n()
  const userId = propsUserId ?? userInfo?.userId
  const [isOpen, setIsOpen] = useState(false)
  const [isVersionMenuOpen, setIsVersionMenuOpen] = useState(false)
  const [uiScale, setUiScale] = useState(() => {
    const saved = Number(getUserPreference(userId, UI_SCALE_KEY))
    return Number.isFinite(saved) && saved > 0 ? saved : 1
  })
  const [readingFont, setReadingFont] = useState(() => normalizeReadingFontId(getUserPreference(userId, READING_FONT_KEY)))
  const [tabZooms, setTabZooms] = useState<Record<Tab, number>>(
    () =>
      Object.fromEntries(
        TAB_ZOOM_TABS.map(({ id }) => {
          const saved = Number(getUserPreference(userId, TAB_ZOOM_KEY(id)))
          return [id, Number.isFinite(saved) && saved > 0 ? clampTabZoom(saved) : 1]
        }),
      ) as Record<Tab, number>,
  )
  const [category, setCategory] = useState<'look-feel' | 'youversion' | 'sources' | 'data'>('look-feel')
  // Wayfinder trail pulse — the traveling light on constellation trails.
  // Per-user preference, dispatched live so the scene restyles instantly.
  const [trailPulse, setTrailPulse] = useState<CometMode>(() => {
    const saved = getUserPreference(userId, TRAIL_PULSE_KEY)
    return TRAIL_PULSE_OPTIONS.some((o) => o.id === saved) ? (saved as CometMode) : 'sprites'
  })
  const handleTrailPulse = useCallback(
    (mode: CometMode) => {
      setTrailPulse(mode)
      setUserPreference(userId, TRAIL_PULSE_KEY, mode)
      window.dispatchEvent(new CustomEvent(TRAIL_PULSE_CHANGED_EVENT))
    },
    [userId],
  )
  // Trail speed — how fast the pulse travels those trails.
  const [trailSpeed, setTrailSpeed] = useState<string>(() => {
    const saved = getUserPreference(userId, TRAIL_SPEED_KEY)
    return TRAIL_SPEED_OPTIONS.some((o) => o.id === saved) ? saved! : 'steady'
  })
  const handleTrailSpeed = useCallback(
    (id: string) => {
      setTrailSpeed(id)
      setUserPreference(userId, TRAIL_SPEED_KEY, id)
      window.dispatchEvent(new CustomEvent(TRAIL_SPEED_CHANGED_EVENT))
    },
    [userId],
  )
  // Wayfinder ambience — how alive the constellation's rare atmospheric
  // events are. Off silences them, Subtle keeps only the quiet ones.
  const [ambience, setAmbience] = useState<AmbienceMode>(() => {
    const saved = getUserPreference(userId, AMBIENCE_KEY)
    return saved === 'off' || saved === 'subtle' || saved === 'full' ? saved : 'full'
  })
  const handleAmbience = useCallback(
    (mode: AmbienceMode) => {
      setAmbience(mode)
      setUserPreference(userId, AMBIENCE_KEY, mode)
      window.dispatchEvent(new CustomEvent(AMBIENCE_CHANGED_EVENT))
      // Fire one sample event so the mode is visible on the live scene —
      // real ambience is minutes apart, too rare to preview by watching.
      window.dispatchEvent(new CustomEvent(AMBIENCE_PREVIEW_EVENT, { detail: { mode } }))
    },
    [userId],
  )
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'success' | 'error'>('idle')
  const [syncMessage, setSyncMessage] = useState<string | null>(null)
  // Live cloud-outbox status — pending writes, dead letters, flush activity.
  const [outbox, setOutbox] = useState(() => outboxStatus())
  useEffect(() => {
    const refresh = () => setOutbox(outboxStatus())
    window.addEventListener(OUTBOX_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(OUTBOX_CHANGED_EVENT, refresh)
  }, [])
  const dialogRef = useRef<HTMLDialogElement | null>(null)

  const lastReadVersion = Number(getUserPreference(userId, 'bible-study-yv-version'))
  const [versionBrowseLanguage, setVersionBrowseLanguage] = useState<VersionBrowseLanguagePreference>(() => getVersionBrowseLanguagePreference(userId))

  useEffect(() => {
    const next = getVersionBrowseLanguagePreference(userId)
    setVersionBrowseLanguage(next)
    setVersionBrowseLanguagePreference(userId, next)
  }, [userId])

  useEffect(() => {
    const sync = () => setVersionBrowseLanguage(getVersionBrowseLanguagePreference(userId))
    window.addEventListener(VERSION_BROWSE_LANGUAGE_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(VERSION_BROWSE_LANGUAGE_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [userId])

  const handleVersionBrowseLanguageChange = (next: VersionBrowseLanguagePreference) => {
    setVersionBrowseLanguage(next)
    setVersionBrowseLanguagePreference(userId, next)
  }

  const handleAppLanguageChange = (next: 'en' | 'es') => setLanguage(next)

  const [versionLanguageOptions, setVersionLanguageOptions] = useState<LanguageOption[]>([])
  useEffect(() => {
    let cancelled = false
    const loadOptions = () => {
      void getCachedData<BibleVersion[]>(ALL_VERSIONS_CACHE_KEY)
        .then((cached) => {
          if (!cancelled) {
            void buildLanguageOptions(cached ?? [], language)
              .then((options) => {
                if (!cancelled) setVersionLanguageOptions(options)
              })
              .catch(() => {
                if (!cancelled) setVersionLanguageOptions([])
              })
          }
        })
        .catch(() => {
          if (!cancelled) setVersionLanguageOptions([])
        })
    }
    loadOptions()
    window.addEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, loadOptions)
    return () => {
      cancelled = true
      window.removeEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, loadOptions)
    }
  }, [language])

  const [catalogVersionCount, setCatalogVersionCount] = useState<number | null>(null)
  useEffect(() => {
    let cancelled = false
    const loadCount = () => {
      void getCachedData<BibleVersion[]>(ALL_VERSIONS_CACHE_KEY)
        .then((cached) => {
          if (!cancelled) setCatalogVersionCount(cached?.length ?? null)
        })
        .catch(() => {
          if (!cancelled) setCatalogVersionCount(null)
        })
    }
    loadCount()
    window.addEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, loadCount)
    return () => {
      cancelled = true
      window.removeEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, loadCount)
    }
  }, [])
  const totalVersionCount = catalogVersionCount !== null ? catalogVersionCount + LOCAL_FALLBACK_VERSION_COUNT : null

  const CATEGORIES: { id: 'look-feel' | 'youversion' | 'sources' | 'data'; label: string; icon: typeof Cog }[] = [
    { id: 'look-feel', label: 'Look & feel', icon: Palette },
    { id: 'youversion', label: 'Bible & sync', icon: BookOpen },
    { id: 'sources', label: 'Sources', icon: Library },
    { id: 'data', label: 'Advanced', icon: Database },
  ]

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isOpen) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [isOpen])
  useEffect(() => {
    const clamped = Math.min(Math.max(uiScale, 0.85), 1.35)
    if (clamped !== uiScale) {
      setUiScale(clamped)
      return
    }
    document.documentElement.style.setProperty('--app-ui-scale', String(clamped))
    setUserPreference(userId, UI_SCALE_KEY, String(clamped))
  }, [uiScale, userId])

  useEffect(() => {
    const stored = normalizeReadingFontId(getUserPreference(userId, READING_FONT_KEY))
    setReadingFont(stored)
    applyReadingFont(stored)
  }, [userId])

  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen])

  const updateUiScale = useCallback((next: number) => {
    setUiScale(Math.min(Math.max(next, 0.85), 1.35))
  }, [])

  const handleReadingFontChange = useCallback(
    (value: string) => {
      const next = normalizeReadingFontId(value)
      setReadingFont(next)
      setUserPreference(userId, READING_FONT_KEY, next)
      applyReadingFont(next)
    },
    [userId],
  )

  const updateTabZoom = useCallback(
    (id: Tab, next: number) => {
      const clamped = clampTabZoom(next)
      setTabZooms((prev) => ({ ...prev, [id]: clamped }))
      setUserPreference(userId, TAB_ZOOM_KEY(id), String(clamped))
      onTabZoomChange?.()
    },
    [userId, onTabZoomChange],
  )

  const handleOpenSyncMenu = useCallback(() => {
    if (!auth.isAuthenticated) {
      setSyncState('error')
      setSyncMessage('Sign in to sync with YouVersion.')
      return
    }
    setIsVersionMenuOpen(true)
  }, [auth.isAuthenticated])

  const handleSyncSelected = useCallback(async (versionIds: number[], bookIds?: string[], onlySavedChapters?: boolean) => {
    const syncUserId = getCurrentUserId() ?? userId
    if (!syncUserId) return
    if (!versionIds.length) {
      setSyncState('error')
      setSyncMessage('Select at least one version to sync.')
      return
    }
    setSyncState('syncing')
    setSyncMessage('Syncing local bookmarks...')
    try {
      await syncUserData(syncUserId)
      let totalImported = 0
      for (const versionId of versionIds) {
        const imported = await importAllYouVersionHighlights(versionId, (done, total, current) => {
          setSyncMessage(`Version ${versionId}: ${done} / ${total} (${current})`)
        }, bookIds, onlySavedChapters)
        totalImported += imported
      }
      await syncUserData(syncUserId)
      setSyncState('success')
      setSyncMessage(`Sync complete — imported ${totalImported} highlight${totalImported === 1 ? '' : 's'}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('Sync failed:', error)
      setSyncState('error')
      setSyncMessage(message)
    }
  }, [userId])

  return (
    <>
      <button
        type="button"
        className="theme-toggle header-settings-button"
        onClick={() => setIsOpen(true)}
        title="Settings"
        aria-label="Settings"
      >
        <Cog size={18} />
      </button>
      <dialog
        className="header-settings-dialog"
        ref={dialogRef}
        onClose={() => setIsOpen(false)}
        onClick={(e) => {
          if (e.currentTarget === e.target) setIsOpen(false)
        }}
      >
        <div className="header-settings-popup">
          <button
            type="button"
            className="header-settings-close"
            onClick={() => setIsOpen(false)}
            aria-label="Close settings"
          >
            <X size={20} />
          </button>
          <div className="header-settings-sidebar">
              <div className="header-settings-sidebar-header">
                <h4 className="header-settings-title">Settings</h4>
              </div>
              {CATEGORIES.map((cat) => {
                const Icon = cat.icon
                const active = category === cat.id
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`header-settings-category ${active ? 'active' : ''}`}
                    onClick={() => setCategory(cat.id)}
                  >
                    <Icon size={18} />
                    <span>{cat.label}</span>
                  </button>
                )
              })}
            </div>
            <div className="header-settings-content">
              {category === 'look-feel' && (
                <>
                  <h3 className="header-settings-content-title">Look & feel</h3>

                  <section className="settings-section">
                    <div className="settings-section-heading">
                      <h4>Appearance</h4>
                      <p>Theme and Scripture reading text.</p>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Theme</span>
                        <small>Pitch black uses a true-black background for OLED screens.</small>
                      </div>
                      <div className="settings-segmented" role="group" aria-label="Theme">
                        {([
                          { id: 'dark', label: 'Dark' },
                          { id: 'black', label: 'Black' },
                          { id: 'light', label: 'Light' },
                        ] as const).map(({ id, label }) => (
                          <button
                            key={id}
                            type="button"
                            className={theme === id ? 'active' : ''}
                            onClick={() => onThemeChange?.(id)}
                            aria-pressed={theme === id}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Reading font</span>
                        <small>Scripture only. Web fonts load after selection.</small>
                      </div>
                      <select
                        className="settings-select"
                        value={readingFont}
                        onChange={(event) => handleReadingFontChange(event.target.value)}
                        aria-label="Reading font"
                      >
                        {READING_FONT_OPTIONS.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}{option.source === 'google' ? ' · web font' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="reading-font-preview" style={{ fontFamily: getReadingFontOption(readingFont).stack }}>
                      <span>The grass withers, the flower fades, but the word of our God will stand forever.</span>
                      <small>Isaiah 40:8 · {getReadingFontOption(readingFont).label}</small>
                    </div>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-heading">
                      <h4>Size</h4>
                      <p>Start with the general scale; tune individual tabs only if needed.</p>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Interface scale</span>
                        <small>Scales the whole app.</small>
                      </div>
                      <div className="settings-range-control">
                        <input
                          type="range"
                          min={0.85}
                          max={1.35}
                          step={0.05}
                          value={uiScale}
                          onChange={(event) => updateUiScale(Number(event.target.value))}
                          aria-label="Interface scale"
                        />
                        <output>{Math.round(uiScale * 100)}%</output>
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Current tab size</span>
                        <small>{TAB_ZOOM_TABS.find(({ id }) => id === activeTab)?.label ?? activeTab} only.</small>
                      </div>
                      <div className="settings-range-control">
                        <input
                          type="range"
                          min={0.8}
                          max={1.5}
                          step={0.05}
                          value={tabZooms[activeTab]}
                          onChange={(event) => updateTabZoom(activeTab, Number(event.target.value))}
                          aria-label="Current tab size"
                        />
                        <output>{Math.round(tabZooms[activeTab] * 100)}%</output>
                      </div>
                    </div>
                    <details className="settings-advanced">
                      <summary>Adjust every tab individually</summary>
                      <div className="settings-advanced-body">
                        {TAB_ZOOM_TABS.map(({ id, label }) => (
                          <div key={id} className="settings-inline-range">
                            <span>{label}</span>
                            <input
                              type="range"
                              min={0.8}
                              max={1.5}
                              step={0.05}
                              value={tabZooms[id]}
                              onChange={(event) => updateTabZoom(id, Number(event.target.value))}
                              aria-label={label + ' size'}
                            />
                            <output>{Math.round(tabZooms[id] * 100)}%</output>
                          </div>
                        ))}
                      </div>
                    </details>
                  </section>

                  <section className="settings-section">
                    <div className="settings-section-heading">
                      <h4>Wayfinder atmosphere</h4>
                      <p>Motion and rare ambient moments in the constellation.</p>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Trail pulse</span>
                        <small>The light traveling saved paths.</small>
                      </div>
                      <select
                        className="settings-select"
                        value={trailPulse}
                        onChange={(event) => handleTrailPulse(event.target.value as CometMode)}
                        aria-label="Trail pulse"
                      >
                        {TRAIL_PULSE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </select>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Trail speed</span>
                        <small>How quickly pulses move.</small>
                      </div>
                      <select
                        className="settings-select"
                        value={trailSpeed}
                        onChange={(event) => handleTrailSpeed(event.target.value)}
                        aria-label="Trail speed"
                      >
                        {TRAIL_SPEED_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </select>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <span>Ambience</span>
                        <small>Rare atmospheric moments.</small>
                      </div>
                      <select
                        className="settings-select"
                        value={ambience}
                        onChange={(event) => handleAmbience(event.target.value as AmbienceMode)}
                        aria-label="Wayfinder ambience"
                      >
                        {AMBIENCE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </select>
                    </div>
                  </section>
                </>
              )}

              {category === 'youversion' && (
                <>
                  <h3 className="header-settings-content-title">Bible & sync</h3>
                  <div className="header-settings-card yv-card">
                    <div className="yv-card-header">
                      <span className="yv-card-icon">
                        <Check size={20} />
                      </span>
                      <div className="yv-card-body">
                        <span className="yv-card-title">
                          YouVersion {auth.isAuthenticated ? 'connected' : 'available'}
                        </span>
                        {auth.isAuthenticated && userInfo?.name ? (
                          <small>Signed in as {userInfo.name}</small>
                        ) : (
                          <small>Sign in with YouVersion to sync highlights across devices.</small>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="header-settings-card header-settings-toggle">
                    <div>
                      <span>Available Bible versions</span>
                      <small>
                        {totalVersionCount !== null
                          ? `${totalVersionCount.toLocaleString()} versions, including King James Version and New Living Translation`
                          : 'Open the reader once to load the full version count'}
                      </small>
                    </div>
                  </div>
                  <div className="header-settings-card header-settings-toggle">
                    <div>
                      <span>App language</span>
                      <small>English and Spanish change the app text; the version filter is separate.</small>
                    </div>
                    <div className="header-settings-language-buttons" role="group" aria-label="App language">
                      <button
                        type="button"
                        className={`secondary ${language === 'en' ? 'active' : ''}`}
                        onClick={() => handleAppLanguageChange('en')}
                      >
                        EN
                      </button>
                      <button
                        type="button"
                        className={`secondary ${language === 'es' ? 'active' : ''}`}
                        onClick={() => handleAppLanguageChange('es')}
                      >
                        ES
                      </button>
                    </div>
                  </div>
                  <div className="header-settings-card">
                    <span>Version browse language</span>
                    <small>Search the live catalog by full language name.</small>
                    <LanguageSearchDropdown
                      title="Version browse language"
                      subtitle="Search by language name or code"
                      selectedTag={versionBrowseLanguage}
                      selectedLabel={
                        versionBrowseLanguage === 'auto'
                          ? `Auto (${language.toUpperCase()})`
                          : versionBrowseLanguage === 'all'
                            ? 'All languages'
                            : versionLanguageOptions.find((option) => option.tag === versionBrowseLanguage)?.label ?? versionBrowseLanguage.toUpperCase()
                      }
                      selectedSubtitle={
                        versionBrowseLanguage === 'auto'
                          ? 'Follows the app language'
                          : versionBrowseLanguage === 'all'
                            ? 'Shows every language'
                            : versionLanguageOptions.find((option) => option.tag === versionBrowseLanguage)?.subtitle ?? versionBrowseLanguage.toUpperCase()
                      }
                      options={versionLanguageOptions}
                      autoLabel={`Auto (${language.toUpperCase()})`}
                      allLabel="All languages"
                      onSelect={handleVersionBrowseLanguageChange}
                    />
                  </div>
                  <div className="header-settings-card header-settings-toggle">
                    <div>
                      <span>Bookmarks & highlights</span>
                      <small>Sync your saved bookmarks and imported highlights across devices</small>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      disabled={!auth.isAuthenticated || syncState === 'syncing'}
                      onClick={() => void handleOpenSyncMenu()}
                    >
                      {syncState === 'syncing' ? <Loader2 size={16} className="spin" /> : 'Sync'}
                    </button>
                  </div>
                  {syncMessage && (
                    <small
                      style={{
                        color: syncState === 'success' ? 'var(--success)' : 'var(--danger)',
                        display: 'block',
                        marginTop: '0.25rem',
                      }}
                    >
                      {syncMessage}
                    </small>
                  )}
                </>
              )}
              {category === 'sources' && (
                <>
                  <h3 className="header-settings-content-title">Sources</h3>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>Scripture text</span>
                    <small>
                      YouVersion Platform API — licensed versions. API.Bible, api.nlt.to, and
                      bible-api.com — additional translations and fallbacks. Bundled KJV and NLT
                      text for offline use; red-letter markup for the words of Jesus.
                    </small>
                  </div>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>Bible dictionaries (public domain, via CCEL &amp; internationalstandardbible.com)</span>
                    <small>
                      Easton's Bible Dictionary (1897) · Smith's Bible Dictionary (1863) ·
                      International Standard Bible Encyclopedia (1939) · Hastings' Dictionary of
                      the Bible · New Schaff–Herzog Encyclopedia · Hitchcock's Bible
                      Names — shown in place and character overviews on the map.
                    </small>
                  </div>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>Original languages</span>
                    <small>
                      Strong's Greek &amp; Hebrew lexicons, TAGNT Greek New Testament morphology, and
                      Open Scriptures Hebrew morphology — powering the lexicon and word study.
                    </small>
                  </div>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>Geography &amp; references</span>
                    <small>
                      OpenBible.info — place names, aliases, coordinates, and cross-references.
                      Natural Earth — base geography. UBS names databases — people and places.
                      Pleiades — scholarly ancient-world gazetteer (Institute for the Study of
                      the Ancient World). Google Maps — map rendering.
                    </small>
                  </div>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>Media &amp; links</span>
                    <small>
                      Wikipedia and Wikimedia Commons — article summaries and site photography.
                      Wikidata — entity lookups. HolyLandPhotos.org — Holy Land site photo
                      galleries. BibleGateway — passage links.
                    </small>
                  </div>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>Study content</span>
                    <small>
                      Verse notes, viewpoints, character journeys, and map routes are original
                      content authored for Abide.
                    </small>
                  </div>
                </>
              )}
              {category === 'data' && (
                <>
                  <h3 className="header-settings-content-title">Advanced</h3>
                  <div className="header-settings-card header-settings-toggle">
                    <div>
                      <span>Cloud backup</span>
                      <small>
                        {outbox.dead > 0
                          ? `${outbox.dead} change${outbox.dead === 1 ? '' : 's'} could not be saved to the cloud after repeated attempts. Nothing is deleted — retry when you're back on the right account or connection.`
                          : outbox.pending > 0
                            ? `${outbox.pending} change${outbox.pending === 1 ? '' : 's'} waiting to back up${outbox.flushing ? ' — syncing now' : ''}.`
                            : 'Everything on this device is backed up.'}
                      </small>
                    </div>
                    {outbox.dead > 0 ? (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => retryDeadOps()}
                      >
                        Retry {outbox.dead}
                      </button>
                    ) : outbox.pending > 0 ? (
                      <Loader2 size={16} className={outbox.flushing ? 'spin' : ''} style={{ opacity: 0.7, flex: '0 0 auto' }} />
                    ) : (
                      <span style={{ color: 'var(--success)', fontSize: '0.85rem', flex: '0 0 auto' }}>✓</span>
                    )}
                  </div>
                  <div className="header-settings-card header-settings-toggle">
                    <div>
                      <span>Reset cached app data</span>
                      <small>
                        Clears downloaded Bible data, the version catalog, and cached lookups,
                        then reloads. Your marks, notes, and saved paths are kept — they live
                        in a separate store.
                      </small>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        void clearDataCache()
                          .catch(() => {})
                          .finally(() => window.location.reload())
                      }}
                    >
                      Reset &amp; reload
                    </button>
                  </div>
                  <div className="header-settings-card header-settings-toggle">
                    <div>
                      <span>Sky rendering</span>
                      <small>
                        Simulate a low-spec machine: "Low 3D" pins the simplest 3D mode,
                        "2D" uses the no-graphics fallback sky. Applies after reload.
                      </small>
                    </div>
                    <select
                      className="secondary"
                      defaultValue={getSkyMode()}
                      onChange={(e) => {
                        setSkyMode(e.target.value as 'auto' | 'low3d' | '2d')
                        window.location.reload()
                      }}
                    >
                      <option value="auto">Auto (detect)</option>
                      <option value="low3d">Low 3D</option>
                      <option value="2d">2D (no WebGL)</option>
                    </select>
                  </div>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>This device</span>
                    <small>{getSkyDeviceReport()}</small>
                  </div>
                  <div className="header-settings-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <span>Troubleshooting</span>
                    <small>
                      Missing versions, stars, or passages are almost always stale cached data —
                      try the reset above first. If you're signed in, the app also reports load
                      failures automatically so they can be diagnosed.
                    </small>
                  </div>
                </>
              )}
            </div>
        </div>
      </dialog>
      {isVersionMenuOpen && YOUVERSION_APP_KEY && (
        <YouVersionProvider
          appKey={YOUVERSION_APP_KEY}
          apiHost={YOUVERSION_API_HOST}
          theme="dark"
          includeAuth={false}
        >
          <SyncVersionMenu
            open={isVersionMenuOpen}
            lastReadVersion={lastReadVersion}
            lastReadBook={lastReadBook}
            userId={userId}
            onClose={() => setIsVersionMenuOpen(false)}
            onSync={handleSyncSelected}
          />
        </YouVersionProvider>
      )}
    </>
  )
}

export default function App() {
  const isNative = Capacitor.isNativePlatform()

  useEffect(() => {
    if (!isNative) return
    let listener: { remove: () => void } | undefined
    const handleUrl = (urlString: string | undefined) => {
      if (!urlString) return
      try {
        console.info('App launch URL:', urlString)
        if (urlString.startsWith('com.rooted.christ://auth')) {
          // Auth callback is already loaded into the WebView by MainActivity;
          // do not reload it from the JS side.
          return
        }
        const url = new URL(urlString)
        const params = url.search
        if (params) {
          const base = window.location.origin + (window.location.pathname.split('?')[0] || '/')
          window.location.href = base + params
        }
      } catch (err) {
        console.error('App launch URL error:', err)
      }
    }
    CapacitorApp.addListener('appUrlOpen', (event) => handleUrl(event.url)).then((handle) => {
      listener = handle
    })
    CapacitorApp.getLaunchUrl().then((url) => {
      if (url?.url) handleUrl(url.url)
    })
    let backListener: { remove: () => void } | undefined
    const handleBackButton = () => {
      const verseSidebarBack = document.querySelector<HTMLElement>('.verse-sidebar.open .verse-sidebar-back')
      if (verseSidebarBack) {
        verseSidebarBack.click()
        return
      }
      const wheelBackdrop = document.querySelector<HTMLElement>('.mobile-wheel-backdrop')
      if (wheelBackdrop) {
        wheelBackdrop.click()
        return
      }
      if (document.querySelector('.yv-reader-verse-mark-swatches')) {
        document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
        return
      }
      if (document.querySelector('dialog[open], .yv-reader-selector-menu')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return
      }
      void CapacitorApp.minimizeApp()
    }
    CapacitorApp.addListener('backButton', handleBackButton).then((handle) => {
      backListener = handle
    })
    return () => {
      listener?.remove()
      backListener?.remove()
    }
  }, [isNative])

  const { t, language } = useI18n()
  const { auth: yvAuth, userInfo } = useYVAuth()
  const yvUserId = yvAuth.isAuthenticated ? userInfo?.userId : undefined
  const [theme, setTheme] = useState<'dark' | 'black' | 'light'>(() => {
    const saved = localStorage.getItem('bible-study-theme')
    if (saved === 'dark' || saved === 'light' || saved === 'black') return saved
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  })
  // 'black' only differs in the CSS variables it overrides — every
  // component receives the normalized two-value theme and treats it as dark.
  const uiTheme: 'dark' | 'light' = theme === 'light' ? 'light' : 'dark'
  const cycleTheme = useCallback(() => {
    setTheme((cur) => (cur === 'dark' ? 'black' : cur === 'black' ? 'light' : 'dark'))
  }, [])
  const themeName = theme === 'black' ? t('blackMode') : theme === 'light' ? t('lightMode') : t('darkMode')
  const themeToggleButton = (
    <button className="theme-toggle" onClick={cycleTheme} title={`Theme: ${themeName} — tap to cycle`}>
      {theme === 'light' ? <Sun size={18} /> : theme === 'black' ? <Moon size={18} fill="currentColor" /> : <Moon size={18} />}
    </button>
  )
  const [tab, setTabState] = useState<Tab>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('bible-study-tab') : null
    return saved === 'reader' || saved === 'wayfinder' || saved === 'journey' || saved === 'map' || saved === 'forge' || saved === 'lexicon' || saved === 'arcing' || saved === 'people' || saved === 'search' ? saved : 'search'
  })
  const setTab = (next: Tab) => {
    setTabState(next)
    try { window.localStorage.setItem('bible-study-tab', next) } catch { /* storage unavailable */ }
  }
  // Per-tab scale — Settings writes a pref per tab; apply it to .app-main so
  // each tab renders at its own size.
  const [tabZoomTick, setTabZoomTick] = useState(0)
  useEffect(() => {
    // Map stays at 1 — its own gestures handle zoom; a stale saved value is
    // cleared so removing the control can't leave it scaled.
    const saved = Number(getUserPreference(yvUserId, TAB_ZOOM_KEY(tab)))
    const scale = tab === 'map' ? 1 : Number.isFinite(saved) && saved > 0 ? clampTabZoom(saved) : 1
    document.documentElement.style.setProperty('--app-tab-zoom', String(scale))
  }, [tab, tabZoomTick, yvUserId])

  // Phone content tabs reclaim the bottom navigation while scrolling down
  // and restore it on any upward scroll. Spatial canvases (Wayfinder/Map)
  // keep the bar pinned because their gestures are not document scrolling.
  const [phoneNavCollapsed, setPhoneNavCollapsed] = useState(false)
  useEffect(() => {
    const collapsible = tab === 'search' || tab === 'reader' || tab === 'journey' || tab === 'lexicon' || tab === 'forge'
    setPhoneNavCollapsed(false)
    if (!isNative || !collapsible) return

    const positions = new WeakMap<Element, number>()
    const onScroll = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target.closest('dialog, .wf-ctx-menu, .yv-reader-selector-menu, .mobile-wheel-backdrop')) return
      const scrollTop = target.scrollTop
      const previous = positions.get(target)
      positions.set(target, scrollTop)
      if (previous === undefined) {
        if (scrollTop > 80) setPhoneNavCollapsed(true)
        return
      }
      const delta = scrollTop - previous
      if (Math.abs(delta) < 8) return
      if (scrollTop < 48 || delta < 0) setPhoneNavCollapsed(false)
      else if (scrollTop > 80 && delta > 0) setPhoneNavCollapsed(true)
    }

    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', onScroll, { capture: true })
  }, [isNative, tab])

  useEffect(() => {
    document.body.classList.toggle('app-phone-nav-collapsed', phoneNavCollapsed)
    return () => document.body.classList.remove('app-phone-nav-collapsed')
  }, [phoneNavCollapsed])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [headerQuery, setHeaderQuery] = useState(query)
  const [mapFocusPlace, setMapFocusPlace] = useState<{ id: string; ts: number } | null>(null)
  const [mapFocusCharacter, setMapFocusCharacter] = useState<{ id: string; ts: number } | null>(null)
  const [forgeArcSeed, setForgeArcSeed] = useState<ArcSeed | null>(null)
  // ?map=Jerusalem — open the map focused on a place, shareable like the
  // Wayfinder's constellation links.
  useEffect(() => {
    const placeId = new URLSearchParams(window.location.search).get('map')
    if (!placeId) return
    setMapFocusPlace({ id: placeId, ts: Date.now() })
    setTab('map')
  }, [])
  const [mapSearchResultsHost, setMapSearchResultsHost] = useState<HTMLDivElement | null>(null)
  // A trail handed from the Forge — the Wayfinder previews it as a journey.
  const [externalJourney, setExternalJourney] = useState<{ id: string; name: string; verseIds: string[] } | null>(null)
  // "Add to sermon" — a verse awaiting a sermon pick, and a transient notice.
  const [sermonPickVerse, setSermonPickVerse] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number>(0)
  const showNotice = (text: string) => {
    setNotice(text)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2600)
  }
  const mapSearchResultsHostRef = useCallback((node: HTMLDivElement | null) => {
    setMapSearchResultsHost(node)
  }, [])
  useEffect(() => setHeaderQuery(query), [query])
  const [results, setResults] = useState<{ verse: Verse; score: number }[]>([])
  const [audioUrl, setAudioUrl] = useState('')
  const [audioTitle, setAudioTitle] = useState('')
  const [audioTiming, setAudioTiming] = useState<YouVersionAudioTiming[]>([])
  const [audioLoading, setAudioLoading] = useState(false)
  const [audioError, setAudioError] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(() => parseHash().verseId ?? null)
  const verseSidebarRef = useRef<HTMLElement | null>(null)
  const [readerSelectedId, setReaderSelectedId] = useState<string | null>(null)
  const [readerTargetReference, setReaderTargetReference] = useState<{ bookId: string; chapter: number; verse: number } | null>(null)
  const [readerTargetVersionId, setReaderTargetVersionId] = useState<number | null>(null)
  const [readerOpenSeq, setReaderOpenSeq] = useState(0)
  const [lastReadBook, setLastReadBook] = useState<string>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('bible-study-yv-book') ?? '' : ''
  )
  const [lastReadChapter, setLastReadChapter] = useState<number>(() => {
    const saved = typeof window !== 'undefined' ? Number(localStorage.getItem('bible-study-yv-chapter')) : 0
    return Number.isFinite(saved) && saved > 0 ? saved : 1
  })
  const [lastReadBookName, setLastReadBookName] = useState<string>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('bible-study-yv-book-name') ?? '' : ''
  )
  const [readerVersion, setReaderVersion] = useState<{ id: number; name: string; abbreviation: string } | null>(null)
  // Every translation actually opened counts as "read" — the Wayfinder's
  // version cross tints those stars warm.
  useEffect(() => {
    if (readerVersion) markVersionRead(yvUserId, readerVersion.id)
  }, [readerVersion, yvUserId])
  const [searchTranslation, setSearchTranslation] = useState<string>('')
  const [corpusTranslations, setCorpusTranslations] = useState<string[]>([])
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [recentSearches, setRecentSearches] = useState<RecentSearch[]>(getRecentSearches())
  const [bookmarks, setBookmarks] = useState<BookmarkType[]>(getBookmarks())
  const [highlights, setHighlightsState] = useState<HighlightType[]>(getHighlights())
  const [notes, setNotesState] = useState<NoteType[]>(getNotes())
  const [memories, setMemories] = useState<Memory[]>(getMemories())
  const handleSaveMemory = useCallback((m: Memory) => setMemories(saveMemory(m)), [])
  const handleDeleteMemory = useCallback((id: string) => setMemories(deleteMemory(id)), [])
  const handleSaveNote = useCallback((verseId: string, body: string) => {
    if (!body.trim()) {
      const existing = getNotes().find((n) => n.verseId === verseId)
      if (existing) deleteNote(existing.id)
    } else {
      saveNote(verseId, body.trim())
    }
    setNotesState(getNotes())
  }, [])
  const handleDeleteNote = useCallback((id: string) => {
    deleteNote(id)
    setNotesState(getNotes())
  }, [])
  const [editingNote, setEditingNote] = useState<{ verseId: string; reference: string; verseText: string; body: string } | null>(null)
  const handleEditNoteById = useCallback((noteId: string) => {
    const note = getNotes().find((n) => n.id === noteId)
    if (!note) return
    const verse = findVerse(note.verseId)
    setEditingNote({
      verseId: note.verseId,
      body: note.body,
      reference: verse ? `${verse.bookName} ${verse.chapter}:${verse.verse}` : note.verseId,
      verseText: verse?.text ?? '',
    })
  }, [])
  const [friends, setFriends] = useState<Friend[]>(getFriends())
  const handleSaveFriend = useCallback((f: Friend) => setFriends(saveFriend(f)), [])
  const handleDeleteFriend = useCallback((id: string) => setFriends(deleteFriend(id)), [])
  const [audioPlaying, setAudioPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioSeekedKeyRef = useRef('')

  // Saved marks store the full verse object — when one is clicked it's held
  // here as an override so the dock renders even if corpus lookup misses.
  const [selectedVerseOverride, setSelectedVerseOverride] = useState<Verse | null>(null)
  // `loading` is a dep because findVerse reads the async-loaded verses array —
  // without it, a restored selection resolves to undefined before bible.json
  // arrives and the memo caches that miss permanently.
  const selected = useMemo(() => {
    if (!selectedId) return undefined
    if (selectedVerseOverride?.id === selectedId) return selectedVerseOverride
    return findVerse(selectedId)
  }, [selectedId, selectedVerseOverride, loading])
  const readerAudioVerse = useMemo<Pick<Verse, 'book' | 'chapter' | 'verse'> | undefined>(() => {
    if (!readerSelectedId) return undefined
    const direct = findVerse(readerSelectedId)
    if (direct) return direct
    const match = readerSelectedId.match(/^([^.]+)\.(\d+)\.(\d+)$/)
    if (!match) return undefined
    const chapter = Number(match[2])
    const verse = Number(match[3])
    if (!Number.isFinite(chapter) || !Number.isFinite(verse)) return undefined
    return { book: match[1], chapter, verse }
  }, [readerSelectedId, loading])
  const audioStartTiming = useMemo(() => {
    if (!readerAudioVerse || !lastReadBook || readerAudioVerse.chapter !== lastReadChapter) return undefined
    if (audioUsfmBook(readerAudioVerse.book) !== audioUsfmBook(lastReadBook)) return undefined
    const target = verseReferenceForAudio(readerAudioVerse)
    return audioTiming.find((timing) => timing.usfm?.toUpperCase() === target)
  }, [audioTiming, readerAudioVerse, lastReadBook, lastReadChapter])
  const hovered = useMemo(() => (hoveredId ? findVerse(hoveredId) : undefined), [hoveredId, loading])
  const recentVerse = useMemo(() => (recentSearches[0] ? findVerse(recentSearches[0].verseId) : undefined), [recentSearches, loading])
  const detailVerse = selected ?? hovered ?? recentVerse
  // The detail panel renders local-corpus text, so its version attribution
  // must be the corpus translation — never the reader's selected version.
  // Labelling KJV wording as NIV/CSB would misattribute scripture and file
  // marks under a version the user never actually saw.
  const detailVersionId = detailVerse?.translation ?? ''
  const detailVersionAbbr = detailVerse?.translation.toUpperCase() ?? ''
  const detailMark = useMemo(
    () => (detailVerse ? highlights.find((h) => h.verseId === detailVerse.id) : undefined),
    [detailVerse, highlights],
  )
  const detailMarked = useMemo(
    () => (detailVerse ? isBookmarked(detailVerse.id, detailVersionId, detailVersionAbbr) : false),
    [detailVerse, detailVersionId, detailVersionAbbr, bookmarks, highlights],
  )
  const detailNoteBody = useMemo(
    () => (detailVerse ? notes.find((n) => n.verseId === detailVerse.id)?.body ?? '' : ''),
    [detailVerse, notes],
  )
  // Backlinks — other notes whose [[links]] point at this verse, so a note
  // web forms across the canon instead of isolated sticky notes.
  const detailBacklinks = useMemo(
    () =>
      detailVerse
        ? getNoteBacklinks(notes, (l) => l.kind === 'verse' && l.verseId === detailVerse.id).filter(
            (b) => b.note.verseId !== detailVerse.id,
          )
        : [],
    [detailVerse, notes],
  )
  const [detailCopied, setDetailCopied] = useState(false)
  const [echoLegendOpen, setEchoLegendOpen] = useState(false)
  const detailCopiedTimerRef = useRef<number | null>(null)
  const detailShareText = useMemo(() => {
    if (!detailVerse) return ''
    const ref = `${detailVerse.bookName} ${detailVerse.chapter}:${detailVerse.verse}`
    return `"${detailVerse.text}" — ${ref} (${detailVersionAbbr || detailVerse.translation.toUpperCase()})`
  }, [detailVerse, detailVersionAbbr])
  const flashCopied = useCallback(() => {
    setDetailCopied(true)
    if (detailCopiedTimerRef.current) window.clearTimeout(detailCopiedTimerRef.current)
    detailCopiedTimerRef.current = window.setTimeout(() => setDetailCopied(false), 1600)
  }, [])
  const copyDetailVerse = useCallback(() => {
    if (!detailShareText) return
    void navigator.clipboard?.writeText(detailShareText).then(flashCopied).catch(() => {})
  }, [detailShareText, flashCopied])
  const shareDetailVerse = useCallback(() => {
    if (!detailVerse || !detailShareText) return
    const ref = `${detailVerse.bookName} ${detailVerse.chapter}:${detailVerse.verse}`
    if (typeof navigator.share === 'function') {
      void navigator.share({ title: ref, text: detailShareText }).catch(() => {})
    } else {
      copyDetailVerse()
    }
  }, [detailVerse, detailShareText, copyDetailVerse])

  const toggleAudio = () => {
    const audio = audioRef.current
    if (!audio || !audioUrl) return
    if (audio.paused) {
      const targetKey = `${audioUrl}:${readerAudioVerse ? verseReferenceForAudio(readerAudioVerse) : 'chapter-start'}`
      if (audioSeekedKeyRef.current !== targetKey) {
        const start = audioStartTiming?.start ?? 0
        const seekToStart = () => {
          try {
            audio.currentTime = start
          } catch {}
        }
        if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) seekToStart()
        else audio.addEventListener('loadedmetadata', seekToStart, { once: true })
        audioSeekedKeyRef.current = targetKey
      }
      void audio.play().then(() => setAudioPlaying(true)).catch((e) => setAudioError(String(e)))
    } else {
      audio.pause()
      setAudioPlaying(false)
    }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('bible-study-theme', theme)
  }, [theme])

  useEffect(() => {
    Promise.all([loadBible(), loadPlaces(), loadCharacters()])
      .then(([loadedVerses]) => {
        setLoading(false)
        const set = new Set<string>()
        for (const v of loadedVerses) set.add(v.translation)
        setCorpusTranslations(['', ...Array.from(set).sort()])
        if (!loadedVerses.length) setError(t('noData'))
      })
      .catch((e) => {
        setLoading(false)
        setError(String(e))
      })
  }, [])

  // Global navigation history — tab switches and verse selections become
  // real browser history entries, so Back/Forward (and the Android back
  // gesture) retrace a study session: Search → verse → character → Reader.
  // Query text is snapshotted into entries but typing itself is not a
  // history event.
  const navRestoreRef = useRef(false)
  const navInitialRef = useRef(true)

  useEffect(() => {
    const next = serializeHash(selectedId)
    const url = next ? `#${next}` : window.location.pathname
    const state = { ricNav: true, tab, selectedId, query }
    if (navRestoreRef.current) {
      navRestoreRef.current = false
      window.history.replaceState(state, '', url)
      return
    }
    if (navInitialRef.current) {
      navInitialRef.current = false
      window.history.replaceState(state, '', url)
      return
    }
    // No-op navigation (tapping the active tab, reselecting the same verse)
    // refreshes the current entry instead of stacking duplicates.
    const cur = window.history.state
    if (cur?.ricNav && cur.tab === tab && cur.selectedId === selectedId) {
      window.history.replaceState(state, '', url)
      return
    }
    window.history.pushState(state, '', url)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selectedId])

  // Per-tab scroll preservation — switching tabs (or retracing one via
  // Back/Forward) returns each tab's main pane to the scroll position you
  // left it at instead of resetting to the top.
  const appMainRef = useRef<HTMLElement | null>(null)
  const tabScrollRef = useRef(new Map<string, number>())

  useEffect(() => {
    const el = appMainRef.current
    if (!el) return
    const saved = tabScrollRef.current.get(tab) ?? 0
    const frame = requestAnimationFrame(() => el.scrollTo({ top: saved, behavior: 'auto' }))
    const onScroll = () => tabScrollRef.current.set(tab, el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', onScroll)
    }
  }, [tab])

  // Keep the current entry's query snapshot fresh as the user types, so
  // navigating away and back restores the search they actually had.
  useEffect(() => {
    const s = window.history.state
    if (s?.ricNav && s.query !== query) {
      window.history.replaceState({ ...s, query }, '', window.location.href)
    }
  }, [query])

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = e.state
      if (!s?.ricNav) return
      navRestoreRef.current = true
      if (typeof s.query === 'string') setQuery(s.query)
      setSelectedId(s.selectedId ?? null)
      setTab(s.tab ?? 'search')
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!selectedId) return
    const reset = () => verseSidebarRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    reset()
    const frame = requestAnimationFrame(reset)
    const timer = window.setTimeout(reset, 160)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [selectedId])

  useEffect(() => {
    const onHashChange = () => {
      const { verseId } = parseHash()
      if (verseId !== undefined && verseId !== selectedId) setSelectedId(verseId || null)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [selectedId])

  useEffect(() => {
    if (tab !== 'reader' || readerSelectedId || !selectedId) return
    setReaderSelectedId(selectedId)
  }, [readerSelectedId, selectedId, tab])

  useEffect(() => {
    setBookmarks(getBookmarks())
    setHighlightsState(getHighlights())
    setNotesState(getNotes())
    setRecentSearches(getRecentSearches())
  }, [tab])

  useEffect(() => {
    const refreshSavedContent = () => {
      setBookmarks(getBookmarks())
      setHighlightsState(getHighlights())
      setNotesState(getNotes())
      setRecentSearches(getRecentSearches())
      setMemories(getMemories())
    }

    refreshSavedContent()
    window.addEventListener('bible-study-storage-hydrated', refreshSavedContent)
    window.addEventListener('storage', refreshSavedContent)
    return () => {
      window.removeEventListener('bible-study-storage-hydrated', refreshSavedContent)
      window.removeEventListener('storage', refreshSavedContent)
    }
  }, [])

  const [firebaseUid, setFirebaseUid] = useState<string | null | undefined>(undefined)
  const youVersionBridgeAttemptedRef = useRef<string | null>(null)

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setFirebaseUid(firebaseUser?.uid ?? null)
      const userId = firebaseUser?.uid ?? yvUserId
      if (userId) {
        void syncUserData(userId).catch(() => {})
      } else {
        clearCurrentUser()
      }
    })
    return unsubscribe
  }, [yvUserId])

  useEffect(() => {
    if (yvUserId) {
      void syncUserData(yvUserId).catch(() => {})
    }
  }, [yvUserId])

  const [friendMemories, setFriendMemories] = useState<PublicMemory[]>([])
  useEffect(() => {
    if (friends.length === 0) {
      setFriendMemories([])
      return
    }
    const friendIds = new Set(friends.map((f) => f.userId))
    const uid = getCurrentUserId()
    if (!uid) {
      setFriendMemories([])
      return
    }
    let cancelled = false
    getSharedMemories(uid)
      .then((mems) => {
        if (cancelled) return
        setFriendMemories(mems.filter((m) => friendIds.has(m.ownerUserId)))
      })
      .catch(() => setFriendMemories([]))
    return () => {
      cancelled = true
    }
  }, [friends])

  // Signing in with YouVersion alone never creates a Firebase Auth session,
  // so bookmarks/notes/recent searches for those users would otherwise only
  // ever live in this one browser (see youversionFirebaseBridge.ts). Once a
  // YouVersion sign-in is present and there isn't already a Firebase user
  // (e.g. someone signed in with email/password directly), bridge it into a
  // real Firebase session so the data becomes recoverable on any device.
  useEffect(() => {
    if (!yvUserId || firebaseUid === undefined || firebaseUid !== null) return
    if (youVersionBridgeAttemptedRef.current === yvUserId) return
    const accessToken = getYouVersionAccessToken()
    if (!accessToken || !YOUVERSION_APP_KEY) return
    youVersionBridgeAttemptedRef.current = yvUserId
    void linkYouVersionToFirebase(yvUserId, accessToken, YOUVERSION_APP_KEY).catch(() => {})
  }, [yvUserId, firebaseUid])

  useEffect(() => {
    if (tab !== 'search') {
      setHoveredId(null)
    }
  }, [tab])

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setResults([])
      return
    }
    // Debounce so fast typing doesn't pay a search per keystroke — the
    // effect re-runs on each key but only the settled query executes.
    const handle = window.setTimeout(() => {
      const found = searchBible(trimmed, searchTranslation || undefined)
      setResults(found.slice(0, 100))
    }, 150)
    return () => window.clearTimeout(handle)
  }, [query, searchTranslation])

  const readerAudioBook = readerAudioVerse?.book ?? ''
  const readerAudioChapter = readerAudioVerse?.chapter ?? 0

  useEffect(() => {
    const hasCurrentChapter = lastReadBook && Number.isFinite(lastReadChapter) && lastReadChapter > 0
    const audioChapter = hasCurrentChapter
      ? { book: lastReadBook, chapter: lastReadChapter }
      : readerAudioBook && readerAudioChapter > 0
        ? { book: readerAudioBook, chapter: readerAudioChapter }
        : undefined
    const bookReference = audioChapter ? chapterReferenceForAudio(audioChapter) : ''
    const bookName = lastReadBookName || lastReadBook || audioChapter?.book || ''
    if (!bookReference || !audioChapter) {
      setAudioUrl('')
      setAudioTitle('')
      setAudioTiming([])
      setAudioError('')
      return
    }
    let cancelled = false
    setAudioLoading(true)
    setAudioError('')
    const versionId = readerVersion?.id ?? 111
    const isLocalVersion = versionId === -1 || versionId === -2 || !Number.isFinite(versionId) || versionId <= 0
    // Most versions have no narration — try the active version first, then
    // fall back to 111 (narration-enabled) instead of silently disabling audio.
    const candidates = isLocalVersion ? [111] : [...new Set([versionId, 111])]
    ;(async () => {
      for (const id of candidates) {
        try {
          const audio = await fetchYouVersionAudioChapter(id, bookReference)
          if (cancelled) return
          const picked = pickAudioUrl(audio)
          if (picked) {
            setAudioUrl(proxyMediaUrl(picked.url))
            setAudioTitle(`${picked.title} — ${bookName} ${audioChapter.chapter}`)
            setAudioTiming(picked.timing)
            setAudioError('')
            return
          }
        } catch {
          // try the next candidate
        }
      }
      if (!cancelled) {
        setAudioUrl('')
        setAudioTiming([])
        setAudioError('No audio available for this chapter.')
      }
    })().finally(() => {
      if (!cancelled) setAudioLoading(false)
    })
    return () => {
      cancelled = true
      setAudioLoading(false)
    }
  }, [readerAudioBook, readerAudioChapter, readerVersion, lastReadBook, lastReadChapter, lastReadBookName])

  useEffect(() => {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      try {
        audio.currentTime = 0
      } catch {}
    }
    audioSeekedKeyRef.current = ''
    setAudioPlaying(false)
  }, [audioUrl])

  // Audio failures were previously invisible (audioError was never rendered)
  // — surface them as a toast so a failed play button explains itself.
  useEffect(() => {
    if (audioError) showNotice(audioError)
  }, [audioError])

  // Wayfinder search: while the constellation is up, the header search
  // flies there instead of jumping tabs — a verse reference dives straight
  // to its star; anything else rides the top text match.
  const [wayfinderTarget, setWayfinderTarget] = useState<{ verseId?: string; personId?: string; ts: number } | null>(null)
  // Live suggestions — verse references resolve first, then text matches.
  // Deferred so each keystroke stays cheap over the full canon.
  const deferredHeaderQuery = useDeferredValue(headerQuery)
  const [sugsOpen, setSugsOpen] = useState(true)
  type SearchSug =
    | { kind: 'character'; character: Character }
    | { kind: 'place'; place: Place }
    | { kind: 'verse'; verse: Verse }
  const searchSugs = useMemo<SearchSug[]>(() => {
    const q = deferredHeaderQuery.trim()
    if (q.length < 2 || tab === 'search') return []
    const sugs: SearchSug[] = []
    // Entity matches first — searching "Jesus" should offer the person,
    // not just every verse that mentions him. Same order as the map's
    // own dropdown: characters, then places, then verses.
    for (const c of searchCharacters(q).slice(0, 3)) sugs.push({ kind: 'character', character: c })
    for (const p of searchPlaces(q).slice(0, 3)) sugs.push({ kind: 'place', place: p })
    for (const r of searchBible(q, searchTranslation || undefined).slice(0, 7)) sugs.push({ kind: 'verse', verse: r.verse })
    return sugs
  }, [deferredHeaderQuery, tab, searchTranslation])
  // Tab-scoped search: Map and Lexicon own their result UIs — suppress the
  // global verse suggestions there so each tab's search stays in its lane.
  const showGlobalSugs = tab !== 'map' && tab !== 'lexicon'
  const pickSuggestion = (v: Verse) => {
    if (tab === 'wayfinder') setWayfinderTarget({ verseId: v.id, ts: Date.now() })
    else openVerseInReader(v.id)
    setHeaderQuery('')
    setSugsOpen(false)
  }
  // Entity suggestions route to the map — the same dock the map's own
  // search opens. focusCharacter/focusPlace hand the selection to MapTab.
  const openMapEntity = (kind: 'place' | 'character', id: string) => {
    if (kind === 'place') setMapFocusPlace({ id, ts: Date.now() })
    else setMapFocusCharacter({ id, ts: Date.now() })
    setTab('map')
    setHeaderQuery('')
    setSugsOpen(false)
  }
  const runSearch = (q: string) => {
    if (tab === 'wayfinder') {
      const refs = parseVerseReference(q)
      const hit = refs?.[0] ?? searchBible(q, searchTranslation || undefined)[0]?.verse
      if (hit) {
        setWayfinderTarget({ verseId: hit.id, ts: Date.now() })
        setHeaderQuery('')
        setSugsOpen(false)
        return
      }
    }
    // Map tab: search is map-scoped — fly to the top matching place instead
    // of leaving for the search tab. No place match falls back to verses.
    if (tab === 'map') {
      const hit = searchPlaces(q)[0]
      if (hit) {
        setMapFocusPlace({ id: hit.id, ts: Date.now() })
        setSugsOpen(false)
        return
      }
    }
    // Lexicon tab: the lexicon page live-searches headerQuery itself — a
    // submit just keeps the query there; never bounce to the search tab.
    if (tab === 'lexicon') {
      setSugsOpen(false)
      return
    }
    // In the reader, a search should jump to the verse in the reader rather
    // than bounce back to the search tab — same pattern as Wayfinder.
    if (tab === 'reader') {
      const refs = parseVerseReference(q)
      const hit = refs?.[0] ?? searchBible(q, searchTranslation || undefined)[0]?.verse
      if (hit) {
        recordSearchSelection(
          hit.id,
          q,
          readerVersion ? String(readerVersion.id) : hit.translation,
          readerVersion ? (readerVersion.abbreviation || readerVersion.name) : hit.translation.toUpperCase(),
        )
        setHeaderQuery('')
        setSugsOpen(false)
        return
      }
    }
    setQuery(q)
    setTab('search')
    setSugsOpen(false)
  }

  const resolveReaderVersionId = useCallback((versionId?: string, versionAbbreviation?: string) => {
    const raw = versionId?.trim().toLowerCase()
    if (raw) {
      const numeric = Number(raw)
      if (Number.isFinite(numeric) && numeric !== 0) return numeric
      if (raw === 'kjv') return -1
      if (raw === 'nlt') return -2
    }
    const abbr = versionAbbreviation?.trim().toLowerCase()
    if (abbr === 'kjv') return -1
    if (abbr === 'nlt') return -2
    return null
  }, [])

  const resolveVerseId = useCallback((id: string) => {
    const direct = findVerse(id)
    if (direct) return direct
    const map = getYvToLocalMap()
    const parts = id.split('.')
    if (parts.length !== 3) return undefined
    return findVerse(`${map[parts[0]] ?? parts[0]}.${parts[1]}.${parts[2]}`)
  }, [])

  const openVerseInReader = useCallback((id: string, versionId?: string, versionAbbreviation?: string) => {
    const verse = resolveVerseId(id)
    if (!verse) return
    setSelectedId(id)
    setReaderSelectedId(id)
    setReaderTargetReference({ bookId: verse.book, chapter: verse.chapter, verse: verse.verse })
    const targetVersionId = resolveReaderVersionId(versionId, versionAbbreviation)
    setReaderTargetVersionId(targetVersionId)
    // Keep the shared selection in step with explicit-version opens — the
    // reader initializes from it, so a fresh target must never disagree
    // with it (and a stale target must not resurrect an old translation).
    if (targetVersionId !== null) {
      setReaderVersion({ id: targetVersionId, name: versionAbbreviation ?? '', abbreviation: versionAbbreviation ?? '' })
    }
    setReaderOpenSeq((n) => n + 1)
    setTab('reader')
  }, [resolveReaderVersionId, resolveVerseId])

  // Log a recent search only once the user actually picks a verse from the
  // results, so the list shows what they were looking for, not every keystroke.
  const recordSearchSelection = useCallback((verseId: string, searchQuery: string, versionId?: string, versionAbbreviation?: string) => {
    const verse = resolveVerseId(verseId)
    if (!verse || !searchQuery?.trim()) return
    const resolvedVersionId = versionId ?? (readerVersion ? String(readerVersion.id) : verse.translation)
    const resolvedVersionAbbreviation = versionAbbreviation ?? (readerVersion ? (readerVersion.abbreviation || readerVersion.name) : verse.translation.toUpperCase())
    addRecentSearch({
      query: searchQuery,
      verseId,
      reference: `${verse.bookName} ${verse.chapter}:${verse.verse}`,
      versionId: resolvedVersionId,
      versionAbbreviation: resolvedVersionAbbreviation,
    })
    openVerseInReader(verseId, resolvedVersionId, resolvedVersionAbbreviation)
  }, [openVerseInReader, readerVersion])

  // [[Wiki links]] inside notes — verse refs open in the reader, places fly
  // to the map, people dive to their Wayfinder constellation.
  const handleOpenNoteLink = useCallback((link: ResolvedNoteLink) => {
    if (link.kind === 'verse') {
      openVerseInReader(link.verseId)
      return
    }
    if (link.kind === 'place') {
      setMapFocusPlace({ id: link.placeId, ts: Date.now() })
      setTab('map')
      return
    }
    setWayfinderTarget({ personId: link.characterId, ts: Date.now() })
    setTab('wayfinder')
  }, [openVerseInReader])

  const handleBookmark = (verseId: string, versionId?: string, versionAbbreviation?: string) => {
    const v = versionId ?? (readerVersion ? String(readerVersion.id) : '')
    const a = versionAbbreviation ?? (readerVersion ? (readerVersion.abbreviation || readerVersion.name) : '')
    toggleBookmark(verseId, v, a)
    setBookmarks(getBookmarks())
    setHighlightsState(getHighlights())
  }

  // Wayfinder trails menu → remove every mark attached to a verse:
  // highlights/bookmarks (unified store), notes, and memories.
  const handleRemoveMarks = (verseId: string) => {
    getHighlights().filter((h) => h.verseId === verseId).forEach((h) => deleteHighlight(h.id))
    getNotes().filter((n) => n.verseId === verseId).forEach((n) => deleteNote(n.id))
    getMemories().filter((m) => m.verseId === verseId).forEach((m) => deleteMemory(m.id))
    setBookmarks(getBookmarks())
    setHighlightsState(getHighlights())
    setNotesState(getNotes())
    setMemories(getMemories())
  }

  const handleToggleHighlight = (verseId: string, versionId?: string, versionAbbreviation?: string, color?: string) => {
    const v = versionId ?? (readerVersion ? String(readerVersion.id) : '')
    const a = versionAbbreviation ?? (readerVersion ? (readerVersion.abbreviation || readerVersion.name) : '')
    toggleHighlight(verseId, v, a, color)
    setBookmarks(getBookmarks())
    setHighlightsState(getHighlights())
  }

  const detailRelatedMatches = useMemo(
    () => (detailVerse ? getCrossReferenceMatches(detailVerse) : []),
    [detailVerse],
  )

  const detailVerseLemmas = useMemo(
    () => (detailVerse ? getVerseLemmaEntries(detailVerse.id) : []),
    [detailVerse],
  )
  const [expandedLemma, setExpandedLemma] = useState<string | null>(null)
  useEffect(() => { setExpandedLemma(null) }, [detailVerse?.id])
  const [dockTab, setDockTab] = useState<'study' | 'words' | 'related' | 'notes'>('study')

  const detailViewpoint = useMemo(
    () => (detailVerse ? getViewpointForVerse(detailVerse) : null),
    [detailVerse],
  )

  // Study tab enrichments — key original-language terms (function words
  // filtered out), people & places mentioned, theme chips, and curated
  // exposition. All from data already loaded at boot.
  const detailKeyLemmas = useMemo(() => {
    const stop = new Set([
      'G1161', 'G2532', 'G3588', 'G1510', 'G846', 'G3779', 'G3778', 'G2443', 'G1063',
      'G1519', 'G1722', 'G3754', 'G3361', 'G3956', 'G5100', 'G1438', 'G3004',
      'H853', 'H834', 'H5921', 'H413', 'H4480',
    ])
    return detailVerseLemmas.filter(({ code }) => !stop.has(code)).slice(0, 5)
  }, [detailVerseLemmas])
  const detailCharacters = useMemo(() => (detailVerse ? getCharactersForVerse(detailVerse, 6) : []), [detailVerse])
  const detailPlaces = useMemo(() => (detailVerse ? getPlacesForVerse(detailVerse, 6) : []), [detailVerse])
  const detailThemes = useMemo<NetworkTheme[]>(
    () => (detailVerse ? deriveNetworkThemes([detailVerse, ...detailRelatedMatches.map((m) => m.verse)], 6) : []),
    [detailVerse, detailRelatedMatches],
  )
  const detailCommentary = useMemo(
    () => (detailVerse ? getCommentaryForVerse(detailVerse) : null),
    [detailVerse],
  )

  const wordStudyMatch = useMemo(() => {
    if (!detailVerse) return null
    const stop = new Set([
      'the', 'and', 'that', 'with', 'from', 'have', 'this', 'unto', 'they', 'their', 'shall', 'which', 'will', 'were',
      'then', 'them', 'for', 'but', 'not', 'are', 'all', 'had', 'has', 'was', 'who', 'out', 'him', 'you', 'its', 'thy',
      'thou', 'thee', 'one', 'two', 'god', 'lord', 'jesus', 'christ', 'said', 'say', 'saith', 'also', 'can', 'could',
      'would', 'should', 'been', 'being', 'more', 'most', 'much', 'many', 'after', 'before', 'over', 'under', 'a', 'an',
      'as', 'at', 'by', 'he', 'in', 'is', 'it', 'of', 'on', 'or', 'so', 'to', 'up', 'us', 'we', 'be', 'no', 'if', 'my',
      'oh', 'go', 'do', 'did', 'hath', 'didst', 'shalt', 'wilt', 'ye', 'when', 'where', 'what', 'there', 'thereof',
    ])
    const seen = new Set<string>()
    const candidates: { original: string; entry: LexiconEntry; score: number }[] = []
    const matches = detailVerse.text.matchAll(/[a-zA-Z']{4,}/g)
    for (const match of matches) {
      const original = match[0]
      const base = original.toLowerCase().replace(/'s?$/, '')
      if (stop.has(base) || seen.has(base)) continue
      seen.add(base)
      const entry = lookupLexicon(base)
      if (!entry) continue
      const score = (entry.kjvMeaning?.length ?? 0) + (entry.modernMeaning?.length ?? 0) + (entry.historicalContext?.length ?? 0)
      candidates.push({ original, entry, score })
    }
    if (candidates.length === 0) return null
    candidates.sort((a, b) => b.score - a.score || a.original.localeCompare(b.original))
    return { word: candidates[0].original, entry: candidates[0].entry }
  }, [detailVerse])

  return (
    <div className={isNative ? 'app is-native' : 'app'} data-active-tab={tab}>
      <audio ref={audioRef} src={audioUrl || undefined} onEnded={() => setAudioPlaying(false)} onPause={() => setAudioPlaying(false)} onPlay={() => setAudioPlaying(true)} />
      <header className="app-header">
        <h1>
          <img
            className={isNative ? 'brand-logo' : 'brand-wordmark'}
            src={isNative
              ? (uiTheme === 'dark'
                ? `/branding/tan/logo-192.png?v=${BRANDING_ASSET_VERSION}`
                : `/branding/green/logo-192.png?v=${BRANDING_ASSET_VERSION}`)
              : (uiTheme === 'dark'
                ? `/branding/tan/wordmark-192.png?v=${BRANDING_ASSET_VERSION}`
                : `/branding/green/wordmark-192.png?v=${BRANDING_ASSET_VERSION}`)}
            srcSet={
              isNative
                ? (uiTheme === 'dark'
                  ? `/branding/tan/logo-96.png?v=${BRANDING_ASSET_VERSION} 1x, /branding/tan/logo-192.png?v=${BRANDING_ASSET_VERSION} 2x, /branding/tan/logo-512.png?v=${BRANDING_ASSET_VERSION} 3x`
                  : `/branding/green/logo-96.png?v=${BRANDING_ASSET_VERSION} 1x, /branding/green/logo-192.png?v=${BRANDING_ASSET_VERSION} 2x, /branding/green/logo-512.png?v=${BRANDING_ASSET_VERSION} 3x`)
                : (uiTheme === 'dark'
                  ? `/branding/tan/wordmark-64.png?v=${BRANDING_ASSET_VERSION} 1x, /branding/tan/wordmark-128.png?v=${BRANDING_ASSET_VERSION} 2x, /branding/tan/wordmark-192.png?v=${BRANDING_ASSET_VERSION} 3x`
                  : `/branding/green/wordmark-64.png?v=${BRANDING_ASSET_VERSION} 1x, /branding/green/wordmark-128.png?v=${BRANDING_ASSET_VERSION} 2x, /branding/green/wordmark-192.png?v=${BRANDING_ASSET_VERSION} 3x`)
            }
            alt={t('appTitle')}
            height={isNative ? 40 : 64}
          />
          {isNative && (
            <span className="header-actions">
              {themeToggleButton}
              {YOUVERSION_APP_KEY ? <SettingsMenu lastReadBook={lastReadBook} userId={yvUserId} activeTab={tab} onTabZoomChange={() => setTabZoomTick((n) => n + 1)} theme={theme} onThemeChange={setTheme} /> : null}
              {YOUVERSION_APP_KEY ? <AuthSignOutButton /> : null}
            </span>
          )}
        </h1>
        <div className="tabs">
          <button className={`tab ${tab === 'search' ? 'active' : ''}`} onClick={() => setTab('search')}>
            <Search size={16} /> {t('search')}
          </button>
          <button className={`tab ${tab === 'reader' ? 'active' : ''}`} onClick={() => setTab('reader')}>
            <BookOpen size={16} /> {t('reader')}
          </button>
          <button className={`tab ${tab === 'wayfinder' ? 'active' : ''}`} onClick={() => setTab('wayfinder')}>
            <Share2 size={16} /> {t('wayfinder')}
          </button>
          <button className={`tab ${tab === 'journey' ? 'active' : ''}`} onClick={() => setTab('journey')}>
            <Footprints size={16} /> {t('journey')}
          </button>
          <button className={`tab ${tab === 'map' ? 'active' : ''}`} onClick={() => setTab('map')}>
            <MapIcon size={16} /> {t('map')}
          </button>
          <button className={`tab ${tab === 'people' ? 'active' : ''}`} onClick={() => setTab('people')}>
            <Users size={16} /> {t('people')}
          </button>
          <button className={`tab ${tab === 'lexicon' ? 'active' : ''}`} onClick={() => setTab('lexicon')}>
            <Languages size={16} /> {t('lexicon')}
          </button>
          <button className={`tab ${tab === 'forge' ? 'active' : ''}`} onClick={() => setTab('forge')}>
            <Flame size={16} /> {t('forge')}
          </button>
        </div>
        <div className="header-tools">
          {(
            <div className={`header-search-shell${tab === 'people' ? ' header-search-shell-hidden' : ''}`} ref={mapSearchResultsHostRef}>
              <form
                className="header-search"
                onSubmit={(e) => {
                  e.preventDefault()
                  const trimmed = (tab === 'search' ? query : headerQuery).trim()
                  if (!trimmed) return
                  runSearch(trimmed)
                }}
              >
                <button type="submit" className="header-search-submit" aria-label={t('search')}>
                  <Search size={16} />
                </button>
                <input
                  type="text"
                  enterKeyHint="search"
                  placeholder={tab === 'map' ? 'Search places' : tab === 'lexicon' ? 'Search lexicon' : 'Search'}
                  value={tab === 'search' ? query : headerQuery}
                  onChange={(e) => {
                    if (tab === 'search') setQuery(e.target.value)
                    else setHeaderQuery(e.target.value)
                    setSugsOpen(true)
                  }}
                  onFocus={() => setSugsOpen(true)}
                  onBlur={() => window.setTimeout(() => setSugsOpen(false), 120)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setSugsOpen(false)
                  }}
                />
                {(tab === 'search' ? query : headerQuery) && (
                  <button
                    type="button"
                    className="header-search-clear"
                    onClick={() => {
                      setHeaderQuery('')
                      setQuery('')
                    }}
                    aria-label={t('delete')}
                  >
                    <X size={14} />
                  </button>
                )}
                {tab === 'search' && corpusTranslations.length > 2 && (
                  <select
                    className="header-search-translation"
                    aria-label="Search translation"
                    value={searchTranslation}
                    onChange={(e) => setSearchTranslation(e.target.value)}
                  >
                    {corpusTranslations.map((translation) => (
                      <option key={translation} value={translation}>
                        {translation ? translation.toUpperCase() : 'All versions'}
                      </option>
                    ))}
                  </select>
                )}
              </form>
              {sugsOpen && showGlobalSugs && headerQuery.trim().length >= 2 && searchSugs.length > 0 && (
                <div className="header-search-sugs" role="listbox">
                  {searchSugs.map((sug) => {
                    if (sug.kind === 'character') {
                      const c = sug.character
                      return (
                        <button
                          key={`char-${c.id}`}
                          type="button"
                          className="header-search-sug header-search-sug-entity"
                          role="option"
                          onMouseDown={(e) => {
                            e.preventDefault()
                            openMapEntity('character', c.id)
                          }}
                        >
                          <span className="header-search-sug-ref"><Users size={13} /> {c.name}</span>
                          <span className="header-search-sug-text">{c.era} — {c.summary}</span>
                        </button>
                      )
                    }
                    if (sug.kind === 'place') {
                      const p = sug.place
                      return (
                        <button
                          key={`place-${p.id}`}
                          type="button"
                          className="header-search-sug header-search-sug-entity"
                          role="option"
                          onMouseDown={(e) => {
                            e.preventDefault()
                            openMapEntity('place', p.id)
                          }}
                        >
                          <span className="header-search-sug-ref"><MapPin size={13} /> {p.name}</span>
                          <span className="header-search-sug-text">{p.region}{p.modernName ? ` — ${p.modernName}` : ''}</span>
                        </button>
                      )
                    }
                    const { verse } = sug
                    return (
                      <button
                        key={verse.id}
                        type="button"
                        className="header-search-sug"
                        role="option"
                        onMouseDown={(e) => {
                          e.preventDefault()
                          pickSuggestion(verse)
                        }}
                      >
                        <span className="header-search-sug-ref">
                          {verse.bookName} {verse.chapter}:{verse.verse}
                        </span>
                        <span className="header-search-sug-text">{verse.text}</span>
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    className="header-search-sug header-search-sug-all"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      runSearch(headerQuery.trim())
                    }}
                  >
                    All results for “{headerQuery.trim()}” →
                  </button>
                </div>
              )}
            </div>
          )}
          {!isNative && (
            <>
              {themeToggleButton}
              {YOUVERSION_APP_KEY ? <SettingsMenu lastReadBook={lastReadBook} userId={yvUserId} activeTab={tab} onTabZoomChange={() => setTabZoomTick((n) => n + 1)} theme={theme} onThemeChange={setTheme} /> : null}
              {YOUVERSION_APP_KEY ? <AuthSignOutButton /> : null}
            </>
          )}
        </div>
      </header>

      {loading ? (
        <div className="panel empty" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Loader2 className="spin" size={20} /> {t('loading')}
        </div>
      ) : error ? (
        <div className="panel empty">{error}</div>
      ) : (
        <main className="app-main" ref={appMainRef}>
          {tab === 'search' && (
            <SearchTab
              query={query}
              onQuery={setQuery}
              onSearch={runSearch}
              results={results}
              selectedId={selectedId}
              onSelect={(id, verse) => { setSelectedVerseOverride(verse ?? null); setSelectedId(id) }}
              readerVersion={readerVersion}
              onHoverVerse={setHoveredId}
              onSelectResult={recordSearchSelection}
              bookmarks={bookmarks}
              onToggleBookmark={handleBookmark}
              highlights={highlights}
              onToggleHighlight={handleToggleHighlight}
              recentSearches={recentSearches}
              notes={notes}
              onDeleteNote={handleDeleteNote}
              onEditNote={handleEditNoteById}
              onOpenNoteLink={handleOpenNoteLink}
              onOpenEntity={openMapEntity}
            />
          )}
          {tab === 'reader' && (
            YOUVERSION_APP_KEY ? (
              <YouVersionProvider
                appKey={YOUVERSION_APP_KEY}
                apiHost={YOUVERSION_API_HOST}
                theme={uiTheme}
                includeAuth={true}
                authRedirectUrl={getYouVersionRedirectUrl()}
              >
                <ErrorBoundary fallbackTitle="The Bible reader ran into a problem.">
                <Suspense fallback={<div className="panel empty">Loading reader…</div>}>
                <YouVersionReaderTab
                  key={readerOpenSeq}
                  selectedId={readerSelectedId}
                  readerOpenSeq={readerOpenSeq}
                  readerTargetReference={readerTargetReference}
                  readerTargetVersionId={readerTargetVersionId}
                  sharedVersionId={readerVersion?.id ?? null}
                  onSelect={setReaderSelectedId}
                  bookmarks={bookmarks}
                  onToggleBookmark={handleBookmark}
                  highlights={highlights}
                  onToggleHighlight={handleToggleHighlight}
                  notes={notes}
                  onSaveNote={handleSaveNote}
                  onAddToSermon={setSermonPickVerse}
                  audioUrl={audioUrl}
                  audioPlaying={audioPlaying}
                  audioLoading={audioLoading}
                  audioTitle={audioTitle}
                  onToggleAudio={toggleAudio}
                  onVersionChange={setReaderVersion}
                  onLastReadChange={(bookId, chapter, bookName) => {
                    setLastReadBook(bookId)
                    setLastReadChapter(chapter)
                    setLastReadBookName(bookName)
                    window.localStorage.setItem('bible-study-yv-book', bookId)
                    window.localStorage.setItem('bible-study-yv-chapter', String(chapter))
                    window.localStorage.setItem('bible-study-yv-book-name', bookName)
                  }}
                />
                </Suspense>
                </ErrorBoundary>
              </YouVersionProvider>
            ) : (
              <div className="panel empty">Missing YouVersion app key. Add `VITE_YVP_APP_KEY` to `web/.env.local`.</div>
            )
          )}
          {tab === 'wayfinder' && (
            <Suspense fallback={<div className="panel empty">Loading sky…</div>}>
            <WayfinderTab
              memories={memories}
              bookmarks={bookmarks}
              highlights={highlights}
              notes={notes}
              friends={friends}
              selectedVerse={selected}
              onSelect={setSelectedId}
              onOpenInReader={openVerseInReader}
              readerVersion={readerVersion}
              onVersionChange={setReaderVersion}
              userId={yvUserId}
              onOpenPlaceOnMap={(placeId, placeName) => {
                setQuery('')
                setResults([])
                setHeaderQuery(placeName ?? '')
                setMapFocusPlace({ id: placeId, ts: Date.now() })
                setTab('map')
              }}
              onSaveMemory={handleSaveMemory}
              onDeleteMemory={handleDeleteMemory}
              navTarget={wayfinderTarget}
              onToggleBookmark={handleBookmark}
              onRemoveMarks={handleRemoveMarks}
              onSaveFriend={handleSaveFriend}
              onDeleteFriend={handleDeleteFriend}
              externalJourney={externalJourney}
              onAddToSermon={setSermonPickVerse}
              onOpenJourney={() => setTab('journey')}
              theme={uiTheme}
            />
            </Suspense>
          )}
          {tab === 'journey' && (
            <Suspense fallback={<div className="panel empty">Loading journey…</div>}>
            <JourneyTab
              memories={memories}
              bookmarks={bookmarks}
              highlights={highlights}
              notes={notes}
              friends={friends}
              friendMemories={friendMemories}
              userId={yvUserId}
              onPlayJourney={(j) => {
                setExternalJourney({ id: j.id, name: j.name, verseIds: j.verseIds })
                setTab('wayfinder')
              }}
              onOpenVerse={(verseId) => openVerseInReader(verseId)}
              onOpenPlaceOnMap={(placeId, placeName) => {
                setQuery('')
                setResults([])
                setHeaderQuery(placeName ?? '')
                setMapFocusPlace({ id: placeId, ts: Date.now() })
                setTab('map')
              }}
              onOpenCharacter={(characterId) => {
                setWayfinderTarget({ personId: characterId, ts: Date.now() })
                setTab('wayfinder')
              }}
              onDeleteMemory={handleDeleteMemory}
            />
            </Suspense>
          )}
          {tab === 'people' && (
            <PeopleTab
              theme={uiTheme}
              onSearchName={(name) => {
                setQuery(name)
                setHeaderQuery(name)
                setTab('search')
                runSearch(name)
              }}
              onOpenPassage={(book, chapter) => {
                const id = verseIdFor(book, chapter, 1)
                if (id) {
                  setSelectedId(id)
                  setTab('search')
                }
              }}
            />
          )}
          {tab === 'lexicon' && (
            <LexiconPage query={headerQuery} onQuery={setHeaderQuery} onSelect={(id) => { setSelectedId(id); setTab('search') }} />
          )}
          {tab === 'forge' && (
            <Suspense fallback={<div className="panel empty">Loading forge…</div>}>
            <SermonTab
              userId={yvUserId}
              theme={uiTheme}
              onSelect={setSelectedId}
              onFollowTrail={(name, verseIds) => {
                setExternalJourney({ id: `sermon-${Date.now()}`, name, verseIds })
                setTab('wayfinder')
              }}
              arcSeed={forgeArcSeed}
              onArcSeedConsumed={() => setForgeArcSeed(null)}
            />
            </Suspense>
          )}
          {tab === 'map' && (
            <MapTab
              selectedVerse={selected}
              onSelect={setSelectedId}
              selectedId={selectedId}
              theme={uiTheme}
              pitchBlack={theme === 'black'}
              query={headerQuery}
              onQuery={setHeaderQuery}
              searchResultsHost={mapSearchResultsHost}
              focusPlace={mapFocusPlace}
              onFocusConsumed={() => setMapFocusPlace(null)}
              focusCharacter={mapFocusCharacter}
              onFocusCharacterConsumed={() => setMapFocusCharacter(null)}
              onAddToSermon={setSermonPickVerse}
            />
          )}
          {tab === 'search' && (
            <aside key={selectedId ?? 'closed'} ref={verseSidebarRef} className={`sidebar verse-sidebar ${selected ? 'open' : ''}`}>
              {detailVerse ? (
                <>
                  <button
                    className="verse-sidebar-back"
                    onClick={() => { setSelectedId(null); setHoveredId(null) }}
                    aria-label={t('back')}
                  >
                    <ChevronLeft size={16} /> {t('backToResults')}
                  </button>
                  <EntityDock
                    hero={
                  <section className="detail-card detail-card-hero">
                    <div className="detail-hero-ref">
                      <div className="detail-hero-ref-main">
                        <strong>{detailVerse.bookName} {detailVerse.chapter}:{detailVerse.verse}</strong>
                        <span className="verse-meta-pill">{detailVersionAbbr || detailVerse.translation.toUpperCase()}</span>
                        {detailMark?.color && (
                          <span className="highlight-swatch" style={{ backgroundColor: detailMark.color }} aria-label={detailMark.label || detailMark.color} title={detailMark.label || detailMark.color} />
                        )}
                        {detailNoteBody && <span className="verse-meta-pill detail-note-pill"><PenLine size={14} /> Note</span>}
                      </div>
                      <div className="detail-hero-utilities" role="group" aria-label="Verse utilities">
                        <button className="detail-action detail-action-icon" onClick={copyDetailVerse} aria-label="Copy verse" title="Copy verse">
                          <Copy size={15} />
                        </button>
                        <button className="detail-action detail-action-icon" onClick={shareDetailVerse} aria-label="Share verse" title="Share verse">
                          <Share2 size={15} />
                        </button>
                        <button
                          className="detail-action detail-action-icon"
                          onClick={() => { setForgeArcSeed({ verseIds: [detailVerse.id], ts: Date.now() }); setTab('forge') }}
                          aria-label={t('arcSendToArc')}
                          title={t('arcSendToArc')}
                        >
                          <GitBranch size={15} />
                        </button>
                      </div>
                    </div>
                    <div className="verse-text detail-hero-text">{detailVerse.text}</div>
                    <div className="detail-actions detail-actions-primary">
                      <button
                        className="detail-action detail-action-primary"
                        onClick={() => recordSearchSelection(detailVerse.id, `${detailVerse.bookName} ${detailVerse.chapter}:${detailVerse.verse}`, detailVersionId, detailVersionAbbr)}
                      >
                        <BookOpen size={16} /> <span className="detail-action-label">Read</span>
                      </button>
                      <button
                        className={`detail-action ${detailMarked ? 'active' : ''}`}
                        onClick={() => handleBookmark(detailVerse.id, detailVersionId, detailVersionAbbr)}
                        aria-label={detailMarked ? t('unbookmark') : t('bookmark')}
                        title={detailMarked ? t('unbookmark') : t('bookmark')}
                      >
                        <Bookmark size={16} /> <span className="detail-action-label">{detailMarked ? t('unbookmark') : t('bookmark')}</span>
                      </button>
                      <button
                        className="detail-action"
                        onClick={() => setEditingNote({
                          verseId: detailVerse.id,
                          reference: `${detailVerse.bookName} ${detailVerse.chapter}:${detailVerse.verse}`,
                          verseText: detailVerse.text,
                          body: detailNoteBody,
                        })}
                        aria-label={detailNoteBody ? 'Edit note' : 'Add note'}
                        title={detailNoteBody ? 'Edit note' : 'Add note'}
                      >
                        <PenLine size={16} /> <span className="detail-action-label">{detailNoteBody ? 'Edit note' : 'Note'}</span>
                      </button>
                    </div>
                  </section>
                    }
                    tabs={[
                      { id: 'study', label: t('study') },
                      { id: 'words', label: t('words') },
                      { id: 'related', label: t('related') },
                      { id: 'notes', label: t('notes') },
                    ]}
                    activeTab={dockTab}
                    onTabChange={(id) => setDockTab(id as typeof dockTab)}
                    seamless
                  >

                  {dockTab === 'study' && detailVerse && (
                    <AiStudyCompanion
                      verse={detailVerse}
                      versionAbbr={detailVersionAbbr || detailVerse.translation.toUpperCase()}
                      relatedMatches={detailRelatedMatches}
                      verseLemmas={detailVerseLemmas}
                      commentary={detailCommentary}
                      viewpoint={detailViewpoint}
                      characters={detailCharacters}
                      places={detailPlaces}
                      onOpenVerse={setSelectedId}
                    />
                  )}

                  {dockTab === 'study' && wordStudyMatch && (
                    <section className="detail-card">
                      <h4 className="section-title detail-section-title"><BookOpen size={14} /> {t('words')}</h4>
                      <div className="meaning-box meaning-box-word-study">
                        <p className="word-study-word">{wordStudyMatch.entry.word}</p>
                        {wordStudyMatch.entry.kjvMeaning && (
                          <p className="word-study-kjv">{wordStudyMatch.entry.kjvMeaning}</p>
                        )}
                        <p>{wordStudyMatch.entry.modernMeaning}{wordStudyMatch.entry.historicalContext ? ` . ${wordStudyMatch.entry.historicalContext}` : ''}</p>
                      </div>
                    </section>
                  )}

                  {dockTab === 'study' && detailCommentary && (
                  <section className="detail-card">
                    <h4 className="section-title detail-section-title"><BookOpen size={14} /> {t('commentary')}</h4>
                    <p className="viewpoint-topic">{detailCommentary.title}</p>
                    <div className="meaning-box">
                      <p>{detailCommentary.body}</p>
                    </div>
                  </section>
                  )}

                  {dockTab === 'study' && detailKeyLemmas.length > 0 && (
                  <section className="detail-card">
                    <h4 className="section-title detail-section-title"><Languages size={14} /> {t('studyKeyWords')}</h4>
                    <div className="study-keywords">
                      {detailKeyLemmas.map(({ code, entry }) => (
                        <button
                          key={code}
                          className="study-keyword"
                          onClick={() => { setDockTab('words'); setExpandedLemma(code) }}
                        >
                          <span className="lemma-script" dir={code.startsWith('H') ? 'rtl' : 'ltr'}>{entry.l}</span>
                          <span className="study-keyword-meta">
                            <strong>{entry.t}</strong>
                            <small>{code} · {entry.d}</small>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                  )}

                  {dockTab === 'study' && (detailCharacters.length > 0 || detailPlaces.length > 0) && (
                  <section className="detail-card">
                    <h4 className="section-title detail-section-title"><Users size={14} /> {t('peoplePlaces')}</h4>
                    <div className="study-chip-row">
                      {detailCharacters.map((c) => (
                        <button
                          key={c.id}
                          className="verse-meta-pill study-chip"
                          title={c.summary}
                          onClick={() => { setWayfinderTarget({ personId: c.id, ts: Date.now() }); setTab('wayfinder') }}
                        >
                          {c.name}
                        </button>
                      ))}
                      {detailPlaces.map((p) => (
                        <button
                          key={p.id}
                          className="verse-meta-pill study-chip study-chip-place"
                          title={p.description}
                          onClick={() => { setMapFocusPlace({ id: p.id, ts: Date.now() }); setTab('map') }}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>
                  </section>
                  )}

                  {dockTab === 'study' && detailThemes.length > 0 && (
                  <section className="detail-card">
                    <h4 className="section-title detail-section-title"><Sparkles size={14} /> {t('themesTopics')}</h4>
                    <div className="study-chip-row">
                      {detailThemes.map((th) => (
                        <span key={th.label} className="network-term-chip">{th.label} · {th.count}</span>
                      ))}
                    </div>
                  </section>
                  )}

                  {dockTab === 'study' && detailViewpoint && (
                  <section className="detail-card">
                    <h4 className="section-title detail-section-title"><Scale size={14} /> {t('viewpoints')}</h4>
                    <p className="viewpoint-topic">{detailViewpoint.title} · {detailViewpoint.ref}</p>
                    <div className="viewpoint-list">
                      {detailViewpoint.views.map((view) => (
                        <div key={view.tradition} className="viewpoint-view">
                          <span className="viewpoint-tradition">{view.tradition}</span>
                          <p className="viewpoint-summary">{view.summary}</p>
                          {view.verses.length > 0 && (
                            <div className="viewpoint-verses">
                              {view.verses.map((v) => <span key={v} className="viewpoint-verse">{v}</span>)}
                            </div>
                          )}
                          {view.voices.length > 0 && (
                            <small className="viewpoint-voices">{view.voices.join(' · ')}</small>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                  )}

                  {dockTab === 'words' && detailVerseLemmas.length > 0 && (
                    <section className="detail-card">
                      <h4 className="section-title detail-section-title"><Languages size={14} /> {t('originalWords')}</h4>
                      <div className="lemma-list">
                        {detailVerseLemmas.map(({ code, entry, morph }) => {
                          const open = expandedLemma === code
                          const total = lemmaTotal(entry)
                          const topBooks = lemmaTopBooks(entry)
                          const maxBook = topBooks[0]?.[1] ?? 1
                          return (
                            <div key={code} className={`lemma-item ${open ? 'open' : ''}`}>
                              <button
                                type="button"
                                className="lemma-head"
                                onClick={() => setExpandedLemma(open ? null : code)}
                              >
                                <span className="lemma-script" dir={code.startsWith('H') ? 'rtl' : 'ltr'}>{entry.l}</span>
                                <span className="lemma-meta">
                                  <strong>{entry.t}</strong>
                                  <small>{code} · {total}×{morph && <> · <em className="lemma-morph-tag">{morph.code}</em></>}</small>
                                </span>
                              </button>
                              <button
                                type="button"
                                className="secondary"
                                style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem', marginLeft: '0.4rem' }}
                                title="Open in the dictionary"
                                onClick={() => { setHeaderQuery(code); setTab('lexicon') }}
                              >
                                Dict →
                              </button>
                              {open && (
                                <div className="lemma-body">
                                  {morph && (
                                    <p className="lemma-morph">
                                      <span className="lemma-morph-code">{morph.code}</span>
                                      {morph.gloss}
                                    </p>
                                  )}
                                  {entry.d && <p className="lemma-def">{entry.d}</p>}
                                  {entry.r.length > 0 && (
                                    <div className="lemma-block">
                                      <span className="lemma-label">{t('semanticRange')}</span>
                                      <div className="lemma-renderings">
                                        {entry.r.map((r) => <span key={r} className="lemma-rendering">{r}</span>)}
                                      </div>
                                    </div>
                                  )}
                                  {topBooks.length > 0 && (
                                    <div className="lemma-block">
                                      <span className="lemma-label">{t('usageByBook')}</span>
                                      <div className="lemma-books">
                                        {topBooks.map(([book, n]) => (
                                          <div key={book} className="lemma-book-row">
                                            <span className="lemma-book-name">{book}</span>
                                            <span className="lemma-book-track">
                                              <span className="lemma-book-bar" style={{ width: `${Math.max(6, (n / maxBook) * 100)}%` }} />
                                            </span>
                                            <span className="lemma-book-count">{n}</span>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {dockTab === 'related' && (
                  <section className="detail-card">
                    <div className="detail-card-heading" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.65rem' }}>
                      <h4 className="section-title detail-section-title" style={{ marginBottom: 0 }}><Highlighter size={14} /> {t('related')}</h4>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        {detailRelatedMatches.some((match) => match.source === 'curated') && (
                          <span className="verse-meta-pill">Curated OpenBible</span>
                        )}
                        <button
                          className={`echo-info-btn ${echoLegendOpen ? 'active' : ''}`}
                          onClick={() => setEchoLegendOpen((o) => !o)}
                          aria-label={t('echoAbout')}
                          title={t('echoAbout')}
                        >
                          <Info size={13} />
                        </button>
                      </span>
                    </div>
                    {echoLegendOpen && (
                      <div className="echo-legend">
                        <div className="echo-legend-row">
                          <span className="echo-pill echo-pill-quotation">{t('echo_quotation')}</span>
                          <span className="echo-legend-desc">{t('echoQuoteDesc')}</span>
                        </div>
                        <div className="echo-legend-row">
                          <span className="echo-pill echo-pill-allusion">{t('echo_allusion')}</span>
                          <span className="echo-legend-desc">{t('echoAllusionDesc')}</span>
                        </div>
                        <div className="echo-legend-row">
                          <span className="echo-pill echo-pill-echo">{t('echo_echo')}</span>
                          <span className="echo-legend-desc">{t('echoEchoDesc')}</span>
                        </div>
                      </div>
                    )}
                    <div className="verse-list detail-related-list">
                      {detailRelatedMatches.slice(0, 8).map((match) => {
                        const v = match.verse
                        return (
                          <div key={v.id} className="verse-card detail-related-card" onClick={() => setSelectedId(v.id)}>
                            <div className="verse-ref" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'space-between' }}>
                              <span>{v.bookName} {v.chapter}:{v.verse}</span>
                              {match.kind && <span className={`echo-pill echo-pill-${match.kind}`}>{t(`echo_${match.kind}`)}</span>}
                            </div>
                            <div className="verse-text">{v.text.slice(0, 120)}{v.text.length > 120 ? '…' : ''}</div>
                          </div>
                        )
                      })}
                    </div>
                  </section>
                  )}

                  {dockTab === 'notes' && detailNoteBody && (
                    <section className="detail-card">
                      <h4 className="section-title detail-section-title"><PenLine size={14} /> {t('note')}</h4>
                      <NoteBody body={detailNoteBody} className="verse-note-body detail-note-body" onOpenLink={handleOpenNoteLink} />
                    </section>
                  )}

                  {dockTab === 'notes' && detailBacklinks.length > 0 && (
                    <section className="detail-card">
                      <h4 className="section-title detail-section-title"><Link2 size={14} /> {t('linkedNotes')}</h4>
                      <div className="detail-backlinks">
                        {detailBacklinks.map(({ note, verse }) => (
                          <button
                            key={note.id}
                            className="detail-backlink"
                            onClick={() => verse && setSelectedId(verse.id)}
                            title={verse ? `${verse.bookName} ${verse.chapter}:${verse.verse}` : note.verseId}
                          >
                            <strong>{verse ? `${verse.bookName} ${verse.chapter}:${verse.verse}` : note.verseId}</strong>
                            <span className="detail-backlink-snippet">{noteBodyText(note.body).slice(0, 90)}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {dockTab === 'notes' && !detailNoteBody && detailBacklinks.length === 0 && (
                    <div className="dock-empty">{t('noNotesHint')}</div>
                  )}
                  </EntityDock>
                </>
              ) : (
                <div className="detail-empty">
                  <div>
                    <BookOpen size={38} className="detail-empty-icon" />
                    <h4 className="section-title">{t('selectVerse')}</h4>
                    <p>{t('selectVerseHint')}</p>
                  </div>
                </div>
              )}
            </aside>
          )}
        </main>
      )}
      {detailCopied && <div className="yv-copied-toast">Copied to clipboard</div>}
      {notice && <div className="yv-copied-toast">{notice}</div>}
      {sermonPickVerse && (
        <SermonPicker
          userId={yvUserId}
          verseLabel={(() => {
            const v = findVerse(sermonPickVerse)
            return v ? `${v.bookName} ${v.chapter}:${v.verse}` : sermonPickVerse
          })()}
          onPick={(sermonId) => {
            const s = addStopToSermon(yvUserId, sermonId, sermonPickVerse)
            showNotice(s ? `Added to “${s.title}”` : 'Sermon not found')
            setSermonPickVerse(null)
          }}
          onCreate={() => {
            const fresh = createSermon(yvUserId, {})
            const s = addStopToSermon(yvUserId, fresh.id, sermonPickVerse)
            showNotice(s ? `Started “${s.title}”` : 'Could not create sermon')
            setSermonPickVerse(null)
          }}
          onClose={() => setSermonPickVerse(null)}
        />
      )}
      {editingNote && (
        <NoteEditor
          localVerseId={editingNote.verseId}
          reference={editingNote.reference}
          verseText={editingNote.verseText}
          initialBody={editingNote.body}
          onSave={(body) => handleSaveNote(editingNote.verseId, body)}
          onDelete={() => handleSaveNote(editingNote.verseId, '')}
          onClose={() => setEditingNote(null)}
        />
      )}
    </div>
  )
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <span>{text}</span>
  const terms = query.split(/\s+/).filter(Boolean).map(escapeRegExp)
  if (!terms.length) return <span>{text}</span>
  const splitRe = new RegExp(`\\b(${terms.join('|')})\\b`, 'gi')
  const matchRe = new RegExp(`\\b(${terms.join('|')})\\b`, 'i')
  const parts = text.split(splitRe)
  return (
    <span>
      {parts.map((part, i) =>
        matchRe.test(part) ? <mark key={i}>{part}</mark> : <span key={i}>{part}</span>
      )}
    </span>
  )
}

type ReaderChapter = {
  chapter: number
  verses: Verse[]
}

type ReaderBook = {
  book: string
  bookName: string
  chapters: ReaderChapter[]
}

function groupVersesByBook(verses: Verse[]): ReaderBook[] {
  const books = new Map<string, ReaderBook>()

  for (const verse of verses) {
    let book = books.get(verse.book)
    if (!book) {
      book = { book: verse.book, bookName: verse.bookName, chapters: [] }
      books.set(verse.book, book)
    }

    let chapter = book.chapters.find((c) => c.chapter === verse.chapter)
    if (!chapter) {
      chapter = { chapter: verse.chapter, verses: [] }
      book.chapters.push(chapter)
    }

    chapter.verses.push(verse)
  }

  return Array.from(books.values()).map((book) => ({
    ...book,
    chapters: book.chapters
      .map((chapter) => ({
        ...chapter,
        verses: chapter.verses.slice().sort((a, b) => a.verse - b.verse),
      }))
      .sort((a, b) => a.chapter - b.chapter),
  }))
}

function ReaderTab({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useI18n()
  const all = getAllVerses()
  const books = useMemo(() => groupVersesByBook(all), [all])
  const selectedVerse = selectedId ? all.find((v) => v.id === selectedId) : undefined
  const [bookKey, setBookKey] = useState(selectedVerse?.book ?? books[0]?.book ?? '')
  const [chapter, setChapter] = useState(selectedVerse?.chapter ?? books[0]?.chapters[0]?.chapter ?? 1)

  const currentBook = books.find((b) => b.book === bookKey) ?? books[0]
  const chapters = currentBook?.chapters ?? []
  const currentChapter = chapters.find((c) => c.chapter === chapter) ?? chapters[0]
  const verses = currentChapter?.verses ?? []
  const chapterIndex = chapters.findIndex((c) => c.chapter === chapter)
  const bookIndex = books.findIndex((b) => b.book === (currentBook?.book ?? ''))

  const goPrevious = () => {
    if (!currentBook || !chapters.length) return
    if (chapterIndex > 0) {
      setChapter(chapters[chapterIndex - 1].chapter)
      return
    }
    if (bookIndex > 0) {
      const previousBook = books[bookIndex - 1]
      const lastChapter = previousBook.chapters[previousBook.chapters.length - 1]
      setBookKey(previousBook.book)
      setChapter(lastChapter.chapter)
    }
  }

  const goNext = () => {
    if (!currentBook || !chapters.length) return
    if (chapterIndex >= 0 && chapterIndex < chapters.length - 1) {
      setChapter(chapters[chapterIndex + 1].chapter)
      return
    }
    if (bookIndex >= 0 && bookIndex < books.length - 1) {
      const nextBook = books[bookIndex + 1]
      setBookKey(nextBook.book)
      setChapter(nextBook.chapters[0].chapter)
    }
  }

  if (!books.length) {
    return <div className="panel empty">{t('loading')}</div>
  }

  return (
    <div className="panel reader-layout">
      <div className="reader-toolbar">
        <div className="reader-field">
          <label htmlFor="reader-book">{t('book')}</label>
          <select
            id="reader-book"
            value={currentBook?.book ?? ''}
            onChange={(e) => {
              const nextBook = books.find((b) => b.book === e.target.value)
              setBookKey(e.target.value)
              setChapter(nextBook?.chapters[0]?.chapter ?? 1)
            }}
          >
            {books.map((book) => (
              <option key={book.book} value={book.book}>
                {book.bookName}
              </option>
            ))}
          </select>
        </div>

        <div className="reader-field">
          <label htmlFor="reader-chapter">{t('chapter')}</label>
          <select
            id="reader-chapter"
            value={currentChapter?.chapter ?? chapter}
            onChange={(e) => setChapter(Number(e.target.value))}
          >
            {chapters.map((chapterOption) => (
              <option key={chapterOption.chapter} value={chapterOption.chapter}>
                {chapterOption.chapter}
              </option>
            ))}
          </select>
        </div>

        <div className="reader-controls">
          <button className="secondary" onClick={goPrevious} disabled={!currentBook}>
            ← {t('previousChapter')}
          </button>
          <button className="secondary" onClick={goNext} disabled={!currentBook}>
            {t('nextChapter')} →
          </button>
        </div>
      </div>

      <div className="reader-summary">
        <div>
          <strong>{currentBook?.bookName ?? t('reader')}</strong> {currentChapter?.chapter ?? chapter}
        </div>
        <div>{t('readerHint')}</div>
      </div>

      <div className="reader-content">
        {verses.length === 0 ? (
          <div className="empty">{t('readerEmpty')}</div>
        ) : (
          verses.map((verse) => (
            <div
              key={verse.id}
              className={`reader-verse ${selectedId === verse.id ? 'active' : ''}`}
              onClick={() => onSelect(verse.id)}
            >
              <div className="reader-verse-number">{verse.verse}</div>
              <div className="reader-verse-text">{verse.text}</div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

function SearchTab({
  query,
  onQuery,
  onSearch,
  results,
  selectedId,
  onSelect,
  readerVersion,
  onHoverVerse,
  onSelectResult,
  bookmarks,
  onToggleBookmark,
  highlights,
  onToggleHighlight,
  recentSearches,
  notes,
  onDeleteNote,
  onEditNote,
  onOpenNoteLink,
  onOpenEntity,
}: {
  query: string
  onQuery: (q: string) => void
  onSearch: (q: string) => void
  results: { verse: Verse; score: number }[]
  selectedId: string | null
  onSelect: (id: string, verse?: Verse) => void
  readerVersion: { id: number; name: string; abbreviation: string } | null
  onHoverVerse: (id: string | null) => void
  onSelectResult: (id: string, query: string, versionId?: string, versionAbbreviation?: string) => void
  bookmarks: BookmarkType[]
  onToggleBookmark: (id: string, versionId?: string, versionAbbreviation?: string) => void
  highlights: HighlightType[]
  onToggleHighlight: (verseId: string, versionId?: string, versionAbbreviation?: string, color?: string) => void
  recentSearches: RecentSearch[]
  notes?: NoteType[]
  onDeleteNote?: (id: string) => void
  onEditNote?: (noteId: string) => void
  onOpenNoteLink?: (link: ResolvedNoteLink) => void
  onOpenEntity?: (kind: 'place' | 'character', id: string) => void
}) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'search' | 'saved'>('search')
  // Entity matches — searching "Jesus" should surface the character, not
  // just 900 verses that mention him. Same sources as the map's dropdown.
  const entityCharacters = useMemo(
    () => (query.trim().length >= 2 ? searchCharacters(query.trim()).slice(0, 4) : []),
    [query],
  )
  const entityPlaces = useMemo(
    () => (query.trim().length >= 2 ? searchPlaces(query.trim()).slice(0, 4) : []),
    [query],
  )
  const [savedFilter, setSavedFilter] = useState<'all' | 'marks' | 'notes'>('all')
  const all = getAllVerses()
  const currentVersionId = readerVersion ? String(readerVersion.id) : ''
  type SavedItem = {
    id: string
    kind: 'mark' | 'note'
    verse: Verse
    versionId: string
    versionAbbreviation: string
    color?: string
    label?: string
    noteBody?: string
    createdAt: string
  }
  const allSavedItems = useMemo<SavedItem[]>(() => {
    // Unified marks: every saved verse is one item regardless of whether it
    // came from the old bookmark or highlight lists.
    const markItems: SavedItem[] = highlights
      .map((h): SavedItem | null => {
        const verse = all.find((v) => v.id === h.verseId)
        return verse
          ? {
              id: h.id,
              kind: 'mark',
              verse,
              versionId: h.versionId ?? '',
              versionAbbreviation: h.versionAbbreviation ?? '',
              color: h.color,
              label: h.label,
              createdAt: h.createdAt,
            }
          : null
      })
      .filter((i): i is SavedItem => Boolean(i))
    const noteItems: SavedItem[] = (notes ?? [])
      .map((n): SavedItem | null => {
        const verse = all.find((v) => v.id === n.verseId)
        return verse
          ? {
              id: n.id,
              kind: 'note',
              verse,
              versionId: '',
              versionAbbreviation: '',
              noteBody: n.body,
              createdAt: n.updatedAt,
            }
          : null
      })
      .filter((i): i is SavedItem => Boolean(i))
    return [...markItems, ...noteItems].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
  }, [all, highlights, notes])
  const activeVersionBookmarked = useMemo(
    () => new Set(bookmarks.filter((b) => b.versionId === currentVersionId).map((b) => b.verseId)),
    [bookmarks, currentVersionId],
  )

  const recentSearchCount = useMemo(
    () => recentSearches.filter((r) => findVerse(r.verseId)).length,
    [recentSearches],
  )

  const showingSaved = mode === 'saved'
  const savedItemsByFilter = useMemo(() => {
    if (savedFilter === 'marks') return allSavedItems.filter((i) => i.kind === 'mark')
    if (savedFilter === 'notes') return allSavedItems.filter((i) => i.kind === 'note')
    return allSavedItems
  }, [allSavedItems, savedFilter])
  const filteredSavedItems = useMemo(() => {
    if (!showingSaved || !query.trim()) return savedItemsByFilter
    const q = query.trim().toLowerCase()
    return savedItemsByFilter.filter((item) => {
      const ref = `${item.verse.bookName} ${item.verse.chapter}:${item.verse.verse}`.toLowerCase()
      const text = item.verse.text.toLowerCase()
      const version = (item.versionAbbreviation || item.versionId).toLowerCase()
      const label = (item.label || '').toLowerCase()
      const note = (item.noteBody || '').toLowerCase()
      return ref.includes(q) || text.includes(q) || version.includes(q) || label.includes(q) || note.includes(q)
    })
  }, [showingSaved, query, savedItemsByFilter])
  const bookmarked = useMemo(
    () => (showingSaved ? new Set(filteredSavedItems.filter((i) => i.kind === 'mark').map((i) => i.verse.id)) : activeVersionBookmarked),
    [showingSaved, filteredSavedItems, activeVersionBookmarked],
  )

  const resultCount = useMemo(
    () => (showingSaved ? filteredSavedItems.length : query.trim() ? results.length : recentSearchCount),
    [showingSaved, filteredSavedItems.length, query, results.length, recentSearchCount],
  )
  const modeToggle = (
    <div className="search-mode-toggle search-primary-mode-toggle">
      <button
        className={`search-mode-btn ${mode === 'search' ? 'active' : ''}`}
        onClick={() => setMode('search')}
      >
        <Search size={14} /> {t('search')}
      </button>
      <button
        className={`search-mode-btn ${mode === 'saved' ? 'active' : ''}`}
        onClick={() => setMode('saved')}
      >
        <Bookmark size={14} /> {t('saved')}
      </button>
    </div>
  )

  return (
    <div className="panel">
      <div className="recent-searches-heading search-list-heading">
        <h4 className="section-title">{showingSaved ? t('saved') : query.trim() ? t('search') : t('recentSearches')}</h4>
        {modeToggle}
        {resultCount > 0 ? (
          <div className="result-count">{t('resultCount', { count: String(resultCount) })}</div>
        ) : <span />}
      </div>
      {showingSaved && (
        <div className="search-mode-toggle saved-filter-toggle">
          <button
            className={`search-mode-btn ${savedFilter === 'all' ? 'active' : ''}`}
            onClick={() => setSavedFilter('all')}
          >
            {t('all')}
          </button>
          <button
            className={`search-mode-btn ${savedFilter === 'marks' ? 'active' : ''}`}
            onClick={() => setSavedFilter('marks')}
          >
            <Bookmark size={13} /> {t('saved')}
          </button>
          <button
            className={`search-mode-btn ${savedFilter === 'notes' ? 'active' : ''}`}
            onClick={() => setSavedFilter('notes')}
          >
            <Highlighter size={13} /> {t('notes')}
          </button>
          <button
            className="search-mode-btn saved-export-btn"
            onClick={() => downloadStudySessionMarkdown(notes ?? [], highlights, all)}
            title="Export notes & marks as Markdown"
            aria-label="Export notes & marks as Markdown"
          >
            <FileDown size={13} />
          </button>
        </div>
      )}
      <div className="verse-list">
          {showingSaved ? (
          filteredSavedItems.length === 0 ? (
            <div className="empty">{query.trim() ? t('noResults') : t('noSavedItems')}</div>
          ) : (
            filteredSavedItems.map((item) => (
              <div
                key={`${item.kind}-${item.id}`}
                className={`verse-card ${selectedId === item.verse.id ? 'active' : ''}`}
                onClick={() => onSelect(item.verse.id, item.verse)}
                onDoubleClick={() => onSelectResult(item.verse.id, `${item.verse.bookName} ${item.verse.chapter}:${item.verse.verse}`, item.versionId, item.versionAbbreviation)}
                onPointerEnter={() => onHoverVerse(item.verse.id)}
                onFocus={() => onHoverVerse(item.verse.id)}
              >
                <div className="verse-ref">
                  <span>{item.verse.bookName} {item.verse.chapter}:{item.verse.verse}</span>
                  {item.kind === 'mark' && item.color && (
                    <span
                      className="highlight-swatch"
                      style={{ backgroundColor: item.color }}
                      aria-label={item.label || item.color}
                      title={item.label || item.color}
                    />
                  )}
                  {item.kind === 'note' && (
                    <span className="verse-meta-pill">Note</span>
                  )}
                  {item.versionAbbreviation ? (
                    <span className="verse-meta-pill">{item.versionAbbreviation}</span>
                  ) : item.versionId ? (
                    <span className="verse-meta-pill">{item.versionId.toUpperCase()}</span>
                  ) : null}
                  <span className="verse-card-actions">
                  {item.kind === 'note' ? (
                    <>
                      <button
                        className="verse-card-action"
                        onClick={(e) => { e.stopPropagation(); onEditNote?.(item.id) }}
                        aria-label="Edit note"
                        title="Edit note"
                      >
                        <PenLine size={14} />
                      </button>
                      <button
                        className="verse-card-action danger"
                        onClick={(e) => { e.stopPropagation(); onDeleteNote?.(item.id) }}
                        aria-label="Delete note"
                        title="Delete note"
                      >
                        <X size={14} />
                      </button>
                    </>
                  ) : (
                    <button
                      className="verse-card-action"
                      onClick={(e) => { e.stopPropagation(); onToggleBookmark(item.verse.id, item.versionId, item.versionAbbreviation) }}
                      aria-label={t('removeBookmark')}
                      title={t('removeBookmark')}
                    >
                      <Bookmark size={14} fill={item.color ?? 'currentColor'} />
                    </button>
                  )}
                  </span>
                </div>
                {item.kind === 'note' && item.noteBody && (
                  <NoteBody body={item.noteBody} onOpenLink={onOpenNoteLink} />
                )}
                <div
                  className="verse-text"
                  dangerouslySetInnerHTML={{
                    __html: redLetterVerseHtml(item.verse.text, item.verse.book, item.verse.chapter, item.verse.verse),
                  }}
                />
              </div>
            ))
          )
        ) : !query.trim() ? (
          <div className="recent-searches">
            {recentSearches.length === 0 ? (
              <div className="empty">{t('noRecentSearches')}</div>
            ) : (
              <div className="recent-search-list">
                {recentSearches.map((recent) => {
                  const verse = findVerse(recent.verseId)
                  if (!verse) return null
                  return (
                    <div
                      key={recent.id}
                      className={`verse-card ${selectedId === verse.id ? 'active' : ''}`}
                      onClick={() => onSelect(recent.verseId, verse)}
                      onDoubleClick={() => onSelectResult(recent.verseId, recent.query, recent.versionId, recent.versionAbbreviation)}
                      onPointerEnter={() => onHoverVerse(verse.id)}
                      onFocus={() => onHoverVerse(verse.id)}
                    >
                      <div className="verse-ref">
                        <span>{verse.bookName} {verse.chapter}:{verse.verse}</span>
                        {recent.versionAbbreviation ? (
                          <span className="verse-meta-pill" style={{ marginLeft: 'auto' }}>{recent.versionAbbreviation}</span>
                        ) : recent.versionId ? (
                          <span className="verse-meta-pill" style={{ marginLeft: 'auto' }}>{recent.versionId.toUpperCase()}</span>
                        ) : null}
                        <button
                          className="secondary"
                          onClick={(e) => { e.stopPropagation(); onToggleBookmark(verse.id, verse.translation, verse.translation.toUpperCase()) }}
                          aria-label={bookmarked.has(verse.id) ? t('unbookmark') : t('bookmark')}
                        >
                          {bookmarked.has(verse.id) ? <Bookmark size={14} fill="currentColor" /> : <Bookmark size={14} />}
                        </button>
                      </div>
                      <div
                        className="verse-text"
                        dangerouslySetInnerHTML={{
                          __html: redLetterVerseHtml(verse.text, verse.book, verse.chapter, verse.verse),
                        }}
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <>
            {(entityCharacters.length > 0 || entityPlaces.length > 0) && (
              <div className="search-entity-strip">
                {entityCharacters.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="search-entity-chip"
                    onClick={() => onOpenEntity?.('character', c.id)}
                  >
                    <Users size={14} />
                    <span>{c.name}</span>
                    <small>{c.era}</small>
                  </button>
                ))}
                {entityPlaces.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="search-entity-chip"
                    onClick={() => onOpenEntity?.('place', p.id)}
                  >
                    <MapPin size={14} />
                    <span>{p.name}</span>
                    <small>{p.region}</small>
                  </button>
                ))}
              </div>
            )}
            {results.length === 0 ? (
          <div className="empty">{t('noResults')}</div>
        ) : (
          results.map(({ verse }) => (
            <div
              key={verse.id}
              className={`verse-card ${selectedId === verse.id ? 'active' : ''}`}
              onClick={() => onSelect(verse.id, verse)}
              onDoubleClick={() => onSelectResult(verse.id, query, readerVersion ? String(readerVersion.id) : verse.translation, readerVersion ? (readerVersion.abbreviation || readerVersion.name) : verse.translation.toUpperCase())}
              onPointerEnter={() => onHoverVerse(verse.id)}
              onFocus={() => onHoverVerse(verse.id)}
            >
              <div className="verse-ref">
                <span>{verse.bookName} {verse.chapter}:{verse.verse}</span>
                {(readerVersion || verse.translation) && (
                  <span className="verse-meta-pill" style={{ marginLeft: 'auto' }}>{verse.translation.toUpperCase()}</span>
                )}
                <button
                  className="secondary"
                  onClick={(e) => { e.stopPropagation(); onToggleBookmark(verse.id, verse.translation, verse.translation.toUpperCase()) }}
                  aria-label={bookmarked.has(verse.id) ? t('unbookmark') : t('bookmark')}
                >
                  {bookmarked.has(verse.id) ? <Bookmark size={14} fill="currentColor" /> : <Bookmark size={14} />}
                </button>
              </div>
              <div className="verse-text">
                <Highlight text={verse.text} query={query} />
              </div>
            </div>
          ))
        )}
          </>
        )}

      </div>
    </div>
  )
}

function LexiconQueryPanel({
  query,
  onQuery,
}: {
  query: string
  onQuery: (q: string) => void
}) {
  const { t } = useI18n()
  const trimmed = query.trim()
  const entry = useMemo(() => (trimmed ? lookupLexicon(trimmed) : null), [trimmed])
  const suggestions = useMemo(() => (trimmed ? searchLexicon(trimmed) : []), [trimmed])

  if (!trimmed) return null
  if (!entry && suggestions.length === 0) return null

  return (
    <section className="detail-card">
      <h4 className="section-title">{t('words')}</h4>
      {entry ? (
        <div className="meaning-box meaning-box-word-study" style={{ marginBottom: '0.5rem' }}>
          <p className="word-study-word">{entry.word}</p>
          {entry.kjvMeaning && <p className="word-study-kjv">{entry.kjvMeaning}</p>}
          <p>{entry.modernMeaning}{entry.historicalContext ? ` . ${entry.historicalContext}` : ''}</p>
        </div>
      ) : (
        <div className="meaning-box">
          <p>{t('lexiconNotFound', { term: trimmed })}</p>
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="lexicon-suggestions">
          {suggestions.map((s) => (
            <button key={s.word} className="suggestion" onClick={() => onQuery(s.word)}>
              {s.word}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

type NetworkKind = 'center' | 'related' | 'theme' | 'originalWord' | 'topic' | 'doctrine' | 'echo' | 'ambient' | 'book' | 'chapter' | 'person' | 'place' | 'event' | 'userWaypoint'

type NetworkNode = {
  id: string
  kind: NetworkKind
  label: string
  detail: string
  x: number
  y: number
  z: number
  size: number
  verse?: Verse
  score?: number
  tier?: 'strong' | 'medium' | 'soft'
  jumpVerseId?: string
  verseIds?: string[]
  parentId?: string
  bookId?: string
  bookName?: string
  chapterNumber?: number
}

type NetworkEdgeKind = 'spoke' | 'bridge' | 'theme'

type NetworkEdge = {
  id: string
  source: string
  target: string
  weight: number
  kind: NetworkEdgeKind
}

function toSvgPoint(node: { x: number; y: number }) {
  return {
    x: (node.x / 100) * 1000,
    y: (node.y / 100) * 640,
  }
}

type Camera = {
  x: number
  y: number
  scale: number
  rotation: number
  rotationX: number
  rotationY: number
  rotationZ: number
}

type Point = {
  x: number
  y: number
}

type ProjectedPoint = Point & {
  scale: number
  blur: number
  opacity: number
  depth: number
}

function normalizeAngle(rotation: number) {
  const wrapped = ((rotation + 180) % 360 + 360) % 360 - 180
  return wrapped
}

function normalizeRotation(rotation: number) {
  return normalizeAngle(rotation)
}

function pointFromEvent(event: { clientX: number; clientY: number }, rect: DOMRect): Point {
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  }
}

function screenPointToLocal(camera: Camera, point: Point): Point {
  const radians = (camera.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const dx = point.x - camera.x
  const dy = point.y - camera.y
  return {
    x: (dx * cos + dy * sin) / camera.scale,
    y: (-dx * sin + dy * cos) / camera.scale,
  }
}

function focusCameraOnLocalPoint(camera: Camera, focusScreen: Point, focusLocal: Point, nextScale: number, nextRotation: number): Camera {
  const radians = (nextRotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const transformedX = focusLocal.x * nextScale * cos - focusLocal.y * nextScale * sin
  const transformedY = focusLocal.x * nextScale * sin + focusLocal.y * nextScale * cos
  return {
    ...camera,
    x: focusScreen.x - transformedX,
    y: focusScreen.y - transformedY,
    scale: nextScale,
    rotation: nextRotation,
    rotationX: camera.rotationX,
    rotationY: camera.rotationY,
    rotationZ: nextRotation,
  }
}

function projectNetworkPoint(
  node: { x: number; y: number; z: number },
  camera: Camera,
  stage: Point,
  focus: { x: number; y: number; z: number },
): ProjectedPoint {
  const centerX = stage.x / 2
  const centerY = stage.y / 2
  const focusX = (focus.x / 100) * stage.x
  const focusY = (focus.y / 100) * stage.y
  const worldX = (node.x / 100) * stage.x - focusX
  const worldY = (node.y / 100) * stage.y - focusY
  const worldZ = node.z - focus.z

  const yaw = (camera.rotationY * Math.PI) / 180
  const pitch = (camera.rotationX * Math.PI) / 180
  const roll = (camera.rotationZ * Math.PI) / 180

  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const cosX = Math.cos(pitch)
  const sinX = Math.sin(pitch)
  const cosZ = Math.cos(roll)
  const sinZ = Math.sin(roll)

  const yawX = worldX * cosY + worldZ * sinY
  const yawZ = -worldX * sinY + worldZ * cosY
  const pitchY = worldY * cosX - yawZ * sinX
  const pitchZ = worldY * sinX + yawZ * cosX
  const rollX = yawX * cosZ - pitchY * sinZ
  const rollY = yawX * sinZ + pitchY * cosZ

  const depth = clamp((pitchZ + 180) / 360, 0, 1)
  const perspectiveScale = 0.9 + depth * 0.24
  const blur = 0
  const opacity = clamp(0.38 + depth * 0.62, 0.38, 1)

  return {
    x: centerX + camera.x + rollX * perspectiveScale * camera.scale,
    y: centerY + camera.y + rollY * perspectiveScale * camera.scale,
    scale: perspectiveScale * camera.scale,
    blur,
    opacity,
    depth: pitchZ,
  }
}

function focusCameraOnNode(node: { x: number; y: number; z: number }, camera: Camera, stage: Point, nextScale: number): Camera {
  return {
    ...camera,
    scale: nextScale,
  }
}

function midpoint(a: Point, b: Point): Point {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  }
}

function distance(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function angleBetween(a: Point, b: Point) {
  return Math.atan2(b.y - a.y, b.x - a.x)
}


function OldNetworkTab({
  selectedVerse,
  fallbackVerse,
  onSelect,
  selectedId,
  bookmarks,
  memories,
  friends,
  theme,
  alwaysShowSidebar = false,
}: {
  selectedVerse?: Verse
  fallbackVerse?: Verse
  onSelect: (id: string) => void
  selectedId: string | null
  bookmarks: BookmarkType[]
  memories: Memory[]
  friends: Friend[]
  theme: 'dark' | 'light'
  alwaysShowSidebar?: boolean
}) {
  const { t } = useI18n()
  const all = getAllVerses()
  const { tagsByVerseId } = useEntityData()
  const bookNumberByCode = useMemo(() => {
    const map = new Map<string, number>()
    const seen = new Set<string>()
    for (const v of all) {
      if (seen.has(v.book)) continue
      seen.add(v.book)
      map.set(v.book, map.size + 1)
    }
    return map
  }, [all])
  // Drill-down state for the book -> chapter -> verse hierarchy. Books are
  // always visible; chapters only appear for the focused book (narrowed to
  // the previous/next chapter once a specific chapter is focused); verses
  // only appear for the focused chapter.
  const [networkSelectedVerse, setNetworkSelectedVerse] = useState<Verse | null>(null)
  const [mapFocusBookId, setMapFocusBookId] = useState<string | null>(null)
  const [mapFocusChapter, setMapFocusChapter] = useState<number | null>(null)
  const [cameraDistance, setCameraDistance] = useState(800)
  const [cameraTarget, setCameraTarget] = useState({ x: 0, y: 0, z: 0 })

  const handleCameraChange = useCallback(
    (camera: { yaw: number; pitch: number; distance: number; target: { x: number; y: number; z: number } }) => {
      setCameraDistance(camera.distance)
      setCameraTarget(camera.target)
    },
    [],
  )

  const [showUserJourney, setShowUserJourney] = useState(false)
  const [showFriendJourney, setShowFriendJourney] = useState(false)
  const [friendMemories, setFriendMemories] = useState<PublicMemory[]>([])
  const [graphAnalysis, setGraphAnalysis] = useState<GraphAnalysisSummary | null>(null)
  const [graphAnalysisLoaded, setGraphAnalysisLoaded] = useState(false)

  useEffect(() => {
    if (friends.length === 0) {
      setFriendMemories([])
      return
    }
    const friendIds = new Set(friends.map((f) => f.userId))
    const uid = getCurrentUserId()
    if (!uid) {
      setFriendMemories([])
      return
    }
    let cancelled = false
    getSharedMemories(uid)
      .then((memories) => {
        if (cancelled) return
        setFriendMemories(memories.filter((m) => friendIds.has(m.ownerUserId)))
      })
      .catch(() => setFriendMemories([]))
    return () => {
      cancelled = true
    }
  }, [friends])

  useEffect(() => {
    let cancelled = false
    fetch('/api/graph/analyze')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`Graph analysis failed: ${res.status}`))))
      .then((summary: GraphAnalysisSummary) => {
        if (!cancelled) {
          setGraphAnalysis(summary)
          setGraphAnalysisLoaded(true)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGraphAnalysis(null)
          setGraphAnalysisLoaded(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const sidebarOpen = Boolean(networkSelectedVerse) || alwaysShowSidebar
  const networkLayoutStyle = {
    '--network-sidebar-width': sidebarOpen ? 'clamp(360px, 34vw, 520px)' : '0px',
    '--network-sidebar-gap': sidebarOpen ? '1.25rem' : '0px',
  } as CSSProperties
  const centerVerse = networkSelectedVerse ?? selectedVerse ?? fallbackVerse ?? all[0]
  useEffect(() => {
    if (centerVerse) {
      setMapFocusBookId(centerVerse.book)
      setMapFocusChapter(centerVerse.chapter)
    }
  }, [centerVerse?.id])
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const cameraRef = useRef<Camera>({ x: 0, y: 0, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, rotationZ: 0 })
  const gestureRef = useRef<{
    mode: 'idle' | 'pan' | 'pinch' | 'orbit'
    pointers: Map<number, Point>
    startCamera: Camera
    startPoint?: Point
    startLocal?: Point
    startDistance?: number
    startAngle?: number
    startMidpoint?: Point
  }>({
    mode: 'idle',
    pointers: new Map(),
    startCamera: { x: 0, y: 0, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, rotationZ: 0 },
  })
  const settleTimerRef = useRef<number | null>(null)
  const pendingZoomRef = useRef<{ scale: number; rotation: number } | null>(null)
  const [isInteracting, setIsInteracting] = useState(false)
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, rotationZ: 0 })
  const [canvasSize, setCanvasSize] = useState<Point>({ x: 1000, y: 640 })
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null)
  const [pathProgress, setPathProgress] = useState(0)
  const [pathPlaying, setPathPlaying] = useState(false)
  const [characterQuery, setCharacterQuery] = useState('')

  const syncCamera = (next: Camera) => {
    cameraRef.current = next
    setCamera(next)
  }

  const settleInteraction = () => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
    }
    settleTimerRef.current = window.setTimeout(() => {
      setIsInteracting(false)
      settleTimerRef.current = null
    }, 140)
  }

  const focusNodeWithZoom = (node: NetworkNode) => {
    const current = cameraRef.current
    const targetScale = node.kind === 'theme' ? 1.95 : node.kind === 'center' ? 1.45 : 2.1
    const nextScale = clampScale(Math.max(current.scale * 1.18, targetScale))
    pendingZoomRef.current = { scale: nextScale, rotation: current.rotation }
    syncCamera({ ...current, scale: nextScale })
    setIsInteracting(true)
    settleInteraction()
  }

  useEffect(() => {
    const container = canvasRef.current
    if (!container) return
    const observer = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect()
      setCanvasSize({ x: rect.width, y: rect.height })
    })
    observer.observe(container)
    const rect = container.getBoundingClientRect()
    setCanvasSize({ x: rect.width, y: rect.height })
    return () => observer.disconnect()
  }, [])

  const relatedMatches = useMemo(
    () => (centerVerse ? getCrossReferenceMatches(centerVerse, all, 12) : []),
    [all, centerVerse],
  )

  const relatedVerses = useMemo(() => relatedMatches.map((match) => match.verse), [relatedMatches])

  const themes = useMemo(
    () => (centerVerse ? deriveNetworkThemes([centerVerse, ...relatedVerses], 6) : []),
    [centerVerse, relatedVerses],
  )

  const knowledgeGraphSeed = useMemo(
    () => (centerVerse ? buildKnowledgeGraphSeed(centerVerse, relatedMatches, themes) : { originalWords: [], topics: [], doctrines: [] }),
    [centerVerse, relatedMatches, themes],
  )

  const renderKnowledgeAnchorGroup = (title: string, anchors: KnowledgeGraphAnchor[]) => (
    <div className="network-context-section">
      <h4>{title}</h4>
      {anchors.length > 0 ? (
        <div className="bubble-list network-context-list">
          {anchors.map((anchor) => {
            const verseId = anchor.verseIds[0] ?? focusedVerse?.id ?? centerVerse?.id
            return (
              <button
                key={anchor.id}
                type="button"
                className="bubble-list-item network-context-item"
                onClick={() => verseId && onSelect(verseId)}
              >
                <span>{anchor.label}</span>
                <small>{anchor.detail} · {anchor.count} verse{anchor.count === 1 ? '' : 's'}</small>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="network-helper-text">No anchors yet for this passage.</div>
      )}
    </div>
  )

  const selectedPersonId = useMemo(
    () => (focusedNodeId?.startsWith('person-') ? focusedNodeId.replace('person-', '') : undefined),
    [focusedNodeId],
  )

  const nodes = useMemo<NetworkNode[]>(
    () => (centerVerse ? buildNetworkNodes(centerVerse, relatedMatches, themes, selectedPersonId, knowledgeGraphSeed) as unknown as NetworkNode[] : []),
    [centerVerse, relatedMatches, themes, selectedPersonId, knowledgeGraphSeed],
  )

  const edges = useMemo<NetworkEdge[]>(
    () => (centerVerse ? buildNetworkEdges(centerVerse, relatedMatches, themes, knowledgeGraphSeed) as unknown as NetworkEdge[] : []),
    [centerVerse, relatedMatches, themes, knowledgeGraphSeed],
  )
  const deferredEdges = useDeferredValue(edges)

  const allCharacters = useMemo(() => getAllCharacters().sort((a, b) => a.name.localeCompare(b.name)), [])
  const filteredCharacters = useMemo(() => {
    const query = characterQuery.trim().toLowerCase()
    if (!query) return allCharacters.slice(0, 80)
    return allCharacters
      .filter((c) => c.name.toLowerCase().includes(query) || c.aliases?.some((a) => a.toLowerCase().includes(query)))
      .slice(0, 80)
  }, [allCharacters, characterQuery])

  const ambientBible = useMemo<{ bookNodes: NetworkNode[]; chapterNodes: NetworkNode[]; chapterByKey: Map<string, NetworkNode>; verseByChapter: Map<string, Verse[]> }>(
    () => buildBibleHierarchyNodes(all) as unknown as { bookNodes: NetworkNode[]; chapterNodes: NetworkNode[]; chapterByKey: Map<string, NetworkNode>; verseByChapter: Map<string, Verse[]> },
    [all],
  )

  const localVerseIds = useMemo(
    () => new Set(nodes.map((node) => node.verse?.id).filter((id): id is string => Boolean(id))),
    [nodes],
  )

  const activeGraphFocus = useMemo(() => {
    if (mapFocusBookId != null) {
      return { bookId: mapFocusBookId, chapter: mapFocusChapter }
    }
    if (cameraDistance > 650) {
      return { bookId: null, chapter: null }
    }

    let nearestBook: NetworkNode | null = null
    let minDist = Infinity
    for (const book of ambientBible.bookNodes) {
      const dist = Math.hypot(book.x - cameraTarget.x, book.y - cameraTarget.y, book.z - cameraTarget.z)
      if (dist < minDist) {
        minDist = dist
        nearestBook = book
      }
    }
    if (!nearestBook) return { bookId: null, chapter: null }

    if (cameraDistance > 300) {
      return { bookId: nearestBook.bookId, chapter: null }
    }

    let nearestChapter: NetworkNode | null = null
    minDist = Infinity
    for (const chapter of ambientBible.chapterNodes) {
      if (chapter.bookId !== nearestBook.bookId) continue
      const dist = Math.hypot(chapter.x - cameraTarget.x, chapter.y - cameraTarget.y, chapter.z - cameraTarget.z)
      if (dist < minDist) {
        minDist = dist
        nearestChapter = chapter
      }
    }
    return { bookId: nearestBook.bookId, chapter: nearestChapter?.chapterNumber ?? null }
  }, [mapFocusBookId, mapFocusChapter, cameraDistance, cameraTarget, ambientBible])

  const hierarchyStep = useMemo(() => {
    if (activeGraphFocus.chapter != null) return 'verse'
    if (activeGraphFocus.bookId != null) return 'chapter'
    return 'book'
  }, [activeGraphFocus])

  const visibleAmbientNodes = useMemo<NetworkNode[]>(
    () => {
      if (hierarchyStep === 'book') {
        return ambientBible.bookNodes
      }
      if (hierarchyStep === 'chapter') {
        const focusBookId = activeGraphFocus.bookId ?? centerVerse?.book ?? null
        if (!focusBookId) return []
        return ambientBible.chapterNodes.filter((node) => node.bookId === focusBookId)
      }
      const focusBookId = activeGraphFocus.bookId ?? centerVerse?.book ?? null
      const focusChapter = activeGraphFocus.chapter ?? centerVerse?.chapter ?? null
      if (!focusBookId || focusChapter == null) return []
      const key = `${focusBookId}-${focusChapter}`
      const chapterNode = ambientBible.chapterByKey.get(key)
      const verses = ambientBible.verseByChapter.get(key)
      if (!chapterNode || !verses?.length) return []
      return verses
        .filter((verse) => !localVerseIds.has(verse.id))
        .map((verse, verseIndex) => {
          const verseOffset = fibonacciSpherePoint(verseIndex, verses.length, 26)
          return {
            id: verse.id,
            kind: 'ambient' as NetworkKind,
            label: `${verse.bookName} ${verse.chapter}:${verse.verse}`,
            detail: verse.text.slice(0, 90),
            x: chapterNode.x + verseOffset.x,
            y: chapterNode.y + verseOffset.y,
            z: chapterNode.z + verseOffset.z,
            size: 30,
            verse,
            parentId: `chapter-${key}`,
            bookId: focusBookId,
            bookName: verse.bookName,
            chapterNumber: verse.chapter,
            jumpVerseId: undefined,
          }
        })
    },
    [ambientBible, centerVerse?.book, centerVerse?.chapter, hierarchyStep, localVerseIds, activeGraphFocus],
  )

  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])

  const selectedCharacter = useMemo(() => {
    if (!focusedNodeId?.startsWith('person-')) return null
    const node = nodeById.get(focusedNodeId)
    if (!node) return null
    const charId = node.id.replace('person-', '')
    return getCharacter(charId)
  }, [focusedNodeId, nodeById])

  const personPath = useMemo(() => {
    if (!selectedCharacter) return [] as NetworkNode[]
    const stops = getCharacterPath(selectedCharacter)
    const personNode = nodeById.get(focusedNodeId ?? '') ?? { x: 50, y: 50, z: 0 }
    const total = stops.length
    return stops.map((stop, i) => {
      const angle = (i / Math.max(total, 1)) * Math.PI * 2
      const radius = 20 + i * 10
      const x = clamp(personNode.x + Math.cos(angle) * radius, 4, 96)
      const y = clamp(personNode.y + Math.sin(angle) * radius, 4, 96)
      const z = personNode.z + 18 + i * 5
      const firstPassage = stop.event.passages[0]
      return {
        id: `event-${selectedCharacter.id}-${i}`,
        kind: 'event' as NetworkKind,
        label: stop.event.label,
        detail: stop.place?.name ?? stop.event.approxDate ?? 'Event',
        x,
        y,
        z,
        size: 30,
        parentId: focusedNodeId,
        bookId: firstPassage?.book,
        chapterNumber: firstPassage?.startChapter,
      } as NetworkNode
    })
  }, [selectedCharacter, focusedNodeId, nodeById])

  const personPaths = useMemo(() => {
    if (!personPath.length) return []
    const color = scenePalette(theme).nodeColors.person
    const points = personPath.map((n) => ({ x: n.x, y: n.y, z: n.z }))
    return [{ id: focusedNodeId ?? 'person-path', points, color }]
  }, [personPath, focusedNodeId, theme])

  const currentPathStopIndex = useMemo(() => {
    if (!personPath.length) return -1
    return Math.min(personPath.length - 1, Math.floor(pathProgress * personPath.length))
  }, [personPath.length, pathProgress])

  const currentPathStop = useMemo(
    () => (currentPathStopIndex >= 0 ? personPath[currentPathStopIndex] : null),
    [currentPathStopIndex, personPath],
  )

  const userJourneyNodes = useMemo<NetworkNode[]>(() => {
    if (!showUserJourney) return []
    const sorted = [...memories]
      .filter((m) => m.verseId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    if (sorted.length < 2) return []
    return sorted
      .map((memory, i) => {
        const verse = findVerse(memory.verseId)
        if (!verse) return null
        const chapterKey = `${verse.book}-${verse.chapter}`
        const chapterNode = ambientBible.chapterByKey.get(chapterKey)
        const verses = ambientBible.verseByChapter.get(chapterKey)
        if (!chapterNode || !verses) return null
        const verseIndex = verses.findIndex((v) => v.id === verse.id)
        const offset = fibonacciSpherePoint(verseIndex, verses.length, 26)
        return {
          id: `user-waypoint-${memory.id}`,
          kind: 'userWaypoint' as NetworkKind,
          label: `${verse.bookName} ${verse.chapter}:${verse.verse}`,
          detail: `${memory.type}${memory.mood ? ` · ${memory.mood}` : ''} · ${new Date(memory.createdAt).toLocaleDateString()}`,
          x: chapterNode.x + offset.x,
          y: chapterNode.y + offset.y,
          z: chapterNode.z + offset.z,
          size: 28,
          verse,
          parentId: `chapter-${chapterKey}`,
          bookId: verse.book,
          bookName: verse.bookName,
          chapterNumber: verse.chapter,
        } as NetworkNode
      })
      .filter((n): n is NetworkNode => Boolean(n))
  }, [memories, showUserJourney, ambientBible])

  const userJourneyPaths = useMemo(() => {
    if (!showUserJourney || userJourneyNodes.length < 2) return []
    const color = scenePalette(theme).nodeColors.verse
    const points = userJourneyNodes.map((n) => ({ x: n.x, y: n.y, z: n.z }))
    return [{ id: 'user-journey', points, color }]
  }, [userJourneyNodes, showUserJourney, theme])

  const friendByUserId = useMemo(() => new Map(friends.map((f) => [f.userId, f])), [friends])

  const friendWaypointNodes = useMemo<NetworkNode[]>(() => {
    if (!showFriendJourney) return []
    return friendMemories
      .filter((m) => m.verseId)
      .map((m) => {
        const verse = findVerse(m.verseId)
        if (!verse) return null
        const chapterKey = `${verse.book}-${verse.chapter}`
        const chapterNode = ambientBible.chapterByKey.get(chapterKey)
        const verses = ambientBible.verseByChapter.get(chapterKey)
        if (!chapterNode || !verses) return null
        const verseIndex = verses.findIndex((v) => v.id === verse.id)
        const offset = fibonacciSpherePoint(verseIndex, verses.length, 34)
        const friend = friendByUserId.get(m.ownerUserId)
        return {
          id: `friend-waypoint-${m.id}`,
          kind: 'friendWaypoint' as NetworkKind,
          label: `${verse.bookName} ${verse.chapter}:${verse.verse}`,
          detail: `${friend?.displayName ?? 'Friend'} · ${m.type}${m.mood ? ` · ${m.mood}` : ''}`,
          x: chapterNode.x + offset.x,
          y: chapterNode.y + offset.y,
          z: chapterNode.z + offset.z,
          size: 28,
          verse,
          parentId: `chapter-${chapterKey}`,
          bookId: verse.book,
          bookName: verse.bookName,
          chapterNumber: verse.chapter,
        } as NetworkNode
      })
      .filter((n): n is NetworkNode => Boolean(n))
  }, [friendMemories, showFriendJourney, ambientBible, friendByUserId])

  const friendJourneyPaths = useMemo(() => {
    if (!showFriendJourney || friendWaypointNodes.length < 2) return []
    const color = scenePalette(theme).nodeColors.friendWaypoint
    const points = friendWaypointNodes.map((n) => ({ x: n.x, y: n.y, z: n.z }))
    return [{ id: 'friend-journey', points, color }]
  }, [friendWaypointNodes, showFriendJourney, theme])

  const scenePaths = useMemo(
    () => [...personPaths, ...userJourneyPaths, ...friendJourneyPaths].map((path) => ({ ...path, progress: pathProgress })),
    [personPaths, userJourneyPaths, friendJourneyPaths, pathProgress],
  )

  useEffect(() => {
    if (!pathPlaying) return
    const interval = window.setInterval(() => {
      setPathProgress((p) => (p >= 1 ? 0 : Math.min(1, p + 0.008)))
    }, 80)
    return () => window.clearInterval(interval)
  }, [pathPlaying])

  useEffect(() => {
    setPathProgress(0)
    setPathPlaying(false)
  }, [focusedNodeId, showUserJourney])

  const sceneNodes = useMemo(() => [...visibleAmbientNodes, ...nodes, ...personPath, ...userJourneyNodes, ...friendWaypointNodes], [visibleAmbientNodes, nodes, personPath, userJourneyNodes, friendWaypointNodes])
  const deferredSceneNodes = useDeferredValue(sceneNodes)
  const sceneNodeById = useMemo(() => new Map(deferredSceneNodes.map((node) => [node.id, node])), [deferredSceneNodes])

  const centerNode = useMemo(() => nodes.find((node) => node.kind === 'center'), [nodes])
  const selectedNode = useMemo(
    () => (selectedId ? nodes.find((node) => node.verse?.id === selectedId) : undefined),
    [nodes, selectedId],
  )
  const activeGraphFocusNode = useMemo(
    () => (focusedNodeId ? sceneNodeById.get(focusedNodeId) : undefined),
    [focusedNodeId, sceneNodeById],
  )
  const graphFocus = useMemo(() => {
    const node = activeGraphFocusNode ?? selectedNode
    if (node) {
      return { x: node.x, y: node.y, z: node.z }
    }

    if (!nodes.length) {
      return { x: 50, y: 50, z: 0 }
    }

    const totals = nodes.reduce(
      (acc, node) => ({
        x: acc.x + node.x,
        y: acc.y + node.y,
        z: acc.z + node.z,
      }),
      { x: 0, y: 0, z: 0 },
    )

    return {
      x: totals.x / nodes.length,
      y: totals.y / nodes.length,
      z: totals.z / nodes.length,
    }
  }, [activeGraphFocusNode, nodes, selectedNode])
  const selectedSceneNodeId = useMemo(
    () => activeGraphFocusNode?.id ?? selectedNode?.id ?? centerNode?.id ?? null,
    [activeGraphFocusNode, centerNode, selectedNode],
  )

  const focusedNode = useMemo(
    () => (hoveredNodeId ? sceneNodeById.get(hoveredNodeId) : focusedNodeId ? sceneNodeById.get(focusedNodeId) : selectedNode ?? centerNode),
    [centerNode, focusedNodeId, hoveredNodeId, sceneNodeById, selectedNode]
  )
  const focusedVerse = focusedNode?.verse ?? centerVerse
  const focusedVerseTags = useMemo(() => {
    if (!focusedVerse) return null
    const bookNumber = bookNumberByCode.get(focusedVerse.book)
    if (!bookNumber) return null
    const key = `${String(bookNumber).padStart(2, '0')}${String(focusedVerse.chapter).padStart(3, '0')}${String(focusedVerse.verse).padStart(3, '0')}`
    return tagsByVerseId[key] ?? null
  }, [focusedVerse, bookNumberByCode, tagsByVerseId])
  const focusedMatch = focusedVerse ? relatedMatches.find((match) => match.verse.id === focusedVerse.id) : undefined
  const focusedTheme = focusedNode?.kind === 'theme' ? themes.find((theme) => theme.label === focusedNode.label) : undefined
  const focusedKnowledgeAnchor = useMemo(
    () =>
      focusedNode && (focusedNode.kind === 'originalWord' || focusedNode.kind === 'topic' || focusedNode.kind === 'doctrine')
        ? [...knowledgeGraphSeed.originalWords, ...knowledgeGraphSeed.topics, ...knowledgeGraphSeed.doctrines].find((anchor) => anchor.id === focusedNode.id)
        : undefined,
    [focusedNode, knowledgeGraphSeed],
  )
  const themeMatches = focusedTheme ? relatedMatches.filter((match) => match.sharedTerms.includes(focusedTheme.label)) : []
  const strongestMatch = relatedMatches[0]

  const focusedCharacters = useMemo(
    () => (focusedVerse ? getCharactersForVerse(focusedVerse, 4) : []),
    [focusedVerse],
  )
  const focusedPlaces = useMemo(
    () => (focusedVerse ? getPlacesForVerse(focusedVerse, 4) : []),
    [focusedVerse],
  )
  const focusedCharacterTimeline = useMemo(() => {
    const character = focusedCharacters[0]
    return character ? getCharacterPath(character).slice(0, 4) : []
  }, [focusedCharacters])

  useEffect(() => {
    syncCamera({ ...cameraRef.current, x: 0, y: 0 })
    pendingZoomRef.current = null
  }, [graphFocus.x, graphFocus.y, graphFocus.z, centerVerse?.id])

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture.pointers.has(event.pointerId)) return
      const container = canvasRef.current
      if (!container) return
      const rect = container.getBoundingClientRect()
      const point = pointFromEvent(event, rect)
      gesture.pointers.set(event.pointerId, point)

      if (gesture.mode === 'pan' && gesture.startPoint) {
        const activePoint = gesture.pointers.get(event.pointerId) ?? point
        const deltaX = activePoint.x - gesture.startPoint.x
        const deltaY = activePoint.y - gesture.startPoint.y
        syncCamera({ ...gesture.startCamera, x: gesture.startCamera.x + deltaX, y: gesture.startCamera.y + deltaY })
        setIsInteracting(true)
        settleInteraction()
        return
      }

      if (gesture.mode === 'orbit' && gesture.startPoint) {
        const activePoint = gesture.pointers.get(event.pointerId) ?? point
        const deltaX = activePoint.x - gesture.startPoint.x
        const deltaY = activePoint.y - gesture.startPoint.y
        syncCamera({
          ...gesture.startCamera,
          rotationY: normalizeAngle(gesture.startCamera.rotationY + deltaX * 0.22),
          rotationX: clamp(gesture.startCamera.rotationX - deltaY * 0.18, -58, 58),
          rotationZ: gesture.startCamera.rotationZ + deltaX * 0.05,
        })
        setIsInteracting(true)
        settleInteraction()
        return
      }

      if (gesture.mode === 'pinch' && gesture.startLocal) {
        const points = Array.from(gesture.pointers.values())
        if (points.length < 2 || !gesture.startDistance || gesture.startAngle === undefined || !gesture.startMidpoint) return
        const currentMidpoint = midpoint(points[0], points[1])
        const currentDistance = distance(points[0], points[1])
        const currentAngle = angleBetween(points[0], points[1])
        const nextScale = clampScale(gesture.startCamera.scale * (currentDistance / gesture.startDistance))
        const twist = ((currentAngle - gesture.startAngle) * 180) / Math.PI
        const midpointDeltaX = currentMidpoint.x - gesture.startMidpoint.x
        const midpointDeltaY = currentMidpoint.y - gesture.startMidpoint.y
        syncCamera({
          ...focusCameraOnLocalPoint(gesture.startCamera, currentMidpoint, gesture.startLocal, nextScale, normalizeRotation(gesture.startCamera.rotation + twist)),
          rotationX: clamp(gesture.startCamera.rotationX - midpointDeltaY * 0.08, -58, 58),
          rotationY: normalizeAngle(gesture.startCamera.rotationY + midpointDeltaX * 0.08),
          rotationZ: normalizeRotation(gesture.startCamera.rotationZ + twist),
        })
        setIsInteracting(true)
        settleInteraction()
      }
    }

    const handlePointerUp = (event: PointerEvent) => {
      const gesture = gestureRef.current
      gesture.pointers.delete(event.pointerId)
      if (gesture.pointers.size >= 2) {
        const points = Array.from(gesture.pointers.values())
        const container = canvasRef.current
        if (!container) return
        const rect = container.getBoundingClientRect()
        const currentMidpoint = midpoint(points[0], points[1])
        gesture.mode = 'pinch'
        gesture.startCamera = cameraRef.current
        gesture.startMidpoint = currentMidpoint
        gesture.startDistance = distance(points[0], points[1])
        gesture.startAngle = angleBetween(points[0], points[1])
        gesture.startLocal = screenPointToLocal(cameraRef.current, currentMidpoint)
        setIsInteracting(true)
        settleInteraction()
        return
      }

      if (gesture.pointers.size === 1) {
        const remaining = Array.from(gesture.pointers.values())[0]
        gesture.mode = 'pan'
        gesture.startCamera = cameraRef.current
        gesture.startPoint = remaining
        gesture.startLocal = undefined
        gesture.startDistance = undefined
        gesture.startAngle = undefined
        gesture.startMidpoint = undefined
        setIsInteracting(true)
        settleInteraction()
        return
      }

      gesture.mode = 'idle'
      gesture.startPoint = undefined
      gesture.startLocal = undefined
      gesture.startDistance = undefined
      gesture.startAngle = undefined
      gesture.startMidpoint = undefined
      setIsInteracting(false)
      settleInteraction()
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }
  }, [])

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault()
    const container = canvasRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const screenPoint = pointFromEvent(event, rect)
    const current = cameraRef.current
    const wheelDelta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * rect.height : event.deltaY
    const nextScale = clampScale(current.scale * Math.exp(-wheelDelta * 0.0012))
    const localPoint = screenPointToLocal(current, screenPoint)
    syncCamera(focusCameraOnLocalPoint(current, screenPoint, localPoint, nextScale, current.rotation))
    setIsInteracting(true)
    settleInteraction()
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType !== 'touch') return
    if ((event.target as HTMLElement | null)?.closest('button')) return
    const container = canvasRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const point = pointFromEvent(event, rect)
    const gesture = gestureRef.current
    gesture.pointers.set(event.pointerId, point)
    ;(event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId)

    if (gesture.pointers.size >= 2) {
      const points = Array.from(gesture.pointers.values())
      gesture.mode = 'pinch'
      gesture.startCamera = cameraRef.current
      gesture.startMidpoint = midpoint(points[0], points[1])
      gesture.startDistance = distance(points[0], points[1])
      gesture.startAngle = angleBetween(points[0], points[1])
      gesture.startLocal = screenPointToLocal(cameraRef.current, gesture.startMidpoint)
    } else {
      gesture.mode = event.altKey || event.button === 1 ? 'orbit' : 'pan'
      gesture.startCamera = cameraRef.current
      gesture.startPoint = point
      gesture.startLocal = undefined
      gesture.startDistance = undefined
      gesture.startAngle = undefined
      gesture.startMidpoint = undefined
    }

    setIsInteracting(true)
    settleInteraction()
  }

  const handleNodeSelect = (node: NetworkNode) => {
    setFocusedNodeId(node.id)
    focusNodeWithZoom(node)
    if (node.kind === 'theme' || node.kind === 'originalWord' || node.kind === 'topic' || node.kind === 'doctrine') {
      onSelect(node.jumpVerseId ?? centerVerse?.id ?? selectedId ?? '')
      return
    }
    if (node.verse) {
      onSelect(node.verse.id)
    }
  }

  const handleSceneSelect = useCallback(
    (id: string | null) => {
      if (id === null) {
        setFocusedNodeId(null)
        return
      }
      const node = sceneNodeById.get(id)
      if (!node) return
      setFocusedNodeId(id)
      if (node.kind === 'book') {
        setMapFocusBookId(node.bookId ?? null)
        setMapFocusChapter(null)
        return
      }
      if (node.kind === 'chapter') {
        setMapFocusBookId(node.bookId ?? null)
        setMapFocusChapter(node.chapterNumber ?? null)
        return
      }
      if (node.kind === 'theme' || node.kind === 'originalWord' || node.kind === 'topic' || node.kind === 'doctrine') {
        const jump = node.jumpVerseId ? findVerse(node.jumpVerseId) : undefined
        const verse = jump ?? centerVerse
        if (verse) {
          setNetworkSelectedVerse(verse)
          onSelect(verse.id)
        }
        return
      }
      if (node.verse) {
        setNetworkSelectedVerse(node.verse)
        onSelect(node.verse.id)
      }
    },
    [centerVerse, findVerse, onSelect, sceneNodeById, setFocusedNodeId, setMapFocusBookId, setMapFocusChapter, setNetworkSelectedVerse],
  )

  const viewportTransform = `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale})`

  if (!centerVerse) {
    return <div className="panel empty">{t('networkEmpty') || 'Loading the biblical network… select a verse once data loads.'}</div>
  }

  return (
    <div className="panel bubble-layout network-panel">
      <div className="bubble-header network-header">
        <div>
          <h2>{t('networkTitle')}</h2>
          <p>{t('networkHint')}</p>
          <div className="network-helper-text">{t('networkHoverHint')}</div>
        </div>

        <div className="network-header-center">
          <div className="network-summary-row">
            <span className="network-stat-chip">{relatedMatches.length} {t('networkConnections')}</span>
            <span className="network-stat-chip">{themes.length} {t('networkThemes')}</span>
            <span className="network-stat-chip">{strongestMatch ? `${t('networkStrength')} ${Math.round(strongestMatch.score)}` : t('networkStrength')}</span>
          </div>

          <div className="network-breadcrumb">
            <button className="secondary network-breadcrumb-crumb" onClick={() => { setMapFocusBookId(null); setMapFocusChapter(null) }}>
              {t('networkAllBooks')}
            </button>
            {mapFocusBookId && (
              <>
                <span className="network-breadcrumb-sep">/</span>
                <button className="secondary network-breadcrumb-crumb" onClick={() => setMapFocusChapter(null)}>
                  {ambientBible.bookNodes.find((node) => node.bookId === mapFocusBookId)?.bookName ?? mapFocusBookId}
                </button>
              </>
            )}
            {mapFocusBookId && mapFocusChapter != null && (
              <>
                <span className="network-breadcrumb-sep">/</span>
                <span className="network-breadcrumb-crumb active">{t('chapter')} {mapFocusChapter}</span>
              </>
            )}
          </div>
        </div>

        <div className="bubble-legend network-legend">
          {[
            ['center', 'Center'],
            ['verse', 'Verse'],
            ['person', 'Person'],
            ['place', 'Place'],
            ['theme', 'Theme'],
            ['originalWord', 'Word'],
            ['topic', 'Topic'],
            ['doctrine', 'Doctrine'],
            ['userWaypoint', 'Journey'],
          ].map(([kind, label]) => {
            const [r, g, b] = scenePalette(theme).nodeColors[kind] ?? [128, 128, 128]
            return (
              <span key={kind}>
                <span className="legend-dot" style={{ background: `rgb(${r}, ${g}, ${b})` }} /> {label}
              </span>
            )
          })}
        </div>
      </div>

      <div className="network-grid" style={networkLayoutStyle}>
        <section className="bubble-canvas-card network-stage-card">
          <Suspense
            fallback={
              <div style={{ width: '100%', height: '100%', minHeight: 460, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text)' }}>
                Loading graph…
              </div>
            }
          >
            <NetworkThreeScene
              nodes={deferredSceneNodes}
              edges={deferredEdges}
              focus={graphFocus}
              selectedId={selectedSceneNodeId}
              onSelect={handleSceneSelect}
              onHoverNode={setHoveredNodeId}
              onCameraChange={handleCameraChange}
              paths={scenePaths}
              theme={theme}
            />
          </Suspense>
        </section>

        <aside className={`network-sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div className="bubble-card network-focus-card">
            <div className="network-focus-topline">
              <span className="network-focus-badge">{focusedNode?.kind === 'theme' ? t('networkThemeFocus') : focusedKnowledgeAnchor ? 'Knowledge graph' : hoveredNodeId ? t('networkPreview') : t('networkVerseFocus')}</span>
              {focusedMatch && focusedNode?.kind !== 'theme' && !focusedKnowledgeAnchor && (
                <span className="network-focus-strength">{t('networkStrength')} {Math.round(focusedMatch.score)}</span>
              )}
            </div>

            {focusedKnowledgeAnchor ? (
              <>
                <div className="verse-ref">{focusedKnowledgeAnchor.label}</div>
                <div className="verse-text">{focusedKnowledgeAnchor.detail}</div>
                <div className="network-focus-metrics">
                  <div>
                    <span>Kind</span>
                    <strong>{focusedKnowledgeAnchor.kind}</strong>
                  </div>
                  <div>
                    <span>{t('networkConnections')}</span>
                    <strong>{focusedKnowledgeAnchor.count}</strong>
                  </div>
                  <div>
                    <span>Verses</span>
                    <strong>{focusedKnowledgeAnchor.verseIds.length}</strong>
                  </div>
                </div>
                <div className="network-theme-verse-list">
                  {focusedKnowledgeAnchor.verseIds.slice(0, 4).map((verseId) => {
                    const verse = findVerse(verseId)
                    return verse ? (
                      <button key={verse.id} className="network-theme-link" onClick={() => onSelect(verse.id)}>
                        <span>{verse.bookName} {verse.chapter}:{verse.verse}</span>
                        <small>{verse.text.slice(0, 90)}</small>
                      </button>
                    ) : null
                  })}
                </div>
              </>
            ) : focusedNode?.kind === 'theme' && focusedTheme ? (
              <>
                <div className="verse-ref">{focusedTheme.label}</div>
                <div className="verse-text">{focusedTheme.count} verses share this theme within the current network.</div>
                <div className="network-theme-verse-list">
                  {themeMatches.slice(0, 4).map((match) => (
                    <button key={match.verse.id} className="network-theme-link" onClick={() => onSelect(match.verse.id)}>
                      <span>{match.verse.bookName} {match.verse.chapter}:{match.verse.verse}</span>
                      <small>{match.sharedTerms.slice(0, 3).join(' • ')}</small>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="verse-ref">
                  {focusedVerse?.bookName} {focusedVerse?.chapter}:{focusedVerse?.verse}
                </div>
                <div className="verse-text">{focusedVerse?.text}</div>

                <div className="network-focus-metrics">
                  <div>
                    <span>{t('networkConnections')}</span>
                    <strong>{relatedMatches.length}</strong>
                  </div>
                  <div>
                    <span>{t('networkStrength')}</span>
                    <strong>{focusedMatch ? Math.round(focusedMatch.score) : 0}</strong>
                  </div>
                  <div>
                    <span>{t('networkThemes')}</span>
                    <strong>{themes.length}</strong>
                  </div>
                </div>

                <div className="network-term-row">
                  {(focusedMatch?.sharedTerms ?? relatedMatches[0]?.sharedTerms ?? []).slice(0, 5).map((term) => (
                    <span key={term} className="network-term-chip">{term}</span>
                  ))}
                </div>
              </>
            )}

            <div className="bubble-card network-knowledge-card" style={{ marginTop: '0.75rem' }}>
              <div className="lexicon-card-heading" style={{ marginBottom: '0.4rem' }}>
                <h3 style={{ margin: 0 }}>Knowledge Graph</h3>
                <span className="verse-meta-pill">Phase 5 seed</span>
              </div>
              <div className="network-helper-text" style={{ marginBottom: '0.75rem' }}>
                Original words, topics, and doctrines anchored to this passage.
              </div>
              {renderKnowledgeAnchorGroup('Original Words', knowledgeGraphSeed.originalWords)}
              {renderKnowledgeAnchorGroup('Topics', knowledgeGraphSeed.topics)}
              {renderKnowledgeAnchorGroup('Doctrines', knowledgeGraphSeed.doctrines)}
            </div>

            <div className="map-location-context" style={{ marginTop: '0.75rem' }}>{t('networkTapHint')}</div>
          </div>

          <div className="bubble-card wayfinder-card">
            <h3>Wayfinder</h3>
            <div className="network-helper-text">Pick a biblical figure to see their path through Scripture.</div>
            <input
              type="text"
              value={characterQuery}
              onChange={(e) => setCharacterQuery(e.target.value)}
              placeholder="Search people…"
              className="network-character-search"
              style={{ width: '100%', margin: '0.65rem 0' }}
            />
            <div className="bubble-list network-character-list" style={{ maxHeight: 160, overflowY: 'auto' }}>
              {filteredCharacters.map((character) => (
                <button
                  key={character.id}
                  className="bubble-list-item network-context-item"
                  onClick={() => {
                    setFocusedNodeId(`person-${character.id}`)
                    setMapFocusBookId(null)
                    setMapFocusChapter(null)
                    setCharacterQuery('')
                  }}
                >
                  <span>{character.name}</span>
                  <small>{character.era}{character.approxDateRange ? ` · ${character.approxDateRange}` : ''}</small>
                </button>
              ))}
            </div>

            {selectedCharacter && (
              <div className="network-context-section" style={{ marginTop: '0.75rem' }}>
                <h4>{selectedCharacter.name}</h4>
                {personPath.length > 0 && (
                  <div className="wayfinder-path-controls">
                    <div className="network-path-buttons" style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
                      <button type="button" className="secondary" onClick={() => setPathPlaying((p) => !p)} title={pathPlaying ? t('pausePath') : t('playPath')}>
                        {pathPlaying ? <Pause size={16} /> : <Play size={16} />}
                      </button>
                      <button type="button" className="secondary" onClick={() => { setPathPlaying(false); setPathProgress((p) => Math.min(1, p + 0.05)) }} title="Step forward">
                        <ChevronRight size={16} /> Step
                      </button>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={pathProgress}
                      onChange={(e) => { setPathProgress(Number(e.target.value)); setPathPlaying(false) }}
                      style={{ width: '100%' }}
                    />
                    {currentPathStop && (
                      <div className="network-timeline-stop" style={{ marginTop: '0.5rem' }}>
                        <strong>{currentPathStop.label}</strong>
                        <small>{currentPathStop.detail}</small>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="network-context-section" style={{ marginTop: '0.75rem' }}>
              <h4>My Journey</h4>
              <button type="button" className={showUserJourney ? 'primary' : 'secondary'} onClick={() => setShowUserJourney((s) => !s)}>
                {showUserJourney ? 'Hide my journey' : 'Show my journey'}
              </button>
              {showUserJourney && userJourneyNodes.length > 0 && (
                <div className="bubble-list network-character-list" style={{ maxHeight: 160, overflowY: 'auto', marginTop: '0.5rem' }}>
                  {userJourneyNodes.map((node) => (
                    <button
                      key={node.id}
                      className="bubble-list-item network-context-item"
                      onClick={() => node.verse && onSelect(node.verse.id)}
                    >
                      <span>{node.label}</span>
                      <small>{node.detail}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="network-context-section" style={{ marginTop: '0.75rem' }}>
              <h4>Friend Journeys</h4>
              <button type="button" className={showFriendJourney ? 'primary' : 'secondary'} onClick={() => setShowFriendJourney((s) => !s)}>
                {showFriendJourney ? 'Hide friend journeys' : 'Show friend journeys'}
              </button>
              {showFriendJourney && friendWaypointNodes.length > 0 && (
                <div className="bubble-list network-character-list" style={{ maxHeight: 160, overflowY: 'auto', marginTop: '0.5rem' }}>
                  {friendWaypointNodes.map((node) => (
                    <button
                      key={node.id}
                      className="bubble-list-item network-context-item"
                      onClick={() => node.verse && onSelect(node.verse.id)}
                    >
                      <span>{node.label}</span>
                      <small>{node.detail}</small>
                    </button>
                  ))}
                </div>
              )}
              {showFriendJourney && friendMemories.length === 0 && friends.length === 0 && (
                <p style={{ margin: '0.5rem 0 0', fontSize: '0.85rem', opacity: 0.75 }}>Add friends to see their shared memories here.</p>
              )}
            </div>
          </div>

          <div className="bubble-card" style={{ marginTop: '1rem' }}>
            <div className="lexicon-card-heading" style={{ marginBottom: '0.35rem' }}>
              <h3 style={{ margin: 0 }}>Graph analysis</h3>
              <span className="verse-meta-pill">Phase 5.4</span>
            </div>
            {graphAnalysisLoaded ? graphAnalysis ? (
              <>
                <div className="network-focus-metrics" style={{ marginBottom: '0.75rem' }}>
                  <div><span>Verses</span><strong>{graphAnalysis.verseCount}</strong></div>
                  <div><span>Books</span><strong>{graphAnalysis.bookCount}</strong></div>
                  <div><span>Unique terms</span><strong>{graphAnalysis.uniqueTermCount}</strong></div>
                </div>
                <div className="network-focus-metrics" style={{ marginBottom: '0.75rem' }}>
                  <div><span>Avg terms</span><strong>{graphAnalysis.averageUniqueTermsPerVerse}</strong></div>
                  <div><span>Top verse</span><strong>{graphAnalysis.topVerses[0]?.reference ?? '—'}</strong></div>
                  <div><span>Computed</span><strong>{new Date(graphAnalysis.computedAt).toLocaleTimeString()}</strong></div>
                </div>
                <div className="network-term-row" style={{ marginBottom: '0.5rem' }}>
                  {graphAnalysis.topTerms.slice(0, 6).map((term) => (
                    <span key={term.label} className="network-term-chip">{term.label} · {term.count}</span>
                  ))}
                </div>
                <div className="network-term-row" style={{ marginBottom: '0.75rem' }}>
                  {graphAnalysis.topBooks.slice(0, 5).map((book) => (
                    <span key={book.label} className="network-term-chip">{book.label} · {book.count}</span>
                  ))}
                </div>
                <div className="bubble-list" style={{ maxHeight: 140, overflowY: 'auto' }}>
                  {graphAnalysis.topVerses.slice(0, 5).map((verse) => (
                    <button key={verse.verseId} type="button" className="bubble-list-item network-context-item" onClick={() => onSelect(verse.verseId)}>
                      <span>{verse.reference}</span>
                      <small>Graph score {verse.score.toFixed(2)}</small>
                    </button>
                  ))}
                </div>
              </>
            ) : <div className="network-helper-text">No analysis available yet.</div> : <div className="network-helper-text">Loading server-side graph analysis…</div>}
          </div>

          {(focusedCharacters.length > 0 || focusedPlaces.length > 0 || focusedCharacterTimeline.length > 0) && (
            <div className="bubble-card network-context-card">
              <h3>{t('networkContext')}</h3>

              {focusedCharacters.length > 0 && (
                <div className="network-context-section">
                  <h4>{t('characters')}</h4>
                  <div className="bubble-list network-context-list">
                    {focusedCharacters.map((character) => (
                      <div key={character.id} className="bubble-list-item network-context-item">
                        <span>{character.name}</span>
                        <small>{character.era}{character.approxDateRange ? ` · ${character.approxDateRange}` : ''}</small>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {focusedCharacterTimeline.length > 0 && (
                <div className="network-context-section">
                  <h4>{t('characterTimeline')}</h4>
                  <div className="network-timeline">
                    {focusedCharacterTimeline.map((stop, index) => (
                      <div key={index} className="network-timeline-stop">
                        <div className="network-timeline-marker" />
                        <div className="network-timeline-body">
                          <strong>{stop.event.label}</strong>
                          <small>
                            {stop.event.approxDate ? stop.event.approxDate : ''}
                            {stop.place ? ` · ${stop.place.name}` : ''}
                            {stop.event.passages.length > 0 ? ` · ${formatPassage(stop.event.passages[0])}` : ''}
                          </small>
                          {stop.event.dateViews && stop.event.dateViews.length > 0 && (
                            <div className="network-date-views">
                              {stop.event.dateViews.map((view, viewIndex) => (
                                <span key={viewIndex} className="network-date-view" title={view.notes}>
                                  {view.label}: {view.approxDate}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {focusedPlaces.length > 0 && (
                <div className="network-context-section">
                  <h4>{t('places')}</h4>
                  <div className="bubble-list network-context-list">
                    {focusedPlaces.map((place) => (
                      <div key={place.id} className="bubble-list-item network-context-item">
                        <span>{place.name}</span>
                        <small>{place.region}</small>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {focusedVerseTags && Object.keys(focusedVerseTags).length > 0 && (
            <div className="bubble-card network-entities-card">
              <h3>Named entities</h3>
              <div className="network-entity-list">
                {Object.entries(focusedVerseTags).map(([tag, count]) => (
                  <span key={tag} className={`network-entity-chip entity-${tag}`} title={`${count} word${count === 1 ? '' : 's'}`}>
                    {tag.toUpperCase()} <small>{count}</small>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="bubble-card">
            <div className="lexicon-card-heading" style={{ marginBottom: '0.65rem' }}>
              <h3>{t('networkRelated')}</h3>
              {relatedMatches.some((match) => match.source === 'curated') && <span className="verse-meta-pill">Curated OpenBible</span>}
            </div>
            <div className="bubble-list network-related-list">
              {relatedMatches.map((match) => {
                const verse = match.verse
                const active = selectedId === verse.id || hoveredNodeId === verse.id
                return (
                  <button key={verse.id} className={`bubble-list-item network-related-item ${active ? 'active' : ''}`} onClick={() => onSelect(verse.id)} onMouseEnter={() => setHoveredNodeId(verse.id)} onFocus={() => setHoveredNodeId(verse.id)}>
                    <span>
                      {verse.bookName} {verse.chapter}:{verse.verse}
                      <em className="network-score-inline">{t('networkStrength')} {Math.round(match.score)}</em>
                      {match.source === 'curated' && <em className="network-source-inline">Curated</em>}
                    </span>
                    <small>{match.sharedTerms.slice(0, 3).join(' • ') || verse.text.slice(0, 90)}</small>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="bubble-card">
            <h3>{t('networkThemes')}</h3>
            <div className="bubble-themes network-theme-cloud">
              {themes.map((theme) => {
                const themeVerse = themeMatches.find((match) => match.sharedTerms.includes(theme.label))?.verse
                return (
                  <button key={theme.label} className="bubble-theme-chip network-theme-chip" onClick={() => themeVerse && onSelect(themeVerse.id)} onMouseEnter={() => setHoveredNodeId(`theme-${theme.label}`)} onFocus={() => setHoveredNodeId(`theme-${theme.label}`)}>
                    <strong>{theme.label}</strong>
                    <small>{theme.count} verses</small>
                  </button>
                )
              })}
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}

const MAP_LIBRARIES: 'places'[] = []
const DEFAULT_MAP_CENTER = { lat: 31.5, lng: 35.2 }

const MAP_THEME_PALETTE = {
  dark: {
    fallbackBackdrop: 'linear-gradient(180deg, #181d23 0%, #101318 100%)',
    route: '#d7be7d',
    pulse: '#d7be7d',
    markerDefault: '#a98b54',
    markerRelevant: '#8fd3c8',
    markerActive: '#f2efe6',
    markerStroke: '#101318',
    markerActiveStroke: '#f2efe6',
  },
  light: {
    fallbackBackdrop: 'linear-gradient(180deg, #f4ead7 0%, #e8ddc9 100%)',
    route: '#a98b54',
    // Deep rust — the muted-gold route color was washing out on parchment
    // tiles; the highlight needs to read from across the map.
    pulse: '#a8501a',
    markerDefault: '#a98b54',
    markerRelevant: '#5f7438',
    markerActive: '#d7be7d',
    markerStroke: '#2e372a',
    markerActiveStroke: '#fffaf2',
  },
} as const

interface FallbackMapPoint {
  place: Place
  x: number
  y: number
}

const FALLBACK_MAP_ZOOM = 4
const TILE_SIZE = 256

function degToRad(value: number) {
  return (value * Math.PI) / 180
}

function latLngToWorld(lat: number, lng: number, zoom: number) {
  const scale = TILE_SIZE * (2 ** zoom)
  const clampedLat = clamp(lat, -85.05112878, 85.05112878)
  const sin = Math.sin(degToRad(clampedLat))
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  }
}

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const element = ref.current
    if (!element) return

    const update = () => {
      const rect = element.getBoundingClientRect()
      setSize({ width: rect.width, height: rect.height })
    }

    update()

    if (typeof ResizeObserver === 'undefined') {
      const fallbackHandle = window.setInterval(update, 250)
      return () => window.clearInterval(fallbackHandle)
    }

    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, size] as const
}

function getFallbackBounds(places: Place[]) {
  if (!places.length) {
    return {
      minLat: DEFAULT_MAP_CENTER.lat - 2,
      maxLat: DEFAULT_MAP_CENTER.lat + 2,
      minLng: DEFAULT_MAP_CENTER.lng - 2,
      maxLng: DEFAULT_MAP_CENTER.lng + 2,
    }
  }

  const latitudes = places.map((place) => place.lat)
  const longitudes = places.map((place) => place.lng)
  const minLat = Math.min(...latitudes)
  const maxLat = Math.max(...latitudes)
  const minLng = Math.min(...longitudes)
  const maxLng = Math.max(...longitudes)
  const latPadding = Math.max((maxLat - minLat) * 0.12, 0.75)
  const lngPadding = Math.max((maxLng - minLng) * 0.12, 0.75)

  return {
    minLat: minLat - latPadding,
    maxLat: maxLat + latPadding,
    minLng: minLng - lngPadding,
    maxLng: maxLng + lngPadding,
  }
}

function getFallbackCenter(places: Place[]) {
  if (!places.length) return DEFAULT_MAP_CENTER
  const bounds = getFallbackBounds(places)
  return {
    lat: (bounds.minLat + bounds.maxLat) / 2,
    lng: (bounds.minLng + bounds.maxLng) / 2,
  }
}

function buildFallbackPoints(places: Place[], bounds: ReturnType<typeof getFallbackBounds>): FallbackMapPoint[] {
  const latRange = Math.max(bounds.maxLat - bounds.minLat, 0.0001)
  const lngRange = Math.max(bounds.maxLng - bounds.minLng, 0.0001)

  return places.map((place) => ({
    place,
    x: clamp(((place.lng - bounds.minLng) / lngRange) * 100, 2, 98),
    y: clamp(((bounds.maxLat - place.lat) / latRange) * 100, 2, 98),
  }))
}

type MapViewSnapshot = {
  camera?: { lat: number; lng: number; zoom: number }
  fallback?: { pan: Point; scale: number }
  activePlaceId?: string
  sidebarPlaceId?: string
  characterId?: string
  eraFilter?: MapEra | 'all'
  showModernNames?: boolean
  baseLayer?: MapBaseLayer
  selectionSource?: 'map' | 'search'
}

// The map tab unmounts whenever the user jumps to the Reader — keep a
// snapshot of the camera and selection so returning lands on the exact spot.
let mapViewSnapshot: MapViewSnapshot | null = null

function FallbackMapView({
  places,
  activePlaceId,
  relevantIds,
  pathPoints,
  center,
  focus,
  onSelect,
  theme,
  modernNames,
  initialPan,
  initialScale,
  onViewChange,
  onBackgroundClick,
  resetKey,
}: {
  places: Place[]
  activePlaceId?: string
  relevantIds: Set<string>
  pathPoints: Array<{ lat: number; lng: number }>
  center: { lat: number; lng: number }
  focus?: { lat: number; lng: number; ts: number } | null
  onSelect: (id: string) => void
  theme: 'dark' | 'light'
  modernNames?: boolean
  initialPan?: Point
  initialScale?: number
  onViewChange?: (pan: Point, scale: number) => void
  onBackgroundClick?: () => void
  resetKey?: number
}) {
  const [containerRef, viewport] = useElementSize<HTMLDivElement>()
  const palette = MAP_THEME_PALETTE[theme]
  const centerWorld = useMemo(() => latLngToWorld(center.lat, center.lng, FALLBACK_MAP_ZOOM), [center])
  const [panOffset, setPanOffset] = useState<Point>(() => initialPan ?? { x: 0, y: 0 })
  const [scale, setScale] = useState(() => initialScale ?? 1)
  const panOffsetRef = useRef(panOffset)
  const scaleRef = useRef(scale)
  useEffect(() => {
    panOffsetRef.current = panOffset
  }, [panOffset])
  useEffect(() => {
    scaleRef.current = scale
  }, [scale])
  useEffect(() => {
    onViewChange?.(panOffset, scale)
  }, [panOffset, scale, onViewChange])
  // Desktop zoom: non-passive wheel, anchored at the cursor so the world
  // point under the pointer stays put (the pinch gesture's behavior).
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (!viewport.width || !viewport.height) return
      const rect = el.getBoundingClientRect()
      const cx = e.clientX - rect.left
      const cy = e.clientY - rect.top
      const s0 = scaleRef.current
      const s1 = clamp(s0 * Math.exp(-e.deltaY * 0.0015), 0.75, 8)
      const p0 = panOffsetRef.current
      const k = s1 / s0
      const nextPan = {
        x: (viewport.width / 2 + p0.x - cx) * k + cx - viewport.width / 2,
        y: (viewport.height / 2 + p0.y - cy) * k + cy - viewport.height / 2,
      }
      panOffsetRef.current = nextPan
      scaleRef.current = s1
      setPanOffset(nextPan)
      setScale(s1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [viewport.width, viewport.height, containerRef])
  // Pan the focused place into view — the fallback has no panTo, so a
  // Wayfinder jump or a selected stop recenters by math instead. Center of
  // the viewport in world coords is centerWorld - panOffset / scale.
  // Seed with the mount-time pulse so the restored selection doesn't
  // yank the snapshot-restored camera — only new focuses recenter.
  const lastFocusTsRef = useRef(focus?.ts ?? 0)
  useEffect(() => {
    if (!focus || focus.ts === lastFocusTsRef.current || !viewport.width || !viewport.height) return
    lastFocusTsRef.current = focus.ts
    const w = latLngToWorld(focus.lat, focus.lng, FALLBACK_MAP_ZOOM)
    const s = Math.max(scaleRef.current, 2.0)
    setScale(s)
    setPanOffset({ x: (centerWorld.x - w.x) * s, y: (centerWorld.y - w.y) * s })
  }, [focus, viewport.width, viewport.height, centerWorld])
  const lastResetKeyRef = useRef(resetKey)
  useEffect(() => {
    if (resetKey === lastResetKeyRef.current) return
    lastResetKeyRef.current = resetKey
    setPanOffset({ x: 0, y: 0 })
    setScale(1)
  }, [resetKey])
  const gestureRef = useRef<{
    mode: 'idle' | 'pan' | 'pinch'
    pointers: Map<number, Point>
    startPan: Point
    startScale: number
    startDistance: number
    startMidpoint: Point
    focusWorld: Point
  }>({
    mode: 'idle',
    pointers: new Map(),
    startPan: { x: 0, y: 0 },
    startScale: 1,
    startDistance: 0,
    startMidpoint: { x: 0, y: 0 },
    focusWorld: { x: centerWorld.x, y: centerWorld.y },
  })
  const minScale = 0.75
  const maxScale = 8
  const visibleTopLeft = useMemo(
    () => ({
      x: centerWorld.x - (viewport.width / 2 + panOffset.x) / scale,
      y: centerWorld.y - (viewport.height / 2 + panOffset.y) / scale,
    }),
    [centerWorld.x, centerWorld.y, panOffset.x, panOffset.y, scale, viewport.height, viewport.width],
  )
  const visibleBottomRight = useMemo(
    () => ({
      x: centerWorld.x + (viewport.width / 2 - panOffset.x) / scale,
      y: centerWorld.y + (viewport.height / 2 - panOffset.y) / scale,
    }),
    [centerWorld.x, centerWorld.y, panOffset.x, panOffset.y, scale, viewport.height, viewport.width],
  )

  const tiles = useMemo(() => {
    if (!viewport.width || !viewport.height) return []

    // Sharpest OSM tile level for the current scale: the old fixed-z4
    // tiles were CSS-upscaled into mush on close-ups. World/pan math stays
    // in FALLBACK_MAP_ZOOM units; f converts to the tile level's units.
    const z = Math.max(FALLBACK_MAP_ZOOM, Math.min(8, FALLBACK_MAP_ZOOM + Math.floor(Math.log2(scale) + 0.5)))
    const f = 2 ** (z - FALLBACK_MAP_ZOOM)
    const tileCount = 2 ** z

    // One-tile bleed margin so a mid-gesture pan doesn't show bare backdrop
    // at the edges before the next render catches up.
    const startTileX = Math.floor((visibleTopLeft.x * f) / TILE_SIZE) - 1
    const endTileX = Math.floor((visibleBottomRight.x * f) / TILE_SIZE) + 1
    const startTileY = Math.floor((visibleTopLeft.y * f) / TILE_SIZE) - 1
    const endTileY = Math.floor((visibleBottomRight.y * f) / TILE_SIZE) + 1

    const tileList: Array<{ x: number; y: number; size: number; src: string }> = []

    for (let tileY = startTileY; tileY <= endTileY; tileY += 1) {
      if (tileY < 0 || tileY >= tileCount) continue
      for (let tileX = startTileX; tileX <= endTileX; tileX += 1) {
        const wrappedX = ((tileX % tileCount) + tileCount) % tileCount
        tileList.push({
          x: ((tileX * TILE_SIZE) / f - visibleTopLeft.x) * scale,
          y: ((tileY * TILE_SIZE) / f - visibleTopLeft.y) * scale,
          size: (TILE_SIZE / f) * scale,
          src: `https://tile.openstreetmap.org/${z}/${wrappedX}/${tileY}.png`,
        })
      }
    }

    return tileList
  }, [scale, visibleBottomRight.x, visibleBottomRight.y, visibleTopLeft.x, visibleTopLeft.y, viewport.height, viewport.width])

  // World projections are stable per place/path — hoist the trig out of the
  // per-frame path so a commit only pays multiplication + a viewport filter.
  const placeWorldPoints = useMemo(
    () => places.map((place) => ({ place, projected: latLngToWorld(place.lat, place.lng, FALLBACK_MAP_ZOOM) })),
    [places],
  )
  const pathWorldPoints = useMemo(
    () => pathPoints.map((point) => latLngToWorld(point.lat, point.lng, FALLBACK_MAP_ZOOM)),
    [pathPoints],
  )

  const markerPoints = useMemo(() => {
    if (!viewport.width || !viewport.height) return []

    return placeWorldPoints
      .map(({ place, projected }) => ({
        place,
        x: (projected.x - visibleTopLeft.x) * scale,
        y: (projected.y - visibleTopLeft.y) * scale,
      }))
      .filter(
        (point) =>
          point.x >= -64 &&
          point.x <= viewport.width + 64 &&
          point.y >= -64 &&
          point.y <= viewport.height + 64,
      )
  }, [placeWorldPoints, scale, visibleTopLeft.x, visibleTopLeft.y, viewport.height, viewport.width])

  // Label placement: pins always render, but labels are placed greedily
  // (active → relevant → rest) and skipped when they'd overlap an
  // already-placed label — dense areas (Jerusalem!) were an unreadable
  // pile of overlapping names. Full names stay on the pin's title tooltip.
  const labeledMarkerIds = useMemo(() => {
    const placed: Array<{ x0: number; x1: number; y0: number; y1: number }> = []
    const ids = new Set<string>()
    const priority = (id: string) => (id === activePlaceId ? 0 : relevantIds.has(id) ? 1 : 2)
    const ranked = [...markerPoints].sort((a, b) => priority(a.place.id) - priority(b.place.id))
    for (const point of ranked) {
      const name = modernNames ? (point.place.modernName ?? point.place.name) : point.place.name
      const w = name.length * 5.5 + 12
      const rect = { x0: point.x - w / 2, x1: point.x + w / 2, y0: point.y + 6, y1: point.y + 24 }
      const collides = placed.some((r) => rect.x0 < r.x1 && rect.x1 > r.x0 && rect.y0 < r.y1 && rect.y1 > r.y0)
      if (collides && point.place.id !== activePlaceId) continue
      placed.push(rect)
      ids.add(point.place.id)
    }
    return ids
  }, [markerPoints, activePlaceId, relevantIds, modernNames])

  const pathPixels = useMemo(() => {
    if (!viewport.width || !viewport.height) return []

    return pathWorldPoints
      .map((projected) => ({
        x: (projected.x - visibleTopLeft.x) * scale,
        y: (projected.y - visibleTopLeft.y) * scale,
      }))
      .filter((point) => point.x >= -32 && point.x <= viewport.width + 32 && point.y >= -32 && point.y <= viewport.height + 32)
  }, [pathWorldPoints, scale, visibleTopLeft.x, visibleTopLeft.y, viewport.height, viewport.width])

  const firstCenterRunRef = useRef(true)
  useEffect(() => {
    if (firstCenterRunRef.current) {
      // Mount — keep any restored pan/scale instead of zeroing them.
      firstCenterRunRef.current = false
      return
    }
    const reset = { x: 0, y: 0 }
    panOffsetRef.current = reset
    scaleRef.current = 1
    setPanOffset(reset)
    setScale(1)
    gestureRef.current.mode = 'idle'
    gestureRef.current.pointers.clear()
    gestureRef.current.startPan = reset
    gestureRef.current.startScale = 1
    gestureRef.current.startDistance = 0
    gestureRef.current.startMidpoint = { x: 0, y: 0 }
    gestureRef.current.focusWorld = { x: centerWorld.x, y: centerWorld.y }
  }, [center.lat, center.lng, centerWorld.x, centerWorld.y])

  const updateGestureFromPointers = useCallback(() => {
    const gesture = gestureRef.current
    const points = Array.from(gesture.pointers.values())
    if (points.length >= 2) {
      gesture.mode = 'pinch'
      gesture.startDistance = distance(points[0], points[1])
      gesture.startMidpoint = midpoint(points[0], points[1])
      gesture.focusWorld = {
        x: centerWorld.x + (gesture.startMidpoint.x - viewport.width / 2 - gesture.startPan.x) / gesture.startScale,
        y: centerWorld.y + (gesture.startMidpoint.y - viewport.height / 2 - gesture.startPan.y) / gesture.startScale,
      }
      return
    }
    if (points.length === 1) {
      gesture.mode = 'pan'
      gesture.startMidpoint = points[0]
      gesture.startPan = { ...panOffsetRef.current }
      gesture.startScale = scaleRef.current
      gesture.startDistance = 0
      return
    }
    gesture.mode = 'idle'
  }, [centerWorld.x, centerWorld.y, panOffset, scale, viewport.height, viewport.width])

  const layerRef = useRef<HTMLDivElement | null>(null)
  const gestureLiveRef = useRef<{ pan: Point; scale: number } | null>(null)
  const suppressTapRef = useRef(false)

  // During a gesture the whole tile+marker layer rides one composited CSS
  // transform — React state (and the tile/marker projection pass) only runs
  // once, when the last finger lifts, instead of on every pointermove.
  const applyLiveTransform = useCallback(
    (livePan: Point, liveScale: number) => {
      const layer = layerRef.current
      if (!layer) return
      const k = liveScale / scale
      const tx = viewport.width / 2 + livePan.x - k * (viewport.width / 2 + panOffset.x)
      const ty = viewport.height / 2 + livePan.y - k * (viewport.height / 2 + panOffset.y)
      layer.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`
      gestureLiveRef.current = { pan: livePan, scale: liveScale }
    },
    [scale, panOffset.x, panOffset.y, viewport.width, viewport.height],
  )

  // Committed state renders the layer at the live position — the gesture
  // transform is then a no-op and is dropped.
  useLayoutEffect(() => {
    const layer = layerRef.current
    if (layer?.style.transform) layer.style.transform = ''
  }, [panOffset, scale])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType !== 'touch') return
    if ((event.target as HTMLElement | null)?.closest('button')) return
    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    const gesture = gestureRef.current
    gesture.pointers.set(event.pointerId, point)
    gesture.startPan = { ...panOffsetRef.current }
    gesture.startScale = scaleRef.current
    updateGestureFromPointers()
    container.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture.pointers.has(event.pointerId)) return
    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    gesture.pointers.set(event.pointerId, point)

    if (gesture.mode === 'pan' && gesture.startMidpoint) {
      const dx = point.x - gesture.startMidpoint.x
      const dy = point.y - gesture.startMidpoint.y
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        event.preventDefault()
        const nextPan = { x: gesture.startPan.x + dx, y: gesture.startPan.y + dy }
        panOffsetRef.current = nextPan
        applyLiveTransform(nextPan, scaleRef.current)
      }
      return
    }

    if (gesture.mode === 'pinch' && gesture.startDistance > 0) {
      const points = Array.from(gesture.pointers.values())
      if (points.length < 2) return
      const currentMidpoint = midpoint(points[0], points[1])
      const currentDistance = distance(points[0], points[1])
      const nextScale = clamp(gesture.startScale * (currentDistance / gesture.startDistance), minScale, maxScale)
      const nextPan = {
        x: currentMidpoint.x - viewport.width / 2 - (gesture.focusWorld.x - centerWorld.x) * nextScale,
        y: currentMidpoint.y - viewport.height / 2 - (gesture.focusWorld.y - centerWorld.y) * nextScale,
      }
      scaleRef.current = nextScale
      panOffsetRef.current = nextPan
      applyLiveTransform(nextPan, nextScale)
      event.preventDefault()
    }
  }

  const endGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    gesture.pointers.delete(event.pointerId)
    const container = containerRef.current
    if (container?.hasPointerCapture(event.pointerId)) {
      container.releasePointerCapture(event.pointerId)
    }
    updateGestureFromPointers()
    // Commit the live gesture once the last pointer lifts — one re-render
    // per gesture instead of one per pointermove.
    if (gesture.pointers.size === 0 && gestureLiveRef.current) {
      const live = gestureLiveRef.current
      gestureLiveRef.current = null
      setPanOffset(live.pan)
      setScale(live.scale)
      suppressTapRef.current = true
    }
  }

  return (
    <div
      ref={containerRef}
      className={`map-canvas map-canvas-fallback ${theme}`}
      style={{ background: palette.fallbackBackdrop, touchAction: 'none' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onClick={(event) => {
        if (suppressTapRef.current) {
          suppressTapRef.current = false
          return
        }
        if (!(event.target as HTMLElement).closest('.map-pin, button, a, select')) onBackgroundClick?.()
      }}
    >
      <div
        ref={layerRef}
        className="map-gesture-layer"
        style={{ position: 'absolute', inset: 0, willChange: 'transform', transformOrigin: '0 0' }}
      >
        {viewport.width > 0 && viewport.height > 0 && tiles.map((tile) => (
          <img
            key={tile.src}
            className="map-tile"
            src={tile.src || undefined}
            alt=""
            aria-hidden="true"
            draggable={false}
            decoding="async"
            onError={(event) => {
              // Offline/blocked tile hosts shouldn't leave a checkerboard of
              // broken-image icons; the antique backdrop + pins still work.
              event.currentTarget.style.visibility = 'hidden'
            }}
            style={{ left: tile.x, top: tile.y, width: tile.size, height: tile.size }}
          />
        ))}

        <svg className="map-svg map-route-overlay" viewBox={`0 0 ${Math.max(viewport.width, 1)} ${Math.max(viewport.height, 1)}`} preserveAspectRatio="none" aria-hidden="true">
          {pathPixels.length > 1 && (
            <polyline
              points={pathPixels.map((point) => `${point.x},${point.y}`).join(' ')}
              fill="none"
              stroke={palette.route}
              strokeOpacity="0.95"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>

        {markerPoints.map((point) => {
          const active = point.place.id === activePlaceId
          const relevant = relevantIds.has(point.place.id)
          return (
            <button
              key={point.place.id}
              type="button"
              className={`map-pin ${active ? 'active' : ''} ${relevant ? 'relevant' : ''}`}
              style={{ left: point.x, top: point.y }}
              onClick={() => onSelect(point.place.id)}
              title={modernNames && point.place.modernName ? `${point.place.name} · ${point.place.modernName}` : point.place.name}
            >
              <span className="map-pin-dot" />
              {labeledMarkerIds.has(point.place.id) && (
                <span className="map-pin-label">{modernNames ? (point.place.modernName ?? point.place.name) : point.place.name}</span>
              )}
            </button>
          )
        })}
      </div>
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
        style={{
          position: 'absolute',
          bottom: 4,
          right: 6,
          zIndex: 5,
          fontSize: 10,
          padding: '1px 6px',
          borderRadius: 6,
          textDecoration: 'none',
          color: theme === 'dark' ? 'rgba(230,225,210,0.8)' : 'rgba(60,50,35,0.8)',
          background: theme === 'dark' ? 'rgba(15,15,20,0.55)' : 'rgba(250,246,235,0.65)',
        }}
      >
        © OpenStreetMap contributors
      </a>
    </div>
  )
}

function cleanImageCaption(title: string | undefined): string {
  if (!title) return ''
  return title
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/_/g, ' ')
    .trim()
}


// Only mounted on web — native uses the offline fallback and never pays for
// the Google Maps script download at all.
function GoogleMapLoader({
  onStatus,
}: {
  onStatus: (status: { isLoaded: boolean; loadError?: Error }) => void
}) {
  const { isLoaded, loadError } = useJsApiLoader({
    id: 'google-map-script',
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '',
    libraries: MAP_LIBRARIES,
  })
  useEffect(() => onStatus({ isLoaded, loadError }), [isLoaded, loadError, onStatus])
  return null
}

function MapTab({
  selectedVerse,
  onSelect,
  selectedId,
  theme,
  pitchBlack,
  query,
  onQuery,
  searchResultsHost,
  focusPlace,
  onFocusConsumed,
  focusCharacter,
  onFocusCharacterConsumed,
  onAddToSermon,
}: {
  selectedVerse?: Verse
  onSelect: (id: string) => void
  selectedId: string | null
  theme: 'dark' | 'light'
  pitchBlack?: boolean
  query: string
  onQuery: (q: string) => void
  searchResultsHost: HTMLDivElement | null
  focusPlace: { id: string; ts: number } | null
  onFocusConsumed: () => void
  focusCharacter?: { id: string; ts: number } | null
  onFocusCharacterConsumed?: () => void
  onAddToSermon?: (verseId: string) => void
}) {
  const { t } = useI18n()
  const all = getAllVerses()
  const [allPlaces, setAllPlaces] = useState<Place[]>(getAllPlaces)
  useEffect(() => {
    Promise.all([loadPlaces(), loadCharacters()]).then(() => {
      setAllPlaces(getAllPlaces())
    })
  }, [])
  const mapCenter = useMemo(() => getFallbackCenter(allPlaces), [allPlaces])
  const isNativePlatform = Capacitor.isNativePlatform()
  const [googleStatus, setGoogleStatus] = useState<{ isLoaded: boolean; loadError?: Error }>({ isLoaded: false })

  // Google can load its script successfully and only fail afterwards when
  // the key/referrer is rejected. That path calls window.gm_authFailure
  // instead of rejecting useJsApiLoader, so treat it as a hard failure and
  // fall back to the reliable lite map rather than leaving a broken canvas.
  useEffect(() => {
    const authWindow = window as typeof window & { gm_authFailure?: () => void }
    const previous = authWindow.gm_authFailure
    authWindow.gm_authFailure = () => {
      setGoogleStatus({ isLoaded: false, loadError: new Error('Google Maps authentication failed') })
    }
    return () => {
      if (previous) authWindow.gm_authFailure = previous
      else delete authWindow.gm_authFailure
    }
  }, [])

  const isLoaded = googleStatus.isLoaded
  const loadError = googleStatus.loadError

  const relevantPlaces = useMemo(() => getPlacesForVerse(selectedVerse, 6), [selectedVerse])
  const relevantIds = useMemo(() => new Set(relevantPlaces.map((p) => p.id)), [relevantPlaces])
  const palette = MAP_THEME_PALETTE[theme]

  const placeResults = useMemo(() => searchPlaces(query), [query])
  const characterResults = useMemo(() => searchCharacters(query), [query])
  const searchResultsContent = () =>
    query.trim() ? (
      <div className="map-search-dropdown" role="menu" aria-label={t('search')}>
        {characterResults.length > 0 && (
          <div className="map-search-group">
            <div className="map-search-group-label"><Users size={14} /> {t('characters')}</div>
            {characterResults.slice(0, 25).map((c) => (
              <button key={c.id} type="button" className="map-search-result" onClick={() => selectCharacter(c, 'search')}>
                <span>{c.name}</span>
                <small>{c.era}</small>
              </button>
            ))}
          </div>
        )}
        {placeResults.length > 0 && (
          <div className="map-search-group">
            <div className="map-search-group-label"><MapIcon size={14} /> {t('places')}</div>
            {placeResults.slice(0, 25).map((p) => (
              <button key={p.id} type="button" className="map-search-result" onClick={() => selectPlaceFromSearch(p.id)}>
                <span>{p.name}</span>
                <small>{p.region}</small>
              </button>
            ))}
          </div>
        )}
        {!characterResults.length && !placeResults.length && (
          <div className="map-search-empty">{t('noCharacterResults')}</div>
        )}
      </div>
    ) : null

  const restored = mapViewSnapshot
  const [mapActivePlaceId, setMapActivePlaceId] = useState<string>(
    restored?.activePlaceId ?? relevantPlaces[0]?.id ?? allPlaces[0]?.id ?? '',
  )
  const [sidebarPlaceId, setSidebarPlaceId] = useState<string>(
    restored?.sidebarPlaceId ?? restored?.activePlaceId ?? relevantPlaces[0]?.id ?? allPlaces[0]?.id ?? '',
  )
  const [activeCharacter, setActiveCharacter] = useState<Character | null>(
    () => (restored?.characterId ? getCharacter(restored.characterId) ?? null : null),
  )
  const [selectionSource, setSelectionSource] = useState<'map' | 'search'>(restored?.selectionSource ?? 'map')
  const [baseLayer, setBaseLayer] = useState<MapBaseLayer>(restored?.baseLayer ?? 'antique')
  const [showRegions, setShowRegions] = useState(false)
  const [selectedRegionIds, setSelectedRegionIds] = useState<Set<string> | null>(null)
  const [showRoutes, setShowRoutes] = useState(false)
  const [selectedRouteIds, setSelectedRouteIds] = useState<Set<string> | null>(null)
  const [showGeo, setShowGeo] = useState(false)
  const [showPlaceMarkers, setShowPlaceMarkers] = useState(true)
  const [eraFilter, setEraFilter] = useState<MapEra | 'all'>(restored?.eraFilter ?? 'all')
  const [showModernNames, setShowModernNames] = useState(restored?.showModernNames ?? false)
  const [mapToast, setMapToast] = useState<string | null>(null)
  const notifyMap = useCallback((message: string) => {
    setMapToast(message)
    window.setTimeout(() => setMapToast((current) => (current === message ? null : current)), 2200)
  }, [])

  const restoreAppliedRef = useRef(Boolean(restored))
  useEffect(() => {
    if (restoreAppliedRef.current) {
      // First run after a restore — keep the snapshot's selection instead of
      // snapping back to the verse-derived default.
      restoreAppliedRef.current = false
      return
    }
    // A queued (or just-landed) Wayfinder→map jump owns the selection —
    // snapping to the verse-derived default here raced it and left the
    // wrong place active in the sidebar.
    if (!focusPlace && !activeCharacter && !focusHandledRef.current) {
      const defaultId = relevantPlaces[0]?.id ?? allPlaces[0]?.id ?? ''
      setMapActivePlaceId(defaultId)
      setSidebarPlaceId(defaultId)
      setSelectionSource('map')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVerse, activeCharacter])

  const mapActivePlace = getPlace(mapActivePlaceId) ?? allPlaces[0]
  const sidebarPlace = getPlace(sidebarPlaceId) ?? allPlaces[0]
  const sidebarOpen = selectionSource === 'search' && Boolean(activeCharacter || sidebarPlaceId)
  const [sidebarRevealing, setSidebarRevealing] = useState(false)
  const [mapDockTab, setMapDockTab] = useState('overview')
  useEffect(() => { setMapDockTab('overview') }, [activeCharacter?.id, sidebarPlaceId])
  // Place the user was viewing before diving into a character — powers the
  // "back to {place}" affordance in the character dock.
  const [dockReturnPlaceId, setDockReturnPlaceId] = useState<string | null>(null)
  const dockReturnPlace = dockReturnPlaceId ? getPlace(dockReturnPlaceId) : undefined
  // Place-derived context for the dock — independent of the selected verse.
  const placeCharacters = useMemo(
    () => (sidebarPlace ? getAllCharacters().filter((c) => c.events.some((e) => e.placeId === sidebarPlace.id)) : []),
    [sidebarPlace],
  )
  const placeEvents = useMemo(
    () =>
      placeCharacters
        .flatMap((character) =>
          character.events.filter((e) => e.placeId === sidebarPlace?.id).map((event) => ({ character, event })),
        )
        .sort((a, b) => a.event.order - b.event.order),
    [sidebarPlace, placeCharacters],
  )
  const placeEras = useMemo(
    () => (sidebarPlace ? MAP_ERAS.filter((era) => erasForPlace(sidebarPlace).has(era.id)) : []),
    [sidebarPlace],
  )
  const [dictReady, setDictReady] = useState(0)
  useEffect(() => { void loadDictionary().then(() => setDictReady((n) => n + 1)) }, [])
  const placeDictEntry = useMemo(
    () => (sidebarPlace ? getPlaceDictionaryEntry(sidebarPlace.id) : null),
    [sidebarPlace, dictReady],
  )
  const placePleiades = useMemo(
    () => (sidebarPlace ? getPleiadesEntry(sidebarPlace.id) : null),
    [sidebarPlace, dictReady],
  )
  const placeHlp = useMemo(
    () => (sidebarPlace ? getHlpEntry(sidebarPlace.id) : null),
    [sidebarPlace, dictReady],
  )
  const characterDictEntry = useMemo(
    () => (activeCharacter ? getCharacterDictionaryEntry(activeCharacter.id) : null),
    [activeCharacter, dictReady],
  )
  // Dictionary gets its own dock tab when the entity has entries; the
  // effective-tab fallback covers selecting an entity without entries while
  // the dictionary tab is active.
  const characterDockTabs = useMemo(
    () => [
      { id: 'overview', label: t('overview') },
      ...(characterDictEntry ? [{ id: 'dictionary', label: t('dictionaryEntries') }] : []),
      { id: 'timeline', label: t('characterTimeline') },
    ],
    [characterDictEntry, t],
  )
  const placeDockTabs = useMemo(
    () => [
      { id: 'overview', label: t('overview') },
      ...(placeDictEntry ? [{ id: 'dictionary', label: t('dictionaryEntries') }] : []),
      { id: 'passages', label: t('relatedPassages') },
      ...(placeCharacters.length > 0 ? [{ id: 'people', label: t('characters') }] : []),
      { id: 'nearby', label: t('nearbyPlaces') },
    ],
    [placeDictEntry, placeCharacters.length, t],
  )
  const activeDockTab = (tabs: { id: string }[]) =>
    tabs.some((x) => x.id === mapDockTab) ? mapDockTab : 'overview'
  const sidebarRef = useRef<HTMLDivElement | null>(null)
  const sidebarPreviouslyOpenRef = useRef(false)

  useEffect(() => {
    if (sidebarOpen && !sidebarPreviouslyOpenRef.current) {
      setSidebarRevealing(true)
      const hideReveal = window.setTimeout(() => setSidebarRevealing(false), 280)
      sidebarPreviouslyOpenRef.current = sidebarOpen
      return () => window.clearTimeout(hideReveal)
    }
    sidebarPreviouslyOpenRef.current = sidebarOpen
  }, [sidebarOpen])

  useEffect(() => {
    if (!sidebarOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      const sidebar = sidebarRef.current
      if (!sidebar || sidebar.contains(event.target as Node)) return
      // Clicks inside the map canvas are handled by the map itself — marker
      // taps swap the dock's place, empty-map clicks dismiss via onClick.
      if ((event.target as HTMLElement | null)?.closest('.map-canvas')) return
      setSelectionSource('map')
    }
    window.addEventListener('pointerdown', handlePointerDown)
    return () => window.removeEventListener('pointerdown', handlePointerDown)
  }, [sidebarOpen])

  const mapLayoutStyle = {
    '--map-sidebar-width': sidebarOpen ? 'clamp(360px, 34vw, 520px)' : '0px',
    '--map-sidebar-gap': sidebarOpen ? '1.25rem' : '0px',
  } as CSSProperties


  const path = useMemo(() => (activeCharacter ? getCharacterPath(activeCharacter) : []), [activeCharacter])
  const [stopIndex, setStopIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const mapRef = useRef<google.maps.Map | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const initialCamera = useRef(mapViewSnapshot?.camera).current
  const didInitialFitRef = useRef(Boolean(initialCamera))
  const [mapPulse, setMapPulse] = useState<{ lat: number; lng: number; ts: number } | null>(() => {
    // Restore the selected place's pulse marker on remount — don't wait for
    // the map to report ready or the highlight never comes back.
    const pid = restored?.activePlaceId
    const place = pid ? getPlace(pid) : undefined
    return place ? { lat: place.lat, lng: place.lng, ts: Date.now() } : null
  })

  // Persist the full map view on unmount so returning from the Reader lands
  // on the exact spot — camera, fallback pan/zoom, and the selection.
  const liveCameraRef = useRef<{ lat: number; lng: number; zoom: number } | null>(null)
  const trackCamera = useCallback(() => {
    const map = mapRef.current
    const c = map?.getCenter()
    if (map && c) liveCameraRef.current = { lat: c.lat(), lng: c.lng(), zoom: map.getZoom() ?? 2 }
  }, [])
  const fallbackViewRef = useRef<{ pan: Point; scale: number } | undefined>(mapViewSnapshot?.fallback)
  const handleFallbackView = useCallback((pan: Point, scale: number) => {
    fallbackViewRef.current = { pan, scale }
  }, [])
  const snapshotRef = useRef<MapViewSnapshot>({})
  snapshotRef.current = {
    activePlaceId: mapActivePlaceId,
    sidebarPlaceId,
    characterId: activeCharacter?.id,
    eraFilter,
    showModernNames,
    baseLayer,
    selectionSource,
  }
  useEffect(
    () => () => {
      // Prefer the continuously tracked camera — the Maps instance may
      // already be torn down by the time this parent cleanup runs.
      const map = mapRef.current
      const c = map?.getCenter()
      const camera =
        liveCameraRef.current ?? (map && c ? { lat: c.lat(), lng: c.lng(), zoom: map.getZoom() ?? 2 } : undefined)
      mapViewSnapshot = {
        ...snapshotRef.current,
        camera,
        fallback: fallbackViewRef.current,
      }
    },
    [],
  )

  const pathPlaceIds = useMemo(() => new Set(path.map((stop) => stop.place?.id).filter((id): id is string => Boolean(id))), [path])
  const visiblePlaces = useMemo(
    () => (activeCharacter && playing ? allPlaces.filter((place) => pathPlaceIds.has(place.id)) : allPlaces),
    [activeCharacter, allPlaces, pathPlaceIds, playing],
  )
  const eraPlaces = useMemo(
    () => (eraFilter === 'all' ? visiblePlaces : visiblePlaces.filter((place) => erasForPlace(place).has(eraFilter))),
    [visiblePlaces, eraFilter],
  )
  const eraCounts = useMemo(() => {
    const counts: Partial<Record<MapEra, number>> = {}
    for (const place of visiblePlaces) {
      for (const era of erasForPlace(place)) counts[era] = (counts[era] ?? 0) + 1
    }
    return counts
  }, [visiblePlaces])
  const activeEra = eraFilter === 'all' ? null : MAP_ERAS.find((era) => era.id === eraFilter) ?? null
  const allPlacesBounds = useMemo<google.maps.LatLngBoundsLiteral | undefined>(() => {
    if (!allPlaces.length) return undefined
    const lats = allPlaces.map((p) => p.lat)
    const lngs = allPlaces.map((p) => p.lng)
    return {
      north: Math.max(...lats),
      south: Math.min(...lats),
      east: Math.max(...lngs),
      west: Math.min(...lngs),
    }
  }, [allPlaces])

  const [fallbackResetKey, setFallbackResetKey] = useState(0)
  const resetMapView = useCallback(() => {
    setEraFilter('all')
    setActiveCharacter(null)
    if (mapRef.current && allPlacesBounds) {
      mapRef.current.fitBounds(allPlacesBounds)
    }
    setFallbackResetKey((k) => k + 1)
  }, [allPlacesBounds])

  useEffect(() => {
    setStopIndex(0)
    setPlaying(false)
  }, [activeCharacter])

  useEffect(() => {
    if (!playing) return
    const handle = window.setInterval(() => {
      setStopIndex((i) => {
        if (i >= path.length - 1) {
          setPlaying(false)
          return i
        }
        return i + 1
      })
    }, 1800)
    return () => window.clearInterval(handle)
  }, [playing, path.length])

  useEffect(() => {
    const stop = path[stopIndex]
    if (!stop?.place) return
    // Travel the story instead of teleporting: pan + step-glide zoom, leave
    // the persistent marker on the current stop, and surface its place card.
    ensurePlaceVisible(stop.place.id)
    setMapActivePlaceId(stop.place.id)
    setMapPulse({ lat: stop.place.lat, lng: stop.place.lng, ts: Date.now() })
    if (playing) setSidebarPlaceId(stop.place.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopIndex, path])

  const jumpToStop = (i: number) => {
    setStopIndex(i)
    setPlaying(false)
    const stop = path[i]
    const passage = stop?.event.passages[0]
    if (passage) {
      const match = all.find((v) => matchesPassage(v, passage))
      if (match) onSelect(match.id)
    }
  }

  const selectPlace = useCallback(
    (id: string) => {
      setMapActivePlaceId(id)
      setActiveCharacter(null)
      onQuery('')
      const pulsePlace = getPlace(id)
      if (pulsePlace) setMapPulse({ lat: pulsePlace.lat, lng: pulsePlace.lng, ts: Date.now() })
      setSidebarPlaceId(id)
      setSelectionSource('search')
    },
    [onQuery],
  )

  // Right-click on a place marker — same actions vocabulary as the
  // Reader/Wayfinder menus, adapted to places.
  const [mapCtx, setMapCtx] = useState<{ x: number; y: number; place: Place } | null>(null)
  useEffect(() => {
    if (!mapCtx) return
    const close = () => setMapCtx(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [mapCtx])
  const openMapCtx = useCallback(
    (id: string, x: number, y: number) => {
      const place = allPlaces.find((p) => p.id === id)
      if (place) setMapCtx({ x, y, place })
    },
    [allPlaces],
  )

  // The place panel covers the canvas's lower edge on phones — "centering"
  // a selection must target the strip ABOVE the card, not the canvas's raw
  // center, or the marker lands behind the panel. Measures the actual
  // overlap so a desktop side-dock (beside the canvas) yields zero.
  const mapCardOverlapPx = () => {
    const mapEl = mapRef.current?.getDiv?.()
    const aside = sidebarRef.current
    if (!mapEl || !aside) return 0
    const m = mapEl.getBoundingClientRect()
    const s = aside.getBoundingClientRect()
    const coverX = Math.min(m.right, s.right) - Math.max(m.left, s.left)
    if (coverX <= 0) return 0
    return Math.max(0, m.bottom - Math.max(s.top, m.top))
  }
  // Center a lat/lng in the visible strip above the card. Projection-based:
  // measures where the pin actually renders and pans by the exact delta, so
  // a second pass (after the card's reveal animation settles) corrects any
  // undershoot instead of drifting. Falls back to a cover/2 shift when the
  // projection isn't ready yet.
  const nudgeAboveCard = (ll?: { lat: number; lng: number }) => {
    const map = mapRef.current
    const mapEl = map?.getDiv?.()
    if (!map || !mapEl) return
    const cover = mapCardOverlapPx()
    if (cover <= 0) return
    const proj = map.getProjection?.()
    const center = map.getCenter?.()
    if (ll && proj && center) {
      // World-point math (0–256 at z0) scaled by zoom = container pixels.
      // Pin's current offset from canvas center vs the desired -cover/2.
      const scale = Math.pow(2, map.getZoom() ?? 0)
      const pt = proj.fromLatLngToPoint(new google.maps.LatLng(ll.lat, ll.lng))
      const cpt = proj.fromLatLngToPoint(center)
      if (pt && cpt) {
        const dy = (pt.y - cpt.y) * scale + cover / 2
        if (Math.abs(dy) > 6) map.panBy(0, Math.round(dy))
        return
      }
    }
    map.panBy(0, Math.round(cover / 2))
  }
  // Run once when the camera settles and again after the card's reveal
  // transition — the first pass can measure the sidebar mid-animation and
  // undershoot.
  const nudgeTimerRef = useRef<number | null>(null)
  const scheduleStripCenter = (ll: { lat: number; lng: number }) => {
    const map = mapRef.current
    if (!map) return
    let cancelled = false
    google.maps.event.addListenerOnce(map, 'dragstart', () => { cancelled = true })
    google.maps.event.addListenerOnce(map, 'idle', () => { if (!cancelled) nudgeAboveCard(ll) })
    if (nudgeTimerRef.current) window.clearTimeout(nudgeTimerRef.current)
    nudgeTimerRef.current = window.setTimeout(() => { if (!cancelled) nudgeAboveCard(ll) }, 650)
  }
  // Whether the pin currently sits inside the visible strip above the card
  // (i.e., on screen AND not hidden behind the panel).
  const pinInVisibleStrip = (ll: { lat: number; lng: number }) => {
    const map = mapRef.current
    const mapEl = map?.getDiv?.()
    const proj = map?.getProjection?.()
    const center = map?.getCenter?.()
    if (!map || !mapEl || !proj || !center) return false
    const scale = Math.pow(2, map.getZoom() ?? 0)
    const pt = proj.fromLatLngToPoint(new google.maps.LatLng(ll.lat, ll.lng))
    const cpt = proj.fromLatLngToPoint(center)
    if (!pt || !cpt) return false
    const m = mapEl.getBoundingClientRect()
    const px = m.width / 2 + (pt.x - cpt.x) * scale
    const py = m.height / 2 + (pt.y - cpt.y) * scale
    const visibleBottom = m.height - mapCardOverlapPx()
    return px >= 0 && px <= m.width && py >= 0 && py <= visibleBottom
  }

  const ensurePlaceVisible = (id: string) => {
    const map = mapRef.current
    const place = getPlace(id)
    if (!map || !place) return
    const ll = { lat: place.lat, lng: place.lng }
    const tooFarOut = (map.getZoom() ?? 1) < 5
    // Bounds include the area hidden behind the card — a pin covered by the
    // panel still counts as "off-screen" here.
    if (!tooFarOut && pinInVisibleStrip(ll)) return
    map.panTo(ll)
    // Glide the zoom in single steps — an instant multi-level jump reads as a
    // hard cut under the pan.
    if (tooFarOut) {
      const glide = () => {
        const z = map.getZoom() ?? 1
        if (z >= 7) {
          scheduleStripCenter(ll)
          return
        }
        window.setTimeout(() => {
          map.setZoom(z + 1)
          glide()
        }, 240)
      }
      glide()
    } else {
      scheduleStripCenter(ll)
    }
  }

  // Explicit place selection should always zoom in — ensurePlaceVisible
  // only pans when the place is off-screen (and only zooms below 5), so a
  // visible place at a wide zoom used to leave the camera untouched.
  const zoomToPlace = (id: string, targetZoom = 11) => {
    const map = mapRef.current
    const place = getPlace(id)
    if (!map || !place) return
    const ll = { lat: place.lat, lng: place.lng }
    map.panTo(ll)
    const glideTo = (target: number) => {
      const z = map.getZoom() ?? target
      if (Math.abs(z - target) < 0.5) {
        map.setZoom(target)
        scheduleStripCenter(ll)
        return
      }
      window.setTimeout(() => {
        map.setZoom(z + Math.sign(target - z))
        glideTo(target)
      }, 180)
    }
    glideTo(targetZoom)
  }

  const selectPlaceFromSearch = (id: string) => {
    setMapActivePlaceId(id)
    setSidebarPlaceId(id)
    setActiveCharacter(null)
    onQuery('')
    setSelectionSource('search')
    zoomToPlace(id)
    const place = getPlace(id)
    if (place) setMapPulse({ lat: place.lat, lng: place.lng, ts: Date.now() })
  }

  const selectSidebarPlace = (id: string, moveCamera = true) => {
    setMapActivePlaceId(id)
    setSidebarPlaceId(id)
    setActiveCharacter(null)
    onQuery('')
    setSelectionSource('search')
    if (!moveCamera) return
    zoomToPlace(id)
    const place = getPlace(id)
    if (place) setMapPulse({ lat: place.lat, lng: place.lng, ts: Date.now() })
  }

  const copyPlaceLink = async (place: Place) => {
    const url = new URL(window.location.href)
    url.search = ''
    url.searchParams.set('map', place.id)
    try {
      await navigator.clipboard.writeText(url.toString())
      notifyMap('Place link copied')
    } catch {
      notifyMap(url.toString())
    }
  }
  const sharePlace = async (place: Place) => {
    await shareMapCard(
      place.name,
      place.modernName ? `${place.region} · Modern ${place.modernName}` : place.region,
      place.passages.slice(0, 8).map((passage) => ({ label: formatPassage(passage) })),
    )
    notifyMap('Place card ready')
  }
  const shareRoute = async () => {
    if (!activeCharacter) return
    await shareMapCard(
      activeCharacter.name,
      `${activeCharacter.era} · ${path.length} stops`,
      path.map((stop) => ({
        label: stop.event.label,
        detail: `${stop.place?.name ?? ''}${stop.event.approxDate ? ` · ${stop.event.approxDate}` : ''}`,
      })),
    )
    notifyMap('Route card ready')
  }

  const focusHandledRef = useRef(false)
  useEffect(() => {
    if (!focusPlace) return
    // Wait for whichever surface will actually render before consuming:
    // the Google instance pans the camera to the pulse; the fallback (a
    // real load failure, not just a slow first paint) marks the place via
    // the active pin. Consuming before the map exists — the old native
    // path skipped the mapRef wait — set the pulse but never moved the
    // camera, so the highlight landed off-screen.
    if (!loadError && !mapRef.current) return
    const place = getPlace(focusPlace.id)
    // Hold the focus while the place catalog is still loading — consuming it
    // here dropped the jump entirely and the map fell back to its derived
    // default place, which is how taps landed on the wrong location.
    if (!place && !allPlaces.length) return
    if (place) {
      // Camera choreography is owned below — selectSidebarPlace's own
      // ensurePlaceVisible pan+glide would run a second competing animation.
      selectSidebarPlace(focusPlace.id, false)
      setMapPulse({ lat: place.lat, lng: place.lng, ts: Date.now() })
      // Wayfinder jumps land dead center at bird's-eye height — not just
      // "inside the current bounds" like a casual pin tap. The zoom glides
      // in single steps (same feel as the character-path travel) so the
      // arrival reads as a swoop, not a cut. The pulse persists until the
      // next selection replaces it.
      const map = mapRef.current
      if (map) {
        map.panTo({ lat: place.lat, lng: place.lng })
        const glideTo = (target: number) => {
          const z = map.getZoom() ?? target
          if (Math.abs(z - target) < 0.5) {
            map.setZoom(target)
            scheduleStripCenter({ lat: place.lat, lng: place.lng })
            return
          }
          window.setTimeout(() => {
            map.setZoom(z + Math.sign(target - z))
            glideTo(target)
          }, 180)
        }
        glideTo(12)
      }
      focusHandledRef.current = true
    }
    onFocusConsumed()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPlace, mapReady, loadError, allPlaces])

  // Character focus — same pattern as focusPlace, but the dock handles the
  // camera story (the route + first stop drive what's shown).
  useEffect(() => {
    if (!focusCharacter) return
    if (!loadError && !mapRef.current) return
    const character = getCharacter(focusCharacter.id)
    // Hold the focus while the character catalog is still loading.
    if (!character && !getAllCharacters().length) return
    if (character) selectCharacter(character, 'search')
    onFocusCharacterConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCharacter, mapReady, loadError])

  // The sidebar opening shrinks the canvas by a third — without a resize
  // event Google's projection goes stale and the pulse appears to drift.
  // After the transition settles, resize then gently re-center on any
  // freshly-pinned pulse so the highlight lands centered in the new
  // viewport. A restored (old-ts) pulse only triggers the resize.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const id = window.setTimeout(() => {
      google.maps.event.trigger(map, 'resize')
      if (mapPulse && Date.now() - mapPulse.ts < 5000) {
        map.panTo({ lat: mapPulse.lat, lng: mapPulse.lng })
        scheduleStripCenter({ lat: mapPulse.lat, lng: mapPulse.lng })
      }
    }, 340)
    return () => window.clearTimeout(id)
  }, [sidebarOpen, mapPulse, mapReady])

  useEffect(() => {
    mapRef.current?.setOptions(getMapOptions(baseLayer, theme, pitchBlack))
  }, [baseLayer, theme, pitchBlack, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !allPlacesBounds || didInitialFitRef.current || focusPlace || focusHandledRef.current) return
    didInitialFitRef.current = true
    map.fitBounds(allPlacesBounds)
  }, [allPlacesBounds, mapReady, focusPlace])

  const selectCharacter = (character: Character, source: 'map' | 'search' = 'search', returnPlaceId?: string) => {
    setActiveCharacter(character)
    setSelectionSource(source)
    setDockReturnPlaceId(returnPlaceId ?? null)
    onQuery('')
    const first = getCharacterPath(character)[0]
    if (first?.place) {
      setMapActivePlaceId(first.place.id)
      setSidebarPlaceId(first.place.id)
    }
  }

  const returnToDockPlace = () => {
    const place = dockReturnPlace
    setActiveCharacter(null)
    setDockReturnPlaceId(null)
    if (place) {
      setSidebarPlaceId(place.id)
      setMapActivePlaceId(place.id)
      setSelectionSource('search')
    }
  }

  const visiblePassages = useMemo(
    () => (sidebarPlace ? getPassagesForPlace(sidebarPlace, all, 8) : []),
    [sidebarPlace, all],
  )
  const nearbyPlaces = useMemo(
    () => allPlaces.filter((p) => p.id !== sidebarPlace?.id).slice(0, 10),
    [allPlaces, sidebarPlace],
  )
  const center = useMemo(
    () => (activeEra && eraPlaces.length ? getFallbackCenter(eraPlaces) : mapCenter),
    [activeEra, eraPlaces, mapCenter],
  )
  const pathCoords = useMemo(
    () =>
      path
        .slice(0, stopIndex + 1)
        .map((s) => (s.place ? { lat: s.place.lat, lng: s.place.lng } : null))
        .filter((c): c is { lat: number; lng: number } => c !== null),
    [path, stopIndex],
  )
  // Stable option/container objects — a fresh object every render makes the
  // maps wrapper re-run setOptions (style churn) on every keystroke/hover.
  const mapContainerStyle = useMemo(() => ({ width: '100%', height: '100%' }), [])
  // The map's center/zoom props only define the mount position — afterwards
  // the camera belongs to the user (and to explicit pan/fit effects).
  const initialMapCenter = useMemo(
    () => (initialCamera ? { lat: initialCamera.lat, lng: initialCamera.lng } : center),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const initialMapZoom = useRef(initialCamera?.zoom ?? 2).current
  const mapOptions = useMemo(
    () => ({
      ...getMapOptions(baseLayer, theme, pitchBlack),
      minZoom: 1,
      maxZoom: 18,
      ...(allPlacesBounds
        ? { restriction: { latLngBounds: allPlacesBounds, strictBounds: false } }
        : {}),
    }),
    [baseLayer, theme, pitchBlack, allPlacesBounds],
  )
  const routePolylineOptions = useMemo(
    () => ({ strokeColor: palette.route, strokeOpacity: 0.9, strokeWeight: 3 }),
    [palette],
  )
  useEffect(() => {
    // A queued or just-landed Wayfinder jump owns the camera — fitting the
    // era bounds here redirected mid-pan and flew the map past the pulse.
    if (!activeEra || !mapRef.current || !eraPlaces.length || focusPlace || focusHandledRef.current) return
    const lats = eraPlaces.map((place) => place.lat)
    const lngs = eraPlaces.map((place) => place.lng)
    mapRef.current.fitBounds(
      {
        north: Math.max(...lats),
        south: Math.min(...lats),
        east: Math.max(...lngs),
        west: Math.min(...lngs),
      },
      56,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEra, eraPlaces, mapReady, focusPlace])
  // Lite map for low-spec devices: the custom FallbackMapView instead
  // of Google Maps — and the Google JS bundle is never even downloaded.
  // Users can override either way; the choice persists.
  const [mapMode, setMapMode] = useState<'auto' | 'lite' | 'google'>(() => {
    try {
      const v = localStorage.getItem('ric-map-mode')
      return v === 'lite' || v === 'google' ? v : 'auto'
    } catch {
      return 'auto'
    }
  })
  const liteMapForced = mapMode === 'lite' || (mapMode === 'auto' && isLowSpecDevice())
  const useFallbackMap = liteMapForced || loadError || !isLoaded

  return (
    <div className={`panel map-layout ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`} style={mapLayoutStyle}>
      <div className="map-grid">
        <section className="map-canvas-card">
          {searchResultsHost ? createPortal(searchResultsContent(), searchResultsHost) : null}

          <div className="map-canvas map-canvas-google">
            {!liteMapForced && <GoogleMapLoader onStatus={setGoogleStatus} />}
            {activeEra && (
              <div className="map-era-info">
                <strong>{activeEra.label}</strong>
                <span>{activeEra.blurb}</span>
                <small>{eraPlaces.length} places in this era · select All to restore the whole map</small>
              </div>
            )}
            <div className="map-era-filter" aria-label="Filter places by era">
              <button type="button" className={eraFilter === 'all' ? 'active' : ''} title="Show every place" onClick={() => setEraFilter('all')}>
                All · {visiblePlaces.length}
              </button>
              {MAP_ERAS.map((era) => (
                <button key={era.id} type="button" className={eraFilter === era.id ? 'active' : ''} title={era.blurb} onClick={() => setEraFilter(era.id)}>
                  {era.label} · {eraCounts[era.id] ?? 0}
                </button>
              ))}
              <button type="button" className={`map-era-modern ${showModernNames ? 'active' : ''}`} onClick={() => setShowModernNames((v) => !v)}>
                Modern names
              </button>
            </div>
            {mapToast && <div className="map-toast">{mapToast}</div>}
            <button type="button" className="map-reset-btn" title="Reset view to all places" onClick={resetMapView}>
              <Maximize2 size={14} /> Reset
            </button>
            <button
              type="button"
              className="map-reset-btn"
              style={{ left: '7.5rem' }}
              title={liteMapForced ? 'Lite map is on (automatic on low-spec devices) — switch to Google Maps' : 'Switch to the lightweight lite map (no Google Maps download)'}
              onClick={() => {
                const next = liteMapForced ? 'google' : 'lite'
                setMapMode(next)
                try { localStorage.setItem('ric-map-mode', next) } catch { /* non-persistent */ }
              }}
            >
              {liteMapForced ? 'Use Google map' : 'Use lite map'}
            </button>
            {useFallbackMap ? (
              <FallbackMapView
                places={eraPlaces}
                activePlaceId={mapActivePlace?.id}
                relevantIds={relevantIds}
                pathPoints={pathCoords}
                center={center}
                focus={mapPulse}
                onSelect={selectPlace}
                theme={theme}
                modernNames={showModernNames}
                initialPan={mapViewSnapshot?.fallback?.pan}
                initialScale={mapViewSnapshot?.fallback?.scale}
                onViewChange={handleFallbackView}
                onBackgroundClick={() => setSelectionSource('map')}
                resetKey={fallbackResetKey}
              />
            ) : null}
            {loadError && !isNativePlatform && !useFallbackMap && <div className="empty">{t('mapLoadError')}</div>}
            {!useFallbackMap && !isLoaded && (
              <div className="empty loading">
                <Loader2 className="spin" size={18} /> {t('loading')}
              </div>
            )}
            {isLoaded && !useFallbackMap && !allPlaces.length && (
              <div className="empty loading">
                <Loader2 className="spin" size={18} /> Loading places…
              </div>
            )}
            {isLoaded && !useFallbackMap && allPlaces.length > 0 && (<>
              <div className="map-base-control">
                <select
                  aria-label="Base map"
                  value={baseLayer}
                  onChange={(e) => setBaseLayer(e.target.value as MapBaseLayer)}
                >
                  {BASE_LAYERS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <div className="map-filter-pills">
                  {[
                    { id: 'places', label: 'Places', active: showPlaceMarkers, toggle: setShowPlaceMarkers },
                    { id: 'regions', label: 'Regions', active: showRegions, toggle: setShowRegions },
                    { id: 'roads', label: 'Roads', active: showRoutes, toggle: setShowRoutes },
                    { id: 'context', label: 'Context', active: showGeo, toggle: setShowGeo },
                  ].map((pill) => {
                    const isActive = pill.active
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => pill.toggle(!isActive)}
                        className={`map-filter-pill${isActive ? ' on' : ''}`}
                      >
                        {pill.label}
                      </button>
                    )
                  })}
                </div>
              </div>
              <GoogleMap
                mapContainerStyle={mapContainerStyle}
                center={initialMapCenter}
                zoom={initialMapZoom}
                options={mapOptions}
                onClick={() => setSelectionSource('map')}
                onIdle={trackCamera}
                onLoad={(map) => {
                  mapRef.current = map
                  setMapReady(true)
                }}
              >
                {showPlaceMarkers && (
                  <MapMarkers
                    places={eraPlaces}
                    palette={palette}
                    theme={theme}
                    relevantIds={relevantIds}
                    activePlaceId={mapActivePlace?.id}
                    onSelect={selectPlace}
                    onPlaceContext={openMapCtx}
                    modernNames={showModernNames}
                  />
                )}
                {pathCoords.length > 1 && (
                  <Polyline
                    path={pathCoords}
                    options={routePolylineOptions}
                  />
                )}
                {path.length > 1 && path[stopIndex]?.place && (
                  <Marker
                    position={{ lat: path[stopIndex].place.lat, lng: path[stopIndex].place.lng }}
                    icon={{
                      path: google.maps.SymbolPath.CIRCLE,
                      scale: 7,
                      fillColor: palette.route,
                      fillOpacity: 1,
                      strokeColor: '#ffffff',
                      strokeWeight: 2,
                    }}
                    zIndex={1200}
                  />
                )}
                {mapPulse && (
                  <MapPulse
                    key={mapPulse.ts}
                    position={{ lat: mapPulse.lat, lng: mapPulse.lng }}
                    color={palette.pulse}
                  />
                )}
                <MapRegions show={showRegions} theme={theme} selectedRegionIds={selectedRegionIds} />
                <MapRoutes show={showRoutes} theme={theme} selectedRouteIds={selectedRouteIds} />
                <MapGeoData show={showGeo} theme={theme} />
              </GoogleMap>
              {mapCtx && (
                <div
                  className="wf-ctx-menu"
                  style={{ top: mapCtx.y, left: mapCtx.x }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div className="wf-ctx-ref">
                    {mapCtx.place.name}
                    {mapCtx.place.region ? ` · ${mapCtx.place.region}` : ''}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      selectPlace(mapCtx.place.id)
                      setMapCtx(null)
                    }}
                  >
                    View place
                  </button>
                  {(() => {
                    const first = getPassagesForPlace(mapCtx.place, all, 1)[0]
                    return first ? (
                      <button
                        type="button"
                        onClick={() => {
                          onAddToSermon?.(first.id)
                          setMapCtx(null)
                        }}
                      >
                        Add {first.bookName} {first.chapter}:{first.verse} to sermon
                      </button>
                    ) : null
                  })()}
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        void navigator.clipboard?.writeText(mapCtx.place.name)
                      } catch {
                        /* clipboard unavailable */
                      }
                      setMapCtx(null)
                    }}
                  >
                    Copy name
                  </button>
                </div>
              )}
              <div
                style={{
                  position: 'absolute',
                  bottom: '0.75rem',
                  left: '0.75rem',
                  zIndex: 10,
                }}
              >
                <MapRegionLegend
                  visible={showRegions}
                  theme={theme}
                  selectedIds={selectedRegionIds}
                  onSelectedIdsChange={setSelectedRegionIds}
                />
              </div>
              <div
                style={{
                  position: 'absolute',
                  bottom: '0.75rem',
                  right: '0.75rem',
                  zIndex: 10,
                }}
              >
                <MapRouteLegend
                  visible={showRoutes}
                  theme={theme}
                  selectedIds={selectedRouteIds}
                  onSelectedIdsChange={setSelectedRouteIds}
                />
              </div>
          </>)}
          </div>
        </section>

          <aside ref={sidebarRef} className={`map-sidebar ${sidebarOpen ? 'open' : 'closed'} ${sidebarRevealing ? 'revealing' : ''}`} aria-hidden={!sidebarOpen}>
            <div className="map-sidebar-inner">
              {activeCharacter ? (
                <EntityDock
                  hero={
                  <div key={`char-${activeCharacter.id}`} className="map-location-card map-card-pop">
                    <div className="map-location-region">{activeCharacter.era}</div>
                    <h3>{activeCharacter.name}</h3>
                    <p>{activeCharacter.summary}</p>
                    {activeCharacter.approxDateRange && (
                      <div className="map-passage-list">
                        <span className="map-passage-tag">{activeCharacter.approxDateRange}</span>
                      </div>
                    )}
                    <div className="map-card-actions">
                      {dockReturnPlace && (
                        <button className="secondary" onClick={returnToDockPlace}>
                          <ChevronLeft size={14} /> {t('backToPlace', { place: dockReturnPlace.name })}
                        </button>
                      )}
                      <button className="secondary" onClick={() => void shareRoute()}>
                        <Share2 size={14} /> Share route
                      </button>
                      <button className="secondary" onClick={() => setActiveCharacter(null)}>
                        <X size={14} /> {t('clearCharacter')}
                      </button>
                    </div>
                  </div>
                  }
                  tabs={characterDockTabs}
                  activeTab={activeDockTab(characterDockTabs)}
                  onTabChange={setMapDockTab}
                >
                  {activeDockTab(characterDockTabs) === 'overview' && (
                    <WikiMediaCard
                      key={`char-wiki-${activeCharacter.id}`}
                      id={activeCharacter.id}
                      title={activeCharacter.name}
                      passages={activeCharacter.events.flatMap((event) => event.passages).slice(0, 4)}
                    />
                  )}

                  {activeDockTab(characterDockTabs) === 'dictionary' && (
                    <DictionaryCard entry={characterDictEntry} />
                  )}

                  {activeDockTab(characterDockTabs) === 'timeline' && (
                  <div className="map-list-card character-timeline-card">
                    <h4>{t('characterTimeline')}</h4>
                    <div className="timeline-controls">
                      <button type="button" onClick={() => setPlaying((p) => !p)} disabled={path.length < 2}>
                        {playing ? <Pause size={16} /> : <Play size={16} />} {playing ? t('pausePath') : t('playPath')}
                      </button>
                    </div>
                    <div className="timeline-track">
                      {path.map((stop, i) => (
                        <button
                          key={i}
                          type="button"
                          className={`timeline-stop ${i === stopIndex ? 'active' : ''} ${i <= stopIndex ? 'visited' : ''}`}
                          onClick={() => jumpToStop(i)}
                        >
                          <span className="timeline-stop-index">{i + 1}</span>
                          <span className="timeline-stop-body">
                            <span className="timeline-stop-label">{stop.event.label}</span>
                            <small>{stop.place?.name}{stop.event.approxDate ? ` \u2022 ${stop.event.approxDate}` : ''}</small>
                            {stop.event.dateViews && stop.event.dateViews.length > 0 && (
                              <span className="timeline-date-views">
                                {stop.event.dateViews.map((view, viewIndex) => (
                                  <span key={viewIndex} className="timeline-date-view" title={view.notes}>
                                    {view.label}: {view.approxDate}
                                  </span>
                                ))}
                              </span>
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="map-disclaimer">{t('dateDisclaimer')}</div>
                  </div>
                  )}
                </EntityDock>
              ) : sidebarPlace ? (
                <EntityDock
                  hero={
                  <div key={`place-${sidebarPlace.id}`} className="map-location-card map-card-pop">
                    <div className="map-location-region">{sidebarPlace.region}</div>
                    <h3>{sidebarPlace.name}</h3>
                    {showModernNames && sidebarPlace.modernName && <div className="map-modern-name">Modern: {sidebarPlace.modernName}</div>}
                    <p>{sidebarPlace.description}</p>
                    {visiblePassages.length === 0 && (
                      <div className="map-passage-list">
                        {sidebarPlace.passages.slice(0, 4).map((passage, i) => (
                          <span key={i} className="map-passage-tag">{passage.book} {passage.startChapter}</span>
                        ))}
                      </div>
                    )}
                    {selectedVerse && relevantIds.has(sidebarPlace.id) ? (
                      <div className="map-location-context">{selectedVerse.bookName} {selectedVerse.chapter}:{selectedVerse.verse}</div>
                    ) : (
                      <div className="map-location-context">{t('tapAPlace')}</div>
                    )}
                    <div className="map-card-actions">
                      <button className="secondary" onClick={() => void sharePlace(sidebarPlace)}>
                        <Share2 size={14} /> Share card
                      </button>
                      <button className="secondary" onClick={() => void copyPlaceLink(sidebarPlace)}>
                        <Copy size={14} /> Copy link
                      </button>
                    </div>
                  </div>
                  }
                  tabs={placeDockTabs}
                  activeTab={activeDockTab(placeDockTabs)}
                  onTabChange={setMapDockTab}
                >
                  {activeDockTab(placeDockTabs) === 'overview' && (
                    <>
                      <div className="map-list-card place-facts-card">
                        <h4><Info size={14} /> {t('placeFacts')}</h4>
                        <dl className="place-facts">
                          <div className="place-fact"><dt>{t('region')}</dt><dd>{sidebarPlace.region}</dd></div>
                          {sidebarPlace.modernName && (
                            <div className="place-fact"><dt>{t('modernName')}</dt><dd>{sidebarPlace.modernName}</dd></div>
                          )}
                          {sidebarPlace.category && (
                            <div className="place-fact"><dt>{t('category')}</dt><dd>{sidebarPlace.category}</dd></div>
                          )}
                          {sidebarPlace.aliases && sidebarPlace.aliases.length > 0 && (
                            <div className="place-fact"><dt>{t('aliases')}</dt><dd>{sidebarPlace.aliases.join(', ')}</dd></div>
                          )}
                          <div className="place-fact"><dt>{t('coordinates')}</dt><dd>{sidebarPlace.lat.toFixed(2)}°, {sidebarPlace.lng.toFixed(2)}°</dd></div>
                          <div className="place-fact"><dt>{t('passagesLabel')}</dt><dd>{sidebarPlace.passages.length}</dd></div>
                          {placePleiades && (
                            <div className="place-fact">
                              <dt>Pleiades</dt>
                              <dd>
                                <a href={placePleiades.uri} target="_blank" rel="noreferrer" title={placePleiades.snippet}>
                                  {placePleiades.title} <ExternalLink size={11} />
                                </a>
                              </dd>
                            </div>
                          )}
                          {placeHlp && (
                            <div className="place-fact">
                              <dt>{t('sitePhotos')}</dt>
                              <dd>
                                <a href={placeHlp.url} target="_blank" rel="noreferrer">
                                  HolyLandPhotos.org <ExternalLink size={11} />
                                </a>
                              </dd>
                            </div>
                          )}
                          {placeEras.length > 0 && (
                            <div className="place-fact place-fact-eras">
                              <dt>{t('eras')}</dt>
                              <dd>{placeEras.map((era) => <span key={era.id} className="map-passage-tag" title={era.blurb}>{era.label}</span>)}</dd>
                            </div>
                          )}
                        </dl>
                      </div>

                      {placeEvents.length > 0 && (
                        <div className="map-list-card place-events-card">
                          <h4><Users size={14} /> {t('eventsHere')}</h4>
                          <div className="place-events-list">
                            {placeEvents.map(({ character, event }, i) => (
                              <button
                                key={`${character.id}-${i}`}
                                type="button"
                                className="place-event-row"
                                onClick={() => selectCharacter(character, 'search', sidebarPlace.id)}
                                title={`${t('characterTimeline')} — ${character.name}`}
                              >
                                <span className="place-event-char">{character.name}</span>
                                <span className="place-event-body">
                                  <span className="place-event-label">{event.label}</span>
                                  {event.approxDate && <small>{event.approxDate}</small>}
                                </span>
                                {event.passages[0] && <span className="map-passage-tag">{formatPassage(event.passages[0])}</span>}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <WikiMediaCard
                        key={`place-wiki-${sidebarPlace.id}`}
                        id={sidebarPlace.id}
                        title={sidebarPlace.name}
                        passages={sidebarPlace.passages.slice(0, 4)}
                      />
                    </>
                  )}

                  {activeDockTab(placeDockTabs) === 'dictionary' && (
                    <DictionaryCard entry={placeDictEntry} />
                  )}

                  {activeDockTab(placeDockTabs) === 'people' && placeCharacters.length > 0 && (
                    <div className="map-list-card">
                      <h4><Users size={14} /> {t('characters')}</h4>
                      <div className="map-place-list">
                        {placeCharacters.map((c) => (
                          <button key={c.id} className="map-place-chip" onClick={() => selectCharacter(c, 'search', sidebarPlace.id)}>
                            <span>{c.name}</span>
                            <small>{c.era}</small>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeDockTab(placeDockTabs) === 'passages' && (
                  <div className="map-list-card">
                    <h4>{t('relatedPassages')}</h4>
                    <div className="map-verse-list">
                      {visiblePassages.length ? visiblePassages.map((verse) => (
                        <div key={verse.id} className={`map-verse-card ${selectedId === verse.id ? 'active' : ''}`} onClick={() => onSelect(verse.id)}>
                          <div className="verse-ref">{verse.bookName} {verse.chapter}:{verse.verse}</div>
                          <div className="verse-text">{verse.text}</div>
                        </div>
                      )) : <div className="empty">{t('readerEmpty')}</div>}
                    </div>
                  </div>
                  )}

                  {activeDockTab(placeDockTabs) === 'nearby' && (
                  <div className="map-list-card">
                    <h4>{t('featuredPlaces')}</h4>
                    <div className="map-place-list">
                      {nearbyPlaces.map((place) => (
                        <button key={place.id} className={`map-place-chip ${place.id === sidebarPlace?.id ? 'active' : ''}`} onClick={() => selectSidebarPlace(place.id)}>
                          <span>{place.name}</span>
                          <small>{place.region}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                  )}
                </EntityDock>
              ) : null}
            </div>
          </aside>
      </div>
    </div>
  )
}






