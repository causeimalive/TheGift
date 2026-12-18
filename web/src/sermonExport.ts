import { findVerse } from './bible'
import type { Sermon, SermonSeries } from './sermons'

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function stripHtml(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n').replace(/\n\s+/g, '\n').replace(/[ \t]{2,}/g, ' ').trim()
}

function fmtLogBody(e: { body: string; html?: boolean }): string {
  return e.html ? stripHtml(e.body) : e.body.trim()
}

function fmtDateLong(iso?: string): string | null {
  return iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : null
}

function seriesTitle(sermon: Sermon, series: SermonSeries[]): string | null {
  return series.find((s) => s.id === sermon.seriesId)?.title ?? null
}

// ── Markdown ────────────────────────────────────────────────────────────

export function buildSermonMarkdown(sermon: Sermon, series: SermonSeries[]): string {
  const lines: string[] = []
  lines.push(`# ${sermon.title || 'Untitled sermon'}`)
  const meta = [fmtDateLong(sermon.date), seriesTitle(sermon, series)].filter(Boolean).join(' · ')
  if (meta) lines.push(`_${meta}_`)
  lines.push('')

  if (sermon.stops.length) {
    lines.push('## Trail')
    lines.push('')
    sermon.stops.forEach((st, i) => {
      if (st.section) {
        lines.push(`### ${st.section}`)
        lines.push('')
      }
      const v = st.verseId ? findVerse(st.verseId) : undefined
      if (v) {
        lines.push(`**${i + 1}. ${v.bookName} ${v.chapter}:${v.verse}**`)
        lines.push('')
        lines.push(`> ${v.text}`)
      } else if (st.text) {
        lines.push(`**${i + 1}.** ${st.text.replace(/\n/g, '\n   ')}`)
      } else {
        lines.push(`**${i + 1}.**`)
      }
      if (st.note) {
        lines.push('')
        lines.push(`_${st.note}_`)
      }
      lines.push('')
    })
  }

  if (sermon.notes.length) {
    lines.push('## Working notes')
    lines.push('')
    for (const e of [...sermon.notes].sort((a, b) => a.createdAt - b.createdAt)) {
      if (e.title) lines.push(`### ${e.title}`)
      lines.push(fmtLogBody(e))
      lines.push('')
    }
  }

  if (sermon.thoughts.length) {
    lines.push('## Scratchpad')
    lines.push('')
    for (const e of [...sermon.thoughts].sort((a, b) => a.createdAt - b.createdAt)) {
      if (e.title) lines.push(`### ${e.title}`)
      lines.push(fmtLogBody(e))
      lines.push('')
    }
  }

  return lines.join('\n')
}

// ── Print-ready HTML ────────────────────────────────────────────────────
// Self-contained document — download it, open in any browser, Ctrl+P → PDF.
// Typeset for the pulpit: serif scripture, generous leading, the trail's
// section tags become headings, stop notes render as pulpit asides.

export function buildSermonPrintHtml(sermon: Sermon, series: SermonSeries[]): string {
  const meta = [fmtDateLong(sermon.date), seriesTitle(sermon, series)].filter(Boolean).join(' · ')

  const trail = sermon.stops
    .map((st, i) => {
      const v = st.verseId ? findVerse(st.verseId) : undefined
      const section = st.section ? `<h3 class="section">${esc(st.section)}</h3>` : ''
      const head = v
        ? `<div class="stop-head"><span class="num">${i + 1}</span><strong>${esc(v.bookName)} ${v.chapter}:${v.verse}</strong></div>`
        : `<div class="stop-head"><span class="num">${i + 1}</span></div>`
      const body = v
        ? `<blockquote>${esc(v.text)}</blockquote>`
        : st.text
          ? `<p class="stop-text">${esc(st.text).replace(/\n/g, '<br>')}</p>`
          : ''
      const note = st.note ? `<p class="stop-note">${esc(st.note)}</p>` : ''
      return `${section}<div class="stop">${head}${body}${note}</div>`
    })
    .join('\n')

  const log = (entries: Sermon['notes'], title: string) =>
    entries.length
      ? `<h2>${title}</h2>` +
        [...entries]
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((e) => {
            const head = e.title ? `<h3>${esc(e.title)}</h3>` : ''
            const body = e.html ? e.body : `<p>${esc(e.body)}</p>`
            return `<div class="log-entry">${head}${body}</div>`
          })
          .join('\n')
      : ''

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(sermon.title || 'Sermon')}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0 auto;
    max-width: 44rem;
    padding: 3rem 1.5rem;
    font-family: Georgia, 'Iowan Old Style', 'Noto Serif', serif;
    color: #1e1a12;
    background: #fdfbf6;
    line-height: 1.65;
  }
  h1 { font-size: 1.9rem; margin: 0 0 0.25rem; line-height: 1.2; }
  .meta { color: #7a6a45; font-size: 0.95rem; margin-bottom: 2.5rem; }
  h2 { font-size: 1.3rem; margin: 2.5rem 0 1rem; border-bottom: 2px solid #c9b47f; padding-bottom: 0.3rem; }
  h3.section { font-size: 1.05rem; margin: 1.8rem 0 0.6rem; color: #6d4c23; text-transform: uppercase; letter-spacing: 0.06em; }
  .stop { margin: 0 0 1.4rem; break-inside: avoid; }
  .stop-head { display: flex; align-items: baseline; gap: 0.6rem; margin-bottom: 0.3rem; }
  .num {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 1.4rem; height: 1.4rem; border-radius: 999px;
    background: #efe2bf; color: #6d4c23; font-size: 0.75rem; font-weight: 700;
  }
  .stop-head strong { font-size: 1rem; }
  blockquote { margin: 0.2rem 0 0 2rem; padding-left: 0.9rem; border-left: 3px solid #c9b47f; font-size: 1.05rem; }
  .stop-text { margin: 0.2rem 0 0 2rem; }
  .stop-note { margin: 0.35rem 0 0 2rem; font-size: 0.9rem; color: #7a6a45; font-style: italic; }
  .log-entry { margin-bottom: 1.1rem; break-inside: avoid; }
  .log-entry h3 { margin: 0 0 0.25rem; font-size: 1rem; }
  .log-entry p { margin: 0.2rem 0; }
  .branding { margin-top: 3rem; font-size: 0.8rem; color: #a89878; text-align: center; }
  @media print {
    body { padding: 0.5in 0; background: #fff; }
    h2 { break-after: avoid; }
  }
</style>
</head>
<body>
  <h1>${esc(sermon.title || 'Untitled sermon')}</h1>
  ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
  ${trail ? `<h2>Trail</h2>\n${trail}` : ''}
  ${log(sermon.notes, 'Working notes')}
  ${log(sermon.thoughts, 'Scratchpad')}
  <p class="branding">Exported from Abide</p>
</body>
</html>`
}

// ── Download ────────────────────────────────────────────────────────────

export function downloadSermon(sermon: Sermon, series: SermonSeries[], format: 'md' | 'html'): void {
  const isMd = format === 'md'
  const content = isMd ? buildSermonMarkdown(sermon, series) : buildSermonPrintHtml(sermon, series)
  const blob = new Blob([content], { type: isMd ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const slug = (sermon.title || 'sermon').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 40) || 'sermon'
  const a = document.createElement('a')
  a.href = url
  a.download = `${slug}.${isMd ? 'md' : 'html'}`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
