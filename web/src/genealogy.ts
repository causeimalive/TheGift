import Fuse from 'fuse.js'
import { fetchCachedJson } from './indexedStorage'

// Compact shapes mirror scripts/build-genealogy.cjs output.
export type GenealogyPerson = {
  n: string
  g: 'M' | 'F' | null
  b: number | null
  d: number | null
  f: number // father index, -1 when unknown
  m: number // mother index, -1 when unknown
  p: number[] // partners
  c?: number[] // children (derived)
  v: number // verse count
  jc?: 1 // member of the genealogy of Jesus
  cain?: 1 // line of Cain
  dict?: string
  gen: number
}

export type GenealogyData = {
  attribution: string
  count: number
  maxGen: number
  people: GenealogyPerson[]
}

export type LayoutNode = {
  idx: number
  x: number
  y: number
  gen: number
}

export type LayoutEdge = {
  from: number
  to: number
  kind: 'parent' | 'partner'
  golden: boolean
}

export type GenealogyLayout = {
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  posByIdx: Map<number, LayoutNode>
  width: number
  height: number
  maxGen: number
}

const COL_W = 30
const ROW_H = 64

let data: GenealogyData | null = null
let fuse: Fuse<{ idx: number; n: string }> | null = null
let layoutCache: GenealogyLayout | null = null

export async function loadGenealogy(): Promise<GenealogyData> {
  if (data) return data
  data = await fetchCachedJson<GenealogyData>('/data/genealogy.json', 'genealogy')
  fuse = new Fuse(
    data.people.map((p, idx) => ({ idx, n: p.n })),
    { keys: ['n'], threshold: 0.28, ignoreLocation: true, minMatchCharLength: 2 },
  )
  return data
}

export function getGenealogy(): GenealogyData | null {
  return data
}

export function searchGenealogy(query: string, limit = 12): number[] {
  if (!fuse || !query.trim()) return []
  return fuse.search(query.trim(), { limit }).map((r) => r.item.idx)
}

function inTree(p: GenealogyPerson): boolean {
  return p.f >= 0 || p.m >= 0 || (p.c !== undefined && p.c.length > 0)
}

// Layered generation layout: rows are generations, ordering within each row
// is refined with barycenter sweeps to reduce edge crossings.
export function getGenealogyLayout(): GenealogyLayout | null {
  if (layoutCache) return layoutCache
  if (!data) return null
  const people = data.people

  const include = people.map((p, i) => {
    if (p.gen < 0) return false
    if (inTree(p)) return true
    // spouse-only nodes join when their partner is in the tree
    return p.p.some((q) => inTree(people[q]))
  })

  const gen = people.map((p) => p.gen)
  // spouse-only nodes adopt their partner's generation
  people.forEach((p, i) => {
    if (!include[i] || inTree(p)) return
    const partner = p.p.find((q) => include[q])
    if (partner !== undefined && gen[partner] >= 0) gen[i] = gen[partner]
    else if (partner === undefined) include[i] = false
  })

  const maxGen = Math.max(...gen.filter((_, i) => include[i]))
  const rows: number[][] = Array.from({ length: maxGen + 1 }, () => [])
  people.forEach((_, i) => {
    if (include[i]) rows[gen[i]].push(i)
  })

  // adjacency for barycenter: parents + children + partners
  const neighborsOf = (i: number): number[] => {
    const p = people[i]
    const out: number[] = []
    if (p.f >= 0 && include[p.f]) out.push(p.f)
    if (p.m >= 0 && include[p.m]) out.push(p.m)
    for (const c of p.c ?? []) if (include[c]) out.push(c)
    for (const q of p.p) if (include[q]) out.push(q)
    return out
  }

  const orderOf = new Map<number, number>()
  rows.forEach((row) => row.forEach((i, pos) => orderOf.set(i, pos)))

  for (let pass = 0; pass < 10; pass++) {
    const topDown = pass % 2 === 0
    const genOrder = topDown
      ? Array.from({ length: maxGen + 1 }, (_, g) => g)
      : Array.from({ length: maxGen + 1 }, (_, g) => maxGen - g)
    for (const g of genOrder) {
      const row = rows[g]
      if (row.length < 2) continue
      const scored = row.map((i) => {
        const neighbors = neighborsOf(i)
        if (!neighbors.length) return { i, score: orderOf.get(i) ?? 0, tied: true }
        const mean = neighbors.reduce((acc, n) => acc + (orderOf.get(n) ?? 0), 0) / neighbors.length
        return { i, score: mean, tied: false }
      })
      scored.sort((a, b) => a.score - b.score || a.i - b.i)
      scored.forEach((s, pos) => orderOf.set(s.i, pos))
      rows[g] = scored.map((s) => s.i)
    }
  }

  const nodes: LayoutNode[] = []
  const posByIdx = new Map<number, LayoutNode>()
  let maxRowLen = 0
  rows.forEach((row) => { maxRowLen = Math.max(maxRowLen, row.length) })
  rows.forEach((row, g) => {
    row.forEach((i, pos) => {
      // center shorter rows under the widest row
      const x = (pos - (row.length - 1) / 2) * COL_W
      const node: LayoutNode = { idx: i, x, y: g * ROW_H, gen: g }
      nodes.push(node)
      posByIdx.set(i, node)
    })
  })

  const edges: LayoutEdge[] = []
  people.forEach((p, i) => {
    if (!include[i]) return
    for (const parent of [p.f, p.m]) {
      if (parent >= 0 && include[parent]) {
        edges.push({
          from: parent,
          to: i,
          kind: 'parent',
          golden: !!(people[parent].jc && p.jc),
        })
      }
    }
    for (const q of p.p) {
      // partner edges once — from the lower index
      if (include[q] && i < q) {
        edges.push({ from: i, to: q, kind: 'partner', golden: false })
      }
    }
  })

  const width = maxRowLen * COL_W
  const height = maxGen * ROW_H + ROW_H
  layoutCache = { nodes, edges, posByIdx, width, height, maxGen }
  return layoutCache
}

// The golden chain: members of the genealogy of Jesus, ordered by generation.
export function messianicLine(): number[] {
  if (!data) return []
  return data.people
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => p.jc)
    .sort((a, b) => a.p.gen - b.p.gen)
    .map(({ idx }) => idx)
}

export function formatYear(year: number | null): string {
  if (year === null || year === undefined) return ''
  return year < 0 ? `${-year} BC` : `AD ${year}`
}

export function formatYears(p: GenealogyPerson): string {
  const b = formatYear(p.b)
  const d = formatYear(p.d)
  if (b && d) return `${b} – ${d}`
  if (b) return `b. ${b}`
  if (d) return `d. ${d}`
  return ''
}

// Ancestors + descendants of a person, for selection highlighting.
export function familyOf(idx: number): Set<number> {
  const out = new Set<number>([idx])
  if (!data) return out
  const people = data.people
  const walkUp = (i: number) => {
    for (const parent of [people[i].f, people[i].m]) {
      if (parent >= 0 && !out.has(parent)) {
        out.add(parent)
        walkUp(parent)
      }
    }
  }
  const walkDown = (i: number) => {
    for (const c of people[i].c ?? []) {
      if (!out.has(c)) {
        out.add(c)
        walkDown(c)
      }
    }
  }
  walkUp(idx)
  walkDown(idx)
  for (const q of people[idx].p) out.add(q)
  return out
}
