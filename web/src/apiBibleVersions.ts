import type { VersionMenuEntry } from './bibleSources'
import { NLT_ATTRIBUTION } from './nlt'

// Bundled/streamed locals — KJV ships in bible.json. NLT streams from
// api.bible (Tyndale's api.nlt.to shuts down 2027-01-01; it remains a
// fallback source until then). Single source for both the reader picker
// and the Wayfinder sky so the two never drift.
export const LOCAL_KJV_VERSION: VersionMenuEntry = {
  id: -1,
  title: 'King James Version',
  localized_title: 'King James Version',
  abbreviation: 'KJV',
  localized_abbreviation: 'KJV',
  language_tag: 'en',
  copyright: 'Public domain',
}

export const LOCAL_NLT_VERSION: ApiBibleVersionEntry = {
  id: -2,
  apiBibleId: 'd6e14a625393b4da-01',
  title: 'New Living Translation',
  localized_title: 'New Living Translation',
  abbreviation: 'NLT',
  localized_abbreviation: 'NLT',
  language_tag: 'en',
  copyright: NLT_ATTRIBUTION,
}

// Synthetic (non-YouVersion) catalog entries for versions our API.Bible key
// can serve but YouVersion doesn't license to this app -- most importantly
// CSB and NKJV, all verified serving chapter content. Negative
// ids follow the -1 KJV / -2 NLT convention so they ride the local book
// navigation data and never hit the YouVersion books/chapters endpoints.
// (API.Bible NIV was dropped when the key was recreated -- YouVersion id
// 111 already serves NIV 2011, so the api.bible slot was redundant.)
export type ApiBibleVersionEntry = VersionMenuEntry & {
  apiBibleId: string
  // OT-only (JPS Tanakh) and NT-only (TCENT, F35, VBL) texts need their
  // book lists filtered -- otherwise the reader shows books that 404.
  canon?: 'ot' | 'nt'
}

const apiBible = (
  id: number,
  apiBibleId: string,
  title: string,
  abbreviation: string,
  opts: { language?: string; canon?: 'ot' | 'nt'; copyright?: string } = {},
): ApiBibleVersionEntry => ({
  id,
  apiBibleId,
  title,
  localized_title: title,
  abbreviation,
  localized_abbreviation: abbreviation,
  language_tag: opts.language ?? 'en',
  canon: opts.canon,
  copyright: opts.copyright,
})

export const API_BIBLE_VERSIONS: ApiBibleVersionEntry[] = [
  apiBible(-4, 'a556c5305ee15c3f-01', 'Christian Standard Bible', 'CSB', {
    copyright: '© Holman Bible Publishers',
  }),
  apiBible(-5, '63097d2a0a2f7db3-01', 'New King James Version', 'NKJV', {
    copyright: '© Thomas Nelson',
  }),
  apiBible(-6, '317e03834065a236-01', 'Berean Standard Bible', 'BSB'),
  apiBible(-7, '72f4e6dc683324df-01', 'World English Bible Updated', 'WEBU'),
  apiBible(-8, '01b29f4b342acc35-01', 'Literal Standard Version', 'LSV'),
  apiBible(-9, '06125adad2d5898a-01', 'American Standard Version', 'ASV'),
  apiBible(-10, '179568874c45066f-01', 'Douay-Rheims American 1899', 'DRA'),
  apiBible(-11, 'c315fa9f71d4af3a-01', 'Geneva Bible', 'GNV'),
  apiBible(-12, '40072c4a5aba4022-01', 'Revised Version 1885', 'RV'),
  apiBible(-13, '65eec8e0b60e656b-01', 'Free Bible Version', 'FBV'),
  apiBible(-14, '32339cf2f720ff8e-01', 'Text-Critical English New Testament', 'TCENT', { canon: 'nt' }),
  apiBible(-15, '2f0fd81d7b85b923-01', 'Family 35 New Testament', 'F35', { canon: 'nt' }),
  apiBible(-16, 'c89622d31b60c444-02', 'Orthodox Jewish Bible', 'TOJB'),
  apiBible(-17, 'bf8f1c7f3f9045a5-01', 'JPS Tanakh 1917', 'JPS', { canon: 'ot' }),
  apiBible(-18, '592420522e16049f-01', 'Reina-Valera 1909', 'RVR09', { language: 'es' }),
  apiBible(-19, '48acedcf8595c754-01', 'Palabra de Dios para ti', 'PDP', { language: 'es' }),
  apiBible(-20, 'b32b9d1b64b4ef29-01', 'Biblia en Español Sencillo', 'BES', { language: 'es' }),
]

// bible-api.com serves these for free with no key -- a plain menu entry is
// enough because bibleApiFallback already maps their titles to translation
// codes.
export const BIBLE_API_COM_VERSIONS: VersionMenuEntry[] = [
  {
    id: -21,
    title: 'Bible in Basic English',
    localized_title: 'Bible in Basic English',
    abbreviation: 'BBE',
    localized_abbreviation: 'BBE',
    language_tag: 'en',
    copyright: 'Public domain',
  },
  // YLT was here as id -22 but bible-api.com no longer serves it (404) and
  // api.bible doesn't carry it — removed rather than shipping a dead entry.
  {
    id: -23,
    title: 'Open English Bible',
    localized_title: 'Open English Bible',
    abbreviation: 'OEB',
    localized_abbreviation: 'OEB',
    language_tag: 'en',
    copyright: 'Public domain',
  },
]

export const EXTRA_VERSIONS: VersionMenuEntry[] = [...API_BIBLE_VERSIONS, ...BIBLE_API_COM_VERSIONS]

// The YouVersion catalog uses nonstandard abbreviations for several
// translations the extras also carry (NIV11/NIV, enggnv/GNV, TOJB2011/TOJB,
// engWEBUS/WEBU) — canonicalize so the same translation can't appear twice
// under different labels. Distinct editions stay distinct: NIVUK11 ≠ NIV,
// NASB1995 ≠ NASB2020, NIrV ≠ NIV.
const ABBR_CANON: Record<string, string> = {
  niv11: 'niv',
  enggnv: 'gnv',
  tojb2011: 'tojb',
  engwebus: 'webu',
  webus: 'webu',
}

export function canonVersionAbbr(abbr: string | undefined | null): string {
  const n = (abbr ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')
  return ABBR_CANON[n] ?? n
}

export function getApiBibleId(version: VersionMenuEntry | undefined): string | null {
  return (version as ApiBibleVersionEntry | undefined)?.apiBibleId ?? null
}
