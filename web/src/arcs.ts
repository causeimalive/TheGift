import type { Verse } from './types'

// Arcing (Biblearc-style clause analysis): a passage is broken into phrases
// (propositions); each phrase carries an indent expressing subordination and a
// relation label describing how it supports/extends its parent clause.

export type ArcRelationGroup = 'coordinate' | 'subordinate' | 'discourse'

export interface ArcRelationDef {
  id: string
  code: string
  name: string
  hint: string
  group: ArcRelationGroup
}

export const ARC_RELATIONS: ArcRelationDef[] = [
  { id: 'series', code: 'S', name: 'Series', hint: 'Coordinate items of equal weight', group: 'coordinate' },
  { id: 'progression', code: 'P', name: 'Progression', hint: 'Steps advancing the thought or narrative', group: 'coordinate' },
  { id: 'alternative', code: 'A', name: 'Alternative', hint: 'Either/or options', group: 'coordinate' },
  { id: 'comparison', code: 'Cf', name: 'Comparison', hint: 'Like/unlike analogies', group: 'coordinate' },
  { id: 'negativePositive', code: '-/+', name: 'Negative–Positive', hint: 'Not this, but that', group: 'coordinate' },
  { id: 'ground', code: 'G', name: 'Ground', hint: 'Reason or basis for the parent claim', group: 'subordinate' },
  { id: 'inference', code: 'Inf', name: 'Inference', hint: 'Conclusion drawn from the parent', group: 'subordinate' },
  { id: 'purpose', code: 'Pur', name: 'Purpose', hint: 'Goal of the action ("so that", "in order to")', group: 'subordinate' },
  { id: 'means', code: 'M', name: 'Means', hint: 'How the action is accomplished', group: 'subordinate' },
  { id: 'result', code: 'Res', name: 'Result', hint: 'Outcome produced by the action', group: 'subordinate' },
  { id: 'explanation', code: 'Exp', name: 'Explanation', hint: 'Restates or unfolds the parent idea', group: 'subordinate' },
  { id: 'condition', code: 'If', name: 'Condition', hint: '"If…then" contingency', group: 'subordinate' },
  { id: 'concession', code: 'Csv', name: 'Concession', hint: 'Granted point before the main claim', group: 'subordinate' },
  { id: 'temporal', code: 'T', name: 'Temporal', hint: 'When / while / until framing', group: 'subordinate' },
  { id: 'locative', code: 'L', name: 'Locative', hint: 'Where it happens', group: 'subordinate' },
  { id: 'questionAnswer', code: 'Q-A', name: 'Question–Answer', hint: 'Rhetorical question and reply', group: 'discourse' },
  { id: 'situationResponse', code: 'Sit-R', name: 'Situation–Response', hint: 'Circumstance and the reply to it', group: 'discourse' },
  { id: 'generalSpecific', code: 'G-S', name: 'General–Specific', hint: 'Broad claim then particulars', group: 'discourse' },
]

export function arcRelationDef(id: string | null | undefined): ArcRelationDef | null {
  if (!id) return null
  return ARC_RELATIONS.find((r) => r.id === id) ?? null
}

export interface ArcNode {
  id: string
  text: string
  indent: number
  relation: string | null
  verse?: number
}

export interface ArcDoc {
  id: string
  title: string
  reference: string
  book: string
  bookName: string
  chapter: number
  fromVerse: number
  toVerse: number
  translation: string
  verseIds: string[]
  nodes: ArcNode[]
  createdAt: string
  updatedAt: string
}

const ARCS_KEY = 'bible.arcs'

function read(): ArcDoc[] {
  try {
    return JSON.parse(localStorage.getItem(ARCS_KEY) || '[]')
  } catch {
    return []
  }
}

export function getArcs(): ArcDoc[] {
  return read().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function getArc(id: string): ArcDoc | undefined {
  return read().find((a) => a.id === id)
}

export function saveArc(doc: ArcDoc): ArcDoc[] {
  const next = doc
  next.updatedAt = new Date().toISOString()
  const all = read()
  const idx = all.findIndex((a) => a.id === next.id)
  if (idx >= 0) all[idx] = next
  else all.push(next)
  try {
    localStorage.setItem(ARCS_KEY, JSON.stringify(all))
  } catch {
    /* storage unavailable */
  }
  return getArcs()
}

export function deleteArc(id: string): ArcDoc[] {
  const all = read().filter((a) => a.id !== id)
  try {
    localStorage.setItem(ARCS_KEY, JSON.stringify(all))
  } catch {
    /* storage unavailable */
  }
  return getArcs()
}

export function arcNodeId(): string {
  return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

export function arcDocId(): string {
  return `arc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

// Breaks at punctuation, then before discourse connectives once the clause has
// some weight — keeps connectives attached to the clause they introduce, the
// way arcing treats "for", "so that", "because" as proposition heads.
const CONNECTIVES = new Set([
  'for', 'that', 'because', 'therefore', 'wherefore', 'but', 'and', 'if', 'then',
  'when', 'where', 'which', 'who', 'whom', 'whose', 'as', 'since', 'though',
  'although', 'yet', 'lest', 'until', 'unless', 'so', 'nor', 'or', 'howbeit',
  'nevertheless', 'notwithstanding', 'seeing', 'insomuch', 'whereby', 'wherein',
])

export function splitVerseText(text: string): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ')
  const phrases: string[] = []
  let buf: string[] = []
  const flush = () => {
    const s = buf.join(' ').trim()
    if (s) phrases.push(s)
    buf = []
  }
  for (const word of words) {
    const lead = /^[(“"']/.test(word)
    if (buf.length >= 4 && CONNECTIVES.has(word.toLowerCase().replace(/[^a-z']/g, ''))) flush()
    buf.push(word)
    if (/[,;:—–)\].!?;]["'”)]*$/.test(word) && buf.length > 1) flush()
    else if (lead && buf.length > 4) flush()
  }
  flush()
  return phrases
}

export interface ArcSeed {
  verseIds: string[]
  ts: number
}

export function arcDocFromVerses(verses: Verse[]): ArcDoc {
  const first = verses[0]
  const last = verses[verses.length - 1]
  const nodes: ArcNode[] = []
  for (const v of verses) {
    const phrases = splitVerseText(v.text)
    phrases.forEach((text, i) => {
      nodes.push({ id: arcNodeId(), text, indent: 0, relation: null, verse: i === 0 ? v.verse : undefined })
    })
  }
  const reference = first.id === last.id
    ? `${first.bookName} ${first.chapter}:${first.verse}`
    : `${first.bookName} ${first.chapter}:${first.verse}–${last.chapter === first.chapter ? last.verse : `${last.chapter}:${last.verse}`}`
  return {
    id: arcDocId(),
    title: reference,
    reference,
    book: first.book,
    bookName: first.bookName,
    chapter: first.chapter,
    fromVerse: first.verse,
    toVerse: last.verse,
    translation: first.translation,
    verseIds: verses.map((v) => v.id),
    nodes,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

export interface ArcTree {
  node: ArcNode
  children: ArcTree[]
}

// Turns the flat indented list into a tree: children are the contiguous run
// of deeper-indented nodes following a node, up to the next peer or outdent.
export function treeifyArcNodes(nodes: ArcNode[]): ArcTree[] {
  const roots: ArcTree[] = []
  const stack: ArcTree[] = []
  for (const node of nodes) {
    const entry: ArcTree = { node, children: [] }
    while (stack.length && stack[stack.length - 1].node.indent >= node.indent) stack.pop()
    if (stack.length === 0) roots.push(entry)
    else stack[stack.length - 1].children.push(entry)
    stack.push(entry)
  }
  return roots
}
