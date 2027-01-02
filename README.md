# YouTube Enhanced Playback

A userscript enhancing YouTube watch pages: speed button, cleaner tab title,
paused load, timecode URL, and optional original-title restoration via
YouTube Data API v3. Adds one small button; no layout changes beyond that.

- **File:** [`youtube-enhanced-playback.user.js`](youtube-enhanced-playback.user.js)
- **Version:** 1.0.21 (userscript `@version`); package.json 1.0.21
- **Runs on:** `*://www.youtube.com/*` (`@run-at document-start`). Features
  act only on `/watch?v=…` pages; per-video state clears on navigation away.
- **Requires:** a userscript manager such as
  [Tampermonkey](https://www.tampermonkey.net/) or
  [Violentmonkey](https://violentmonkey.github.io/)
- **Permissions:** GM storage (`GM.getValue`, `GM.setValue`,
  `GM.deleteValue`), `GM.registerMenuCommand`, and `GM_xmlhttpRequest` to
  `www.googleapis.com`. The key, menu command, and network access are used
  **only** by the opt-in original-title feature; with no API key stored the
  feature is inert (no network requests, no DOM rewrites).

## Features

### 1. Speed button (defaults to 2×)

Cycles `2x → 1x → 1.5x → 2x` in the player's right control bar.
Every new video starts at 2×; clicking during playback changes speed for
that video only (resets on navigation). Speed re-applied on SPA source swap.
`playbackRate`/`defaultPlaybackRate` set; `movie_player.setPlaybackRate()`
called when player exists. If YouTube drops the button, a
`MutationObserver` on `<body>` re-inserts it. Button `blur()` after click
so Space toggles playback, not re-click. Speed-button click does not
release the paused-load guard.

### 2. Cleaner tab title

Tab title replaced with `Channel Name — Nm - Video Title` (or `LIVE` for streams).

- Channel/title read from watch page; duration in whole minutes, rounding up.
- Live streams: `Channel Name — LIVE - Video Title`.
- Locks after **two identical reads 500 ms apart** (retries up to 20×).
- `MutationObserver` on `<head>` restores title while same video is current;
  drops lock on navigation.
- Original-title feature relocks with original title when enabled.

### 3. Paused load

Videos load **paused** instead of autoplaying. Blocks YouTube's autoplay
`play()` until the user presses play.

- `autoplay = false` set on load and after source swaps; autoplay blocked
  until deliberate play.
- **Deliberate play:** pointer press on play button/`<video>`/miniplayer
  autoplay toggle/button, or pressing Space/lowercase `k` without
  Ctrl/Cmd/Alt, not Shift+K, not on speed button/control bar.
- Capture-phase listeners fire before YouTube. Pointer press calls
  `preventDefault()`, releases guard, tries `video.play()`.
- Key press only releases guard; YouTube's shortcut handler starts playback.
- Seeking/settings/volume/clicking outside player/`Ctrl/Cmd/Alt+K`/`Shift+K`/
  typing in inputs do **not** release the guard.
- After first explicit play, `userInteracted` stays true: later autoplay
  `play` events are not blocked; safety-net observer no longer re-pauses.
  New videos still get init/`loadedmetadata` pause while their guard is
  armed, but autoplay `play()` after that is not re-blocked.

### 4. Timecode URL on pause

Pausing writes `?t=SECONDS` to the URL, e.g.:

```
https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=123
```

- Existing params (`list`, `index`, `v`, hash, …) preserved; only `t`
  added/updated via `history.replaceState` (no reload, no extra history).
- URL copy from address bar starts at that exact second (floored).
- Stamp skipped if pause before `t=1` or video ended.
- For finite videos, `t` **removed** (not written) in first/last 10% bands,
  so near-start/end pauses don't create useless timestamps. Also removes
  `t` from existing shared links if paused in those bands.
- Seeking while paused updates `t`; seeking while playing does not.
- Live streams (non-finite duration) have no 10% band; paused positions
  stamped normally.
- Timecode not written on non-watch pages, or when the paused `<video>` is
  tagged for a different video id than the current page.

### 5. Original titles (opt-in, off by default)

With an optional YouTube Data API v3 key, this script fetches each video's
original snippet and puts the original title/description back — adapted
from [YoutubeAutotranslateCanceler](https://github.com/adriaan1313/YoutubeAutotranslateCanceler) (MIT).

- **Off by default, no key = no network.** Nothing requested/rewritten until
  key stored **and** feature enabled.
- **Enable it:** userscript-manager menu → *"toggle original (untranslated) titles"*.
  Prompts for a YouTube Data API v3 key ([get one](https://developers.google.com/youtube/v3/getting-started);
  enable **YouTube Data API v3** and create an API key). Key stored only in
  userscript manager's device storage, sent only to `www.googleapis.com`
  as API request `key` parameter (visible in Network tab, never in console).
- **Toggle:** invoking menu while enabled prompts again with current key pre-filled.
  Paste new key to replace, or leave empty/Cancel to remove key and disable.
  If disabled while key stored, invoking menu re-enables without prompting.
- **What gets restored:** on watch pages, main video title (`h1`), fullscreen
  player title, locked tab title, main description, titles of related/recommended
  videos visible on page, and linked-video description blocks. On other YouTube
  pages, title links matching selectors (and matching `#description-text`
  blocks) are restored. Restores are **text-only** (`textContent`, no HTML).
- **Caching:** per page session, up to 100 entries (FIFO eviction). Videos not
  returned by API (deleted/private) cached as misses, not re-requested unless
  cache entry evicted.
- **Requests:** `GET https://www.googleapis.com/youtube/v3/videos?part=snippet&id=<ids>&key=<key>`
  in batches of at most 50 ids, 15 s timeout. Page `XMLHttpRequest` first
  (carries youtube.com `Referer`/`Origin` for restricted browser keys, shows
  in Network tab). Falls back to `GM_xmlhttpRequest` with explicit
  `Referer: https://www.youtube.com/` only if page XHR throws/rejects.
  HTTP error does **not** trigger fallback.
- **Failure handling:**
  - `400` with API key mention or `401`: **fatal**. Feature pauses; auto-re-enables
    after **10 minutes** (600 000 ms) and retries on later scan.
  - `403` (`PERMISSION_DENIED`/"Permission denied on the service."),
    `429`/quota, other non-fatal HTTP errors (`404`), `5xx`, network errors,
    timeouts, malformed responses: **transient**. Exponential backoff
    (30 s, 60 s, 120 s, … capped at 5 min) before retry; successful response
    resets backoff. `403` deliberately **not** treated as invalid key: usually
    means youtube.com-restricted browser key could not be validated from that
    request.
  - A failed request or bad key never breaks playback features (speed, paused
    load, title, timecode keep working).
- **Logging:** every console message starts with `[YEP] ` (filter console by
  `[YEP]`). HTTP failures logged with key redacted (`key=***`), video ids,
  status, reason/message, snippet, plain-English hint; transport failures
  log error, redacted URL, video ids. **No popup / alert** — details only in
  `[YEP]` console lines.

## Installation

### Via update URL (recommended — stays up to date)

Install [Tampermonkey](https://www.tampermonkey.net/) (or
Violentmonkey), then click to install directly from this repo:

**https://raw.githubusercontent.com/VeryVibed/youtube-enhanced-playback/main/youtube-enhanced-playback.user.js**

The script declares:

```
// @updateURL    https://raw.githubusercontent.com/VeryVibed/youtube-enhanced-playback/main/youtube-enhanced-playback.user.js
// @downloadURL  https://raw.githubusercontent.com/VeryVibed/youtube-enhanced-playback/main/youtube-enhanced-playback.user.js
```

Your userscript manager will periodically check that URL and offer
updates automatically when the version in this repo increases.

### Manual install

1. Install a userscript manager (Tampermonkey/Violentmonkey).
2. Open
   [`youtube-enhanced-playback.user.js`](youtube-enhanced-playback.user.js)
   from this repo and choose **Install** (or copy its contents into a
   new userscript in your manager's dashboard).
3. Open any YouTube watch page — e.g. `https://www.youtube.com/watch?v=...`.

That's it. No accounts or API keys are needed — the API key is only
relevant for the optional original-titles feature (above).

## Usage

| Action | Result |
| --- | --- |
| Open a watch page | Video loads paused, at 2×, tab title locked to `Channel — Nm - Title` |
| Click the play button / video, or press Space / `k` | Playback starts (the paused-load guard is released) |
| Click the `2x` speed button | Cycles `2x → 1x → 1.5x → 2x` for the current video |
| Click seek/settings/volume controls, or press Space on a control | Does not release the paused-load guard |
| Pause mid-video | URL gains/updates `?t=<seconds>` (outside the first/last 10%) |
| Seek while paused | URL updates `?t=<seconds>` for the new position |
| Navigate to another video in-page (SPA) | Speed resets to 2×, new video loads paused, title lock moves to the new video |
| Navigate to Shorts / Home / Subscriptions | Playback features do nothing there; per-video state is cleared; original-title scanning continues if enabled |
| Userscript menu: *toggle original (untranslated) titles* | Prompts for / replaces / removes the API key, or re-enables with a stored key |

## Customisation

A few constants at the top of the script control behaviour:

| Constant | Default | Meaning |
| --- | --- | --- |
| `SPEEDS` | `[1, 1.5, 2]` | Speeds the button cycles through |
| `DEFAULT_SPEED_INDEX` | `2` | Index into `SPEEDS` for each new video (2 → `2x`) |
| `BUTTON_ID` | `'custom-speed-button'` | DOM id of the speed button |
| `STYLE_ID` | `'yt-enhanced-playback-style'` | DOM id of the injected style element |
| `NAVIGATE_DEBOUNCE_MS` | `300` | Debounce for SPA navigation handling / button re-insert |
| `MAX_ATTEMPTS` | `20` | Title-lock retries (500 ms apart) |
| `INIT_MAX_ATTEMPTS` | `20` | Max retry attempt number shared by the `<video>` and control-bar waits in `init()` |
| `INIT_RETRY_MS` | `500` | Delay between `init()` retries (ms) |
| `YOUTUBE_DATA_API_URL` | `https://www.googleapis.com/youtube/v3/videos` | Data API endpoint |
| `ANTI_TRANSLATE_API_MAX_IDS` | `50` | Max video ids per `videos.list` request |
| `ANTI_TRANSLATE_CACHE_MAX` | `100` | Max cached snippet entries per page session |
| `ANTI_TRANSLATE_SCAN_DEBOUNCE_MS` | `350` | Throttle interval for original-title scans (ms) |

For example, to start videos at 1× instead, set `DEFAULT_SPEED_INDEX = 0`;
to add a 2.5× step, extend `SPEEDS`.

## How it works (internals)

The script is a single IIFE with `'use strict'`. A guard flag
(`window.__YT_ENHANCED_PLAYBACK_LOADED__`) prevents two installed
copies from fighting over the title/speed.

- **Init & SPA handling** — runs at `document-start`; `boot()` calls
  `init(true, 0)` immediately (retries until player exists). Binds
  `yt-navigate-finish` on both `document` and `window` (debounced 300 ms).
  `init` resolves the current video, clears stale title lock, applies
  speed, arms the paused-load guard, binds per-video listeners once
  (tracked via `dataset.ytEnhancedBound`), pauses for paused-load, and
  ensures the speed button. Video and controls waits share one retry
  budget (`INIT_MAX_ATTEMPTS = 20`, 500 ms apart; ~10 s worst case).
- **Safety nets** — debounced `MutationObserver` on `documentElement` binds
  a `<video>` that appears after init retries exhaust; a debounced observer
  on `<body>` (attached on `DOMContentLoaded`) re-inserts the speed button
  if YouTube re-renders controls. Both use 300 ms debounce.
- **Stale-work guards** — generation counters (`initGeneration`,
  `titleLockGeneration`, `antiTranslateGeneration`) invalidate retry
  timers, fetches, and scans from a previous navigation/key change.
  `dataset.ytBoundVideoId` (re-tagged on `loadedmetadata`, since YouTube
  reuses one `<video>` across navigations) stops old pause events from
  stamping the new page's URL. If the user already played during the
  startup window, `interactedVideoId` stops the initial `init` from
  re-pausing that same video.
- **Per-video listeners** — `pause` and paused `seeked` stamp the
  timecode (with guards above); `play` enforces paused load while
  `userInteracted` is false; `loadedmetadata` re-tags the bound video id,
  re-pauses if the guard is armed for the current video, and re-applies
  the speed.
- **Title lock** — `tryLockTitle` retries (up to `MAX_ATTEMPTS = 20` × 500 ms)
  until channel, title, and a valid duration (or live state) are readable,
  requires two identical candidate titles 500 ms apart, then locks.
  `MutationObserver` on `<head>` re-applies the locked title only while
  that video is still the one. Durations like `12:99` from a half-rendered
  player are rejected. `relockTitleWithOriginal` lets an API-fetched
  original title replace the page title in the lock later.
- **Speed button** — created lazily when missing, inserted as the first
  child of `.ytp-right-controls`, styled with a fixed `<style>` element
  (`#yt-enhanced-playback-style`). Clicking cycles the speed, updates
  the label/title/`aria-label`, and blurs the button. `applySpeed`
  writes `playbackRate` and `defaultPlaybackRate` and calls
  `movie_player.setPlaybackRate` when available.
- **Paused-load guard** — capture-phase `pointerdown`/`keydown`
  listeners classify deliberate play inputs (see feature 3). `onAutoplayPlay`
  defers its `pause()` by one tick and re-checks the guard, so a user click
  racing YouTube's own `play` handler is honoured. Once `userInteracted`
  becomes true it stays true for the page session (see Limitations).
- **Original titles** — settings loaded lazily from GM storage (key + enabled
  flag). While active, a `MutationObserver` on `body`/`documentElement`
  queues a throttled scan (350 ms; one pending timer max, plus at most one
  queued rerun if a scan in flight). Scans collect the current watch video
  id plus ids from title links, fetch uncached ids in batches of ≤ 50, cache
  results (including negative misses), and restore text with `textContent`,
  using `dataset` markers that still re-restore when YouTube overwrites a
  restored node in place. Application of restored text is skipped if the
  key/generation changed mid-flight.
- **Logging** — every console message goes through `yepLog`/`yepWarn`/
  `yepError` and starts with `[YEP] `. API keys redacted from logged URLs.
  `alertError()` exists but is an empty no-op; no popups are shown.

## Repository layout & development

| Path | Purpose |
| --- | --- |
| `youtube-enhanced-playback.user.js` | The userscript (single source file) |
| `tests/test-harness.js` | Stub-DOM tests: loads the real script into a Node `vm` sandbox with fake DOM/GM/XHR |
| `package.json` | Scripts: `npm test` / `node tests/test-harness.js`, `npm run check` (syntax check + tests) |
| `.github/workflows/opencode.yml` | Manual (`workflow_dispatch`) GitHub Action that installs `@opencode/cli` with npm and runs `opencode run --standalone --auto --model anthropic/claude-sonnet-5-5`, passing the workflow input `prompt` via `$PROMPT`; requires an `ANTHROPIC_API_KEY` repository secret. It does not run the tests and is unrelated to the userscript runtime. |

The test harness has no npm dependencies; Node.js is required to run
tests (`node --check youtube-enhanced-playback.user.js && node
tests/test-harness.js`). It covers boot/speed/title/paused-load
behaviour, SPA navigation, timecode stamping, original-title fetch and
failure handling, and retry budgets.

## Limitations

- Playback features (speed, tab title, paused load, timecode) apply
  only to full watch pages (`/watch?v=…`). They intentionally do nothing
  on Shorts, Home, embeds, or the homepage player. The opt-in
  original-title feature is different: while enabled, its observer
  runs on every YouTube page and can rewrite title links (and matching
  description blocks) in lists outside watch pages.
- Relies on YouTube's current DOM (`.ytp-right-controls`,
  `.ytp-time-duration`, watch-page title/channel elements, player
  title link, description containers). If YouTube changes its markup,
  the title/button/original-title restore may need selector updates —
  the script fails soft where possible (missing pieces are skipped or
  retried; original-title API errors are caught and logged).
- The speed choice is per-video and is not remembered across
  navigations or reloads.
- After the first explicit play in a page session, `userInteracted`
  stays true: later `play` events are not blocked and the safety-net
  observer no longer re-pauses. New videos still get the
  init/`loadedmetadata` pause while their paused-load guard is armed,
  but autoplay `play()` after that is not re-blocked.
- Returning to the same video id as the last explicit play
  (`interactedVideoId`), without passing through a non-watch page, does
  not re-arm the guard: `interactedVideoId === videoId` makes
  `init` set `pausedLoadVideoId = null`, so that video is not re-paused.
- The timecode is written on **pause** (and on seek while paused) only
  — not continuously — to avoid URL churn while playing. Pausing or
  seeking within the first/last 10% removes `t` from the URL (see feature 4).
- Original-title restoration requires your own YouTube Data API v3 key
  and a userscript manager that provides GM storage + menu command APIs
  (and `GM_xmlhttpRequest` for the fallback transport). If the menu API
  is unavailable the feature cannot be enabled. The key is sent to
  Google as a URL query parameter; there is no error popup — check the
  `[YEP]` console messages. On a fatal key error the feature pauses for
  10 minutes, then becomes eligible to retry on a later scan; transient
  failures back off up to 5 minutes. Snippet cache is per page session
  and is lost on reload.
- No license file has been added to this repository yet.

## Version history

Version numbers match `@version` in `youtube-enhanced-playback.user.js`;
commit hashes identify the source change and version bump.

| Version | Notes |
| --- | --- |
| 1.0.21 | Speed button survives SPA navigation (`appendChild` instead of `insertBefore`); title lock cleared on navigate via `init()`; paused-load guard null-safe against missing `interactedVideoId`; debounced button re-check reduced flicker (800 ms + visible check); API key prompt robust against `window.prompt` throws in private browsers; regression tests pass (124/124); page-load defer reduces CPU spike on many tabs; observer callbacks skip work until `window.load` |
| 1.0.19 | Timecode URL 10% start/end bands remove `?t` (instead of stamping); fatal API errors (400/401) auto re-enable after 10 min; removed error popups (console-only `[YEP]` logging); `history.replaceState` preserves YouTube SPA state; fatal/transient backoff state cleanly separated; regression tests for timecode bands and fatal retry flow |
| 1.0.18 | Fix: prevent video from pausing shortly after user clicks play (race condition between capture-phase pointerdown and YouTube's play event); version bump |
| 1.0.17 | Pointer presses on play controls now call `preventDefault()` before releasing the paused-load guard and starting playback (`242c0ed`, PR #12; version bump `7b0c2cc`) |
| 1.0.16 | Added the `userInteracted` flag: after the user explicitly plays, autoplay `play` events and the late-player safety net no longer re-pause the video (`2cc6a49`, PR #11; version bump `a756a83`) |
| 1.0.15 | Timecode stamping excludes the first 10% and last 10% of a finite video (removing `t` in those bands); pointer guard release tries to play the video (and calls `video.autoplay = false`); `video.autoplay = false` is also set proactively on the late-player path; fatal original-title failures re-enable after 10 minutes (600 000 ms) instead of staying off; error popups removed (`alertError` is a no-op, console logging only) (`1d68384`, `a998406`, `1f23bb3`, PRs #7–#9; version bump `76ba85a`, PR #10) |
| 1.0.14 | Unified `[YEP]` logging with full HTTP error detail (key redacted, hint, snippet); page `XMLHttpRequest` first with `GM_xmlhttpRequest` + youtube.com `Referer` fallback; `403 PERMISSION_DENIED` treated as transient, only `400` api-key-invalid / `401` fatal; seek-while-paused stamps `?t=`; speed-button click, `Shift+K` and Space-on-a-control no longer release the paused-load guard; title/init retry budgets fixed (were double-incremented, ~10 instead of 20) (`f08b551`, PR #6) |
| 1.0.11 | Live streams lock as `Channel — LIVE - Title`; transient original-title failures back off exponentially (30 s … 5 min) instead of disabling the feature; paused-load guard pointer targets narrowed to play controls (the whole control bar no longer releases it), with localized play-label fallback; realm-safe duck-typing for event targets (`e647041`, PR #5) |
| 1.0.9 | Original-title restoration installed from the menu now also watches for later-rendered videos (observer installed on enable, and only once); titles/descriptions overwritten in place by YouTube are re-restored instead of being skipped behind a stale marker; clearing a title lock also clears channel/title state and the primary title lock records them, so an SPA relock can't inherit the previous video's channel; `init()` retry attempts now advance on both the no-video and no-controls paths, so retries terminate instead of looping forever (`037719b`, PR #4) |
| 1.0.8 | Rewritten for `@run-at document-start`: immediate boot (no 1.5 s post-load delay), retry-based init, `MutationObserver`-driven DOM updates and player-appearance safety net for late `<video>` elements, deferred autoplay-block tick, `movie_player.setPlaybackRate` alongside `playbackRate`, title-retry chains from a previous navigation can no longer cancel the new video's lock, `getVideoId()` returns `''` off `/watch`, opt-in original (untranslated) titles via the YouTube Data API v3 with GM-storage key/menu, and the stub-DOM test harness (`tests/test-harness.js`); `package.json` added (`ea8e0e7`, PR #3) |
| 1.0.7 | `@match` broadened from `https://www.youtube.com/watch*` to `*://www.youtube.com/*` so in-page navigation away from watch pages is observed; duplicate-load guard moved before `'use strict'` (`33e44db`, PR #2) |
| 1.0.6 | Initial commit in this repository: 2× speed button, locked `Channel — Nm - Title` tab title, paused load, and timecode URL; `@updateURL`/`@downloadURL`; stale-retry generation guards; delayed-init no longer re-pauses an already-playing video; pause no longer stamps `t=0`/ended/stale-video times; non-watch SPA pages ignored; speed button restored after control-bar re-renders; invalid durations rejected; Ctrl/Cmd/Alt+`K` no longer releases the paused-load guard (`fbc4604`, PR #1) |
| 1.0.5 | Original feature set before this repository's git history (as recorded by the earlier README): timecode URL, 2× speed button, locked `Channel — Nm - Title` tab title, paused load |

`@version` values 1.0.10, 1.0.12, and 1.0.13 never appear in this repository's git history; the page-XHR/403 changes attributed to 1.0.13 in older READMEs shipped in the 1.0.14 source commit (`f08b551`). Commits `1d68384` and `a998406` also still carried `@version 1.0.14` before the 1.0.15 bump, so their popup-removal and 10-minute re-enable changes are listed under 1.0.15. Version 1.0.19 consolidates the 10% timecode band, 10-minute fatal re-enable, popup removal, and SPA state preservation into a single release.