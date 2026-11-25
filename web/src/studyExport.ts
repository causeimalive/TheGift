import { findVerse } from './bible'
import { extractNoteLinkLabels, noteBodyText, resolveNoteLink } from './noteLinks'
import type { Highlight, Note, Verse } from './types'

// contentEditable note HTML → markdown-ish text: emphasis survives as
// **/*, breaks become newlines, everything else collapses to text.
// [[wiki links]] stay literal on purpose — Obsidian/Logseq read them natively.
function noteHtmlToMarkdown(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<(b|strong)>/gi, '**')
    .replace(/<\/(b|strong)>/gi, '**')
    .replace(/<(i|em)>/gi, '*')
    .replace(/<\/(i|em)>/gi, '*')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function verseRef(v: Verse): string {
  return `${v.bookName} ${v.chapter}:${v.verse}`
}

function verseQuote(v: Verse): string {
  return v.text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
}

// Canonical ordering inside each section: the position of the verse in the
// loaded canon, so an export reads like the Bible, not like a timeline.
function canonicalIndex(all: Verse[], v: Verse): number {
  const i = all.indexOf(v)
  return i === -1 ? Number.MAX_SAFE_INTEGER : i
}

export function buildStudySessionMarkdown(notes: Note[], highlights: Highlight[], all: Verse[]): string {
  const lines: string[] = []
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
  lines.push('# Abide Study Session')
  lines.push(`_Exported ${date}_`)
  lines.push('')

  const noteRows = notes
    .map((n) => ({ note: n, verse: findVerse(n.verseId) }))
    .filter((r): r is { note: Note; verse: Verse } => Boolean(r.verse))
    .sort((a, b) => canonicalIndex(all, a.verse) - canonicalIndex(all, b.verse))

  if (noteRows.length) {
    lines.push('## Notes')
    lines.push('')
    for (const { note, verse } of noteRows) {
      lines.push(`### ${verseRef(verse)}`)
      lines.push(verseQuote(verse))
      lines.push('')
      lines.push(`_Note:_ ${noteHtmlToMarkdown(note.body)}`)

      // Resolved [[links]] get a Links footer so the note web survives the
      // export — scripture refs, places, and people all listed by name.
      const linkNames = extractNoteLinkLabels(note.body)
        .map(resolveNoteLink)
        .filter((l): l is NonNullable<typeof l> => Boolean(l))
        .map((l) => (l.kind === 'verse' ? l.reference : l.name))
      if (linkNames.length) lines.push(`_Links:_ ${linkNames.join(' · ')}`)
      lines.push('')
    }
  }

  const markRows = highlights
    .map((h) => ({ mark: h, verse: findVerse(h.verseId) }))
    .filter((r): r is { mark: Highlight; verse: Verse } => Boolean(r.verse))
    .sort((a, b) => canonicalIndex(all, a.verse) - canonicalIndex(all, b.verse))

  if (markRows.length) {
    lines.push('## Saved marks')
    lines.push('')
    for (const { mark, verse } of markRows) {
      const version = mark.versionAbbreviation || mark.versionId || ''
      lines.push(`### ${verseRef(verse)}${version ? ` (${version.toUpperCase()})` : ''}`)
      lines.push(verseQuote(verse))
      const meta = [mark.label, mark.color].filter(Boolean).join(' · ')
      if (meta) lines.push(`_${meta}_`)
      lines.push('')
    }
  }

  if (!noteRows.length && !markRows.length) {
    lines.push('_No notes or saved marks yet._')
    lines.push('')
  }

  return lines.join('\n')
}

export function downloadStudySessionMarkdown(notes: Note[], highlights: Highlight[], all: Verse[]): void {
  const md = buildStudySessionMarkdown(notes, highlights, all)
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const stamp = new Date().toISOString().slice(0, 10)
  const a = document.createElement('a')
  a.href = url
  a.download = `abide-study-${stamp}.md`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
