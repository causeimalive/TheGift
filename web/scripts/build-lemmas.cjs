#!/usr/bin/env node
// Build lemmas.json + verse-words.json from STEPBible TTESV + OpenScriptures Strong's dictionaries.
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, 'lemma-src');
const OUT = path.join(__dirname, '..', 'public', 'data');

const BOOK_MAP = {
  '1Ch': '1Chr', '1Co': '1Cor', '1Jn': '1John', '1Ki': '1Kgs', '1Pe': '1Pet',
  '1Sa': '1Sam', '1Th': '1Thess', '1Ti': '1Tim', '2Ch': '2Chr', '2Co': '2Cor',
  '2Jn': '2John', '2Ki': '2Kgs', '2Pe': '2Pet', '2Sa': '2Sam', '2Th': '2Thess',
  '2Ti': '2Tim', '3Jn': '3John', Act: 'Acts', Amo: 'Amos', Col: 'Col', Dan: 'Dan',
  Deu: 'Deut', Ecc: 'Eccl', Eph: 'Eph', Est: 'Esth', Exo: 'Exod', Ezek: 'Ezek',
  Ezr: 'Ezra', Gal: 'Gal', Gen: 'Gen', Hab: 'Hab', Hag: 'Hag', Heb: 'Heb',
  Hos: 'Hos', Isa: 'Isa', Jas: 'Jas', Jdg: 'Judg', Jer: 'Jer', Jhn: 'John',
  Job: 'Job', Joel: 'Joel', Jon: 'Jonah', Jos: 'Josh', Jud: 'Jude', Lam: 'Lam',
  Lev: 'Lev', Luk: 'Luke', Mal: 'Mal', Mat: 'Matt', Mic: 'Mic', Mrk: 'Mark',
  Nah: 'Nah', Neh: 'Neh', Num: 'Num', Oba: 'Obad', Phm: 'Phlm', Php: 'Phil',
  Pro: 'Prov', Psa: 'Ps', Rev: 'Rev', Rom: 'Rom', Rut: 'Ruth', Song: 'Song',
  Tit: 'Titus', Zec: 'Zech', Zep: 'Zeph',
};

function loadDict(file, prefix) {
  const raw = fs.readFileSync(path.join(SRC, file), 'utf8');
  const start = raw.indexOf('{');
  const obj = JSON.parse(raw.slice(start, raw.lastIndexOf('}') + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[prefix + k.replace(/^[HG]/, '')] = v;
  }
  return out;
}

const lemmas = { ...loadDict('strongs-hebrew.js', 'H'), ...loadDict('strongs-greek.js', 'G') };
console.log('dict entries:', Object.keys(lemmas).length);

// --- TTESV: verse -> strongs, strong -> book counts ---
const verseWords = {}; // 'Gen.1.1' -> 'H7225,G2417,...'
const bookUse = {}; // strong -> {book: count}
const missingBooks = new Set();

for (const line of fs.readFileSync(path.join(SRC, 'ttesv.txt'), 'utf8').split('\n')) {
  if (!line.startsWith('$')) continue;
  const tab = line.indexOf('\t');
  if (tab < 0) continue;
  const ref = line.slice(1, tab).trim(); // 'Gen 1:1' or 'Gen 1:1a'
  const m = ref.match(/^(\S+)\s+(\d+):(\d+)[a-z]?$/);
  if (!m) continue;
  const book = BOOK_MAP[m[1]];
  if (!book) { missingBooks.add(m[1]); continue; }
  const strongs = [];
  for (const token of line.slice(tab + 1).split('\t')) {
    const mm = token.match(/<(\d{4,5})[A-Z]?>/g);
    if (!mm) continue;
    for (const tag of mm) {
      const num = tag.replace(/[<A-Z>]/g, '');
      const s = (num.length === 5 ? 'H' : 'G') + String(parseInt(num, 10));
      if (!strongs.includes(s)) strongs.push(s);
      bookUse[s] = bookUse[s] || {};
      bookUse[s][book] = (bookUse[s][book] || 0) + 1;
    }
  }
  if (strongs.length) verseWords[`${book}.${m[2]}.${m[3]}`] = strongs.join(',');
}
if (missingBooks.size) console.log('UNMAPPED BOOKS:', [...missingBooks]);

// --- build lemma output ---
function renderings(kjv) {
  if (!kjv) return [];
  const cleaned = kjv.replace(/\([^)]*\)/g, '').replace(/\[.*?\]/g, '')
    .replace(/\s*Compare.*/i, '');
  const out = [];
  for (let t of cleaned.split(/[;,]/)) {
    t = t.replace(/\s*Or\s+\S.*$/i, '').replace(/[-.]+$/g, '').replace(/^[-.]+/g, '')
      .replace(/\s+/g, ' ').trim();
    if (!t || t.length > 40) continue;
    const low = t.toLowerCase();
    if (!out.some((x) => x.toLowerCase() === low)) out.push(t);
    if (out.length >= 12) break;
  }
  return out;
}

const out = {};
let dropped = 0;
for (const [s, bookHist] of Object.entries(bookUse)) {
  const d = lemmas[s];
  if (!d) { dropped++; continue; }
  const def = (d.strongs_def || '').replace(/^\s*[-—]/, '').trim();
  out[s] = {
    l: d.lemma || '',
    t: d.translit || d.xlit || '',
    d: def.length > 160 ? def.slice(0, 157) + '…' : def,
    r: renderings(d.kjv_def),
    b: bookHist,
  };
}
console.log('lemmas with usage:', Object.keys(out).length, '| not in dict:', dropped);
console.log('verse-words:', Object.keys(verseWords).length);

fs.writeFileSync(path.join(OUT, 'lemmas.json'), JSON.stringify(out));
fs.writeFileSync(path.join(OUT, 'verse-words.json'), JSON.stringify(verseWords));
console.log('wrote lemmas.json + verse-words.json');
