export type ReadingFontSource = 'built-in' | 'google'

export type ReadingFontOption = {
  id: string
  label: string
  source: ReadingFontSource
  stack: string
  googleCss?: string
}

export const READING_FONT_KEY = 'bible-study-reading-font'
export const DEFAULT_READING_FONT = 'classic-serif'

export const READING_FONT_OPTIONS: ReadingFontOption[] = [
  {
    id: 'classic-serif',
    label: 'Classic serif',
    source: 'built-in',
    stack: "Georgia, 'Palatino Linotype', 'Book Antiqua', 'Times New Roman', serif",
  },
  {
    id: 'book-serif',
    label: 'Book serif',
    source: 'built-in',
    stack: "'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif",
  },
  {
    id: 'clean-sans',
    label: 'Clean sans',
    source: 'built-in',
    stack: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  {
    id: 'high-legibility',
    label: 'High legibility',
    source: 'built-in',
    stack: "Verdana, Geneva, Tahoma, sans-serif",
  },
  {
    id: 'literata',
    label: 'Literata',
    source: 'google',
    stack: "'Literata', Georgia, 'Times New Roman', serif",
    googleCss: 'https://fonts.googleapis.com/css2?family=Literata:wght@400;600;700&display=swap',
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    source: 'google',
    stack: "'Merriweather', Georgia, 'Times New Roman', serif",
    googleCss: 'https://fonts.googleapis.com/css2?family=Merriweather:ital,wght@0,400;0,700;1,400&display=swap',
  },
  {
    id: 'lexend',
    label: 'Lexend',
    source: 'google',
    stack: "'Lexend', Verdana, system-ui, sans-serif",
    googleCss: 'https://fonts.googleapis.com/css2?family=Lexend:wght@400;500;600;700&display=swap',
  },
  {
    id: 'atkinson',
    label: 'Atkinson Hyperlegible',
    source: 'google',
    stack: "'Atkinson Hyperlegible', Verdana, system-ui, sans-serif",
    googleCss: 'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap',
  },
]

export function normalizeReadingFontId(value: string | null | undefined): string {
  return READING_FONT_OPTIONS.some((option) => option.id === value) ? value! : DEFAULT_READING_FONT
}

export function getReadingFontOption(value: string | null | undefined): ReadingFontOption {
  const id = normalizeReadingFontId(value)
  return READING_FONT_OPTIONS.find((option) => option.id === id) ?? READING_FONT_OPTIONS[0]
}

function ensureGoogleFont(option: ReadingFontOption): void {
  if (!option.googleCss || document.getElementById(`reading-font-${option.id}`)) return
  const link = document.createElement('link')
  link.id = `reading-font-${option.id}`
  link.rel = 'stylesheet'
  link.href = option.googleCss
  document.head.appendChild(link)
}

export function applyReadingFont(value: string | null | undefined): ReadingFontOption {
  const option = getReadingFontOption(value)
  document.documentElement.style.setProperty('--font-reading', option.stack)
  document.documentElement.dataset.readingFont = option.id
  ensureGoogleFont(option)
  return option
}
