/*
 * Builds public/data/place-pleiades.json — maps our places to Pleiades
 * gazetteer entries (ancient-world places from the isawnyu/pleiades.datasets
 * repo). Candidates are matched on attested/romanized name forms, then
 * verified by distance between our coordinates and Pleiades' representative
 * point.
 *
 * Usage:
 *   PLEIADES_DIR=<path-to-csvs> node scripts/build-pleiades.cjs
 *
 * PLEIADES_DIR should contain names.csv and places.csv from data/gis/.
 */
const fs = require('fs')
const path = require('path')

const SRC = process.env.PLEIADES_DIR || path.join(__dirname, 'pleiades-src')
const PLACES_PATH = path.join(__dirname, '..', 'public', 'data', 'places.json')
const OUT_PATH = path.join(__dirname, '..', 'public', 'data', 'place-pleiades.json')

// Generous radius — ancient sites shift a few km between gazetteers.
const MAX_KM = 60

const norm = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '')

function parseCsv(text) {
  const rows = []
  let field = ''
  let row = []
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ }
        else inQuotes = false
      } else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  const [header, ...data] = rows
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h.replace(/^﻿/, ''), r[i]])))
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

const names = parseCsv(fs.readFileSync(path.join(SRC, 'names.csv'), 'utf8'))
const pleiadesPlaces = parseCsv(fs.readFileSync(path.join(SRC, 'places.csv'), 'utf8'))

// pleiades place id -> place row
const byPid = new Map()
for (const p of pleiadesPlaces) byPid.set(p.id, p)

// normalized name form -> Set of pleiades place ids
const nameToPids = new Map()
const addName = (form, pid) => {
  const key = norm(form || '')
  if (!key) return
  if (!nameToPids.has(key)) nameToPids.set(key, new Set())
  nameToPids.get(key).add(pid)
}
for (const n of names) {
  addName(n.attested_form, n.place_id)
  addName(n.romanized_form_1, n.place_id)
  addName(n.romanized_form_2, n.place_id)
  addName(n.romanized_form_3, n.place_id)
}
// Place titles are names too
for (const p of pleiadesPlaces) addName(p.title, p.id)
console.log(`pleiades: ${byPid.size} places, ${nameToPids.size} name forms`)

const places = JSON.parse(fs.readFileSync(PLACES_PATH, 'utf8'))
const output = {}
let matched = 0
const misses = []

for (const place of places) {
  const terms = new Set([place.name, ...(place.aliases ?? [])])
  const candidateKeys = []
  for (const term of terms) {
    if (!term) continue
    const base = term.replace(/\s*\d+\s*$/, '').replace(/\s*\([^)]*\)\s*/g, ' ')
    candidateKeys.push(norm(base))
    // "X of Y" forms: "Sea of Galilee" also appears as bare "Galilee"
    const ofMatch = base.toUpperCase().match(/^(.+?)\s+OF\s+(.+)$/)
    if (ofMatch) candidateKeys.push(norm(ofMatch[2]))
    const geo = base.toUpperCase().match(/^(?:MOUNT(?:AINS)?|MT|SEA|LAKE|POOL|RIVER|RIV|VALLEY|VALE|PLAIN|WILDERNESS|DESERT|BROOK|WADI|ISLAND|ISLE|GULF|FOREST|OASIS|WELLS?|LAND|DISTRICT|PROVINCE|REGION)\s+(?:OF\s+)?(.+)$/)
    if (geo) candidateKeys.push(norm(geo[1]))
  }

  let best = null
  let bestKm = Infinity
  for (const key of candidateKeys) {
    const pids = nameToPids.get(key)
    if (!pids) continue
    for (const pid of pids) {
      const pp = byPid.get(pid)
      const lat = Number(pp?.representative_latitude)
      const lng = Number(pp?.representative_longitude)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
      const km = haversineKm(place.lat, place.lng, lat, lng)
      if (km < bestKm) { bestKm = km; best = pp }
    }
  }
  if (best && bestKm <= MAX_KM) {
    const desc = (best.description || '').replace(/\s+/g, ' ').trim()
    output[place.id] = {
      pid: best.id,
      title: best.title,
      uri: best.uri,
      snippet: desc.length > 200 ? `${desc.slice(0, 200)}…` : desc,
    }
    matched++
  } else if ((place.passages?.length ?? 0) >= 3) {
    misses.push(`${place.id} | ${place.name}${best ? ` (nearest ${best.title} ${bestKm.toFixed(0)}km)` : ''}`)
  }
}

fs.writeFileSync(OUT_PATH, JSON.stringify(output))
console.log(`wrote ${OUT_PATH} — ${matched}/${places.length} matched (${(fs.statSync(OUT_PATH).size / 1024).toFixed(0)} KB)`)
console.log(`unmatched with >=3 passages: ${misses.length}`)
misses.slice(0, 40).forEach((m) => console.log(`  - ${m}`))
