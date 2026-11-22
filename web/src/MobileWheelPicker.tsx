import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState, startTransition } from 'react'
import { Search, X } from 'lucide-react'

export type WheelOption<T> = {
  value: T
  label: string
  subtitle?: string
}

type PickerListProps<T> = {
  options: WheelOption<T>[]
  activeValue: T
  onSelect: (value: T) => void
  onClose: () => void
  closeOnSelect?: boolean
}

type MobileWheelPickerProps<T> = {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  options: WheelOption<T>[]
  activeValue: T
  onSelect: (value: T) => void
  closeOnSelect?: boolean
  searchPlaceholder?: string
  secondaryTitle?: string
  secondarySubtitle?: string
  secondaryOptions?: WheelOption<T>[]
  secondaryActiveValue?: T
  onSelectSecondary?: (value: T) => void
  secondaryCloseOnSelect?: boolean
}

function triggerHaptic() {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate?.(18)
  }
}

function PickerList<T extends string | number>({
  options,
  activeValue,
  onSelect,
  onClose,
  closeOnSelect = true,
}: PickerListProps<T>) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<number | null>(null)
  // Item nearest the scroll-center — live "about to pick" highlight while
  // scrolling. Selection only commits on a direct tap.
  const [centeredValue, setCenteredValue] = useState<T | null>(null)
  // Pure-number option sets (chapters, verses) get a compact grid — the
  // pattern Bible apps use — while books/versions get a labelled list.
  const isGrid = options.length > 0 && options.every((option) => /^\d+$/.test(option.label))

  useEffect(() => {
    // Center the active option once on open. Instant scroll, no animation —
    // there is no snap or settle machinery left to fight user input.
    const container = scrollRef.current
    const active = container?.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' })
  }, [])

  useEffect(() => {
    const container = scrollRef.current
    if (!container) return

    const getNearestValue = (): T | null => {
      const items = Array.from(container.querySelectorAll<HTMLElement>('[data-option-index]'))
      if (!items.length) return null
      const rect = container.getBoundingClientRect()
      const centerY = rect.top + rect.height / 2
      let bestIndex = -1
      let bestDistance = Number.POSITIVE_INFINITY
      items.forEach((item) => {
        const itemRect = item.getBoundingClientRect()
        const distance = Math.abs(itemRect.top + itemRect.height / 2 - centerY)
        if (distance < bestDistance) {
          bestDistance = distance
          bestIndex = Number(item.dataset.optionIndex)
        }
      })
      return options[bestIndex]?.value ?? null
    }

    const onScroll = () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current)
      }
      frameRef.current = window.requestAnimationFrame(() => {
        const nearest = getNearestValue()
        setCenteredValue((previous) => (previous === nearest ? previous : nearest))
      })
    }

    container.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      container.removeEventListener('scroll', onScroll)
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current)
        frameRef.current = null
      }
    }
  }, [options])

  const choose = (value: T) => {
    triggerHaptic()
    if (closeOnSelect) onClose()
    startTransition(() => onSelect(value))
  }

  return (
    <div className="mobile-picker-scroll" ref={scrollRef} role="listbox">
      {options.length === 0 ? (
        <div className="mobile-picker-empty">No matches</div>
      ) : null}
      <div className={isGrid ? 'mobile-picker-grid' : 'mobile-picker-list'}>
        {options.map((option, index) => {
          const isActive = option.value === (centeredValue ?? activeValue)
          return (
            <button
              key={String(option.value)}
              type="button"
              role="option"
              aria-selected={isActive}
              data-active={isActive}
              data-option-index={index}
              className={`${isGrid ? 'mobile-picker-cell' : 'mobile-picker-row'} ${isActive ? 'active' : ''}`}
              onClick={() => choose(option.value)}
            >
              <span className="mobile-picker-label">{option.label}</span>
              {!isGrid && option.subtitle ? <span className="mobile-picker-subtitle">{option.subtitle}</span> : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function MobileWheelPicker<T extends string | number>({
  open,
  onClose,
  title,
  subtitle,
  options,
  activeValue,
  onSelect,
  closeOnSelect = true,
  searchPlaceholder,
  secondaryTitle,
  secondarySubtitle,
  secondaryOptions,
  secondaryActiveValue,
  onSelectSecondary,
  secondaryCloseOnSelect = true,
}: MobileWheelPickerProps<T>) {
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    // Fine pointers only — popping the keyboard on touch is intrusive.
    if (typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches) {
      searchRef.current?.focus()
    }
  }, [open])

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(q) ||
        option.subtitle?.toLowerCase().includes(q) ||
        String(option.value).toLowerCase().includes(q),
    )
  }, [options, query])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  const isSplit = Boolean(secondaryOptions && onSelectSecondary && secondaryActiveValue !== undefined)

  return createPortal(
    <div className="mobile-wheel-backdrop" onClick={onClose}>
      <div
        className={`mobile-wheel-sheet ${isSplit ? 'split' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={isSplit ? `${title} / ${secondaryTitle}` : title}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="mobile-wheel-sheet-header">
          <div className={`mobile-wheel-sheet-title ${isSplit ? 'split' : ''}`}>
            {isSplit ? (
              <>
                <div className="mobile-wheel-sheet-title-col">
                  <strong>{title}</strong>
                  {subtitle ? <span>{subtitle}</span> : null}
                </div>
                <div className="mobile-wheel-sheet-title-col">
                  <strong>{secondaryTitle}</strong>
                  {secondarySubtitle ? <span>{secondarySubtitle}</span> : null}
                </div>
              </>
            ) : (
              <>
                <strong>{title}</strong>
                {subtitle ? <span>{subtitle}</span> : null}
              </>
            )}
          </div>
          <button
            type="button"
            className="mobile-wheel-sheet-close"
            onClick={onClose}
            aria-label="Close picker"
          >
            <X size={18} />
          </button>
        </div>
        {searchPlaceholder ? (
          <div className="mobile-picker-search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              enterKeyHint="search"
              placeholder={searchPlaceholder}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={searchPlaceholder}
            />
            {query ? (
              <button type="button" className="mobile-picker-search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={14} />
              </button>
            ) : null}
          </div>
        ) : null}
        <div className={`mobile-wheel-body ${isSplit ? 'split' : ''}`} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
          <PickerList
            options={filteredOptions}
            activeValue={activeValue}
            onSelect={onSelect}
            onClose={onClose}
            closeOnSelect={closeOnSelect}
          />
          {isSplit ? (
            <PickerList
              options={secondaryOptions ?? []}
              activeValue={secondaryActiveValue as T}
              onSelect={onSelectSecondary ?? (() => {})}
              onClose={onClose}
              closeOnSelect={secondaryCloseOnSelect}
            />
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default MobileWheelPicker
