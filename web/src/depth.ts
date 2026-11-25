import { getUserPreference, setUserPreference } from './userProfile'

export type DepthLevel = 1 | 2 | 3 | 4

export const DEPTH_LEVEL_KEY = 'depthLevel'

export const DEPTH_LEVELS: { level: DepthLevel; label: string; blurb: string }[] = [
  { level: 1, label: 'Everyday', blurb: 'Plain-English summaries and takeaways — no jargon' },
  { level: 2, label: 'Curious', blurb: 'Historical context, places, people, and background' },
  { level: 3, label: 'Pastor / Teacher', blurb: 'Viewpoints, outlines, and preaching angles' },
  { level: 4, label: 'Scholar', blurb: 'Greek/Hebrew morphology and lexical detail' },
]

export function parseDepthLevel(raw: string | number | null | undefined): DepthLevel {
  const n = Number(raw)
  return n >= 1 && n <= 4 ? (n as DepthLevel) : 2
}

export function getDepthLevel(userId: string | null | undefined): DepthLevel {
  return parseDepthLevel(getUserPreference(userId, DEPTH_LEVEL_KEY))
}

export function saveDepthLevel(userId: string | null | undefined, level: DepthLevel): void {
  setUserPreference(userId, DEPTH_LEVEL_KEY, String(level))
}
