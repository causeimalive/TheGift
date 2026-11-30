import { useMemo, useState, type CSSProperties } from 'react'
import { findVerse } from './bible'
import { getTestamentForBook, type Testament } from './bookTaxonomy'
import {
  getLemmaVerses,
  glossMorphCode,
  lemmaMorphForms,
  lemmaTopBooks,
  lemmaTotal,
  morphForVerseCode,
  relatedLemmas,
  type LemmaEntry,
} from './lemmas'

// The full dictionary entry for one Strong's lemma — everything the data
// files know about a word on one card: script, transliteration, definition,
// semantic range, grammatical forms, book distribution, every verse it
// appears in (with its form in that verse), and related words.

type Props = {
  code: string
  entry: LemmaEntry
  onOpenLemma: (code: string) => void
  onSelect: (verseId: string) => void
}

const label: CSSProperties = { fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6, display: 'block', marginBottom: '0.3rem' }

export default function LemmaEntryCard({ code, entry, onOpenLemma, onSelect }: Props) {
  const isHebrew = code.startsWith('H')
  const total = lemmaTotal(entry)
  const topBooks = lemmaTopBooks(entry, 8)
  const maxBook = topBooks[0]?.[1] ?? 1
  const forms = useMemo(() => lemmaMorphForms(code), [code])
  const maxForm = forms[0]?.count ?? 1
  const related = useMemo(() => relatedLemmas(code), [code])
  const allVerseIds = useMemo(() => getLemmaVerses(code, 400), [code])

  const [testament, setTestament] = useState<'all' | Testament>('all')
  const [shown, setShown] = useState(30)
  const verseIds = useMemo(
    () =>
      allVerseIds.filter((id) => {
        if (testament === 'all') return true
        const v = findVerse(id)
        return v ? getTestamentForBook(v.book) === testament : false
      }),
    [allVerseIds, testament],
  )

  return (
    <div>
      {/* ── Headword ─────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div>
          <span style={{ fontSize: '2rem', fontWeight: 700, lineHeight: 1.1 }} dir={isHebrew ? 'rtl' : 'ltr'}>
            {entry.l}
          </span>
          <div style={{ marginTop: '0.2rem' }}>
            <strong style={{ fontSize: '1.05rem' }}>{entry.t}</strong>
            <span style={{ opacity: 0.65, marginLeft: '0.5rem' }}>
              {code} · {isHebrew ? 'Hebrew' : 'Greek'} · {total.toLocaleString()}×
            </span>
          </div>
        </div>
      </div>

      {/* ── Definition ───────────────────────────────────────────────── */}
      {entry.d && (
        <div style={{ marginTop: '0.9rem' }}>
          <span style={label}>Strong's definition</span>
          <p style={{ margin: 0, fontSize: '0.95rem', lineHeight: 1.55 }}>{entry.d}</p>
        </div>
      )}

      {/* ── Semantic range ───────────────────────────────────────────── */}
      {entry.r.length > 0 && (
        <div style={{ marginTop: '0.9rem' }}>
          <span style={label}>Translated as ({entry.r.length})</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
            {entry.r.map((r) => (
              <span key={r} style={{ fontSize: '0.78rem', padding: '0.2rem 0.55rem', borderRadius: '999px', background: 'var(--surface)', color: 'var(--accent)' }}>
                {r}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* ── Grammatical forms ────────────────────────────────────────── */}
      {forms.length > 0 && (
        <div style={{ marginTop: '0.9rem' }}>
          <span style={label}>Forms it takes</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            {forms.map((f) => (
              <div key={f.code} style={{ display: 'grid', gridTemplateColumns: '7.5rem 1fr 3rem', gap: '0.5rem', alignItems: 'center', fontSize: '0.8rem' }}>
                <span style={{ opacity: 0.85 }}>{f.gloss ?? f.code}</span>
                <span style={{ height: 6, borderRadius: 3, background: 'var(--surface)', overflow: 'hidden', display: 'block' }}>
                  <span style={{ display: 'block', height: '100%', width: `${Math.max(4, (f.count / maxForm) * 100)}%`, background: 'var(--accent)', opacity: 0.7 }} />
                </span>
                <span style={{ opacity: 0.6, textAlign: 'right' }}>{f.count}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Usage by book ────────────────────────────────────────────── */}
      {topBooks.length > 0 && (
        <div style={{ marginTop: '0.9rem' }}>
          <span style={label}>Where it lives</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            {topBooks.map(([book, n]) => (
              <div key={book} style={{ display: 'grid', gridTemplateColumns: '3.2rem 1fr 2.4rem', gap: '0.5rem', alignItems: 'center', fontSize: '0.8rem' }}>
                <span style={{ opacity: 0.8 }}>{book}</span>
                <span style={{ height: 6, borderRadius: 3, background: 'var(--surface)', overflow: 'hidden', display: 'block' }}>
                  <span style={{ display: 'block', height: '100%', width: `${Math.max(4, (n / maxBook) * 100)}%`, background: 'var(--accent)', opacity: 0.6 }} />
                </span>
                <span style={{ opacity: 0.6, textAlign: 'right' }}>{n}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Related words ────────────────────────────────────────────── */}
      {related.length > 0 && (
        <div style={{ marginTop: '0.9rem' }}>
          <span style={label}>Related words</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
            {related.map((r) => (
              <button
                key={r.code}
                type="button"
                className="secondary"
                style={{ padding: '0.3rem 0.65rem', fontSize: '0.78rem' }}
                title={r.shared.join(', ')}
                onClick={() => onOpenLemma(r.code)}
              >
                <span dir={r.code.startsWith('H') ? 'rtl' : 'ltr'}>{r.entry.l}</span> {r.entry.t}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Every occurrence ─────────────────────────────────────────── */}
      {verseIds.length > 0 && (
        <div style={{ marginTop: '0.9rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '0.4rem' }}>
            <span style={{ ...label, marginBottom: 0 }}>Appears in {verseIds.length} {verseIds.length === 1 ? 'verse' : 'verses'}</span>
            <div className="map-style-toggle">
              {(['all', 'OT', 'NT'] as const).map((tt) => (
                <button key={tt} type="button" className={testament === tt ? 'active' : ''} onClick={() => { setTestament(tt); setShown(30) }}>
                  {tt === 'all' ? 'All' : tt}
                </button>
              ))}
            </div>
          </div>
          <div className="verse-list" style={{ marginTop: '0.5rem' }}>
            {verseIds.slice(0, shown).map((id) => {
              const v = findVerse(id)
              if (!v) return null
              const mc = morphForVerseCode(id, code)
              const gloss = mc ? glossMorphCode(mc) : undefined
              return (
                <div key={id} className="verse-card" onClick={() => onSelect(id)}>
                  <div className="verse-ref">
                    {v.bookName} {v.chapter}:{v.verse}
                    {gloss && <small style={{ marginLeft: '0.4rem', opacity: 0.6, textTransform: 'none' }}>{gloss}</small>}
                  </div>
                  <div className="verse-text">{v.text.slice(0, 140)}{v.text.length > 140 ? '…' : ''}</div>
                </div>
              )
            })}
          </div>
          {verseIds.length > shown && (
            <button type="button" className="secondary" style={{ marginTop: '0.5rem', width: '100%' }} onClick={() => setShown((n) => n + 50)}>
              Show more ({verseIds.length - shown} remaining)
            </button>
          )}
        </div>
      )}
    </div>
  )
}
