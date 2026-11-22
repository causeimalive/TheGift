# Masterplan: Rooted in Christ — Wayfinder

## 1. Vision

Wayfinder is the signature surface of Rooted in Christ: a navigable 3D space where the biblical world and the user's own walk through Scripture coexist.

1. **The biblical layer** — verses, cross-references, themes, people, places, and events rendered as a connected graph. Follow Paul, David, Ruth chronologically through their journeys.
2. **The personal layer** — every mark, note, memory, photo, and moment the user saves becomes a waypoint on *their* path. The more they engage, the richer their trail.
3. **The journey layer** — an animated walkthrough of any path (biblical figure or personal), with a timeline scrubber, stop cards, and cinematic camera.
4. **The social layer** — moments shared with friends, friends' journeys overlaid on the same map, comments and reactions per stop.

## 2. Current State (audited)

### Built

- `NetworkThreeScene` (R3F + drei): InstancedMesh nodes, batched edges, OrbitControls, camera fly-to, LOD quality tiers, lazy-loaded chunk.
- `WayfinderTab` (~1.1k lines): memory CRUD (note/highlight/photo/prayer/bookmark types, mood, tags, share levels), filters (type/tag/mood/book/date/share), friends list, friend memories, comments, reactions, character-path playback with active-stop tracking.
- `cloudStorage.ts`: Firestore collections — `publicMemories`, comments, reactions, friends, plus bookmark/highlight/note sync.
- `Memory` model: `photoUrl`, `shareLevel: private|friends|public`, mood, tags.
- `characters.ts` biblical paths, `MapGeoData` places, `knowledgeGraph.ts` people/place/theme extraction.
- Electron/NSIS Windows packaging + Capacitor Android + PWA portal.

### Partial / Gaps

| Area | Status |
|------|--------|
| Photos | `photoUrl` field exists; **no Firebase Storage upload pipeline** — photos can't actually be attached yet. |
| Friends | Manual userId entry only. **No friend requests, discovery, profiles, or accept/decline.** |
| Social reads | `getPublicMemories()` fetches the **entire collection** — will not scale past a few hundred docs. |
| User journey playback | Biblical paths animate; the **user's own timeline walkthrough** is thin. |
| Moments | Memory types exist but no first-class "moment" (dated life event with photo + optional passage). |
| Notifications | None. Comments/reactions are invisible until manually opened. |
| Offline writes | Cloud sync is fire-and-forget `.catch(() => {})` — silent data loss on flaky connections. |
| Moderation | None — required before public content. |
| Firestore rules | Exist; must be audited to actually enforce `shareLevel`. |
| 2D/a11y fallback | 3D has LOD tiers but no non-WebGL path and no keyboard/screen-reader equivalent. |

## 3. Design Principles

1. **Local-first, cloud-eventual.** Every write hits IndexedDB instantly; sync is a queue with retry, never a blocker.
2. **One graph, many lenses.** The same scene renders biblical, personal, and friend layers — toggled, not separate screens.
3. **Camera tells the story.** Zoom reveals detail; the journey mode steers the camera through stops instead of dumping a list.
4. **Performance budget: 30fps floor** on SM-F966U unfolded, 60 on desktop. LOD degrades gracefully, never janks.
5. **Privacy is a feature.** Default `private`; sharing is explicit per-item; friends see only what was granted.

## 4. Phase Plan

### Phase A — Personal Journey Core *(foundation, do first)*
- A1. `JourneyTimeline` component: horizontal scrubber (year/season clusters) under the 3D scene; drag = camera travels.
- A2. Unified `Waypoint` projection — marks, notes, memories all become `userWaypoint` nodes (dedupe by verse+date), so *all* user data grows the trail, not just memories.
- A3. `JourneyPlayer`: play/pause/step through the user's own path — camera flies stop→stop, stop card opens (verse preview, note excerpt, photo thumb, mood chip).
- A4. Stop detail card + edit/delete; "open in reader" deep link.
- A5. **YV (spiked ✅):** `bible_activity` is not available to third-party apps — drop it. Instead: `getVOTD` daily suggested stop with official verse art (`image_id` → CDN URL), and seed new-user trails from synced YV highlights + our own marks/notes.
- **Exit:** a user with 30 marks sees a growing trail and can replay it end-to-end.

### Phase B — Moments & Photos *(content depth)*
- B1. Firebase Storage pipeline: `photoUrl` → real upload (compress client-side, ≤1MB target, thumb variant), lifecycle rules tied to doc.
- B2. `Moment` subtype: title + date + photo(s) + optional linked passage + caption. Renders as a distinct node kind (`moment`) with its own color/icon.
- B3. Memory/moment editor upgrade: photo picker, mood picker chips, tag autocomplete.
- **Exit:** a moment with a photo appears on the trail and on the timeline.

### Phase C — Friends Done Right *(social foundation)*
- C1. Friend requests: invite by handle/email → accept/decline → `friends` doc pair. Replace manual userId entry.
- C2. Scoped queries: `publicMemories where ownerUserId in friendIds` + pagination (fixes full-collection fetch).
- C3. Friend journey overlay toggle: friend's shared stops render as `friendWaypoint` nodes, tinted per friend.
- C4. Firestore rules audit: enforce shareLevel server-side (private = owner only; friends = members of owner.friends; public = all).
- C5. **YV:** use `yvpUserId` + `profilePicture` as friend identity/avatars; shared moments carry `youversion_deep_link` so friends can open the passage in the YouVersion app (also covers full-text licensing).
- **Exit:** two test accounts share a memory and see each other's stops.

### Phase D — Conversation & Presence *(engagement)*
- D1. Comment threads on any shared stop (exists in storage — needs UI polish + counts on nodes).
- D2. Reactions with per-type icons (amen/pray/heart already modeled as ReactionType).
- D3. Notifications: Firestore `notifications` collection + in-app badge on Wayfinder tab ("Sarah commented on your Psalm 23 moment").
- D4. Optional realtime `onSnapshot` for open comment threads.
- **Exit:** commenting on a friend's stop notifies them.

### Phase E — Polish & Scale *(gold standard)*
- E1. Post-processing (bloom/vignette) on high tier only; starfield/depth fog already partially there.
- E2. 2D canvas fallback + keyboard navigation + screen-reader list of stops (WCAG).
- E3. Data export (JSON/GPX of your journey) + account deletion cascade — GDPR basics.
- E4. Report/block UI + `reports` collection + admin review queue.
- E5. Pre-computed full-Bible cross-ref graph streamed in chunks (31k verses) — replaces on-demand expansion.
- **Exit:** feature-complete v1 of the social Wayfinder.

## 5. Tools Worth Pulling In

| Need | Tool | Why |
|------|------|-----|
| Photo upload | Firebase Storage + browser-image-compression | Already Firebase-native; resize client-side before upload. |
| Timeline UI | Custom `JourneyTimeline` (CSS/JSX scrubber) | Lightweight vs vis-timeline; matches the design system. |
| Graph layout (large) | `graphology` + `graphology-layout-forceatlas2` (WASM option later) | Pre-compute positions at build time instead of runtime force sim. |
| Image delivery | `firebase` Storage URLs + lazy `<img loading="lazy">` | No CDN needed at this scale. |
| Notifications | Firestore collection + in-app badge (no FCM yet) | FCM later for push; in-app badge is enough for v1. |
| Text search | Existing `fuse.js` | Already in the bundle — reuse for memory search. |
| Compression/offline queue | `idb` (already used via indexedStorage) | Persist a sync-outbox table; retry on reconnect. |

Avoid: new heavy deps (D3-force for runtime layout, full map libs — we already ship three.js + Maps).

## 5.5 YouVersion Integration Map

The `@youversion/platform-*` SDK exposes far more than passage text. What each piece can do for Wayfinder:

| Capability | SDK surface | Wayfinder use |
|-----------|-------------|---------------|
| Two-way highlight sync | `HighlightsClient` (`get/create/deleteHighlight`) — **already wired** in `storage.ts` | User marks become waypoints and stay in sync with the user's actual YouVersion Bible app. |
| Verse of the Day | `getVOTD(day)` / `getAllVOTDs()` → `GET /v1/verse-of-the-days` | ✅ **Verified live, app-key only** (no user auth needed). Returns `day`, `passage_id`, and `image_id` when `language_ranges[]` is passed. Daily suggested stop + a canonical "year of VOTDs" journey. |
| Verse art | `GET /v1/images/{image_id}`, `GET /v1/images?passage_id=` | ✅ **Verified live, app-key only.** `image_id` resolves to a signed `cdn.youversion.com` URL. Official curated verse art for stop cards, moment heroes, VOTD cards — with proper attribution, no licensing gray area. |
| Whole-Bible index | `getIndex(versionId)` → `GET /v1/bibles/{id}/index` | ✅ **Verified live.** 66 books / 31,103 verses with `passage_id`s in one ~1.6MB call — the graph's node-universe scaffold without fetching text. |
| Bible activity | `bible_activity` scope via `DataExchangeClient` | ❌ **Spiked 2026-11-15 — NOT available.** Public docs: only `highlights` is a supported `requested_permissions` value; `bible_activity`/`votd`/`demographics` are SDK enum values reserved for first-party/partner apps. Journey seeding comes from our own marks/notes/memories + YV highlight sync instead. |
| Identity | `yvpUserId`, name, `profilePicture`, email from sign-in; `User` schema (avatar, first/last name) | Friend profiles/avatars without building our own profile system. `yvpUserId` is the natural friend key. |
| Passage fetch | `getPassage(versionId, usfm)` | Stop-card verse previews in journey playback. |
| Deep links | `youversion_deep_link` on passages | "Open in YouVersion" on shared moments — also the licensing-safe way to give friends full text. |
| Demographics | `demographics` scope | Optional profile enrichment; low priority. |
| Orgs/Videos/Fonts/Licenses | `OrganizationsClient`, `VideoSchema`, `FontSchema`, `LicenseSchema` | `LicenseSchema` → gate which versions' text can be quoted in shared content. Videos/fonts — future content surfaces. |

**Permission strategy:** sign-in requests only `bibles` + `highlights` today. `bible_activity`, `votd`, `demographics` get requested lazily via the DataExchange consent flow when the user first opens Wayfinder onboarding — with clear value framing ("see your journey so far").

## 6. What You're Missing (honest list)

1. **A sync outbox.** Fire-and-forget cloud writes silently drop data offline. Queue + retry before social depends on it.
2. **Firestore rules that actually enforce shareLevel.** Client-side filtering is not privacy. Audit `firestore.rules` — friends/public must be enforced server-side or private notes can leak via direct doc reads.
3. **Pagination on every social read.** Full-collection fetches will crater at ~500 users' content.
4. **Moderation before public.** Report + block + a review path are table stakes once `shareLevel: public` exists. Even a minimal flagging queue.
5. **Verse-text licensing on shared content.** Shared memories quoting scripture may need the YouVersion license terms respected (attribution, translation limits). Show ref + snippet, link out for full text if needed.
6. **Storage cost ceiling.** Photos × users × retention — set a compression budget now (thumb 400px, full 1600px, WebP).
7. **Accessibility.** The 3D graph is inherently visual. Timeline + stop list must be fully usable without it (and it's the same data, so it's cheap to do).
8. **Motion sensitivity.** Journey playback needs `prefers-reduced-motion` to switch to instant stop-jumps.
9. **Delete-your-data story.** Shared content deletion must cascade (comments on deleted memory, friend views). GDPR/CCPA basics.
10. **Empty-state onboarding.** A new user has zero waypoints — seed a beautiful "your journey starts here" flow with the first mark auto-suggested, not a blank graph.
11. **Moments vs memories distinction.** Decide: a moment is a *life event* (baptism, answered prayer) optionally tied to a passage — different node kind, different creation flow. Don't overload "note".
12. **Performance regression guard.** Every render-heavy feature should respect the existing LOD tiers — test on the Fold unfolded, not just desktop.

## 7. Near-Term Order

1. **A1–A3** — journey timeline + personal playback (the emotional core; uses existing data).
2. **B1** — photo pipeline (unlocks moments).
3. **C1–C4** — friends + rules audit (unlocks real sharing safely).
4. **D1–D3** — conversation.
5. **E*** — polish/scale continuously alongside.

Phase A is the highest ratio of wow-to-effort: it turns data the user *already has* into the feature.
