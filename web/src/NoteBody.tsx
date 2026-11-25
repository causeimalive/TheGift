import { useMemo, type MouseEvent } from 'react'
import { linkifyNoteHtml, resolveNoteLink, type ResolvedNoteLink } from './noteLinks'

type NoteBodyProps = {
  body: string
  className?: string
  onOpenLink?: (link: ResolvedNoteLink) => void
}

// Renders a stored note body (contentEditable HTML) with [[wiki links]]
// turned into clickable chips — verse references open in the reader, places
// on the map, people in the Wayfinder. Clicking is delegated: chips are
// plain <span data-note-link> so the HTML can be injected as innerHTML.
export function NoteBody({ body, className = 'verse-note-body', onOpenLink }: NoteBodyProps) {
  const html = useMemo(() => linkifyNoteHtml(body), [body])

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    const chip = (e.target as HTMLElement).closest('[data-note-link]') as HTMLElement | null
    if (!chip || !onOpenLink) return
    e.stopPropagation()
    const link = resolveNoteLink(chip.dataset.noteLink ?? '')
    if (link) onOpenLink(link)
  }

  return (
    <div
      className={className}
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
