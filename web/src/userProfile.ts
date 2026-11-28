import { auth } from './firebase'
import { pushUserDoc } from './syncOutbox'

const ANONYMOUS_USER_ID = 'anonymous'

// 'auto' follows the app's UI language; 'all' shows every language; any
// other value is a real YouVersion language_tag (e.g. "en", "es", "fr",
// "swh") derived from the live version catalog.
export type VersionBrowseLanguagePreference = string
export const VERSION_BROWSE_LANGUAGE_KEY = 'bible-study-yv-version-browse-language'
export const VERSION_BROWSE_LANGUAGE_CHANGED_EVENT = 'bible-study-yv-version-browse-language-changed'
export const VERSION_PINNED_KEY = 'bible-study-yv-version-pinned-ids'
export const VERSION_PINNED_CHANGED_EVENT = 'bible-study-yv-version-pinned-ids-changed'
export const VERSION_READ_KEY = 'bible-study-yv-version-read-ids'
export const VERSION_READ_CHANGED_EVENT = 'bible-study-yv-version-read-ids-changed'

// Wayfinder trail-pulse appearance — set in Settings → Look & feel, read
// live by the 3D scene. Values match CometMode in NetworkThreeScene.
export const TRAIL_PULSE_KEY = 'wayfinder-trail-pulse'
export const TRAIL_PULSE_CHANGED_EVENT = 'wayfinder-trail-pulse-changed'

// Wayfinder trail animation speed — 'calm' | 'steady' | 'swift', mapped
// to tempo multipliers in NetworkThreeScene.
export const TRAIL_SPEED_KEY = 'wayfinder-trail-speed'
export const TRAIL_SPEED_CHANGED_EVENT = 'wayfinder-trail-speed-changed'

// Wayfinder ambient events — the rare atmospheric moments (comets,
// kindled stars, tides, whispers). 'off' | 'subtle' | 'full'.
export const AMBIENCE_KEY = 'wayfinder-ambience'
export const AMBIENCE_CHANGED_EVENT = 'wayfinder-ambience-changed'
// Settings peek fires one sample event so the picked mode is visible on
// the live scene — real events are minutes apart, too rare to preview.
export const AMBIENCE_PREVIEW_EVENT = 'wayfinder-ambience-preview'

function userStorageKey(userId: string | null | undefined, key: string): string {
  return `bible-study-yv-user-${userId ?? ANONYMOUS_USER_ID}-${key}`
}

export function getUserPreference(
  userId: string | null | undefined,
  key: string,
  fallback: string | null = null,
): string | null {
  return window.localStorage.getItem(userStorageKey(userId, key)) ?? fallback
}

export function setUserPreference(userId: string | null | undefined, key: string, value: string): void {
  window.localStorage.setItem(userStorageKey(userId, key), value)
}

export function removeUserPreference(userId: string | null | undefined, key: string): void {
  window.localStorage.removeItem(userStorageKey(userId, key))
}

function isVersionBrowseLanguagePreference(value: string | null): value is VersionBrowseLanguagePreference {
  return typeof value === 'string' && value.trim().length > 0
}

function parseVersionIdList(value: string | null): number[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return Array.from(new Set(parsed.map((item) => Number(item)).filter((item) => Number.isFinite(item))))
  } catch {
    return []
  }
}

export function getPinnedVersionIds(userId: string | null | undefined): number[] {
  return parseVersionIdList(getUserPreference(userId, VERSION_PINNED_KEY))
}

export function setPinnedVersionIds(userId: string | null | undefined, value: number[]): void {
  const ids = Array.from(new Set(value.map((item) => Number(item)).filter((item) => Number.isFinite(item))))
  setUserPreference(userId, VERSION_PINNED_KEY, JSON.stringify(ids))
  // Cloud backup writes under the Firebase-auth uid (rules key on it) — the
  // bare YouVersion id callers pass here is denied by rules. No session →
  // no-op; the next sign-in merge carries the local list up.
  const uid = auth.currentUser?.uid
  if (uid) {
    pushUserDoc(uid, 'profile', { id: 'settings', pinnedVersionIds: ids })
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VERSION_PINNED_CHANGED_EVENT, { detail: ids }))
  }
}

// Translations the user has actually read in — the Wayfinder version cross
// tints these warm so the field quietly records their reading life.
export function getReadVersionIds(userId: string | null | undefined): number[] {
  return parseVersionIdList(getUserPreference(userId, VERSION_READ_KEY))
}

export function markVersionRead(userId: string | null | undefined, versionId: number): void {
  if (!Number.isFinite(versionId)) return
  const ids = getReadVersionIds(userId)
  if (ids.includes(versionId)) return
  const next = [...ids.slice(-49), versionId]
  setUserPreference(userId, VERSION_READ_KEY, JSON.stringify(next))
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VERSION_READ_CHANGED_EVENT, { detail: next }))
  }
}

export function getVersionBrowseLanguagePreference(userId: string | null | undefined): VersionBrowseLanguagePreference {
  const saved = getUserPreference(userId, VERSION_BROWSE_LANGUAGE_KEY)
  return isVersionBrowseLanguagePreference(saved) ? saved : 'auto'
}

export function setVersionBrowseLanguagePreference(
  userId: string | null | undefined,
  value: VersionBrowseLanguagePreference,
): void {
  setUserPreference(userId, VERSION_BROWSE_LANGUAGE_KEY, value)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VERSION_BROWSE_LANGUAGE_CHANGED_EVENT, { detail: value }))
  }
}

export function resolveVersionBrowseLanguagePreference(
  preference: VersionBrowseLanguagePreference,
  appLanguage: string,
): string | null {
  if (preference === 'all') return null
  if (preference === 'auto') return appLanguage.toLowerCase().trim()
  return preference.toLowerCase().trim()
}
