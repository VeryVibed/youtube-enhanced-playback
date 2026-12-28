# Key Concepts

Concepts a developer needs before changing `youtube-enhanced-playback.user.js`.

## 1. Userscript runtime and injection timing

- The script is installed in a userscript manager and matches
  `*://www.youtube.com/*` at `@run-at document-start`
  (`youtube-enhanced-playback.user.js:1-25`).
- Because it runs before the DOM exists, **nothing may assume elements are
  present**. Boot starts immediately and retries; observers are registered
  early and catch elements when they appear.
- Userscript-manager APIs come in two shapes the code supports: promise-based
  `GM.getValue/setValue/deleteValue` and legacy globals `GM_getValue`,
  `GM_setValue`, `GM_deleteValue`, `GM_registerMenuCommand`,
  `GM_xmlhttpRequest` (`471-521`, `674-700`, `1165-1184`).
- The script is a single IIFE with `'use strict'` and a duplicate-load guard
  `window.__YT_ENHANCED_PLAYBACK_LOADED__` (`27-32`).

## 2. Watch-page model

- Playback features act only on `/watch` with a non-empty `v` query parameter
  (`getVideoId`, `isWatchPage`, `266-276`). Leaving watch clears per-video
  playback state (`1486-1493`).
- The opt-in original-title feature is the exception: when enabled, boot and
  the menu toggle install its observer site-wide, and scans collect title-link
  ids even off watch pages (`1020-1026`, `1044-1070`, `1578-1595`), so it can
  rewrite title links on Shorts/Home/list pages. Its watch-only main-title and
  tab-title relock calls are guarded (`1072-1075`).
- YouTube is an SPA. The script listens for `yt-navigate-finish` on both
  `document` and `window` and debounces re-init by 300 ms
  (`1542-1553`).
- YouTube **reuses the same `<video>` element** across navigations. Per-element
  listeners are attached once (`dataset.ytEnhancedBound`), and
  `dataset.ytBoundVideoId` is re-tagged on `loadedmetadata` so event handlers
  can tell which video the element currently represents (`1437-1464`,
  `1292-1293`).

## 3. Per-video state and generation counters

All state lives in the closure (`210-250`):

- `speedIndex` — index into `SPEEDS`; reset to `DEFAULT_SPEED_INDEX` (2x) on
  each genuine init, preserved across retries (`1514-1515`, `1527-1531`).
- `pausedLoadVideoId` — video id that should stay paused until deliberate user
  play; `null` when the guard is released (`1516`, `1379`, `1432`).
- `userInteracted` — set true when the user deliberately plays; **never reset**
  (`244`, `1381`, `1434`).
- `interactedVideoId` — the video on which the user played; used to avoid
  re-pausing a video the user already started during the startup window
  (`247`, `1380`, `1516`).
- Locked title fields + `pendingTitle`/`pendingChecks` (`231-240`).
- `initGeneration`, `titleLockGeneration`, `antiTranslateGeneration` —
  monotonic counters bumped on new navigation / key change. Async callbacks
  compare their captured generation and bail if stale
  (`380`, `395`, `1050`, `1065-1080`, `1478-1482`, `1543-1550`).

**Pattern:** every retry timer / fetch / scan captures the current generation
and verifies both generation and current video id before acting.

## 4. Debounce vs. throttle

- `debounce(fn, wait)` (`254-260`) resets its timer on each call. Used for
  `yt-navigate-finish` (300 ms), speed-button re-insertion (300 ms), and the
  player safety-net check (300 ms).
- `queueAntiTranslateScan` is an explicit **throttle**: if a scan timer is
  already pending it returns; trailing mutations do not reset it
  (`1028-1042`). Comment explains why debouncing would starve under constant
  DOM mutation.
- In-flight scans coalesce: one scan runs, at most one queued rerun
  (`1045-1048`, `1082-1085`).

## 5. DOM observers

| Observer | Target | Options | Purpose |
| --- | --- | --- | --- |
| Title observer | `document.head` | `subtree`, `characterData`, `childList` | Re-assert locked `document.title` while same video (`354-371`) |
| Controls observer | `document.body` (attached on `DOMContentLoaded`) | `childList`, `subtree` | Re-insert speed button if YouTube re-renders controls (`1558-1568`) |
| Player safety net | `document.documentElement` | `childList`, `subtree` | Bind a late `<video>` and re-apply missing features (`1622-1651`) |
| Anti-translate observer | `body || documentElement`, only when enabled | `childList`, `subtree`, `characterData` | Queue title/description scans (`1089-1095`) |

Observers are installed once; none are disconnected for the page lifetime.

## 6. Speed application

- `applySpeed(video)` writes both `playbackRate` and `defaultPlaybackRate`, and
  calls `movie_player.setPlaybackRate(rate)` when available
  (`1222-1232`). The comment says YouTube lets the API win over the raw
  property, and fresh `<video>` elements inherit `defaultPlaybackRate`.
- The speed button is inserted as first child of `.ytp-right-controls`, with
  class `ytp-button`, id `custom-speed-button`, label `1x`/`1.5x`/`2x`
  (`1234-1274`). Click cycle order from default: `2x -> 1x -> 1.5x -> 2x`.
- Clicking the button calls `blur()` so Space afterwards toggles play rather
  than re-clicking the button (`1264-1265`), and does not release the
  paused-load guard (`1253-1266`).

## 7. Paused-load guard rules

- Guard release requires a **deliberate play**:
  - Pointer: click/tap on `.ytp-play-button`, `.ytp-large-play-button`,
    `<video>`, `.ytp-miniplayer-button`, `.ytp-autonav-toggle-button`, or a
    `<button>` whose title/aria-label matches play in supported locales
    (`1349-1365`).
  - Keyboard: Space or lowercase `k`, no Ctrl/Cmd/Alt, not in editable/input
    elements, not Space on the speed button or inside
    `.ytp-chrome-bottom`/`.ytp-right-controls` (`1398-1435`).
- `userInteracted` is set `true` on first deliberate play and never reset; see
  `09-open-questions.md` for the consequence.
- Autoplay `play` events are paused on the next tick, and the tick re-checks
  the guard so a click that lands in between wins (`1324-1341`).

## 8. Title lock algorithm

- Requires channel name, video title, and either valid minutes or live
  detection (`391-435`).
- Duration source priority: `.ytp-time-duration` text, then
  `formatDuration(video.duration)`; converted to whole minutes rounding up;
  invalid fields (`12:99`, non-numeric) rejected (`287-315`, `409-416`).
- Live = no minutes and (`/live/i` duration text or `Infinity` duration);
  format `Channel — LIVE - Title`; otherwise `Channel — Nm - Title`
  (`421-435`).
- Stability gate: two identical candidates 500 ms apart before locking
  (`437-450`).
- Retry budget: `MAX_ATTEMPTS = 20` at 500 ms intervals (`41`, `384-389`).
- `relockTitleWithOriginal` can later swap in an API original title while
  preserving the same format (`930-972`).

## 9. Timecode stamping

- Only on `pause` and `seeked` while paused (`1309-1322`).
- Guards: `currentTime >= 1`, not ended, on `/watch`, bound video id matches
  current page (`1281-1293`).
- Within the first/last 10% of a finite video, the script **deletes** `t`
  instead of setting it (`1296-1304`); otherwise sets `t = floor(currentTime)`.
- Uses `history.replaceState` on the existing URL so other params/hash are
  preserved (`1295`, `1301-1306`).

## 10. Opt-in original-title restoration

- **Two GM storage keys only:** `ytEnhancedPlayback.youtubeDataApiKey` and
  `ytEnhancedPlayback.originalTitlesEnabled` (`47-48`).
- **Inert until both key and flag are set:** no observer, no fetch, no rewrite
  (`528-548`, `1035`).
- **Menu toggle semantics** (`1153-1163`):
  - disabled + stored key -> enables without prompting;
  - otherwise prompts with `window.prompt`; empty/cancel deletes key and
    disables; non-empty stores key and enables (`1109-1147`).
- **Transport order:** page `XMLHttpRequest` first (sends youtube.com
  `Referer`/`Origin`, works with referrer-restricted browser keys, visible in
  Network tab); `GM_xmlhttpRequest` only when the page XHR throws/rejects, with
  explicit `Referer: https://www.youtube.com/` (`643-738`).
- **API contract:** `GET https://www.googleapis.com/youtube/v3/videos?part=snippet&id=<ids>&key=<key>`,
  max 50 ids per batch, timeout 15 s (`49-50`, `663`, `757`, `761`).
- **Cache:** `originalSnippetCache` Map, max 100 entries, FIFO eviction; stores
  `{title, description, channelTitle}` or `null` for videos missing from the
  response (negative cache) (`51`, `227`, `559-567`, `829-833`).
- **Failure policy:**
  - fatal: HTTP 400 with `/api[_ ]key/i` in body, or 401 -> unavailable, timer
    re-enables after 600 000 ms (`591-628`);
  - transient: 403, 429, 5xx, network/timeout, malformed response -> exponential
    backoff `min(30 s * 2^(n-1), 5 min)` via `antiTranslateRetryAt`
    (`630-641`, `743`);
  - 403 explicitly **not** treated as invalid key due to referrer restrictions
    (`597-604`).
- **Restoration is text-only** (`textContent`, never `innerHTML`) and uses
  dataset markers to re-restore in-place overwrites while avoiding needless
  writes (`848-867`, `974-992`).
- **Logging:** every message prefixed `[YEP] `; API key redacted in URL logs
  (`66`, `703-705`); no UI popup currently shown (`86-89`).

## 11. Failure-soft convention

Playback features (speed, paused load, title, timecode) keep working if the
original-title subsystem fails. Scans wrap in try/catch and log warnings
(`1077-1079`); API failures never throw into the main flow. Conversely, the
playback path itself has few try/catch blocks; its safety relies on guards and
optional chaining instead.

## 12. Documentation conventions

- `README.md` was refreshed on 2026-12-28 and matches current behavior (1.0.17):
  no error popup, fatal API failures re-enable after 10 minutes, the 10%
  timecode band removes `t`, and original-title scanning runs site-wide when
  enabled (`README.md:12-16`, `144-149`, `184-190`, `204-225`). Some code comments
  and log text still describe older behavior (popup header comment `60-64`,
  "disabled for this session" log at `620`, dead `antiTranslateFetch` at
  `165-208`). **Implementation is the source of truth**; `package.json:4` also
  still says version `1.0.15`.

## Follow one real request

Opening `https://www.youtube.com/watch?v=abc123`:

1. Userscript manager injects `youtube-enhanced-playback.user.js` at
   `document-start` (`youtube-enhanced-playback.user.js:7-8`).
2. IIFE sets `window.__YT_ENHANCED_PLAYBACK_LOADED__` (`29-30`); registers
   `yt-navigate-finish`, observers, capture listeners, menu command
   (`1542-1651`).
3. `boot()` -> `init(true, 0)` (`1603-1616`, `1475-1537`): bumps
   `initGeneration`; `isWatchPage()` true; `setupTitleObserver()`.
4. `init` queries `video`; if absent, retries every 500 ms up to 20 times
   (`1500-1507`). Once present: `speedIndex = 2`; `pausedLoadVideoId = 'abc123'`;
   `applySpeed(video)` writes `playbackRate = 2`, `defaultPlaybackRate = 2`,
   calls `movie_player.setPlaybackRate(2)` (`1222-1232`, `1519`).
5. `ensureVideoListeners(video)` sets `autoplay = false`, tags
   `ytEnhancedBound`/`ytBoundVideoId = 'abc123'`, registers `pause`, `seeked`,
   `play`, `loadedmetadata` (`1437-1464`).
6. `init` calls `video.pause()` (`1522-1525`); `ensureSpeedButton()` inserts
   the `2x` button into `.ytp-right-controls` (`1241-1274`).
7. `tryLockTitle('abc123', 0)` reads channel/title/duration, retries until two
   identical candidates 500 ms apart, then sets `document.title` to
   `Channel — Nm - Title` and registers head observer (`391-459`).
8. `queueAntiTranslateScan()` schedules a 350 ms scan; stays inert without
   key+enabled (`1033-1042`, `546-548`, `1052-1054`).
9. YouTube autoplay calls `video.play()`: `play` event -> `onAutoplayPlay`
   schedules `setTimeout(0)` -> `video.pause()` (`1324-1341`).
10. User clicks the play button: capture `pointerdown` ->
    `clearPausedLoadOnUserPlay` -> `isPlayControlElement` true -> clears
    `pausedLoadVideoId`, sets `userInteracted`/`interactedVideoId`, calls
    `video.play()` (`1367-1396`).
11. At 2× the user watches, then pauses at 2:03: `pause` event -> `onPause` ->
    `stampTimecode` -> `?t=123` via `history.replaceState` (`1281-1311`).
12. User navigates in-page to another video: `yt-navigate-finish` ->
    `debouncedInit` (300 ms) -> bumps `antiTranslateGeneration`, clears old
    title lock/state, `init(true, 0)` -> new video gets 2x, paused load, new
    title lock (`1542-1553`, `1475-1537`).
