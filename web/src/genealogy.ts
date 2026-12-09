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
  minY?: number | null // activity/event window start
  maxY?: number | null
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
  rowY: number[]
  // estimated year at each generation row, interpolated from dated anchors
  yearAtGen: (g: number) => number | null
}

const COL_W = 30
const ROW_H = 150
// estimated chart-box width per person: generous per-character measure so
// adjacent boxes never overlap — names are always readable, that's the point
export function boxWidth(name: string): number {
  return 34 + name.length * 8.4
}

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
let restrictedCache: { sig: string; layout: GenealogyLayout } | null = null

export function getGenealogyLayout(restrict?: Set<number> | null): GenealogyLayout | null {
  if (!restrict) {
    if (layoutCache) return layoutCache
  } else {
    const sig = Array.from(restrict).sort((a, b) => a - b).join(',')
    if (restrictedCache && restrictedCache.sig === sig) return restrictedCache.layout
  }
  if (!data) return null
  const people = data.people

  const include = people.map((p, i) => {
    if (p.gen < 0) return false
    if (inTree(p)) return true
    // spouse-only nodes join when their partner is in the tree
    return p.p.some((q) => inTree(people[q]))
  })

  if (restrict) {
    for (let i = 0; i < include.length; i++) if (include[i] && !restrict.has(i)) include[i] = false
  }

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
  // box-aware spacing: neighbors must clear each other's full label width
  const pairGap = (a: number, b: number) =>
    Math.max(MIN_DX, (boxWidth(people[a].n) + boxWidth(people[b].n)) / 2 + 14)

  // the strict golden spine: walk parentage up from Jesus. The source jc flag
  // also marks spouses/relatives (Eve, Tamar…) — they belong beside the spine,
  // not stacked on it, so pinning keys off this walk rather than the raw flag
  const spine = new Set<number>()
  {
    let cur = people.findIndex((p) => p.n === 'Jesus' && p.jc)
    while (cur >= 0 && !spine.has(cur)) {
      spine.add(cur)
      const p = people[cur]
      const next = [p.f, p.m].find((pp) => pp >= 0 && people[pp].jc)
      cur = next ?? -1
    }
  }

  // continuous relaxation toward family barycenter — spouse links pull hardest
  // so couples end up side by side like a real pedigree chart
  const partnerOf = new Map<number, number[]>()
  people.forEach((p, i) => { if (include[i]) partnerOf.set(i, p.p.filter((q) => include[q])) })
  for (let sweep = 0; sweep < 24; sweep++) {
    rows.forEach((row) => {
      const jcRow = row.filter((i) => spine.has(i))
      row.forEach((i) => {
        if (spine.has(i)) {
          // rows on the divergent Matthew/Luke stretch carry multiple chain
          // members — fan them slightly around the spine instead of stacking
          const slot = jcRow.indexOf(i)
          xOf.set(i, (slot - (jcRow.length - 1) / 2) * 110)
          return
        }
        const neighbors = neighborsOf(i)
        if (!neighbors.length) return
        let acc = 0
        let wsum = 0
        for (const n of neighbors) {
          const w = (partnerOf.get(i) ?? []).includes(n) ? 4 : 1
          acc += (xOf.get(n) ?? 0) * w
          wsum += w
        }
        xOf.set(i, (xOf.get(i) ?? 0) * 0.4 + (acc / wsum) * 0.6)
      })
    })
    // overlap resolution per row: sort by x, push apart to minimum spacing
    rows.forEach((row) => {
      const sorted = row.slice().sort((a, b) => (xOf.get(a) ?? 0) - (xOf.get(b) ?? 0))
      for (let k = 1; k < sorted.length; k++) {
        const prev = xOf.get(sorted[k - 1]) ?? 0
        const cur = xOf.get(sorted[k]) ?? 0
        const gap = pairGap(sorted[k - 1], sorted[k])
        if (cur - prev < gap) xOf.set(sorted[k], prev + gap)
      }
    })
  }
  // couple glue: pull each partnership into adjacency (male left, female
  // right), then let the resolution passes below make room for them
  for (let gluePass = 0; gluePass < 6; gluePass++) {
    rows.forEach((row) => {
      row.forEach((i) => {
        if (spine.has(i)) return
        const partners = (partnerOf.get(i) ?? []).filter((q) => gen[q] === gen[i])
        if (!partners.length) return
        const q = partners[0]
        if (spine.has(q)) return
        const meX = xOf.get(i) ?? 0
        const qX = xOf.get(q) ?? 0
        const gap = pairGap(i, q)
        // already adjacent-ish?
        if (Math.abs(meX - qX) <= gap * 1.05) return
        const mid = (meX + qX) / 2
        const maleFirst = people[i].g !== 'F'
        const half = gap / 2
        if (maleFirst) {
          xOf.set(i, mid - half)
          xOf.set(q, mid + half)
        } else {
          xOf.set(i, mid + half)
          xOf.set(q, mid - half)
        }
      })
    })
    // re-spread overlaps created by the gluing
    rows.forEach((row) => {
      const sorted = row.slice().sort((a, b) => (xOf.get(a) ?? 0) - (xOf.get(b) ?? 0))
      for (let k = 1; k < sorted.length; k++) {
        const prev = xOf.get(sorted[k - 1]) ?? 0
        const cur = xOf.get(sorted[k]) ?? 0
        const gap = pairGap(sorted[k - 1], sorted[k])
        if (cur - prev < gap) xOf.set(sorted[k], prev + gap)
      }
    })
  }

  // final pure-resolution passes (no relaxation to pull nodes back on top of
  // each other): chain members are immovable anchors — collisions push the
  // non-chain node away instead, alternating sweep direction to stay centered
  for (let pass = 0; pass < 14; pass++) {
    rows.forEach((row) => {
      const sorted = row.slice().sort((a, b) => (xOf.get(a) ?? 0) - (xOf.get(b) ?? 0))
      if (pass % 2 === 0) {
        for (let k = 1; k < sorted.length; k++) {
          const a = sorted[k - 1]
          const b = sorted[k]
          const xa = xOf.get(a) ?? 0
          const xb = xOf.get(b) ?? 0
          const gap = pairGap(a, b)
          if (xb - xa < gap) {
            if (spine.has(b) && !spine.has(a)) xOf.set(a, xb - gap)
            else if (!spine.has(b)) xOf.set(b, xa + gap)
          }
        }
      } else {
        for (let k = sorted.length - 2; k >= 0; k--) {
          const a = sorted[k]
          const b = sorted[k + 1]
          const xa = xOf.get(a) ?? 0
          const xb = xOf.get(b) ?? 0
          const gap = pairGap(a, b)
          if (xb - xa < gap) {
            if (spine.has(a) && !spine.has(b)) xOf.set(b, xa + gap)
            else if (!spine.has(a)) xOf.set(a, xb - gap)
          }
        }
      }
    })
  }
  // re-pin the spine after resolution, fanning multi-chain rows
  rows.forEach((row) => {
    const jcRow = row.filter((i) => spine.has(i))
    jcRow.forEach((i, slot) => xOf.set(i, (slot - (jcRow.length - 1) / 2) * 110))
  })
  // time-scaled rows: estimate each generation's year from dated members,
  // then space rows proportionally to the real time gap between generations —
  // the long-lived patriarch eras breathe, the rapid successions compress
  const medianYear: (number | null)[] = rows.map((row) => {
    const yrs = row
      .map((i) => people[i].b)
      .filter((b): b is number => b !== null && b !== undefined)
      .sort((a, b) => a - b)
    if (!yrs.length) return null
    return yrs[Math.floor(yrs.length / 2)]
  })
  // interpolate missing generations between dated anchors
  const yearAtGen = (g: number): number | null => {
    if (medianYear[g] !== null && medianYear[g] !== undefined) return medianYear[g]
    let lo = -1
    let hi = -1
    for (let k = g - 1; k >= 0; k--) if (medianYear[k] != null) { lo = k; break }
    for (let k = g + 1; k < medianYear.length; k++) if (medianYear[k] != null) { hi = k; break }
    if (lo < 0 && hi < 0) return null
    if (lo < 0) return medianYear[hi]
    if (hi < 0) return medianYear[lo]
    const y0 = medianYear[lo] as number
    const y1 = medianYear[hi] as number
    return y0 + ((y1 - y0) * (g - lo)) / (hi - lo)
  }
  const rowY: number[] = [0]
  for (let g = 1; g <= maxGen; g++) {
    const yA = yearAtGen(g - 1)
    const yB = yearAtGen(g)
    // years count down toward 0 BC; gap is how much time passed
    const gapYears = yA !== null && yB !== null ? Math.max(5, yA - yB) : 30
    const step = Math.max(ROW_H, Math.min(420, gapYears * 5))
    rowY.push(rowY[g - 1] + step)
  }

  // commit nodes: rows ruler-flat like a real chart. No compression — boxes keep
  // their true width everywhere; pan/zoom handles the breadth, and couple-
  // centered ordering keeps families contiguous
  rows.forEach((row, g) => {
    row.forEach((i) => {
      const node: LayoutNode = { idx: i, x: xOf.get(i) ?? 0, y: rowY[g], gen: g }
      nodes.push(node)
      posByIdx.set(i, node)
    })
  })
  void MAX_ROW_W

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
  const height = rowY[maxGen] + ROW_H
  const result: GenealogyLayout = { nodes, edges, posByIdx, width, height, maxGen, rowY, yearAtGen }
  if (!restrict) layoutCache = result
  else {
    const sig = Array.from(restrict).sort((a, b) => a - b).join(',')
    restrictedCache = { sig, layout: result }
  }
  return result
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
// Cached — the trace highlight calls this every animation frame.
const familyCache = new Map<number, Set<number>>()
export function familyOf(idx: number): Set<number> {
  const hit = familyCache.get(idx)
  if (hit) return hit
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
  familyCache.set(idx, out)
  return out
}
