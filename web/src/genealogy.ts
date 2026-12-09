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

  // Woven-fabric positioning: continuous barycenter relaxation pulls every node
  // toward its family, so clans clump into organic lumps with gaps between them
  // instead of barcode-even rows. Chain members are hard-pinned to x=0 after
  // every sweep — the golden thread runs dead straight, families braid around it.
  const MAX_ROW_W = 1500
  const MIN_DX = 9
  const nodes: LayoutNode[] = []
  const posByIdx = new Map<number, LayoutNode>()
  const xOf = new Map<number, number>()
  let maxRowLen = 0
  rows.forEach((row) => { maxRowLen = Math.max(maxRowLen, row.length) })

  // seed: even positions from the crossing-minimized order, centered per row
  rows.forEach((row) => {
    row.forEach((i, pos) => xOf.set(i, (pos - (row.length - 1) / 2) * COL_W))
  })
  // continuous relaxation toward family barycenter
  for (let sweep = 0; sweep < 24; sweep++) {
    rows.forEach((row) => {
      row.forEach((i) => {
        if (people[i].jc) { xOf.set(i, 0); return }
        const neighbors = neighborsOf(i)
        if (!neighbors.length) return
        const mean = neighbors.reduce((acc, n) => acc + (xOf.get(n) ?? 0), 0) / neighbors.length
        xOf.set(i, (xOf.get(i) ?? 0) * 0.45 + mean * 0.55)
      })
    })
    // overlap resolution per row: sort by x, push apart to minimum spacing
    rows.forEach((row) => {
      const sorted = row.slice().sort((a, b) => (xOf.get(a) ?? 0) - (xOf.get(b) ?? 0))
      for (let k = 1; k < sorted.length; k++) {
        const prev = xOf.get(sorted[k - 1]) ?? 0
        const cur = xOf.get(sorted[k]) ?? 0
        if (cur - prev < MIN_DX) xOf.set(sorted[k], prev + MIN_DX)
      }
    })
  }
  // compress each row toward the spine so dense generations read as fabric bands,
  // then commit nodes — with a small vertical weave so rows are not ruler-flat
  rows.forEach((row, g) => {
    let minX = Infinity
    let maxX = -Infinity
    row.forEach((i) => {
      const x = xOf.get(i) ?? 0
      if (x < minX) minX = x
      if (x > maxX) maxX = x
    })
    const span = maxX - minX
    const scale = span > MAX_ROW_W ? MAX_ROW_W / span : 1
    row.forEach((i) => {
      const h1 = ((i * 2654435761) % 1000) / 1000
      const h2 = ((i * 1597334677) % 1000) / 1000
      // kinless era-anchored people can't clump through relaxation — scatter them
      // as dust across the band instead of leaving them in barcode strips
      const kinless = neighborsOf(i).length === 0
      const rawX = people[i].jc ? 0 : kinless ? (h2 - 0.5) * Math.min(span, MAX_ROW_W) : (xOf.get(i) ?? 0) * scale
      const weave = people[i].jc ? 0 : (h1 - 0.5) * (kinless ? 34 : 22)
      const node: LayoutNode = { idx: i, x: rawX, y: g * ROW_H + weave, gen: g }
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

  const width = Math.min(maxRowLen * COL_W, 2400)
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
