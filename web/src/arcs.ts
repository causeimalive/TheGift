import type { Verse } from './types'
import { auth } from './firebase'
import { pullUserDoc, pushTombstone, pushUserDoc } from './syncOutbox'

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
  /** Set when this phrase comes from a version other than the study's primary translation. */
  translation?: string
  /** Analyst observation attached to the immutable scripture phrase. */
  annotation?: string
  /** Marks user-shaped segmentation or legacy customized nodes. Scripture
   *  wording itself is not editable; annotations belong in `annotation`. */
  edited?: boolean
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

export const ARCS_CHANGED_EVENT = 'abide-arcs-changed'
const LEGACY_ARCS_KEY = 'bible.arcs'
const arcsKey = (userId: string | null | undefined) => `abide-arcs-${userId ?? 'anonymous'}`

function notifyChanged() {
  try {
    window.dispatchEvent(new CustomEvent(ARCS_CHANGED_EVENT))
  } catch {
    /* non-DOM environment */
  }
}

function withoutUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withoutUndefined(item)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, withoutUndefined(item)]),
    ) as T
  }
  return value
}

function read(userId: string | null | undefined): ArcDoc[] {
  try {
    const key = arcsKey(userId)
    let raw = localStorage.getItem(key)
    if (!raw) {
      const legacy = localStorage.getItem(LEGACY_ARCS_KEY)
      if (legacy) {
        raw = legacy
        try {
          localStorage.setItem(key, legacy)
        } catch {
          /* storage unavailable */
        }
      }
    }
    const parsed = JSON.parse(raw || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (a: unknown): a is ArcDoc =>
        typeof a === 'object' && a !== null
        && typeof (a as { id?: unknown }).id === 'string'
        && typeof (a as { reference?: unknown }).reference === 'string'
        && Array.isArray((a as { nodes?: unknown }).nodes)
        && Array.isArray((a as { verseIds?: unknown }).verseIds),
    )
  } catch {
    return []
  }
}

export function persistArcs(userId: string | null | undefined, arcs: ArcDoc[]): void {
  const prev = read(userId)
  try {
    localStorage.setItem(arcsKey(userId), JSON.stringify(arcs))
  } catch {
    // Storage can be unavailable (private mode) — arcs become session-only.
  }

  const uid = auth.currentUser?.uid
  if (uid) {
    const prevById = new Map(prev.map((a) => [a.id, a]))
    const nextIds = new Set(arcs.map((a) => a.id))
    for (const arc of arcs) {
      const old = prevById.get(arc.id)
      if (!old || old.updatedAt !== arc.updatedAt) pushUserDoc(uid, 'arcs', withoutUndefined(arc))
    }
    for (const arc of prev) {
      if (!nextIds.has(arc.id)) { pushTombstone(uid, 'arcs', arc.id); pullUserDoc(uid, 'arcs', arc.id) }
    }
  }
  notifyChanged()
}

export function getArcs(userId: string | null | undefined): ArcDoc[] {
  return read(userId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function getArc(userId: string | null | undefined, id: string): ArcDoc | undefined {
  return read(userId).find((a) => a.id === id)
}

export function saveArc(userId: string | null | undefined, doc: ArcDoc): ArcDoc[] {
  const next = { ...doc, updatedAt: new Date().toISOString() }
  const all = read(userId)
  const idx = all.findIndex((a) => a.id === next.id)
  if (idx >= 0) all[idx] = next
  else all.push(next)
  persistArcs(userId, all)
  return getArcs(userId)
}

export function deleteArc(userId: string | null | undefined, id: string): ArcDoc[] {
  const all = read(userId).filter((a) => a.id !== id)
  persistArcs(userId, all)
  return getArcs(userId)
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
  verseIds?: string[]
  arcId?: string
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

export function arcDocAroundVerse(seedVerse: Verse, allVerses: Verse[]): ArcDoc {
  const neighbours = allVerses.filter(
    (v) => v.book === seedVerse.book && v.chapter === seedVerse.chapter
      && v.translation === seedVerse.translation && v.verse >= seedVerse.verse - 1 && v.verse <= seedVerse.verse + 1,
  ).sort((a, b) => a.verse - b.verse)
  return arcDocFromVerses(neighbours.length ? neighbours : [seedVerse])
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

export interface ArcOutlineEntry {
  text: string
  section?: string
}

function arcOutlineNodeText(node: ArcNode): string {
  const rel = arcRelationDef(node.relation)
  const verse = node.verse ? ` (v. ${node.verse})` : ''
  const translation = node.translation ? ` [${node.translation.toUpperCase()}]` : ''
  return `${rel ? `${rel.name} — ` : ''}${node.text}${verse}${translation}`
}

function arcOutlineBranchLines(tree: ArcTree, depth: number): string[] {
  const indent = depth === 0 ? '' : '  '.repeat(depth)
  const bullet = depth === 0 ? '' : '• '
  const lines = [`${indent}${bullet}${arcOutlineNodeText(tree.node)}`]
  const annotation = tree.node.annotation?.trim()
  if (annotation) lines.push(`${'  '.repeat(depth + 1)}◦ Note — ${annotation}`)
  return [
    ...lines,
    ...tree.children.flatMap((child) => arcOutlineBranchLines(child, depth + 1)),
  ]
}

function arcNodeIsShaped(node: ArcNode): boolean {
  return Boolean(node.text.trim()) && (
    node.indent > 0 || Boolean(node.relation) || Boolean(node.annotation?.trim()) || node.edited === true
  )
}

function pruneUnshapedArcTree(tree: ArcTree): ArcTree | null {
  const children = tree.children
    .map((child) => pruneUnshapedArcTree(child))
    .filter((child): child is ArcTree => Boolean(child))
  if (!arcNodeIsShaped(tree.node) && children.length === 0) return null
  return { node: tree.node, children }
}

/** Convert the user-shaped parts of an arc's logical tree into sermon-outline
 *  entries. Untouched context phrases are omitted; unedited ancestor phrases
 *  are retained only when needed to make a shaped descendant understandable.
 *  Each surviving root proposition becomes one main point. */
export function arcOutlineEntries(doc: ArcDoc): ArcOutlineEntry[] {
  const forest = treeifyArcNodes(doc.nodes)
    .map((tree) => pruneUnshapedArcTree(tree))
    .filter((tree): tree is ArcTree => Boolean(tree))
  return forest.map((tree, index) => ({
    section: forest.length === 1 ? 'Main idea' : `Point ${index + 1}`,
    text: arcOutlineBranchLines(tree, 0).join('\n'),
  }))
}
