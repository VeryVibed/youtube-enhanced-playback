# TL;DR

**YouTube Enhanced Playback** is a single-file browser userscript for YouTube
watch pages. It is injected at `document-start` on `*://www.youtube.com/*`
(`youtube-enhanced-playback.user.js:1-25`) and adds five behaviors without
modifying YouTube's own UI beyond one small player button:

1. A speed button cycling `2x -> 1x -> 1.5x -> 2x`, defaulting to 2x per video.
2. A cleaned, locked tab title: `Channel — Nm - Title` (or `Channel — LIVE - Title`).
3. Paused load: videos start paused and YouTube's autoplay `play()` is blocked
   until the user explicitly presses play.
4. A `?t=<seconds>` timecode written to the URL on pause (and on seek while paused).
5. Opt-in restoration of original (untranslated) titles/descriptions through the
   YouTube Data API v3, with the API key stored in userscript-manager storage.
   On watch pages it also relocks the tab title with the original title; while
   enabled, it scans and rewrites matching title links in lists on other YouTube
   pages too.

## Repository archetype

**Frontend application** — specifically a client-side browser userscript with no
backend, no build step, and no npm dependencies (`package.json:1-10`).
Evidence: UserScript metadata block (`youtube-enhanced-playback.user.js:1-25`),
one IIFE (`youtube-enhanced-playback.user.js:27-1652`), no server code or
persistent store of its own. Flows are traced **from the visible behaviour
backward** through DOM events, observers, and state to their sources.

## Major domains

| Domain | Where | Role |
| --- | --- | --- |
| Boot & SPA lifecycle | `youtube-enhanced-playback.user.js:1466-1652` | `init()`, retries, `yt-navigate-finish`, observers |
| Speed control | `youtube-enhanced-playback.user.js:1187-1274` | Speed button, `applySpeed`, button re-insertion |
| Paused-load guard | `youtube-enhanced-playback.user.js:1324-1464`, `1570-1573` | Autoplay block and user-play release |
| Title locker | `youtube-enhanced-playback.user.js:317-459` | Stable tab-title computation and restoration |
| Timecode stamper | `youtube-enhanced-playback.user.js:1278-1322` | `?t=` URL updates on pause / paused seek |
| Original-title enricher | `youtube-enhanced-playback.user.js:461-1185` | Opt-in API fetch, cache, DOM restoration |
| Test harness | `tests/test-harness.js:1-963` | Stub-DOM tests run under Node `vm` |
| CI workflow | `.github/workflows/opencode.yml:1-39` | Manual OpenCode GitHub Action; unrelated to runtime |

## Main entry points

- `boot()` — called once at script evaluation; calls `init(true, 0)`
  (`youtube-enhanced-playback.user.js:1603-1616`).
- `yt-navigate-finish` listeners on `document` and `window` -> debounced
  `init(true, 0)` (`youtube-enhanced-playback.user.js:1542-1553`).
- Capture-phase `pointerdown` / `keydown` document listeners for the paused-load
  guard (`youtube-enhanced-playback.user.js:1570-1573`).
- `MutationObserver`s: head (title), body (speed button), `documentElement`
  (player safety net), body/`documentElement` (original titles when enabled).
- Userscript-manager menu command `YouTube Enhanced Playback: toggle original
  (untranslated) titles` (`youtube-enhanced-playback.user.js:1165-1185`).

## Primary data stores

- **Userscript-manager GM storage** (only persistent store): two keys,
  `ytEnhancedPlayback.youtubeDataApiKey` and
  `ytEnhancedPlayback.originalTitlesEnabled`
  (`youtube-enhanced-playback.user.js:47-48`). No network and no key use unless
  the user opts in.
- **In-memory state** in the IIFE closure: `speedIndex`, `locked*` title fields,
  `pausedLoadVideoId`, `interactedVideoId`, generation counters, anti-translate
  flags, and `originalSnippetCache` (Map, max 100 entries).
- **DOM datasets** as markers: `ytEnhancedBound`, `ytBoundVideoId`,
  `ytEnhancedOriginalTitle`, `ytEnhancedOriginalDescription`.
- **URL** `?t=` parameter via `history.replaceState`
  (`youtube-enhanced-playback.user.js:1295-1306`).

## Important external services

- YouTube watch page DOM and player (`<video>`, `.ytp-right-controls`,
  `.ytp-time-duration`, title/channel elements, `#movie_player`).
- `https://www.googleapis.com/youtube/v3/videos` (YouTube Data API v3), used only
  when original-title restoration is enabled
  (`youtube-enhanced-playback.user.js:49`, `757`).
- Userscript manager APIs: `GM.getValue/setValue/deleteValue`,
  `GM.registerMenuCommand`, `GM_xmlhttpRequest` (with GM_* global fallbacks).

## Important architectural observations

- **No framework, no modules, no imports.** The whole product is one 1652-line
  IIFE; all "modules" are function groups inside one closure.
- **Failure-soft design.** Missing DOM nodes, missing player API, failed API
  requests, and storage failures are skipped or logged; playback features keep
  working (`youtube-enhanced-playback.user.js:1077-1079`, `1181-1184`,
  `1479-1481`).
- **Concurrency handled by generation counters and debounce/throttle.** Stale
  retries from a previous video are invalidated by `initGeneration`,
  `titleLockGeneration`, and `antiTranslateGeneration`.
- **Documentation state.** Script header and README both say `@version 1.0.17`
  (`youtube-enhanced-playback.user.js:5`, `README.md:11`); `package.json:4`
  still says `1.0.15`. `README.md` was refreshed on 2026-12-28 and now matches
  the code's behaviour (10% timecode band removes `t`, fatal API failures
  re-enable after 10 minutes, no error popup, version history through 1.0.17);
  some code comments and a log message still describe older behaviour
  (`youtube-enhanced-playback.user.js:60-64`, `619-622`).
- **Tests need Node** (`package.json:6-8`). After the map was generated, a
  portable Node v26.15.1 was installed at
  `R:\Apps_Box\opencode-windows-x64\portable-node`; `node --check` passed and
  `node tests/test-harness.js` reported **102 passed, 0 failed** (2026-12-28).

## Biggest areas of complexity

1. **Original-title restoration** (`youtube-enhanced-playback.user.js:461-1185`)
   — ~45% of the file: settings loading, two HTTP transports with fallback,
   batching, negative caching, transient backoff vs. fatal failure, DOM scanning,
   text restoration, title relock.
2. **YouTube DOM coupling** — watch-page selectors, control-bar re-renders,
   reused `<video>` element across SPA navigations.
3. **Paused-load race handling** — deferred autoplay block racing user
   clicks/keypresses, capture-phase listeners, per-video flags.
4. **Stale async work** — retry chains, observers, and scans from a previous
   video must not act on the current one.

## If you remember only 5 things

1. Everything runs from one IIFE injected at `document-start`; `boot()` calls
   `init()`, which waits/retries for YouTube's `<video>` and `.ytp-right-controls`.
2. There is no backend and no database; the only persistent data is two keys in
   the userscript manager's GM storage for the opt-in original-titles feature.
3. The paused-load guard is released only by deliberate play controls
   (play button, video, miniplayer/autonav toggles, Space/`k` outside controls),
   never by seek/settings/speed clicks.
4. `titleLockGeneration` / `initGeneration` / `antiTranslateGeneration` are how
   the script prevents old videos' timers and fetches from corrupting a new page.
5. Original-title restoration is inert without both a stored API key and the
   enabled flag; when active it calls YouTube Data API v3 via page XHR first,
   GM_xmlhttpRequest as fallback, and caches results per session (max 100).
