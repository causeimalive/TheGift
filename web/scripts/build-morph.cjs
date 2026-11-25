#!/usr/bin/env node
// Build morph.json (code -> plain-English expansion) and verse-morph.json
// (verseId -> { strong -> morphCode }) from STEPBible TOTHT/TAGNT + TEGMC/TEHMC.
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
  // TOTHT-specific abbreviations
  Ezk: 'Ezek', Jol: 'Joel', Nam: 'Nah', Sng: 'Song',
};

// ---- 1. Glossaries -> { code: "Noun · nominative singular feminine" } ----
function parseGlossary(file) {
  const out = {};
  for (const line of fs.readFileSync(path.join(SRC, file), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z][A-Za-z0-9\-+/: ]*?)\t(Function=.+)$/);
    if (!m) continue;
    let code = m[1].trim();
    let exp = m[2]
      .replace(/Function=/g, '')
      .replace(/\s*\(hence ([^)]*)\)/g, (_, inner) => ' (' + inner.replace(/=/g, ' ').replace(/;/g, ',') + ')')
      .replace(/\s*;/g, ' ·')
      .replace(/(\w)=/g, '$1 ')
      .replace(/\s+/g, ' ')
      .trim();
    out[code] = exp;
  }
  return out;
}
const glosses = { ...parseGlossary('tehmc.txt'), ...parseGlossary('tegmc.txt') };
console.log('morph gloss entries:', Object.keys(glosses).length);

// ---- 2. TOTHT: ref\t...\tword\tpointed\tmorph\tH#=w=gloss chains ----
const verseMorph = {}; // verseId -> { strong -> morph }
const missing = new Set();

function putMorph(verseId, strong, morph) {
  (verseMorph[verseId] = verseMorph[verseId] || {})[strong] = morph;
}

for (const file of ['totht-Gen-Deu.txt', 'totht-Jos-Est.txt', 'totht-Job-Sng.txt', 'totht-Isa-Mal.txt']) {
  for (const line of fs.readFileSync(path.join(SRC, file), 'utf8').split('\n')) {
    const cols = line.split('\t');
    if (cols.length < 5) continue;
    const refM = cols[0].match(/^([A-Za-z0-9]+)\.(\d+)\.(\d+)[a-z]?-\d+/);
    if (!refM) continue;
    const book = BOOK_MAP[refM[1]];
    if (!book) { missing.add(refM[1]); continue; }
    const verseId = `${book}.${parseInt(refM[2], 10)}.${parseInt(refM[3], 10)}`;
    const morph = cols[4].trim(); // e.g. "HR/Ncfsa" or "HVqp3ms"
    const chains = (cols[5] || '').split('/').map((x) => x.trim()).filter(Boolean);
    const morphParts = morph.split('/').map((x) => x.trim()).filter(Boolean);
    chains.forEach((chain, i) => {
      const sm = chain.match(/^(H\d+)[a-z]?=/);
      if (!sm) return;
      const mp = morphParts[i] || morphParts[morphParts.length - 1] || morph;
      // Codes are inconsistently prefixed: Hebrew main morphemes arrive as
      // "HVqp3ms"/"Ncbsa", prefixes as "HR"/"HC", Aramaic as "Ta"/"Vecc".
      // Try verbatim, then H- then A- prefixes.
      const code = [mp, 'H' + mp, 'A' + mp].find((c) => glosses[c]) || mp;
      putMorph(verseId, sm[1], code);
    });
  }
}

// ---- 3. TAGNT: NN_Book.001.001 | type | word | gloss | G#### | morph | ... ----
for (const file of ['tagnt1.txt', 'tagnt2.txt']) {
  for (const line of fs.readFileSync(path.join(SRC, file), 'utf8').split('\n')) {
    const cols = line.split('\t');
    if (cols.length < 6) continue;
    const refM = cols[0].match(/^\d+_([A-Za-z0-9]+)\.(\d+)\.(\d+)/);
    if (!refM) continue;
    const book = BOOK_MAP[refM[1]];
    if (!book) { missing.add(refM[1]); continue; }
    const verseId = `${book}.${parseInt(refM[2], 10)}.${parseInt(refM[3], 10)}`;
    const sm = (cols[4] || '').match(/G(\d+)/);
    const morph = (cols[5] || '').split(' ')[0].trim();
    if (!sm || !morph) continue;
    putMorph(verseId, 'G' + sm[1], morph);
  }
}
// Compound Greek codes like "PREP+N-ASN" — gloss each part separately.
let unresolved = 0;
for (const vid of Object.keys(verseMorph)) {
  for (const [s, c] of Object.entries(verseMorph[vid])) {
    if (glosses[c]) continue;
    const parts = c.split('+');
    if (parts.length > 1 && parts.every((p) => glosses[p])) {
      verseMorph[vid][s] = parts.join('+');
    } else {
      const first = parts[0];
      verseMorph[vid][s] = glosses[first] ? first : c;
      if (!glosses[verseMorph[vid][s]]) unresolved++;
    }
  }
}
console.log('codes without gloss:', unresolved);
if (missing.size) console.log('UNMAPPED BOOKS:', [...missing]);
console.log('verses with morph:', Object.keys(verseMorph).length);

// String-packed: verseId -> "H7225:HNcfsa,G0976:N-NSF"
const packed = {};
for (const [vid, map] of Object.entries(verseMorph)) {
  packed[vid] = Object.entries(map).map(([s, c]) => `${s}:${c}`).join(',');
}

fs.writeFileSync(path.join(OUT, 'morph.json'), JSON.stringify(glosses));
fs.writeFileSync(path.join(OUT, 'verse-morph.json'), JSON.stringify(packed));
console.log('wrote morph.json + verse-morph.json');
