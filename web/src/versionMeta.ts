// Translation profiles for the Wayfinder version cross — year, translation
// philosophy, and tradition shown on version star cards. The catalog only
// carries name/abbreviation/language, so profiles resolve by id first and
// fall back to name patterns for the wider catalog.

export type VersionMeta = {
  year?: string
  /** e.g. "Word-for-word", "Balanced", "Thought-for-thought", "Paraphrase" */
  philosophy?: string
  /** e.g. "KJV tradition", "NESV lineage" */
  family?: string
}

type Pattern = { match: RegExp; meta: VersionMeta }

// Id-keyed entries — locals and the YouVersion ids we're sure of.
const BY_ID: Record<number, VersionMeta> = {
  [-1]: { year: '1611', philosophy: 'Word-for-word', family: 'KJV tradition' },
  [-2]: { year: '1996 · rev. 2015', philosophy: 'Thought-for-thought', family: 'NLT' },
}

// Name patterns, checked in order — first hit wins.
const BY_NAME: Pattern[] = [
  { match: /king james|\bKJV\b/i, meta: { year: '1611', philosophy: 'Word-for-word', family: 'KJV tradition' } },
  { match: /new king james|\bNKJV\b/i, meta: { year: '1982', philosophy: 'Word-for-word', family: 'KJV tradition' } },
  { match: /21st century king james|\bKJ21\b/i, meta: { year: '1994', philosophy: 'Word-for-word', family: 'KJV tradition' } },
  { match: /new international reader|\bNIrV\b/i, meta: { year: '1996', philosophy: 'Simplified English', family: 'NIV tradition' } },
  { match: /new international|\bNIV\b/i, meta: { year: '1978 · rev. 2011', philosophy: 'Balanced', family: 'NIV tradition' } },
  { match: /today'?s new international|\bTNIV\b/i, meta: { year: '2005', philosophy: 'Balanced', family: 'NIV tradition' } },
  { match: /english standard|\bESV\b/i, meta: { year: '2001 · rev. 2016', philosophy: 'Word-for-word', family: 'RSV lineage' } },
  { match: /new living|\bNLT\b/i, meta: { year: '1996 · rev. 2015', philosophy: 'Thought-for-thought', family: 'NLT' } },
  { match: /new american standard.*(2020|\b2020\b)/i, meta: { year: '2020', philosophy: 'Word-for-word', family: 'NASB' } },
  { match: /new american standard|\bNASB\b/i, meta: { year: '1971 · rev. 1995', philosophy: 'Word-for-word', family: 'NASB' } },
  { match: /new american bible|\bNABRE\b|\bNAB\b/i, meta: { year: '1970 · rev. 2011', philosophy: 'Balanced', family: 'Catholic editions' } },
  { match: /the message|\bMSG\b/i, meta: { year: '2002', philosophy: 'Paraphrase', family: 'Contemporary idiom' } },
  { match: /passion translation|\bTPT\b/i, meta: { year: '2017', philosophy: 'Paraphrase', family: 'Emotive rendering' } },
  { match: /amplified|\bAMP\b/i, meta: { year: '1965 · rev. 2015', philosophy: 'Expanded translation', family: 'Lockman' } },
  { match: /christian standard|\bCSB\b|holman/i, meta: { year: '2017', philosophy: 'Optimal equivalence', family: 'CSB' } },
  { match: /new revised standard.*(updated|\bNRSVue\b)/i, meta: { year: '2021', philosophy: 'Word-for-word', family: 'RSV lineage' } },
  { match: /new revised standard|\bNRSV\b/i, meta: { year: '1989', philosophy: 'Word-for-word', family: 'RSV lineage' } },
  { match: /revised standard|\bRSV\b/i, meta: { year: '1952', philosophy: 'Word-for-word', family: 'RSV lineage' } },
  { match: /american standard|\bASV\b/i, meta: { year: '1901', philosophy: 'Word-for-word', family: 'KJV tradition' } },
  { match: /world english|\bWEB\b/i, meta: { year: '2000', philosophy: 'Word-for-word', family: 'ASV revision' } },
  { match: /good news|today'?s english|\bGNT\b|\bTEV\b/i, meta: { year: '1976', philosophy: 'Thought-for-thought', family: 'Dynamic equivalence' } },
  { match: /contemporary english|\bCEV\b/i, meta: { year: '1995', philosophy: 'Thought-for-thought', family: 'Dynamic equivalence' } },
  { match: /new century|\bNCV\b/i, meta: { year: '1991', philosophy: 'Thought-for-thought', family: 'Simplified English' } },
  { match: /god'?s word|\bGW\b/i, meta: { year: '1995', philosophy: 'Balanced', family: 'Natural equivalence' } },
  { match: /new english translation|\bNET\b/i, meta: { year: '2005', philosophy: 'Balanced', family: 'Translator notes' } },
  { match: /common english|\bCEB\b/i, meta: { year: '2011', philosophy: 'Balanced', family: 'Ecumenical' } },
  { match: /new jerusalem|\bNJB\b/i, meta: { year: '1985', philosophy: 'Balanced', family: 'Catholic editions' } },
  { match: /douay|rheims|\bDRC\b/i, meta: { year: '1899', philosophy: 'Word-for-word', family: 'Vulgate tradition' } },
  { match: /young'?s literal|\bYLT\b/i, meta: { year: '1862', philosophy: 'Word-for-word', family: 'Literal rendering' } },
  { match: /bible in basic english|\bBBE\b/i, meta: { year: '1965', philosophy: 'Simplified English', family: 'Limited vocabulary' } },
  { match: /easy.to.read|\bERV\b|\bEASY\b/i, meta: { year: '2006', philosophy: 'Simplified English', family: 'Limited vocabulary' } },
  { match: /complete jewish|\bCJB\b/i, meta: { year: '1998', philosophy: 'Balanced', family: 'Messianic' } },
  { match: /tree of life|\bTLV\b/i, meta: { year: '2015', philosophy: 'Balanced', family: 'Messianic' } },
  { match: /orthodox jewish|\bOJB\b/i, meta: { year: '2008', philosophy: 'Word-for-word', family: 'Messianic' } },
  { match: /lexham english|\bLEB\b/i, meta: { year: '2012', philosophy: 'Word-for-word', family: 'Interlinear-informed' } },
  { match: /berean|world messianic|\bWMB\b/i, meta: { year: '2020', philosophy: 'Balanced', family: 'Open translation' } },
]

export function getVersionMeta(version: { id: number; name: string; abbreviation?: string }): VersionMeta | null {
  const byId = BY_ID[version.id]
  if (byId) return byId
  const hay = `${version.name} ${version.abbreviation ?? ''}`
  for (const p of BY_NAME) {
    if (p.match.test(hay)) return p.meta
  }
  return null
}

// Bundled local translations layered on the server catalog — KJV (-1)
// and NLT (-2 via the NLT.TO proxy). Used for version-count labels.
export const LOCAL_FALLBACK_VERSION_COUNT = 2
