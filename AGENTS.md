# Project rules

After completing updates, unless explicitly told not to, deploy the web build and install the mobile build on a phone.

When a request involves Flutter, always ask whether it is for phone, web, windows, or another platform before proceeding.

## Bible version licensing notes

- YouVersion Platform API gates content per license. As of 2026-11-16 the account owner reports all licenses accepted (PD/CC ~360, Wycliffe ~1037, Biblica ~69, Lockman ~5, SIL ~8, plus small ones — ~1,475 bibles, matching the `language_ranges[]=*` total_size of 1,484). Verified live: TPT (1849) and PEV (2530) now return passage content and were moved into `WORKING_VERSION_IDS`; TCENT (3427) remains in `EXCLUDED_VERSION_IDS` — it's in the catalog but `/passages/GEN.1` still 404s (no published content).
- The licensed English catalog (`language_ranges[]=en`) is exactly 20 bibles — that's the complete YouVersion English offering for this key. Bigger names unavailable there (NIV 2011, CSB, NKJV, etc.) are licensed through API.Bible instead and layered on as synthetic negative ids (-3…-23) in `web/src/apiBibleVersions.ts`, alongside local KJV (-1) and NLT (-2); ESV still requires a direct Crossway license.
- API.Bible fills the gap the YouVersion catalog can't: the key entitles NIV 2011 (78a9f6124f344018-01), CSB (a556c5305ee15c3f-01), NKJV (63097d2a0a2f7db3-01), plus BSB/WEBU/LSV/ASV/DRA/GNV/RV/FBV/TOJB/TCENT/F35/JPS and Spanish RVR09/PDP/BES — all served as synthetic negative-id entries (-3 through -23) in `apiBibleVersions.ts`, fetched via the `apiBible` source kind in `bibleSources.ts`. JPS is OT-only, TCENT/F35 NT-only (canon filter). ESV remains unavailable everywhere — needs a separate Crossway license.
- `/bibles` requires the `language_ranges[]` bracket param (a bare `language_ranges` value returns 422 "Request validation failed") and paginates via `next_page_token` with `page_size` capped at 99.
- The app loads the WILDCARD catalog (`language_ranges[]=*`, ~1,484 bibles), not the 20-entry English one — and it contains cross-language abbreviation collisions: **Thai "KJV" (175)** and **Luo "NLT" (2652, "New Luo Translation")**. Any abbreviation-based dedupe MUST be language-scoped (`lang:canonAbbr`) or those foreign entries evict the synthetic English KJV (-1)/NLT (-2) — this was the root cause of KJV/NLT missing from the Wayfinder sky and reader picker (2026-11-25).
- API.Bible entitlements for AMP, TPT, NASB, and EASY are no longer the current bottleneck for the English probe; AMP, NASB 1995/2020, and EASY are already working.

## Sync / sharing architecture (as of 2026-11-27)

- **All cloud writes go through `src/syncOutbox.ts`** — a localStorage-persisted FIFO queue with retry. Never call `setDoc`/`deleteDoc` directly for user data; `cloudStorage.ts` is read-only now. Op kinds: `set`/`delete`/`clear` (Firestore) + `deleteStorage`. Ops dedupe by doc path (last write wins) and drop after 12 failed attempts.
- **Sharing model:** `publicMemories` docs carry `audience: string[]` = owner uid + friend uids. Rules grant reads by `uid in audience` or `shareLevel == 'public'`; the friends feed is `where('audience','array-contains', uid)` — provable to the rules engine, no exists() calls. `reshareMemories()` in storage.ts republishes the audience on every memory save, friends-list change, and syncUserData (backfills old docs).
- **`shareLevel: 'friends'` is real now** — friends-level docs live in `publicMemories` with audience = friends only. `'private'` docs are deleted from `publicMemories` (account backup still lands under `users/{uid}/memories`).
- **Firebase Storage is live** (provisioned + `storage.rules` deployed 2026-11-27). Photo pipeline: `photoStorage.ts` compresses to ≤1600px WebP + 400px thumb under `memories/{uid}/{memoryId}/`. Deploy target is `--only storage` (not `storage:rules`).
- Storage rules can't read Firestore → memory photos are gated on sign-in only, keyed under `memories/{uid}/{memoryId}/` paths; the Firestore doc's audience is the real access list.
- `ship_portal_to_production.ps1` deploys hosting only — rules deploy separately: `npx firebase deploy --only firestore:rules,storage:rules`.

## Paused work — ranked feature list (stashed 2026-11-25)

After repeated regressions on the Study dock, all session work was reverted to
commit 8747894 (the pre-session checkpoint). The work is preserved in a git
stash — `git stash list` / `git stash pop` to recover. New code lives in
untracked files inside the stash (lemmas.ts, arcs.ts, ArcingTab.tsx,
noteLinks.ts, NoteBody.tsx, studyExport.ts, sermonExport.ts, viewpoints.ts,
build-lemmas.cjs, build-morph.cjs, plus generated data: lemmas.json,
verse-words.json, verse-morph.json, morph.json, viewpoints.json).

### What was being built (ranked list, all items reached "shipped")

1. Scroll-synced split panes — already existed
2. Note `[[links]]` + backlinks (NoteBody, noteLinks.ts, person/place/verse chips)
3. Markdown export (study session + Forge sermon HTML/MD)
4. Echoes & Allusions classification on cross-refs (quote/allusion/echo pills + legend)
5. Lemma ingestion → Original Words dock section, semantic range, book-usage bars,
   plus TOTHT/TAGNT morphology ingestion
6. Curated Theological Viewpoint Matrix (12 debated passages, traditions card)
7. Arcing canvas — clause-break + logical-connector workspace (arcs.ts, ArcingTab.tsx)

### UX changes shipped alongside

- Dock reworked into sub-tabs: Study · Words · Related · Notes
- Lexicon promoted to top-level tab (lemma search + verse lists)
- Pitch-black map style for the black theme (Antique layer)
- Wayfinder→map camera fixes (era fitBounds guard, resize after sidebar, dual-animation)
- Saved-verse resolution: `loading` dep on findVerse memos, selectedVerseOverride passthrough

### Resolution — confirmed 2026-11-25

Work was restored via `git stash pop` after the root cause was proven to be
**wedged client-side data on the user's machine**, not the code — the app failed
to load on two entirely different codebases (Nov-22 checkpoint AND Sep-11
commit) but loaded fine once their stored data was bypassed/cleared.

- User-reported failure chain: saved marks showed no study info → searches too →
  infinite "Loading Bible data". Fixes deployed along the way: `loading` dep on
  findVerse memos, selectedVerseOverride passthrough, IndexedDB hardening
  (openDB 2s timeout, onblocked→unversioned fallback, getCachedData network
  fallthrough, deleteCachedData, fetch 30s timeout, DB_VERSION 3,
  DATA_CACHE_VERSION bump), corpus shape validation in loadBible, mobile ≤720px
  detail sheet, morph-code padding normalization, translation-dropdown unfilter.
- Recovery path if storage wedges again: DevTools → Application → IndexedDB →
  delete `rooted-bible-study` (localStorage holds authoritative marks/notes).
- Deploy note: `ship_portal_to_production.ps1` exists only post-checkpoint;
  on pre-8747894 commits deploy with `firebase deploy --only hosting` from web/.

## People tab — genealogy pipeline (added 2026-12-08)

- `web/scripts/build-genealogy.cjs` converts `web/scripts/data/theographic-people.json` (Theographic Bible Metadata, Robert Rouse / viz.bible, CC BY-SA 4.0 — attribution required and shown in the tab) into `web/public/data/genealogy.json`. Re-run it after updating the source data.
- Generation assignment is not raw ancestry depth: only people who trace to Adam through recorded parent links keep depth generations; everyone else is anchored structurally (parent/child/partner propagation) or era-anchored by `birthYear`/`deathYear`/`minYear` against median birth years per generation. People in fully undated family islands get `gen: -1` and are searchable but not drawn.
- Known data noise: `minYear` is an activity range, not birth — some disconnected people land a few generations off (e.g. Joab). Matthew's vs Luke's genealogies genuinely diverge (Joseph gen 67 vs Mary gen 77).
- `web/src/genealogy.ts` owns the layered-row layout (barycenter crossing reduction); `web/src/PeopleTab.tsx` is the canvas renderer. The app title is "Rooted" — the repo is TheGift.
- The Android app (Capacitor) loads content live from `https://rootedinchrist.faith/` — web deploys update the phone app's content without a reinstall; the APK shell still needs `gradlew assembleDebug` + `adb install` for shell changes.

## Google Maps key repair (2026-12-13)

- `VITE_GOOGLE_MAPS_API_KEY` lives only in the ignored `web/.env`; do not commit its value. The previous copied key was invalid/deleted and caused the embedded Google Maps `Oops! Something went wrong` surface (`InvalidKeyMapError`).
- The current browser key is project-owned in `rootedinchrist-faith-2026`, restricted to `maps-backend.googleapis.com` and the production Firebase/custom domains plus localhost/127.0.0.1 for development. `maps-backend.googleapis.com` must remain enabled for the JavaScript map to render.
- The auto-created Firebase browser key cannot substitute for the Maps key because it is restricted to Firebase services.

## AI Study Companion (added 2026-12-13)

- Passage-aware AI lives in `web/src/AiStudyCompanion.tsx` and calls the authenticated server endpoint `/api/ai/study`; the Firebase Function implementation is `web/functions/src/aiStudy.ts`.
- The endpoint uses the Gemini Developer API (`gemini-3.5-flash-lite`) with `GEMINI_API_KEY` stored in Google Secret Manager. Never expose or commit that key. Firebase Functions grants the compute service account secret access during deployment.
- Vertex AI publisher models currently return 404 for this project despite correct billing, IAM, region, API enablement, and catalog visibility; this appears to be project-level publisher-model provisioning. Do not switch back to Vertex without a successful live `generateContent` probe.
- Responses are structured JSON with clickable citations, grounded only in selected passage/context data. Private notes are intentionally not sent.
- Non-custom preset responses are cached in Firestore `aiStudyCache`; per-user hourly throttling uses `aiUsage`. Admin SDK bypasses Firestore rules for both collections.
