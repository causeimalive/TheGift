/*
 * Builds public/data/place-dictionary.json — per-place entries from the
 * public-domain Bible dictionaries parsed in the neuu-org
 * bible-dictionary-dataset repo (Easton, Smith, Hastings, Schaff,
 * Hitchcock).
 *
 * Usage:
 *   DICT_SRC=<path-to>/data/02_sources node scripts/build-place-dictionary.cjs
 *
 * DICT_SRC should point at the dataset's data/02_sources directory (each
 * dictionary is a folder of per-letter JSON files keyed by headword).
 */
const fs = require('fs')
const path = require('path')

const SRC = process.env.DICT_SRC || path.join(__dirname, 'dict-src')
const PLACES_PATH = path.join(__dirname, '..', 'public', 'data', 'places.json')
const CHARACTERS_PATH = path.join(__dirname, '..', 'public', 'data', 'characters.json')
const OUT_PATH = path.join(__dirname, '..', 'public', 'data', 'place-dictionary.json')
const CHAR_OUT_PATH = path.join(__dirname, '..', 'public', 'data', 'character-dictionary.json')
const DICTS = ['easton', 'smith', 'isbe', 'hastings', 'schaff', 'hitchcock']

const norm = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '')

// Geographic descriptors that can be dropped to broaden a lookup:
// "Sea of Galilee" -> "Galilee", "Mount Sinai" -> "Sinai".
const GEO_DESCRIPTOR = /^(?:MOUNT(?:AINS)?|MT|SEA|LAKE|POOL|RIVER|RIV|VALLEY|VALE|PLAIN|WILDERNESS|DESERT|BROOK|WADI|ISLAND|ISLE|GULF|FOREST|OASIS|WELLS?|LAND|DISTRICT|PROVINCE|REGION)\s+(?:OF\s+)?/

function loadDictionary(name) {
  // Repo-local dict-src wins when present (e.g. scraped ISBE), else the
  // external dataset dir given by DICT_SRC.
  const localDir = path.join(__dirname, 'dict-src', name)
  const dir = fs.existsSync(localDir) ? localDir : path.join(SRC, name)
  const index = new Map()
  if (!fs.existsSync(dir)) {
    console.warn(`! missing source dir: ${dir}`)
    return index
  }
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.json') || file.startsWith('_')) continue
    const letter = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
    for (const [headword, entry] of Object.entries(letter)) {
      const key = norm(entry.name || headword)
      if (!index.has(key)) index.set(key, entry)
      // Also index the raw headword variant (handles X, Y ordering differences)
      const alt = norm(headword)
      if (!index.has(alt)) index.set(alt, entry)
    }
  }
  return index
}

function candidatesFor(entity, { firstTokenFallback = true } = {}) {
  const terms = new Set([entity.name, ...(entity.aliases ?? [])])
  const out = []
  const fallbacks = []
  for (const term of terms) {
    if (!term) continue
    // Dataset disambiguation suffixes: "Antioch 1" -> "Antioch";
    // parenthetical qualifiers: "John (the Apostle)" -> "John"
    const base = term.replace(/\s*\d+\s*$/, '').replace(/\s*\([^)]*\)\s*/g, ' ')
    const upper = base.toUpperCase().replace(/\s+/g, ' ').trim()
    out.push(norm(upper))
    // Latin variants: Cenchreae -> Cenchrea/Cenchre
    if (/AE/.test(upper)) {
      out.push(norm(upper.replace(/AE\b/g, 'A')), norm(upper.replace(/AE/g, 'E')))
    }
    // KJV spellings: Kiriath-jearim -> Kirjath-jearim; Beth-hoglah -> Bethhogla
    if (/IATH/.test(upper)) out.push(norm(upper.replace(/IATH/g, 'JATH')))
    if (/JATH/.test(upper)) out.push(norm(upper.replace(/JATH/g, 'IATH')))
    if (/H$/.test(upper)) out.push(norm(upper.slice(0, -1)))
    else out.push(norm(`${upper}H`))
    // "X of Y" also appears as "Y, X of" in headwords:
    // "Gate of Benjamin" -> "BENJAMINGATEOF", "Garden of Eden" -> "EDENGARDENOF"
    const ofMatch = upper.match(/^(.+?)\s+OF\s+(.+)$/)
    if (ofMatch) out.push(norm(`${ofMatch[2]} ${ofMatch[1]} OF`))
    if (GEO_DESCRIPTOR.test(upper)) {
      out.push(norm(upper.replace(GEO_DESCRIPTOR, '')))
    }
    // "A and B" / "A & B" — try each side too (rare, cheap)
    const andSplit = upper.split(/\s+(?:AND|&)\s+/)
    if (andSplit.length > 1) for (const part of andSplit) out.push(norm(part))
    // First-token fallback (LAST resort): "Caesarea Maritima" -> "CAESAREA",
    // "Jordan Valley" -> "JORDAN". Deferred so aliases always win over it —
    // otherwise "Benjamin Gate" would hit the BENJAMIN tribe entry.
    const words = upper.split(' ')
    if (firstTokenFallback && words.length >= 2 && words[0].length >= 4) fallbacks.push(norm(words[0]))
  }
  return out.concat(fallbacks).filter(Boolean)
}

const places = JSON.parse(fs.readFileSync(PLACES_PATH, 'utf8'))
const dicts = Object.fromEntries(DICTS.map((d) => [d, loadDictionary(d)]))
for (const [name, idx] of Object.entries(dicts)) console.log(`${name}: ${idx.size} headwords`)

function matchEntities(entities, opts) {
  const output = {}
  let matched = 0
  for (const entity of entities) {
    const candidates = candidatesFor(entity, opts)
    const entry = {}
    for (const dict of DICTS) {
      const idx = dicts[dict]
      const hit = candidates.map((c) => idx.get(c)).find(Boolean)
      if (hit?.definitions?.length) {
        entry[dict] = hit.definitions.map((d) => d.text).filter(Boolean)
      }
    }
    if (Object.keys(entry).length) {
      output[entity.id] = entry
      matched++
    }
  }
  return { output, matched }
}

const { output, matched } = matchEntities(places)
fs.writeFileSync(OUT_PATH, JSON.stringify(output))
console.log(`wrote ${OUT_PATH} — ${matched}/${places.length} places matched (${(fs.statSync(OUT_PATH).size / 1024 / 1024).toFixed(2)} MB)`)

const characters = JSON.parse(fs.readFileSync(CHARACTERS_PATH, 'utf8'))
// No first-token fallback for people: "John the Baptist" must not match JOHN.
const char = matchEntities(characters, { firstTokenFallback: false })
fs.writeFileSync(CHAR_OUT_PATH, JSON.stringify(char.output))
console.log(`wrote ${CHAR_OUT_PATH} — ${char.matched}/${characters.length} characters matched (${(fs.statSync(CHAR_OUT_PATH).size / 1024 / 1024).toFixed(2)} MB)`)

// Report notable unmatched places for tuning
const unmatched = places.filter((p) => !output[p.id] && p.passages.length >= 3)
console.log(`unmatched with >=3 passages: ${unmatched.length}`)
unmatched.slice(0, 40).forEach((p) => console.log(`  - ${p.id} | ${p.name} | ${(p.aliases ?? []).join(', ')}`))
