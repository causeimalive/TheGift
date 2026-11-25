/*
 * Scrapes ISBE entries from internationalstandardbible.com into
 * scripts/dict-src/isbe/isbe.json, in the same {name, definitions:[{text}]}
 * shape build-place-dictionary.cjs consumes for the other dictionaries.
 *
 * Strategy: fetch the 26 letter index pages (~10k entries), match index
 * titles against our place/character names+aliases using the same
 * normalization as build-place-dictionary.cjs, then fetch only matched
 * entry pages and extract body paragraphs (<p class="iN">; the "oN"
 * classes are the article outline, skipped; LITERATURE section dropped).
 *
 * Usage: node scripts/scrape-isbe.cjs
 */
const fs = require('fs')
const path = require('path')

const BASE = 'https://www.internationalstandardbible.com'
const PLACES_PATH = path.join(__dirname, '..', 'public', 'data', 'places.json')
const CHARACTERS_PATH = path.join(__dirname, '..', 'public', 'data', 'characters.json')
const OUT_DIR = path.join(__dirname, 'dict-src', 'isbe')
const OUT_PATH = path.join(OUT_DIR, 'isbe.json')
const FETCH_DELAY_MS = 120
const MAX_CHARS = 5000

const norm = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '')
const GEO_DESCRIPTOR = /^(?:MOUNT(?:AINS)?|MT|SEA|LAKE|POOL|RIVER|RIV|VALLEY|VALE|PLAIN|WILDERNESS|DESERT|BROOK|WADI|ISLAND|ISLE|GULF|FOREST|OASIS|WELLS?|LAND|DISTRICT|PROVINCE|REGION)\s+(?:OF\s+)?/

function candidatesFor(entity, { firstTokenFallback = true } = {}) {
  const terms = new Set([entity.name, ...(entity.aliases ?? [])])
  const out = []
  const fallbacks = []
  for (const term of terms) {
    if (!term) continue
    const base = term.replace(/\s*\d+\s*$/, '').replace(/\s*\([^)]*\)\s*/g, ' ')
    const upper = base.toUpperCase().replace(/\s+/g, ' ').trim()
    out.push(norm(upper))
    if (/AE/.test(upper)) {
      out.push(norm(upper.replace(/AE\b/g, 'A')), norm(upper.replace(/AE/g, 'E')))
    }
    if (/IATH/.test(upper)) out.push(norm(upper.replace(/IATH/g, 'JATH')))
    if (/JATH/.test(upper)) out.push(norm(upper.replace(/JATH/g, 'IATH')))
    if (/H$/.test(upper)) out.push(norm(upper.slice(0, -1)))
    else out.push(norm(`${upper}H`))
    const ofMatch = upper.match(/^(.+?)\s+OF\s+(.+)$/)
    if (ofMatch) out.push(norm(`${ofMatch[2]} ${ofMatch[1]} OF`))
    if (GEO_DESCRIPTOR.test(upper)) out.push(norm(upper.replace(GEO_DESCRIPTOR, '')))
    const andSplit = upper.split(/\s+(?:AND|&)\s+/)
    if (andSplit.length > 1) for (const part of andSplit) out.push(norm(part))
    const words = upper.split(' ')
    if (firstTokenFallback && words.length >= 2 && words[0].length >= 4) fallbacks.push(norm(words[0]))
  }
  return out.concat(fallbacks).filter(Boolean)
}

const decodeEntities = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&[a-z]+;/gi, ' ')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Abide Bible study app (dictionary build)' } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.text()
}

// Index title -> normalized lookup keys. "Jerusalem, 1" -> JERUSALEM;
// "Jaala; Jaalah" -> JAALA + JAALAH; "Jacob, Testament of" -> TESTAMENTOFJACOB;
// "Paul, the Apostle" -> PAUL — but only when the comma remainder is an
// appositive descriptor of the same entity ("David, City of" and
// "Peter, the First Epistle of" are DIFFERENT entities).
// Geographic qualifiers register "X of Y" but never bare X, so
// "Antioch, in Syria" resolves to ANTIOCHOFSYRIA while ANTIOCH stays free
// for nothing — our two Antioch places match only via their aliases.
const DISTINCT_ENTITY = /epistle|gospel|book|testament|apocalypse|psalm|song|city|root|tower|assumption|voyage|shipwreck|chronicles|acts|writings|oracles|words?|legend|cycle|sources|symbol|sect|school|order|family|house|tribe|clan|descendants|followers|party|movement|heresy|cult|worship|festival|feast|fast|chronology|genealogy|descent|birth|death|resurrection|ascension|return|coming|ministry|teaching|doctrine|theology|religion|faith|names?|meaning|origin|history|land|country|region|district|province|territory|domain|kingdom|empire|nation|peoples?|church|churches|version|text|manuscript|codex|translation|language|dialect|tongue|speech|account|story|narrative|tradition|myth|parable|miracle|sign|wonder|works?|deeds?|journey|travels?|ship|arrest|trial|imprisonment|martyrdom|tomb|grave|burial|shrine|sanctuary|temple|tabernacle|altar|image|statue|icon|relic|memorial|monument|mountain|hill|valley|river|sea|lake|pool|well|spring|fountain|tree|garden|field|plain|desert|wilderness|road|way|street|gate|door|wall|fortress|palace|tent|dwelling|place|site|location|ruins|remains|bones|sons? of|daughters? of|wives of|children of|day of|days of|year of|years of|reign of|times? of|age of|era of|conversion of|call of|captivity|exile|banquet|dream|vision|prophecy|psalms of|sayings of|prayer of|letters? of|epistles? of|discourses? of|passing|departure|dormition|ascent|assumption|apocrypha|pseudepigrapha|memoirs?|revelation|visions?|genealogies/i

function isAppositive(remainder) {
  if (DISTINCT_ENTITY.test(remainder)) return false
  return /^(?:the |a |an |son of|daughter of|father of|mother of|brother of|sister of|wife of|husband of|king of|queen of|old|new|upper|lower|greater|lesser|first|second|third|i\b|ii\b|iii\b)/i.test(remainder)
}

function keysForIndexTitle(title) {
  const keys = []
  const clean = title
    .replace(/,\s*\d+\s+outline\s*$/i, '')
    .replace(/,\s*\d+[a-z0-9]*\s*$/, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .trim()
  keys.push(norm(clean))
  for (const part of clean.split(/;/)) {
    keys.push(norm(part.trim()))
  }
  const comma = clean.match(/^(.+?),\s*(.+)$/)
  if (comma) {
    keys.push(norm(`${comma[2]} ${comma[1]}`))
    if (isAppositive(comma[2])) keys.push(norm(comma[1]))
    // Location qualifiers: "Antioch, in Syria" -> also "Antioch of Syria"
    // so aliases phrased with "of" still match.
    const loc = comma[2].match(/^(?:in|of|on|at|near|by)\s+(.+)$/)
    if (loc) keys.push(norm(`${comma[1]} of ${loc[1]}`))
  }
  return keys.filter(Boolean)
}

// Extract body paragraphs from an entry page: <p class="iN"> only,
// stopping at the LITERATURE bibliography section.
function extractParagraphs(html) {
  const start = html.indexOf('id="content"')
  if (start < 0) return []
  // End at the sidebar or footer — <div class="clearall"> can appear
  // mid-content on some pages and must not truncate the body.
  let end = html.length
  for (const marker of ['innersidebar', 'id="sidebar"', 'id="footer"']) {
    const i = html.indexOf(marker, start)
    if (i > start && i < end) end = i
  }
  const body = html.slice(start, end)
  const paras = []
  const re = /<p class="(i\d|o\d|seealso)">([\s\S]*?)<\/p>/g
  let m
  while ((m = re.exec(body))) {
    const cls = m[1]
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
    if (!text) continue
    if (cls[0] === 'o' || cls === 'seealso') continue // outline headers / cross-site links
    // i0 is the pronunciation line on long entries ("da'-vid (dawidh...):")
    // but the WHOLE body on short ones — only drop it when it's just the
    // pronunciation (short text ending with ':').
    if (cls === 'i0' && text.length < 300 && text.endsWith(':')) continue
    paras.push(text)
  }
  // LITERATURE marks the trailing bibliography — but some long entries
  // (Moses, David) have a LITERATURE section mid-article, so only truncate
  // when the marker sits in the last 40%.
  const litIdx = paras.findIndex((t) => /^LITERATURE\.?$/.test(t))
  if (litIdx >= 0 && litIdx > paras.length * 0.6) paras.length = litIdx
  // Drop the LITERATURE marker paragraphs themselves wherever they sit.
  for (let i = paras.length - 1; i >= 0; i--) {
    if (/^LITERATURE\.?$/.test(paras[i])) paras.splice(i, 1)
  }
  // Strip a glued-on pronunciation from the first paragraph:
  // "ka-per'-na-um (Kapernaoum ...): The woe..." -> "The woe..."
  if (paras.length) {
    paras[0] = paras[0].replace(/^[^:]{0,120}?\([^:]{0,200}?\)\s*[:.]\s*/, '')
  }
  return paras
}

async function main() {
  const places = JSON.parse(fs.readFileSync(PLACES_PATH, 'utf8'))
  const characters = JSON.parse(fs.readFileSync(CHARACTERS_PATH, 'utf8'))

  // Fetch the 26 index pages
  const index = new Map() // key -> [{title,url}]
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const html = await fetchText(`${BASE}/${letter}/index.html`)
    const re = /<li><a href="([^"]+\.html)">([^<]+)<\/a><\/li>/g
    let m
    while ((m = re.exec(html))) {
      const entry = { title: decodeEntities(m[2]).trim(), url: `${BASE}/${letter}/${m[1]}` }
      for (const key of keysForIndexTitle(entry.title)) {
        if (!index.has(key)) index.set(key, [])
        index.get(key).push(entry)
      }
    }
    console.log(`${letter}: index fetched`)
    await sleep(FETCH_DELAY_MS)
  }
  console.log(`index: ${index.size} keys`)

  // Which normalized keys do our entities want?
  const wanted = new Set()
  for (const p of places) for (const c of candidatesFor(p)) wanted.add(c)
  for (const c of characters) for (const k of candidatesFor(c, { firstTokenFallback: false })) wanted.add(k)

  // Collect urls to fetch (deduped), sorted by index title for determinism
  const toFetch = new Map() // url -> title
  for (const key of wanted) {
    const hits = index.get(key)
    if (!hits) continue
    for (const h of hits) toFetch.set(h.url, h.title)
  }
  const urls = [...toFetch.keys()].sort()
  console.log(`matched index entries to fetch: ${urls.length}`)

  // Fetch entry pages serially at a polite rate
  const out = {}
  let done = 0
  for (const url of urls) {
    const title = toFetch.get(url)
    try {
      const html = await fetchText(url)
      const paras = extractParagraphs(html)
      if (paras.length) {
        // Merge multi-part entries ("Jerusalem, 1" + ", 2" ...) under the
        // base title so the dictionary index keys them together.
        const base = title
          .replace(/,\s*\d+\s+outline\s*$/i, '')
          .replace(/,\s*\d+[a-z0-9]*\s*$/, '')
          .replace(/\s*\(\d+\)\s*$/, '')
          .trim()
        const key = norm(base)
        if (!out[key]) out[key] = { name: base, slug: key, definitions: [] }
        out[key].definitions.push(...paras.map((text) => ({ source: 'isbe', text })))
      }
    } catch (e) {
      console.warn(`! ${url}: ${e.message}`)
    }
    done++
    if (done % 100 === 0) console.log(`  fetched ${done}/${urls.length}`)
    await sleep(FETCH_DELAY_MS)
  }

  // Cap entry length at paragraph boundary
  for (const entry of Object.values(out)) {
    let total = 0
    entry.definitions = entry.definitions.filter((d) => {
      if (total >= MAX_CHARS) return false
      total += d.text.length
      return true
    })
  }

  // Emit entries under every matchable key so headwords like
  // "Paul, the Apostle" are also findable as PAUL. Priority: real entries'
  // self keys, then their alias keys, then cross-ref stubs ("See PETER."
  // style) fill whatever keys remain — otherwise stubs like "Simon Peter"
  // (a redirect to "Peter, Simon") shadow the real entry's inversion key.
  const entries = Object.values(out)
  const isStub = (e) =>
    e.definitions.reduce((n, d) => n + d.text.length, 0) < 300 &&
    /^(see\b|which see)/i.test(e.definitions.map((d) => d.text).join(' '))
  const real = entries.filter((e) => !isStub(e))
  const stubs = entries.filter(isStub)
  const keyed = {}
  for (const entry of real) keyed[norm(entry.name)] = entry
  for (const entry of real) {
    for (const key of keysForIndexTitle(entry.name)) {
      if (!keyed[key]) keyed[key] = entry
    }
  }
  for (const entry of stubs) {
    for (const key of keysForIndexTitle(entry.name)) {
      if (!keyed[key]) keyed[key] = entry
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(OUT_PATH, JSON.stringify(keyed))
  console.log(`wrote ${OUT_PATH} — ${Object.keys(out).length} entries / ${Object.keys(keyed).length} keys (${(fs.statSync(OUT_PATH).size / 1024 / 1024).toFixed(2)} MB)`)
}

main().catch((e) => { console.error(e); process.exit(1) })
