// Builds public/data/genealogy.json from the Theographic Bible metadata
// people table (CC BY-SA 4.0 — Robert Rouse, https://viz.bible).
// Source: https://github.com/robertrouse/theographic-bible-metadata
//
// Output is a compact integer-indexed graph: every person gets an index,
// family links are stored as indexes into the same array.

const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, 'data', 'theographic-people.json')
const OUT = path.join(__dirname, '..', 'public', 'data', 'genealogy.json')

const JESUS_GENEALOGY_GROUP = 'rechHR2dYztVvgNWa'
const LINE_OF_CAIN_GROUP = 'reczbTTVKjfGyCOJS'

const raw = JSON.parse(fs.readFileSync(SRC, 'utf8'))

// Index every record by its airtable id. Skip non-proper-name entries
// (generic groups like "the prophets" are not individual people).
const byRecId = new Map()
for (const rec of raw) {
  const f = rec.fields
  if (!f || f.isProperName === false) continue
  if (!f.name) continue
  byRecId.set(rec.id, f)
}

const recIds = Array.from(byRecId.keys())
const indexOf = new Map(recIds.map((id, i) => [id, i]))

function linkIndexes(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const rid of value) {
    const idx = indexOf.get(rid)
    if (idx !== undefined && !out.includes(idx)) out.push(idx)
  }
  return out
}

function num(value) {
  if (value === undefined || value === null || value === '') return null
  const n = Number.parseInt(String(value), 10)
  return Number.isFinite(n) ? n : null
}

function cleanDict(text) {
  if (!text) return null
  const cleaned = String(text)
    .replace(/\ufffd/g, ' ')
    // strip the source's markdown-ish verse links: [Gen. 3:20](/gen#Gen.3.20) -> Gen. 3:20
    .replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return null
  return cleaned.length > 900 ? `${cleaned.slice(0, 900).trimEnd()}…` : cleaned
}

// Disambiguate duplicate display names — many distinct people share a name
// (e.g. Azariah). The most prominent bearer (highest verse count) keeps the
// plain name; the rest get a numeric suffix.
const nameGroups = new Map()
for (const rid of recIds) {
  const f = byRecId.get(rid)
  const key = f.name.trim().toLowerCase()
  if (!nameGroups.has(key)) nameGroups.set(key, [])
  nameGroups.get(key).push(rid)
}
const plainNameWinner = new Map()
for (const group of nameGroups.values()) {
  if (group.length === 1) continue
  const sorted = group.slice().sort((a, b) => {
    const va = byRecId.get(a).verseCount || 0
    const vb = byRecId.get(b).verseCount || 0
    return vb - va
  })
  sorted.slice(1).forEach((rid, i) => plainNameWinner.set(rid, i + 2))
}
function displayName(f, rid) {
  const base = f.name.trim()
  const suffix = plainNameWinner.get(rid)
  return suffix ? `${base} (${suffix})` : base
}

const minYearOf = recIds.map((rid) => num(byRecId.get(rid).minYear))
const maxYearOf = recIds.map((rid) => num(byRecId.get(rid).maxYear))
const people = recIds.map((rid) => {
  const f = byRecId.get(rid)
  const groups = Array.isArray(f.memberOf) ? f.memberOf : []
  const father = linkIndexes(f.father)
  const mother = linkIndexes(f.mother)
  const entry = {
    n: displayName(f, rid),
    g: f.gender === 'Female' ? 'F' : f.gender === 'Male' ? 'M' : null,
    b: num(f.birthYear),
    d: num(f.deathYear),
    f: father.length ? father[0] : -1,
    m: mother.length ? mother[0] : -1,
    p: linkIndexes(f.partners),
    v: typeof f.verseCount === 'number' ? f.verseCount : 0,
    minY: num(f.minYear),
    maxY: num(f.maxYear),
  }
  if (groups.includes(JESUS_GENEALOGY_GROUP)) entry.jc = 1
  if (groups.includes(LINE_OF_CAIN_GROUP)) entry.cain = 1
  const dict = cleanDict(f.dictText || f.dictionaryText)
  if (dict) entry.dict = dict
  return entry
})

// Children arrays are redundant with father/mother — derive them instead of
// trusting the source (keeps the file smaller and consistent).
const childrenOf = people.map(() => [])
people.forEach((p, i) => {
  for (const parentIdx of [p.f, p.m]) {
    if (parentIdx >= 0 && !childrenOf[parentIdx].includes(i)) childrenOf[parentIdx].push(i)
  }
})
people.forEach((p, i) => {
  if (childrenOf[i].length) p.c = childrenOf[i].sort((a, b) => a - b)
})

// Generation depth: longest path from a root ancestor, following both
// father and mother links. Roots (no known parents) are generation 0.
const gen = new Array(people.length).fill(-1)
function computeGen(i, seen) {
  if (gen[i] >= 0) return gen[i]
  if (seen.has(i)) return 0 // cycle guard — bad source data
  seen.add(i)
  const p = people[i]
  const parents = [p.f, p.m].filter((x) => x >= 0)
  if (!parents.length) {
    gen[i] = 0
    return 0
  }
  let best = 0
  for (const parent of parents) {
    best = Math.max(best, computeGen(parent, new Set(seen)) + 1)
  }
  gen[i] = best
  return best
}
people.forEach((_, i) => computeGen(i, new Set()))
people.forEach((p, i) => {
  p.gen = gen[i]
})

// ── Generation refinement ────────────────────────────────────────────────
// Pure ancestry depth strands everyone without recorded lineage at gen 0,
// even people who lived in NT times. Fix in three steps:
// 1. anchor parentless mothers/fathers one generation above their children
// 2. measure the Adam connected component — the big family tree
// 3. anchor disconnected people by birth/death year against the median
//    birth year of each generation in the Adam tree
function correctParentlessAnchors(list, gens) {
  for (let pass = 0; pass < 12; pass++) {
    let changed = false
    list.forEach((p, i) => {
      if (p.f >= 0 || p.m >= 0) return
      if (!p.c || !p.c.length) return
      let minChild = Infinity
      for (const c of p.c) if (gens[c] > 0) minChild = Math.min(minChild, gens[c])
      if (Number.isFinite(minChild) && minChild - 1 > gens[i]) {
        gens[i] = minChild - 1
        changed = true
      }
    })
    // partner leveling — a parentless spouse (often a wife whose
    // children are only linked through the father) shares her
    // husband's generation rather than sitting at generation 0
    list.forEach((p, i) => {
      if (p.f >= 0 || p.m >= 0) return
      for (const q of p.p) {
        if (gens[q] > gens[i]) {
          gens[i] = gens[q]
          changed = true
        }
      }
    })
    if (!changed) break
  }
}
// parentless/disconnected anchoring happens in the unified propagation below

// connected component of Adam over all family ties
const adjacency = people.map(() => new Set())
people.forEach((p, i) => {
  for (const x of [p.f, p.m]) if (x >= 0) { adjacency[i].add(x); adjacency[x].add(i) }
  for (const c of p.c ?? []) { adjacency[i].add(c); adjacency[c].add(i) }
  for (const q of p.p) { adjacency[i].add(q); adjacency[q].add(i) }
})
const adamIdx = people.findIndex((p) => p.n === 'Adam')
const adamTree = new Set([adamIdx])
const stack = [adamIdx]
while (stack.length) {
  const cur = stack.pop()
  for (const nxt of adjacency[cur]) {
    if (!adamTree.has(nxt)) {
      adamTree.add(nxt)
      stack.push(nxt)
    }
  }
}

// who actually traces back to Adam through recorded parent links — only
// their ancestry-depth generation is meaningful. Everyone else (including
// people connected to the big tree only by marriage) is era-anchored.
const tracesMemo = new Map()
function tracesToAdam(i, seen = new Set()) {
  if (i === adamIdx) return true
  if (tracesMemo.has(i)) return tracesMemo.get(i)
  if (seen.has(i)) return false
  seen.add(i)
  const p = people[i]
  const res = [p.f, p.m].some((x) => x >= 0 && tracesToAdam(x, new Set(seen)))
  tracesMemo.set(i, res)
  return res
}

// median birth year per generation — lineaged people only, since only their
// generation numbers are trustworthy (avoids circular pollution)
const birthsByGen = new Map()
people.forEach((p, i) => {
  if (!tracesToAdam(i) || p.b === null || p.b === undefined) return
  if (!birthsByGen.has(gen[i])) birthsByGen.set(gen[i], [])
  birthsByGen.get(gen[i]).push(p.b)
})
const medianByGen = Array.from(birthsByGen.entries()).map(([g, years]) => {
  years.sort((a, b) => a - b)
  return { gen: g, year: years[Math.floor(years.length / 2)] }
})
function nearestGenForYear(year) {
  let best = null
  let bestDist = Infinity
  for (const m of medianByGen) {
    const dist = Math.abs(m.year - year)
    if (dist < bestDist) {
      bestDist = dist
      best = m.gen
    }
  }
  return best
}

// disconnected people: generation comes from dates where known, then
// propagates through each family island (parent above child, partners level).
// Island members with no anchor anywhere are marked unplaceable (-1).
const estBirth = (p, i) => {
  if (p.b !== null && p.b !== undefined) return p.b
  if (p.d !== null && p.d !== undefined) return p.d - 60
  if (minYearOf[i] != null && !(minYearOf[i] === 0 && maxYearOf[i] === 0)) return minYearOf[i]
  return null
}
// phase 1 seeds: adam-lineaged people keep their true depth
const anchored = people.map((p, i) => {
  if (i === adamIdx) return gen[i]
  if (tracesToAdam(i)) return gen[i]
  return null
})
function propagateAnchors() {
  for (let pass = 0; pass < 20; pass++) {
  let changed = false
  people.forEach((p, i) => {
    if (anchored[i] !== null) return
    // child anchor: parent sits one generation above the youngest child
    if (p.c && p.c.length) {
      let minChild = Infinity
      for (const c of p.c) if (anchored[c] !== null) minChild = Math.min(minChild, anchored[c])
      if (Number.isFinite(minChild)) {
        anchored[i] = Math.max(0, minChild - 1)
        changed = true
        return
      }
    }
    // parent anchor: child sits one generation below the deepest parent
    let maxParent = -Infinity
    for (const parent of [p.f, p.m]) {
      if (parent >= 0 && anchored[parent] !== null) maxParent = Math.max(maxParent, anchored[parent])
    }
    if (Number.isFinite(maxParent)) {
      anchored[i] = maxParent + 1
      changed = true
      return
    }
    // partner anchor: same generation
    for (const q of p.p) {
      if (anchored[q] !== null) {
        anchored[i] = anchored[q]
        changed = true
        return
      }
    }
  })
  if (!changed) break
  }
}

// phase 1: structural propagation — people adjacent to the Adam tree anchor
// off their lineaged relatives before noisy dates get a say
propagateAnchors()
// phase 2: everyone still unanchored with a plausible year gets era-anchored
people.forEach((p, i) => {
  if (anchored[i] !== null) return
  const year = estBirth(p, i)
  if (year !== null && medianByGen.length) anchored[i] = nearestGenForYear(year)
})
// phase 3: propagate dates through the remaining undated islands
propagateAnchors()

let unplaced = 0
people.forEach((p, i) => {
  if (anchored[i] === null) {
    unplaced++
  } else {
    gen[i] = anchored[i]
  }
})
people.forEach((p, i) => {
  if (anchored[i] === null) gen[i] = -1
  p.gen = gen[i]
})

const inTree = people.filter((p, i) => gen[i] >= 0 && (p.f >= 0 || p.m >= 0 || (p.c && p.c.length) || p.p.length)).length
const maxGen = Math.max(...gen)
console.log(`adam tree: ${adamTree.size}, era-anchored: ${people.length - adamTree.size - unplaced - (people.length - people.filter((p) => p.f >= 0 || p.m >= 0 || (p.c && p.c.length) || p.p.length).length)}, unplaced: ${unplaced}`)

const out = {
  attribution:
    'Genealogy data derived from the Theographic Bible Metadata project by Robert Rouse (viz.bible), CC BY-SA 4.0.',
  count: people.length,
  maxGen,
  people,
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(out))
const kb = Math.round(fs.statSync(OUT).size / 1024)
console.log(`genealogy.json written: ${people.length} people, ${inTree} with family links, maxGen ${maxGen}, ${kb} KB`)
