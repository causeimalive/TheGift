/*
 * Builds public/data/place-hlp.json — maps our places to HolyLandPhotos.org
 * gallery pages (Dr. Carl Rasmussen's biblical/archaeological photo archive).
 * Gallery slugs are captured in scripts/hlp-slugs.txt from the site's
 * /site-list page; matching prefers a place's main gallery over sub-folders.
 *
 * Usage: node scripts/build-hlp.cjs   (refresh hlp-slugs.txt when the site
 * adds galleries)
 */
const fs = require('fs')
const path = require('path')

const SLUGS_PATH = path.join(__dirname, 'hlp-slugs.txt')
const PLACES_PATH = path.join(__dirname, '..', 'public', 'data', 'places.json')
const OUT_PATH = path.join(__dirname, '..', 'public', 'data', 'place-hlp.json')
const BASE = 'https://holylandphotos.org'

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const slugs = fs
  .readFileSync(SLUGS_PATH, 'utf8')
  .split('\n')
  .map((s) => s.trim())
  .filter((s) => s.startsWith('/browse/'))
  .map((s) => s.slice('/browse/'.length))

// Best-first suffix preferences: a "-N-folders" page is the section root,
// then intro/site/city galleries, then specific sub-galleries last.
const SUFFIX_RANK = [
  [/^\d+-folders?$/, 2],
  [/^(introduction|site|the-city)$/, 4],
  [/^on-the-/, 5],
  [/^city$/, 6],
  [/^views/, 7],
]

// Score a hyphenated slug against a hyphenated key — exact match, or
// key followed by a descriptor suffix ranked by SUFFIX_RANK.
function scoreSlug(slug, keyNorm, isAlias) {
  if (slug === keyNorm) return isAlias ? 1 : 0
  if (!slug.startsWith(`${keyNorm}-`)) return -1
  const tail = slug.slice(keyNorm.length + 1)
  for (const [re, rank] of SUFFIX_RANK) {
    if (re.test(tail)) return (isAlias ? 1 : 0) + rank
  }
  return (isAlias ? 1 : 0) + 10
}

const places = JSON.parse(fs.readFileSync(PLACES_PATH, 'utf8'))
const output = {}
let matched = 0

for (const place of places) {
  const nameKey = norm(place.name.replace(/\s*\d+\s*$/, '').replace(/\s*\([^)]*\)/g, ' '))
  const aliasKeys = (place.aliases ?? [])
    .map((a) => norm(a.replace(/\s*\([^)]*\)/g, ' ')))
    .filter((a) => a.length >= 4)

  let best = null
  let bestScore = Infinity
  for (const slug of slugs) {
    for (const [key, isAlias] of [[nameKey, false], ...aliasKeys.map((k) => [k, true])]) {
      if (!key || key.length < 3) continue
      const sc = scoreSlug(slug, key, isAlias)
      if (sc >= 0 && sc < bestScore) { bestScore = sc; best = slug }
    }
  }
  // Any gallery beats none — sub-galleries (e.g. Bethlehem's Shepherds'
  // Field) are still real site photography for the place.
  if (best) {
    output[place.id] = { url: `${BASE}/browse/${best}` }
    matched++
  }
}

fs.writeFileSync(OUT_PATH, JSON.stringify(output))
console.log(`wrote ${OUT_PATH} — ${matched}/${places.length} matched`)
const interesting = ['jerusalem', 'bethlehem-1', 'capernaum', 'nazareth-1', 'sea-of-galilee', 'caesarea', 'damascus', 'ephesus', 'corinth', 'patmos', 'shiloh-1', 'hebron-1']
for (const id of interesting) console.log(`  ${id}:`, JSON.stringify(output[id]))
