import { doc, setDoc } from 'firebase/firestore'
import { auth, db } from './firebase'

// Fire-and-forget diagnostic beacon: when a signed-in user's device hits a
// failure we cannot reproduce (blocked API domains, wedged caches, partial
// catalogs), this leaves a breadcrumb at diagnostics/{uid} so support can
// inspect the real error instead of guessing. One report per kind per session.
const reported = new Set<string>()

export function reportDiagnostic(kind: string, detail: string): void {
  const uid = auth.currentUser?.uid
  if (!uid || reported.has(kind)) return
  reported.add(kind)
  void setDoc(
    doc(db, 'diagnostics', uid),
    {
      uid,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      updatedAt: new Date().toISOString(),
      errors: { [kind]: detail.slice(0, 400) },
    },
    { merge: true },
  ).catch(() => {})
}
