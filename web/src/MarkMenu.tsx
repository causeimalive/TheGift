import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, Copy, Flame, PenLine, Share2, X, type LucideIcon } from 'lucide-react'
import { useI18n } from './i18n'

export const SWATCHES = [
  '#F5E98A', // yellow
  '#F9C784', // orange
  '#F5A8A8', // red
  '#F5C7F5', // pink
  '#D5B8F5', // purple
  '#C7D7F5', // blue
  '#A8E5E0', // teal
  '#C7F5C8', // green
  '#DDF5A8', // lime
  '#F5E0C7', // tan
]

type MarkAction = {
  key: string
  icon: LucideIcon
  label: string
  onTap: () => void
}

type MarkMenuProps = {
  isBookmarked: boolean
  isHighlighted: boolean
  highlightColor?: string
  hasNote?: boolean
  reference?: string
  subtitle?: string
  verseText?: string
  onToggleBookmark: () => void
  onToggleHighlight: (color?: string) => void
  onAddNote?: () => void
  onAddToSermon?: () => void
  onCopy?: () => void
  onShare?: () => void
  onClose: () => void
  className?: string
  style?: CSSProperties
}

function cleanVersePreview(text: string): string {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line
      .replace(/[\t ]+/g, ' ')
      .replace(/ +([,.;:!?])/g, '$1')
      .replace(/([\u201c\u2018(]) +/g, '$1')
      .trim())
    .filter(Boolean)
    .join('\n')
}

const vibrate = () => {
  try {
    navigator.vibrate?.(6)
  } catch {
    /* haptics unsupported */
  }
}

export function MarkMenu({
  isBookmarked,
  isHighlighted,
  highlightColor,
  hasNote,
  reference,
  subtitle,
  verseText,
  onToggleBookmark,
  onToggleHighlight,
  onAddNote,
  onAddToSermon,
  onCopy,
  onShare,
  onClose,
  className = 'yv-reader-verse-mark-menu',
  style,
}: MarkMenuProps) {
  const { t } = useI18n()
  const menuRef = useRef<HTMLDivElement>(null)
  const saved = isBookmarked || isHighlighted
  // Touch devices get the bottom-sheet presentation; fine pointers get the
  // compact clamped popover. Same content either way.
  const [isSheet] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  )
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 })

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el || isSheet) return
    const rect = el.getBoundingClientRect()
    const x = Math.min(0, window.innerWidth - 8 - rect.right)
    const y = Math.min(0, window.innerHeight - 8 - rect.bottom)
    const ox = Math.max(0, 8 - rect.left)
    const oy = Math.max(0, 8 - rect.top)
    const dx = ox || x
    const dy = oy || y
    if (dx || dy) setOffset({ x: dx, y: dy })
  }, [isSheet])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    const handler = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    document.addEventListener('pointerdown', handler)
    return () => document.removeEventListener('pointerdown', handler)
  }, [onClose])

  // Extensible action list — add entries here for future verse actions.
  const actions: MarkAction[] = [
    {
      key: 'save',
      icon: Bookmark,
      label: saved ? t('removeBookmark') : t('bookmark'),
      onTap: onToggleBookmark,
    },
    ...(onAddNote
      ? [{ key: 'note', icon: PenLine, label: hasNote ? 'Edit note' : 'Add note', onTap: onAddNote }]
      : []),
    ...(onAddToSermon
      ? [{ key: 'sermon', icon: Flame, label: 'Add to sermon', onTap: onAddToSermon }]
      : []),
    ...(onCopy ? [{ key: 'copy', icon: Copy, label: 'Copy', onTap: onCopy }] : []),
    ...(onShare ? [{ key: 'share', icon: Share2, label: 'Share', onTap: onShare }] : []),
  ]

  const swatches = (
    <div className='yv-mark-swatches'>
      {SWATCHES.map((color) => (
        <button
          key={color}
          type='button'
          className={`yv-mark-swatch ${highlightColor === color ? 'active' : ''}`}
          style={{ backgroundColor: color }}
          aria-label={`Highlight ${color}`}
          onClick={(e) => {
            e.stopPropagation()
            vibrate()
            onToggleHighlight(color)
            onClose()
          }}
        />
      ))}
    </div>
  )

  const actionRows = (
    <div className='yv-mark-actions'>
      {actions.map((action) => (
        <button
          key={action.key}
          type='button'
          className='yv-mark-action'
          onClick={(e) => {
            e.stopPropagation()
            vibrate()
            action.onTap()
            onClose()
          }}
        >
          <action.icon size={18} />
          <span>{action.label}</span>
        </button>
      ))}
    </div>
  )

  if (isSheet) {
    return createPortal(
      <div className='yv-mark-sheet-backdrop' onPointerDown={onClose}>
        <div
          ref={menuRef}
          className='yv-mark-sheet'
          role='dialog'
          aria-label={reference ?? t('mark')}
          onClick={(e) => e.stopPropagation()}
        >
          <span className='yv-mark-sheet-handle' aria-hidden='true' />
          <div className='yv-mark-sheet-header'>
            <div className='yv-mark-sheet-heading'>
              {reference && <strong>{reference}</strong>}
              {subtitle && <span className='yv-mark-sheet-version'>{subtitle}</span>}
            </div>
            <button type='button' className='yv-mark-sheet-close' onClick={onClose} aria-label={t('close')}>
              <X size={18} />
            </button>
          </div>
          {verseText && <blockquote className='yv-mark-sheet-preview yv-mark-scripture-preview'>{cleanVersePreview(verseText)}</blockquote>}
          {swatches}
          {actionRows}
        </div>
      </div>,
      document.body,
    )
  }

  return createPortal(
    <div
      ref={menuRef}
      className={`${className} yv-reader-verse-mark-menu--fixed`}
      role='dialog'
      aria-label={reference ?? t('mark')}
      style={{ ...style, transform: `translate(${offset.x}px, ${offset.y}px)` }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {(reference || subtitle) && (
        <div className='yv-reader-verse-mark-header'>
          {reference && <strong>{reference}</strong>}
          {subtitle && <span>{subtitle}</span>}
        </div>
      )}
      {verseText && <blockquote className='yv-mark-verse-preview yv-mark-scripture-preview'>{cleanVersePreview(verseText)}</blockquote>}
      {swatches}
      {actionRows}
    </div>,
    document.body,
  )
}
