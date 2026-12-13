import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject, type TouchEvent as ReactTouchEvent } from 'react'
import { applyHighlightsToHtml } from './htmlHighlights'
import { MarkMenu } from './MarkMenu'
import { NoteEditor } from './NoteEditor'
import { createPortal } from 'react-dom'
import { Bookmark, PenLine } from 'lucide-react'

type ReaderSection = {
  key: string
  bookId: string
  chapter: number
  reference: string
  passageId: string
  content: string
  plainText: string
  verses: VerseBlock[]
}

type VerseBlock = {
  verse: string
  html: string
  text: string
  strippedHtml: string
}

type ReaderView = 'html' | 'chapter' | 'verse'

type ReaderPassageStackProps = {
  passageShellRef: RefObject<HTMLDivElement | null>
  sectionRefs: RefObject<Map<string, HTMLElement | null>>
  sections: ReaderSection[]
  readerView: ReaderView
  focusedSectionKey: string
  isLoadingSections: boolean
  selectedId?: string | null
  onSelectVerse?: (verseId: string) => void
  onToggleBookmark?: (verseId: string, yvPassageId?: string) => void
  onToggleHighlight?: (verseId: string, yvPassageId?: string, color?: string) => void
  bookmarkedVerseIds?: Set<string>
  highlightedVerseIds?: Set<string>
  highlightColors?: Record<string, string>
  bookCodeById?: Record<string, string>
  bookNameById?: Record<string, string>
  versionLabel?: string
  versionSubtitle?: string
  noteByVerseId?: Record<string, string>
  onSaveNote?: (verseId: string, body: string) => void
  // Adds the verse to a sermon's trail in the Forge (picker opens upstream).
  onAddToSermon?: (verseId: string) => void
  // Reading-location bookmarks — one ribbon per book, stored upstream.
  locMarkByBook?: Record<string, { chapter: number; label: string; at: number }>
  onToggleLocMark?: (bookId: string, chapter: number, label: string) => void
}

type HtmlSectionProps = {
  section: ReaderSection
  bookCodeById?: Record<string, string>
  highlightedVerseIds?: Set<string>
  bookmarkedVerseIds?: Set<string>
  highlightColors?: Record<string, string>
  onSelectVerse?: (verseId: string) => void
}

function HtmlSection({
  section,
  bookCodeById,
  highlightedVerseIds,
  bookmarkedVerseIds,
  highlightColors,
  onSelectVerse,
}: HtmlSectionProps) {
  const html = useMemo(() => {
    try {
      return applyHighlightsToHtml(
        section.content,
        section.bookId,
        section.chapter,
        bookCodeById,
        highlightedVerseIds,
        bookmarkedVerseIds,
        highlightColors,
      )
    } catch {
      return section.content
    }
  }, [section.content, section.bookId, section.chapter, bookCodeById, highlightedVerseIds, bookmarkedVerseIds, highlightColors])

  const handleClick = (e: ReactMouseEvent<HTMLElement>) => {
    const targetEl = (e.target as HTMLElement).closest('.yv-v[v]') as HTMLElement | null
    if (!targetEl) return
    const verseAttr = targetEl.getAttribute('v')
    if (!verseAttr) return
    onSelectVerse?.(`${section.bookId}.${section.chapter}.${verseAttr}`)
  }

  return (
    <article
      className='yv-reader-passage yv-reader-passage-html'
      data-book-id={section.bookId}
      data-chapter={section.chapter}
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function ReaderPassageStack({
  passageShellRef,
  sectionRefs,
  sections,
  readerView,
  focusedSectionKey,
  isLoadingSections,
  selectedId,
  onSelectVerse,
  onToggleBookmark,
  onToggleHighlight,
  bookmarkedVerseIds,
  highlightedVerseIds,
  highlightColors,
  bookCodeById,
  bookNameById,
  versionLabel,
  versionSubtitle,
  noteByVerseId,
  onSaveNote,
  onAddToSermon,
  locMarkByBook,
  onToggleLocMark,
}: ReaderPassageStackProps) {
  const [openMenuVerseId, setOpenMenuVerseId] = useState<string | null>(null)
  const [noteEdit, setNoteEdit] = useState<{ localVerseId: string; body: string; reference: string; verseText?: string } | null>(null)

  useEffect(() => {
    setOpenMenuVerseId(null)
  }, [selectedId])

  useEffect(() => {
    if (!openMenuVerseId) return
    const handler = (e: MouseEvent) => {
      const menu = document.querySelector('.yv-reader-verse-mark-menu')
      if (menu && !menu.contains(e.target as Node)) {
        setOpenMenuVerseId(null)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [openMenuVerseId])

  const [htmlMarkInfo, setHtmlMarkInfo] = useState<{ verseId: string; yvPassageId: string; text?: string } | null>(null)
  const [htmlMarkTop, setHtmlMarkTop] = useState<number | null>(null)
  const [htmlMarkLeft, setHtmlMarkLeft] = useState<number | null>(null)

  const [contextMenu, setContextMenu] = useState<{ verseId: string; yvPassageId: string; x: number; y: number; text?: string } | null>(null)
  const [copiedToast, setCopiedToast] = useState(false)

  const referenceFor = (yvPassageId: string) => {
    const parts = yvPassageId.split('.')
    const book = parts.shift() ?? ''
    return `${bookNameById?.[book] ?? bookCodeById?.[book] ?? book} ${parts.join(':')}`
  }

  const copyVerse = (text: string, ref: string) => {
    const body = `${text}\n— ${ref}${versionLabel ? ` (${versionLabel})` : ''}`
    void navigator.clipboard?.writeText(body).catch(() => {})
    setCopiedToast(true)
    window.setTimeout(() => setCopiedToast(false), 1600)
  }

  const shareVerse = (text: string, ref: string) => {
    const body = `${text}\n— ${ref}${versionLabel ? ` (${versionLabel})` : ''}`
    if (navigator.share) {
      void navigator.share({ text: body }).catch(() => {})
    } else {
      copyVerse(text, ref)
    }
  }

  const htmlToText = (html: string) => {
    const div = document.createElement('div')
    div.innerHTML = html
    return div.textContent?.trim() ?? ''
  }

  const stripLeadingVerseNumber = (text: string, verse: string) => {
    const trimmed = text.trim()
    if (!trimmed.startsWith(verse)) return trimmed
    const rest = trimmed.slice(verse.length)
    return (/^\s/.test(rest) || /^[\p{L}]/u.test(rest)) ? rest.trim() : trimmed
  }
  const touchTimerRef = useRef<number | null>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const longPressFiredRef = useRef(false)
  const scrollingRef = useRef(false)
  const scrollSettleTimerRef = useRef<number | null>(null)
  const gestureFromScrollRef = useRef(false)

  const resolveVerseFromNode = (node: EventTarget | HTMLElement | null) => {
    const target = node as HTMLElement | null
    if (!target?.closest) return null
    const verseEl = target.closest('.yv-v[v]') as HTMLElement | null
    if (verseEl) {
      const verse = verseEl.getAttribute('v')
      const article = verseEl.closest('article[data-book-id]') as HTMLElement | null
      const bookId = article?.getAttribute('data-book-id')
      const chapter = Number(article?.getAttribute('data-chapter'))
      if (!verse || !bookId || Number.isNaN(chapter)) return null
      const clone = verseEl.cloneNode(true) as HTMLElement
      clone.querySelectorAll('.yv-vlbl, .vn, .yv-v-num').forEach((n) => n.remove())
      return {
        verseId: `${bookId}.${chapter}.${verse}`,
        yvPassageId: `${bookId}.${chapter}.${verse}`,
        text: stripLeadingVerseNumber(clone.textContent ?? '', verse),
      }
    }
    const card = target.closest('article[data-verse]') as HTMLElement | null
    if (card) {
      const verse = card.getAttribute('data-verse')
      const section = card.closest('article[data-book-id]') as HTMLElement | null
      const bookId = section?.getAttribute('data-book-id')
      const chapter = Number(section?.getAttribute('data-chapter'))
      if (!verse || !bookId || Number.isNaN(chapter)) return null
      const content = card.querySelector('.yv-reader-verse-content, .yv-reader-verse-flow-content')
      return {
        verseId: `${bookId}.${chapter}.${verse}`,
        yvPassageId: `${bookId}.${chapter}.${verse}`,
        text: stripLeadingVerseNumber(content?.textContent ?? '', verse),
      }
    }
    return null
  }

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    // Android fires a native contextmenu on ~500ms holds even mid-scroll —
    // suppress it when the gesture began during (or the page is still
    // settling from) a scroll, or the menu pops open at random.
    if (scrollingRef.current || gestureFromScrollRef.current) return
    const info = resolveVerseFromNode(e.target)
    if (!info) return
    e.preventDefault()
    setContextMenu({ verseId: info.yvPassageId, yvPassageId: info.yvPassageId, x: e.clientX, y: e.clientY, text: info.text })
  }

  const LONG_PRESS_MS = 600
  const LONG_PRESS_MOVE_PX = 10

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    // A touch that lands while the passage is still scrolling is a
    // scroll-stop gesture, not the start of a long-press — don't arm.
    gestureFromScrollRef.current = scrollingRef.current
    if (gestureFromScrollRef.current) return
    const info = resolveVerseFromNode(e.target)
    if (!info) return
    const touch = e.touches[0]
    longPressFiredRef.current = false
    touchStartRef.current = { x: touch.clientX, y: touch.clientY }
    if (touchTimerRef.current) window.clearTimeout(touchTimerRef.current)
    touchTimerRef.current = window.setTimeout(() => {
      touchTimerRef.current = null
      touchStartRef.current = null
      longPressFiredRef.current = true
      setContextMenu({ verseId: info.yvPassageId, yvPassageId: info.yvPassageId, x: touch.clientX, y: touch.clientY, text: info.text })
    }, LONG_PRESS_MS)
  }

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || !touchTimerRef.current) return
    const touch = e.touches[0]
    const dx = touch.clientX - touchStartRef.current.x
    const dy = touch.clientY - touchStartRef.current.y
    if (Math.sqrt(dx * dx + dy * dy) > LONG_PRESS_MOVE_PX) {
      window.clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
      touchStartRef.current = null
      longPressFiredRef.current = false
    }
  }

  const handleTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (touchTimerRef.current) window.clearTimeout(touchTimerRef.current)
    touchTimerRef.current = null
    touchStartRef.current = null
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false
      e.preventDefault()
    }
    gestureFromScrollRef.current = false
  }

  // The browser fires touchcancel when it takes the gesture over as a scroll,
  // and a scroll event fires for momentum under a held finger — both must
  // kill a pending long-press or the menu pops open while scrolling.
  const cancelLongPress = () => {
    if (touchTimerRef.current) window.clearTimeout(touchTimerRef.current)
    touchTimerRef.current = null
    touchStartRef.current = null
  }

  const handleShellScroll = () => {
    scrollingRef.current = true
    cancelLongPress()
    if (scrollSettleTimerRef.current) window.clearTimeout(scrollSettleTimerRef.current)
    scrollSettleTimerRef.current = window.setTimeout(() => {
      scrollSettleTimerRef.current = null
      scrollingRef.current = false
    }, 220)
  }

  useLayoutEffect(() => {
    const shell = passageShellRef.current
    if (!shell) return
    shell.querySelectorAll('.yv-reader-passage-html .yv-v.selected').forEach((el) => el.classList.remove('selected'))
    setHtmlMarkInfo(null)
    setHtmlMarkTop(null)
    setHtmlMarkLeft(null)
    if (!selectedId) return
    const parts = selectedId.split('.')
    const verse = parts.pop()
    const chapter = Number(parts.pop())
    const bookCode = parts.join('.')
    if (!verse || Number.isNaN(chapter)) return
    const section = sections.find(
      (s) => (s.bookId === bookCode || (bookCodeById?.[s.bookId] ?? s.bookId) === bookCode) && s.chapter === chapter,
    )
    if (!section) return
    const target = shell.querySelector(
      `.yv-reader-passage-html[data-book-id="${CSS.escape(section.bookId)}"][data-chapter="${section.chapter}"] .yv-v[v="${CSS.escape(verse)}"]`,
    ) as HTMLElement | null
    if (!target) return
    if (readerView === 'html') {
      const stack = shell.querySelector('.yv-reader-passage-stack') as HTMLElement | null
      if (stack) {
        const range = document.createRange()
        range.selectNodeContents(target)
        const targetRects = range.getClientRects()
        const lastRect = targetRects[targetRects.length - 1] ?? target.getBoundingClientRect()
        const stackRect = stack.getBoundingClientRect()
        setHtmlMarkTop(lastRect.top - stackRect.top)
        setHtmlMarkLeft(lastRect.right - stackRect.left)
      }
    }
    target.classList.add('selected')
    if (readerView === 'html') {
      const clone = target.cloneNode(true) as HTMLElement
      clone.querySelectorAll('.yv-vlbl, .vn').forEach((n) => n.remove())
      setHtmlMarkInfo({
        verseId: selectedId,
        yvPassageId: `${section.bookId}.${section.chapter}.${verse}`,
        text: clone.textContent?.trim() ?? '',
      })
    }
  }, [selectedId, sections, bookCodeById, passageShellRef, readerView, highlightedVerseIds, bookmarkedVerseIds, highlightColors])

  const openNoteEditor = (localVerseId: string, yvPassageId?: string, verseText?: string) => {
    if (!onSaveNote) return
    setNoteEdit({
      localVerseId,
      body: noteByVerseId?.[localVerseId] ?? '',
      reference: yvPassageId ? referenceFor(yvPassageId) : localVerseId,
      verseText,
    })
    setContextMenu(null)
    setOpenMenuVerseId(null)
  }

  const toLocalVerseId = (yvPassageId: string) => {
    const parts = yvPassageId.split('.')
    const book = parts.shift() ?? ''
    return `${bookCodeById?.[book] ?? book}.${parts.join('.')}`
  }

  function VerseMarkButton({
    yvPassageId,
    localVerseId,
    verseText,
  }: {
    verseId: string
    yvPassageId: string
    localVerseId?: string
    verseText?: string
    isBookmarked: boolean
    isHighlighted: boolean
    highlightColor?: string
  }) {
    const hasNote = Boolean(localVerseId && noteByVerseId?.[localVerseId])
    // On touch devices the mark button is hidden — long-press is the
    // gesture there. On fine pointers a note button joins it when the
    // verse has a note.
    const [isCoarse] = useState(
      () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
    )

    // The highlighter button was removed — the right-click context menu
    // covers bookmark/highlight/note. The pencil stays as the visual
    // indicator that a verse carries a note.
    if (isCoarse || !hasNote || !localVerseId || !onSaveNote) return null

    return (
      <div className='yv-reader-verse-mark'>
        <button
          type='button'
          className='yv-reader-verse-mark-button yv-reader-verse-note-button'
          title='Edit note'
          aria-label='Edit note'
          onClick={(e) => {
            e.stopPropagation()
            openNoteEditor(localVerseId, yvPassageId, verseText)
          }}
        >
          <PenLine size={14} />
        </button>
      </div>
    )
  }

  if (!sections.length) {
    return (
      <div className='yv-reader-passage-shell' ref={passageShellRef}>
        <div className='empty'>Select a passage to begin reading.</div>
      </div>
    )
  }

  return (
    <div
      className='yv-reader-passage-shell'
      ref={passageShellRef}
      onContextMenu={handleContextMenu}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={cancelLongPress}
      onScroll={handleShellScroll}
    >
      <div className='yv-reader-passage-stack'>
        {sections.map((section) => (
          <Fragment key={section.key}>
            <article
              ref={(node) => {
                sectionRefs.current?.set(section.key, node)
              }}
              className={`yv-reader-section ${section.key === focusedSectionKey ? 'active' : ''}`}
              data-book-id={section.bookId}
              data-chapter={section.chapter}
            >
              <div className={`yv-reader-section-header yv-reader-section-header-split${onToggleLocMark ? ' has-loc-mark' : ''}`}>
                <div className='yv-reader-section-header-split-main'>
                  <strong>{section.reference}</strong>
                  <span>{section.passageId}</span>
                </div>
                {versionLabel ? (
                  <div className='yv-reader-section-header-version'>
                    <strong>{versionLabel}</strong>
                    {versionSubtitle ? <span>{versionSubtitle}</span> : null}
                  </div>
                ) : null}
                {onToggleLocMark && (() => {
                  const mark = locMarkByBook?.[section.bookId.toUpperCase()]
                  const markedHere = mark?.chapter === section.chapter
                  return (
                    <button
                      type='button'
                      className={`yv-loc-mark yv-loc-mark--header${markedHere ? ' marked' : ''}`}
                      aria-label={markedHere ? 'Remove reading bookmark' : 'Bookmark this place'}
                      title={
                        markedHere
                          ? `Bookmarked here — ${mark.label} · click to remove`
                          : mark
                            ? `Marked place: ${mark.label} · click to move it here`
                            : 'Bookmark this place'
                      }
                      onClick={(e) => {
                        e.stopPropagation()
                        onToggleLocMark(section.bookId, section.chapter, section.reference)
                      }}
                    >
                      <Bookmark size={24} fill={markedHere ? 'currentColor' : 'none'} />
                    </button>
                  )
                })()}
              </div>

              {readerView === 'chapter' ? (
                section.verses.length ? (
                  <div className='yv-reader-verse-stack'>
                    {section.verses.map((verse) => {
                      const yvVerseId = `${section.bookId}.${section.chapter}.${verse.verse}`
                      const localVerseId = `${bookCodeById?.[section.bookId] ?? section.bookId}.${section.chapter}.${verse.verse}`
                      const selected = selectedId === yvVerseId || selectedId === localVerseId
                      const isBookmarked = bookmarkedVerseIds?.has(yvVerseId) ?? false
                      const isHighlighted = highlightedVerseIds?.has(yvVerseId) ?? false
                      const highlightColor = isHighlighted ? (highlightColors?.[yvVerseId] ?? '#F5E98A') : undefined
                      return (
                        <article
                          key={`${section.key}-${verse.verse}`}
                          className={`yv-reader-verse-card ${selected ? 'selected' : ''} ${isBookmarked ? 'bookmarked' : ''} ${isHighlighted ? 'highlighted' : ''}`}
                          data-verse={verse.verse}
                          style={highlightColor ? { ['--yv-verse-highlight' as any]: highlightColor } : undefined}
                          onClick={() => onSelectVerse?.(yvVerseId)}
                        >
                          <div className='yv-reader-verse-number'>{verse.verse}</div>
                          <div
                            className='yv-reader-verse-content'
                            dangerouslySetInnerHTML={{ __html: verse.strippedHtml }}
                          />
                          {selected && (
                            <div className='yv-reader-verse-actions'>
                              <VerseMarkButton
                                verseId={yvVerseId}
                                yvPassageId={yvVerseId}
                                localVerseId={localVerseId}
                                verseText={htmlToText(verse.strippedHtml)}
                                isBookmarked={isBookmarked}
                                isHighlighted={isHighlighted}
                                highlightColor={highlightColor}
                              />
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                ) : (
                  <div className='empty'>No verse markers found.</div>
                )
              ) : readerView === 'verse' ? (
                section.verses.length ? (
                  <div className='yv-reader-verse-flow'>
                    {section.verses.map((verse) => {
                      const yvVerseId = `${section.bookId}.${section.chapter}.${verse.verse}`
                      const localVerseId = `${bookCodeById?.[section.bookId] ?? section.bookId}.${section.chapter}.${verse.verse}`
                      const selected = selectedId === yvVerseId || selectedId === localVerseId
                      const isBookmarked = bookmarkedVerseIds?.has(yvVerseId) ?? false
                      const isHighlighted = highlightedVerseIds?.has(yvVerseId) ?? false
                      const highlightColor = isHighlighted ? (highlightColors?.[yvVerseId] ?? '#F5E98A') : undefined
                      return (
                        <article
                          key={`${section.key}-${verse.verse}`}
                          className={`yv-reader-verse-flow-item ${selected ? 'selected' : ''} ${isBookmarked ? 'bookmarked' : ''} ${isHighlighted ? 'highlighted' : ''}`}
                          data-verse={verse.verse}
                          style={highlightColor ? { ['--yv-verse-highlight' as any]: highlightColor } : undefined}
                          onClick={() => onSelectVerse?.(yvVerseId)}
                        >
                          <div className='yv-reader-verse-flow-content' dangerouslySetInnerHTML={{ __html: verse.html }} />
                          {selected && (
                            <div className='yv-reader-verse-actions'>
                              <VerseMarkButton
                                verseId={yvVerseId}
                                yvPassageId={yvVerseId}
                                localVerseId={localVerseId}
                                verseText={htmlToText(verse.html)}
                                isBookmarked={isBookmarked}
                                isHighlighted={isHighlighted}
                                highlightColor={highlightColor}
                              />
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                ) : (
                  <div className='empty'>No verse markers found.</div>
                )
              ) : (
                <HtmlSection
                  section={section}
                  bookCodeById={bookCodeById}
                  highlightedVerseIds={highlightedVerseIds}
                  bookmarkedVerseIds={bookmarkedVerseIds}
                  highlightColors={highlightColors}
                  onSelectVerse={onSelectVerse}
                />
              )}
            </article>
          </Fragment>
        ))}

        {isLoadingSections ? (
          <div className='empty yv-reader-loading-more' style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            Loading more chapters...
          </div>
        ) : null}

        {readerView === 'html' && htmlMarkInfo && htmlMarkTop !== null && htmlMarkLeft !== null ? (
          <div className='yv-reader-verse-mark-float' style={{ top: htmlMarkTop, left: htmlMarkLeft }}>
            <VerseMarkButton
              verseId={htmlMarkInfo.verseId}
              yvPassageId={htmlMarkInfo.yvPassageId}
              localVerseId={toLocalVerseId(htmlMarkInfo.yvPassageId)}
              verseText={htmlMarkInfo.text}
              isBookmarked={bookmarkedVerseIds?.has(htmlMarkInfo.verseId) ?? false}
              isHighlighted={highlightedVerseIds?.has(htmlMarkInfo.verseId) ?? false}
              highlightColor={highlightColors?.[htmlMarkInfo.verseId]}
            />
          </div>
        ) : null}
      </div>

      {contextMenu && onToggleBookmark && onToggleHighlight && (
        <MarkMenu
          isBookmarked={bookmarkedVerseIds?.has(contextMenu.verseId) ?? false}
          isHighlighted={highlightedVerseIds?.has(contextMenu.verseId) ?? false}
          highlightColor={highlightColors?.[contextMenu.verseId]}
          onToggleBookmark={() => {
            onToggleBookmark(contextMenu.verseId, contextMenu.yvPassageId)
            setContextMenu(null)
          }}
          onToggleHighlight={(color) => {
            onToggleHighlight(contextMenu.verseId, contextMenu.yvPassageId, color)
            setContextMenu(null)
          }}
          hasNote={Boolean(noteByVerseId?.[toLocalVerseId(contextMenu.verseId)])}
          onAddNote={onSaveNote ? () => openNoteEditor(toLocalVerseId(contextMenu.verseId), contextMenu.yvPassageId, contextMenu.text) : undefined}
          onAddToSermon={onAddToSermon ? () => onAddToSermon(toLocalVerseId(contextMenu.verseId)) : undefined}
          reference={referenceFor(contextMenu.yvPassageId)}
          subtitle={versionLabel}
          verseText={contextMenu.text}
          onCopy={contextMenu.text ? () => copyVerse(contextMenu.text!, referenceFor(contextMenu.yvPassageId)) : undefined}
          onShare={contextMenu.text ? () => shareVerse(contextMenu.text!, referenceFor(contextMenu.yvPassageId)) : undefined}
          onClose={() => setContextMenu(null)}
          style={{ position: 'fixed', top: contextMenu.y, left: contextMenu.x, right: 'auto' }}
        />
      )}

      {copiedToast &&
        createPortal(<div className='yv-copied-toast'>Copied to clipboard</div>, document.body)}

      {noteEdit && (
        <NoteEditor
          localVerseId={noteEdit.localVerseId}
          reference={noteEdit.reference}
          subtitle={versionLabel}
          verseText={noteEdit.verseText}
          initialBody={noteEdit.body}
          onSave={(body) => onSaveNote?.(noteEdit.localVerseId, body)}
          onDelete={() => onSaveNote?.(noteEdit.localVerseId, '')}
          onClose={() => setNoteEdit(null)}
        />
      )}
    </div>
  )
}

export default ReaderPassageStack
