import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Trash2, X } from 'lucide-react'

type NoteEditorProps = {
  localVerseId: string
  reference: string
  subtitle?: string
  verseText?: string
  initialBody?: string
  onSave: (body: string) => void
  onDelete?: () => void
  onClose: () => void
}

const vibrate = () => {
  try {
    navigator.vibrate?.(6)
  } catch {
    /* haptics unsupported */
  }
}

// Full-featured note sheet: verse context, auto-growing editor, character
// count, draft autosave (dismissing mid-edit restores the text next open),
// delete for existing notes, Esc / backdrop to dismiss, Ctrl+Enter to save.
export function NoteEditor({
  localVerseId,
  reference,
  subtitle,
  verseText,
  initialBody = '',
  onSave,
  onDelete,
  onClose,
}: NoteEditorProps) {
  const draftKey = `yv-note-draft:${localVerseId}`
  // Fine pointers (portal/Windows) get a large centered popup; touch keeps
  // the thumb-reachable bottom sheet.
  const [isModal] = useState(
    () => typeof window !== 'undefined' && !window.matchMedia('(pointer: coarse)').matches,
  )
  const [text, setText] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) ?? initialBody
    } catch {
      return initialBody
    }
  })
  // Rich-text composer — the same toolbar + contentEditable as the Forge
  // notes/thoughts windows, so formatting survives save/reopen as HTML.
  const edRef = useRef<HTMLDivElement>(null)
  const initedRef = useRef(false)
  useLayoutEffect(() => {
    const ed = edRef.current
    if (!ed || initedRef.current) return
    initedRef.current = true
    // Legacy notes are plain text — escape it so `<` can't become markup.
    ed.innerHTML = text && !/</.test(text) ? text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>') : text
    ed.focus()
    const sel = window.getSelection()
    sel?.selectAllChildren(ed)
    sel?.collapseToEnd()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const fmt = (cmd: string, value?: string) => {
    edRef.current?.focus()
    document.execCommand(cmd, false, value)
    edRef.current?.focus()
  }

  // Persist unsaved text as a draft; identical-to-saved text is not a draft.
  useEffect(() => {
    try {
      if (text !== initialBody) sessionStorage.setItem(draftKey, text)
      else sessionStorage.removeItem(draftKey)
    } catch {
      /* storage unavailable */
    }
  }, [text, initialBody, draftKey])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const hasDraft = text !== initialBody
  const hasExisting = Boolean(initialBody)
  const canSave = Boolean(text.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()) || hasExisting
  const isDraftRestored = (() => {
    try {
      return hasDraft && sessionStorage.getItem(draftKey) === text
    } catch {
      return false
    }
  })()

  const clearDraft = () => {
    try {
      sessionStorage.removeItem(draftKey)
    } catch {
      /* storage unavailable */
    }
  }

  const save = () => {
    if (!canSave) return
    vibrate()
    clearDraft()
    onSave(text)
    onClose()
  }

  const remove = () => {
    vibrate()
    clearDraft()
    onDelete?.()
    onClose()
  }

  return createPortal(
    <div className={`yv-note-editor-backdrop ${isModal ? 'yv-note-editor-backdrop--center' : ''}`} onClick={onClose}>
      <div
        className={`yv-note-editor ${isModal ? 'yv-note-editor--modal' : ''}`}
        role='dialog'
        aria-modal='true'
        aria-label={`Note on ${reference}`}
        onClick={(e) => e.stopPropagation()}
      >
        {!isModal && <div className='yv-mark-sheet-handle' />}
        <header className='yv-mark-sheet-header'>
          <div className='yv-mark-sheet-heading'>
            <strong>{reference}</strong>
            {subtitle && <span className='yv-mark-sheet-version'>{subtitle}</span>}
            {isDraftRestored && <span className='yv-note-draft-pill'>draft</span>}
          </div>
          <button type='button' className='yv-mark-sheet-close' aria-label='Close' onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        {verseText && <p className='yv-note-verse-preview'>{verseText}</p>}

        <div className='yv-note-editor-field'>
          <div
            ref={edRef}
            className='forge-log-input yv-note-rich'
            contentEditable
            role='textbox'
            aria-multiline='true'
            data-placeholder='Write your thoughts on this verse...'
            onInput={(e) => setText(e.currentTarget.innerHTML)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                save()
              }
            }}
          />
          <span className='yv-note-editor-count'>{text.replace(/<[^>]*>/g, '').length}</span>
          <div className='forge-log-toolbar' role='toolbar' aria-label='Text formatting'>
            <button type='button' title='Bold' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('bold')}><b>B</b></button>
            <button type='button' title='Italic' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('italic')}><i>I</i></button>
            <button type='button' title='Underline' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('underline')}><u>U</u></button>
            <button type='button' title='Strikethrough' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('strikeThrough')}><s>S</s></button>
            <button type='button' title='Subscript' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('subscript')}>x₂</button>
            <button type='button' title='Superscript' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('superscript')}>x²</button>
            <span className='forge-log-sep' />
            <select
              className='forge-log-font'
              title='Font'
              aria-label='Font'
              defaultValue=''
              onChange={(e) => {
                if (e.target.value) fmt('fontName', e.target.value)
                e.target.value = ''
              }}
            >
              <option value='' disabled>Font</option>
              <option value='inherit'>Default</option>
              <option value="Georgia, 'Times New Roman', serif">Serif</option>
              <option value="'Segoe UI', system-ui, sans-serif">Sans</option>
              <option value="'Courier New', monospace">Mono</option>
            </select>
            <button type='button' title='Heading' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('formatBlock', 'h3')}>H</button>
            <button type='button' title='Quote' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('formatBlock', 'blockquote')}>❝</button>
            <button type='button' title='Bullet list' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('insertUnorderedList')}>•</button>
            <button type='button' title='Numbered list' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('insertOrderedList')}>1.</button>
            <button type='button' title='Divider line' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('insertHorizontalRule')}>―</button>
            <span className='forge-log-sep' />
            <button type='button' title='Align left' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('justifyLeft')}>⇤</button>
            <button type='button' title='Align center' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('justifyCenter')}>↔</button>
            <button type='button' title='Align right' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('justifyRight')}>⇥</button>
            <button type='button' title='Indent' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('indent')}>→|</button>
            <button type='button' title='Outdent' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('outdent')}>←|</button>
            <span className='forge-log-sep' />
            <button type='button' title='Bigger text' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('fontSize', '5')}>A▲</button>
            <button type='button' title='Smaller text' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('fontSize', '2')}>A▼</button>
            <button type='button' title='Amber text' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#e8a23d')}><span style={{ color: '#e8a23d' }}>A</span></button>
            <button type='button' title='Ember-red text' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#ff7a7a')}><span style={{ color: '#ff7a7a' }}>A</span></button>
            <button type='button' title='Sky-blue text' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#8cb8ff')}><span style={{ color: '#8cb8ff' }}>A</span></button>
            <button type='button' title='Sage text' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#9dc98a')}><span style={{ color: '#9dc98a' }}>A</span></button>
            <button type='button' title='Highlight' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('hiliteColor', '#5a4a1f')}><span style={{ background: '#5a4a1f', padding: '0 0.2rem', borderRadius: '0.2rem' }}>A</span></button>
            <button type='button' title='Clear formatting' onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('removeFormat')}>⌫</button>
          </div>
        </div>

        <div className='yv-note-editor-actions'>
          {hasExisting && onDelete && (
            <button type='button' className='yv-note-editor-delete' onClick={remove}>
              <Trash2 size={15} /> Delete
            </button>
          )}
          <span className='yv-note-editor-spacer' />
          <button type='button' className='yv-note-editor-cancel' onClick={onClose}>
            Cancel
          </button>
          <button type='button' className='yv-note-editor-save' disabled={!canSave} onClick={save}>
            <Check size={15} /> {hasExisting ? 'Save' : 'Add note'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
