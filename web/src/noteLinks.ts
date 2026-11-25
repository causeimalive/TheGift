import { findVerse, parseVerseReference } from './bible'
import { getAllCharacters } from './characters'
import { getAllPlaces } from './places'
import type { Note, Verse } from './types'

export type NoteLinkKind = 'verse' | 'place' | 'person'

export type ResolvedNoteLink =
  | { kind: 'verse'; label: string; verseId: string; reference: string }
  | { kind: 'place'; label: string; placeId: string; name: string }
  | { kind: 'person'; label: string; characterId: string; name: string }

// [[Wiki-style]] links inside note bodies. Labels can't contain tags or
// brackets, so the pattern is safe to run over note HTML directly.
const NOTE_LINK_RE = /\[\[([^\[\]\n<>]{1,80})\]\]/g

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// Plain-text form of a note body (which stores contentEditable HTML) for
// scanning — <br> becomes a newline so [[links]] don't span line breaks.
export function noteBodyText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

export function extractNoteLinkLabels(html: string): string[] {
  const text = noteBodyText(html)
  const labels = new Set<string>()
  for (const m of text.matchAll(NOTE_LINK_RE)) {
    const label = m[1]?.trim()
    if (label) labels.add(label)
  }
  return [...labels]
}

// Resolution is deliberately strict — an Obsidian-style [[link]] should only
// resolve when it's an exact reference or exact entity name/alias, so prose
// like [[grace]] never silently links to a fuzzy match.
export function resolveNoteLink(label: string): ResolvedNoteLink | null {
  const trimmed = label.trim()
  if (!trimmed) return null

  // Scripture references first — [[John 3:16]], [[Gen 1:1-3]], [[Ps 23]].
  const verses = parseVerseReference(trimmed)
  if (verses?.length) {
    const first = verses[0]
    return {
      kind: 'verse',
      label: trimmed,
      verseId: first.id,
      reference: `${first.bookName} ${first.chapter}:${first.verse}`,
    }
  }

  const lower = trimmed.toLowerCase()
  const place = getAllPlaces().find(
    (p) => p.name.toLowerCase() === lower || p.aliases?.some((a) => a.toLowerCase() === lower),
  )
  if (place) return { kind: 'place', label: trimmed, placeId: place.id, name: place.name }

  const character = getAllCharacters().find(
    (c) => c.name.toLowerCase() === lower || c.aliases?.some((a) => a.toLowerCase() === lower),
  )
  if (character) return { kind: 'person', label: trimmed, characterId: character.id, name: character.name }

  return null
}

function linkTooltip(link: ResolvedNoteLink): string {
  if (link.kind === 'verse') return `Open ${link.reference}`
  if (link.kind === 'place') return `${link.name} — open in Map`
  return `${link.name} — open in Wayfinder`
}

// Rewrites [[label]] inside stored note HTML into clickable chips carrying a
// data-note-link attr; a click-delegation handler on the container resolves
// and navigates. Unresolved links get a muted style instead of being dropped.
export function linkifyNoteHtml(html: string): string {
  return html.replace(NOTE_LINK_RE, (_match, raw: string) => {
    const label = raw.trim()
    const safe = escapeHtml(label)
    const resolved = resolveNoteLink(label)
    if (!resolved) return `<span class="note-link note-link--unresolved">${safe}</span>`
    return `<span class="note-link note-link--${resolved.kind}" role="link" tabindex="0" data-note-link="${escapeHtml(label)}" title="${escapeHtml(linkTooltip(resolved))}">${safe}</span>`
  })
}

export type NoteBacklink = { note: Note; verse?: Verse }

// Reverse index: notes whose [[links]] resolve to a given target. Computed on
// demand — notes are user-scale (hundreds, not millions), so a scan is cheap.
export function getNoteBacklinks(notes: Note[], match: (link: ResolvedNoteLink) => boolean): NoteBacklink[] {
  const out: NoteBacklink[] = []
  for (const note of notes) {
    const hits = extractNoteLinkLabels(note.body)
      .map(resolveNoteLink)
      .filter((l): l is ResolvedNoteLink => Boolean(l))
    if (hits.some(match)) {
      out.push({ note, verse: findVerse(note.verseId) })
    }
  }
  return out
}
