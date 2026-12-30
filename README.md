# YouTube Enhanced Playback

A userscript that enhances YouTube's watch page with quality-of-life
features: a playback-speed button, a cleaner tab title, a paused load,
a shareable timecode URL, and optional restoration of original
(untranslated) video titles/descriptions — all without changing
YouTube's layout beyond adding one small button to the player controls
(and, when opted in, replacing translated text with the original text).

- **File:** [`youtube-enhanced-playback.user.js`](youtube-enhanced-playback.user.js)
- **Version:** 1.0.20 (userscript `@version`); package.json 1.0.20
- **Runs on:** `*://www.youtube.com/*` (`@run-at document-start`). Playback
  features (speed, tab title, paused load, timecode) act only on
  `/watch?v=…` pages; their per-video state is cleared when you navigate away
  (Shorts, Home, …). The opt-in original-title feature also scans title links
  in lists on other YouTube pages while enabled.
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

A small speed button is inserted as the first element of the player's
right-side control bar (`.ytp-right-controls`). Clicking it cycles the
playback rate:

```
2x → 1x → 1.5x → 2x → …
```

- Every new video starts at **2×**; clicking during playback changes the
  speed for the current video only (it resets on the next navigation).
- The speed is re-applied when YouTube loads a new source during
  in-page (SPA) navigation, since YouTube otherwise resets it to 1×.
- `playbackRate` and `defaultPlaybackRate` are both set, and
  `movie_player.setPlaybackRate()` is called when the player element
  exists, so both a fresh `<video>` element and YouTube's own player
  state use the chosen speed.
- If YouTube re-renders the control bar (e.g. entering fullscreen) and
  drops the button, a `MutationObserver` on `<body>` puts it back
  automatically.
- The button drops focus (`blur()`) after a click so pressing Space
  toggles playback instead of re-clicking the button.
- Clicking the speed button does **not** count as a play press; it does
  not release the paused-load guard (see feature 3).

### 2. Cleaner tab title

YouTube's tab title (e.g. `My Video Title - YouTube`) is replaced with:

```
Channel Name — 12m - My Video Title
```

- The channel name and video title are read from the watch page.
- Duration comes from the player's time display, falling back to the
  `<video>` element's metadata. It is shown in whole minutes, rounding
  up a partial minute (`12:01` → `13m`). Malformed durations such as
  `12:99` from a half-rendered player are rejected and retried.
- Live streams (no finite duration) lock as
  `Channel Name — LIVE - My Video Title` instead of retrying forever.
- The title is only locked after **two identical reads 500 ms apart**
  (retrying up to 20 times at 500 ms), so a half-rendered page can't
  produce a wrong title.
- Once locked, a `MutationObserver` on `<head>` restores the title if
  YouTube tries to overwrite it — but only for that same video. After
  navigating to a new video the old lock is dropped, so the script
  never fights YouTube during in-page navigation.
- When the opt-in original-title feature has fetched the original video
  title, the tab title is relocked with the original title instead of
  the possibly machine-translated page title.

Example: watching a 12-minute video titled *“Lo-fi beats to code to”*
by *Chill Channel* gives the tab title:

```
Chill Channel — 13m - Lo-fi beats to code to
```

### 3. Paused load

Videos load **paused** instead of autoplaying; the script blocks
YouTube's autoplay `play()` until you deliberately press play (see the
`userInteracted` note below for later videos in the same page
session).

How it works:

- The script sets `autoplay = false` and pauses the video on load and
  after a source swap, and blocks YouTube's own autoplay `play()` call
  until you deliberately press play.
- A deliberate play is:
  - a **pointer press** on the play button (`.ytp-play-button`), the
    large play button (`.ytp-large-play-button`), the `<video>` itself,
    the miniplayer play button (`.ytp-miniplayer-button`), the autoplay
    toggle button (`.ytp-autonav-toggle-button`), or a `<button>` whose
    `title`/`aria-label` matches a play label (`play`, `abspielen`,
    `reproducir`, `lectura`); or
  - pressing **Space** or lowercase **`k`** while focus is not in an
    input/textarea/select/contenteditable element, without
    Ctrl/Cmd/Alt, and not `Shift+K` (`K`). Space on the speed button or
    anywhere inside the bottom/right control bar does not count.
- Pointer and key listeners run in the **capture phase** so they see
  the press before YouTube does. On a pointer press the script calls
  `preventDefault()`, releases the guard, and tries to start playback
  itself (`video.play()`, plus a best-effort player `postMessage`). The
  autoplay-block pause runs on `setTimeout(0)` and re-checks the guard,
  so a press that clears the guard before that tick wins. On a key
  press the script only releases the guard and lets YouTube's own
  shortcut handler start playback.
- Clicking seek/settings/volume/speed controls, clicking outside the
  player (e.g. a playlist item), `Ctrl/Cmd/Alt+K`, `Shift+K`, and typing
  in inputs/comments do **not** release the guard.
- Once you explicitly play, the script remembers that interaction for
  the rest of the page session (`userInteracted`): later autoplay
  `play` events are no longer blocked and the late-player check no
  longer re-pauses. Later videos in the same session are still paused
  by the initial/source-swap pause step while their paused-load guard
  is active (see Limitations).

### 4. Timecode URL on pause

Pausing writes the current position into the URL as `?t=SECONDS`, e.g.:

```
https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=123
```

- Existing parameters (`list`, `index`, `v`, hash, …) are preserved;
  only `t` is added/updated, via `history.replaceState` (no page
  reload, no extra history entry).
- Copying the URL from the address bar while paused gives a link that
  starts at that exact second (floored to whole seconds).
- The stamp is skipped — URL left untouched — when the pause happens
  before `t=1` (e.g. while a new source is loading) or when the video
  has ended.
- For a finite-duration video, if the position is within the **first
  10%** or **last 10%** of the video (and not already skipped by the
  rules above), any existing `t` parameter is **removed** instead of
  writing a new one, so a pause near the start/end does not create a
  near-useless timestamp. Note that this also removes a `t` from an
  existing shared link if you pause in those bands.
- Seeking **while paused** also updates `t` (a `seeked` event fires
  with no following `pause`), so the copied URL matches the frame you
  are looking at. Seeking while playing does not touch the URL.
- Live streams (non-finite duration) have no 10% band; paused positions
  are stamped normally.
- Timecode URL is not written on non-watch pages, or when the paused
  `<video>` is tagged for a different video id than the current page.

### 5. Original titles (opt-in, off by default)

YouTube sometimes shows machine-translated versions of video titles
(and descriptions). With an optional YouTube Data API v3 key, this
script fetches each video's **original** snippet and puts the original
title/description back — adapted from
[YoutubeAutotranslateCanceler](https://github.com/adriaan1313/YoutubeAutotranslateCanceler)
(MIT, Pierre Couy).

- **Off by default, no key = no network.** Nothing is requested and
  nothing is rewritten until you store a key *and* enable the feature.
- **Enable it:** open the userscript-manager menu (Tampermonkey icon)
  on any YouTube page and choose
  *“YouTube Enhanced Playback: toggle original (untranslated) titles”*.
  It prompts for a YouTube Data API v3 key
  ([get one](https://developers.google.com/youtube/v3/getting-started);
  enable **YouTube Data API v3** and create an API key). The key is
  stored only in your userscript manager's storage on this device and
  sent only to `www.googleapis.com`, as the `key` query parameter of
  the API request (so it is visible in the browser Network tab for
  those requests, but never written to the console log).
- **Toggle behaviour:** invoking the menu item while enabled prompts
  again with the current key pre-filled — paste a new key to replace
  it, or leave the box empty / Cancel to remove the stored key and
  disable the feature. If you disabled it while a key is still stored,
  invoking the menu re-enables it without prompting.
- **What gets restored:** on watch pages, the main video title (`h1`)
  and fullscreen player title, the locked tab title, the main
  description, titles of related/recommended/referenced videos visible
  on the page, and linked-video description blocks. On other YouTube
  pages, title links matching the script's selectors (and any matching
  `#description-text` blocks) are restored while the feature is enabled.
  Restores are **text-only** (`textContent`, no HTML injection).
- **Caching:** snippets are cached per page session (up to 100 entries,
  oldest evicted first). Videos the API does not return (deleted/private)
  are cached as misses, so they are not re-requested unless that cache
  entry is evicted.
- **Requests:** `GET https://www.googleapis.com/youtube/v3/videos?part=snippet&id=<ids>&key=<key>`
  in batches of at most 50 ids, 15 s timeout. The request is made with
  a page `XMLHttpRequest` first (so it carries the youtube.com
  `Referer`/`Origin` that a youtube.com-restricted browser API key
  expects, and shows in the Network tab). Only if that request fails at
  the transport level (throws/network error/timeout) does the script
  fall back to `GM_xmlhttpRequest` with an explicit
  `Referer: https://www.youtube.com/`. An HTTP error response does not
  trigger the fallback.
- **Failure handling:**
  - `400` whose body mentions an API key (e.g. `API key not valid`) or
    `401`: treated as a **fatal** key/API problem. Fetching pauses and
    the feature is marked unavailable; it is automatically re-enabled
    after **10 minutes** (600 000 ms) and can retry on a later scan.
  - `403` (`PERMISSION_DENIED` / “Permission denied on the service.”),
    `429`/quota, other non-fatal HTTP errors (e.g. `404`), `5xx`,
    network errors, timeouts, and malformed or unexpected responses:
    treated as **transient**. The script backs off exponentially
    (30 s, 60 s, 120 s, … capped at 5 minutes) before retrying; a
    successful response resets the backoff. A `403` is deliberately
    **not** treated as an invalid key: it usually means a
    youtube.com-restricted browser key could not be validated from that
    request.
  - A failed request or bad key never breaks the playback features
    (speed, paused load, title, timecode keep working).
- **Logging:** every console message from this script starts with
  `[YEP] ` (filter the console by `[YEP]`). HTTP failures are logged
  with the URL's key redacted (`key=***`), the video ids, the HTTP
  status, Google's reason/message, a response snippet, and a
  plain-English hint; transport failures log the error, redacted URL,
  and video ids. There is **no popup / alert** for errors — details are
  only in those `[YEP]` console lines.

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
| Navigate to Shorts / Home / Subscriptions | Playback features do nothing there and per-video playback state is cleared; original-title scanning continues if enabled |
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

For example, to start videos at 1× instead, set
`DEFAULT_SPEED_INDEX = 0`; to add a 2.5× step, extend `SPEEDS`.

## How it works (internals)

The script is a single IIFE with `'use strict'`. A guard flag
(`window.__YT_ENHANCED_PLAYBACK_LOADED__`) prevents two installed
copies from fighting over the title/speed.

- **Init & SPA handling** — the script runs at `document-start`, so
  `boot()` calls `init(true, 0)` immediately (and `init` simply retries
  until the player exists). When the document is not yet complete, a
  `window` `load` listener also calls `boot()`, but the `booted` flag
  makes that call a no-op. The script also binds `yt-navigate-finish` on
  both `document` and `window` (debounced 300 ms). `init` resolves the current video,
  clears a stale title lock, calls `setupTitleObserver()`, waits for
  `<video>`, resets `speedIndex` to the default, arms the paused-load
  guard for the video, applies the speed, binds per-video listeners
  once (tracked via `dataset.ytEnhancedBound`), pauses for the
  paused-load, and ensures the speed button. The `<video>` wait and the
  `.ytp-right-controls` wait share one retry budget
  (`INIT_MAX_ATTEMPTS = 20`, 500 ms apart; attempts 0–20, ~10 s worst
  case). It then starts the title lock and queues an original-title
  scan.
- **Safety nets** — a debounced `MutationObserver` on
  `documentElement` binds a `<video>` that appears after the init
  retries are exhausted (or never passes through `yt-navigate-finish`);
  a debounced observer on `<body>` (attached on `DOMContentLoaded`)
  re-inserts the speed button if YouTube re-renders the controls.
  Both use the same 300 ms debounce constant.
- **Stale-work guards** — generation counters (`initGeneration`,
  `titleLockGeneration`, `antiTranslateGeneration`) invalidate retry
  timers, fetches, and scans from a previous navigation/key change.
  `dataset.ytBoundVideoId` (re-tagged on `loadedmetadata`, since
  YouTube reuses one `<video>` across navigations) stops old pause
  events from stamping the new page's URL. If the user already played
  during the startup window, `interactedVideoId` stops the initial
  `init` from re-pausing that same video.
- **Per-video listeners** — `pause` and paused `seeked` stamp the
  timecode (with the guards above); `play` enforces the paused load
  while `userInteracted` is false; `loadedmetadata` re-tags the bound
  video id, re-pauses if the guard is armed for the current video, and
  re-applies the speed.
- **Title lock** — `tryLockTitle` retries (up to `MAX_ATTEMPTS = 20`
  × 500 ms) until channel, title, and a valid duration (or live state)
  are readable, requires two identical candidate titles 500 ms apart,
  then locks. A `MutationObserver` on `<head>` re-applies the locked
  title only while that video is still the current one. Durations like
  `12:99` from a half-rendered player are rejected rather than
  converted. `relockTitleWithOriginal` lets an API-fetched original
  title replace the page title in the lock later.
- **Speed button** — created lazily when missing, inserted as the first
  child of `.ytp-right-controls`, styled with a fixed `<style>` element
  (`#yt-enhanced-playback-style`). Clicking cycles the speed, updates
  the label/title/`aria-label`, and blurs the button. `applySpeed`
  writes `playbackRate` and `defaultPlaybackRate` and calls
  `movie_player.setPlaybackRate` when available.
- **Paused-load guard** — capture-phase `pointerdown`/`keydown`
  listeners classify deliberate play inputs (see feature 3).
  `onAutoplayPlay` defers its `pause()` by one tick and re-checks the
  guard, so a user click racing YouTube's own `play` handler is
  honoured. Once `userInteracted` becomes true it stays true for the
  page session (see Limitations).
- **Original titles** — settings are loaded lazily from GM storage
  (key + enabled flag). While active, a `MutationObserver` on
  `body`/`documentElement` queues a throttled scan (350 ms; one pending
  timer max, plus at most one queued rerun if a scan is in flight).
  Scans collect the current watch video id plus ids from title links,
  fetch uncached ids in batches of ≤ 50, cache results (including
  negative misses), and restore text with `textContent`, using
  `dataset` markers that still re-restore when YouTube overwrites a
  restored node in place. Application of restored text is skipped if
  the key/generation changed mid-flight.
- **Logging** — every console message goes through `yepLog` /
  `yepWarn` / `yepError` and starts with `[YEP] `. API keys are
  redacted from logged URLs. `alertError()` exists but is an empty
  no-op; no popups are shown.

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
  retried; original-title scan/API errors are caught and logged).
- The speed choice is per-video and is not remembered across
  navigations or reloads.
- After the first explicit play in a page session, `userInteracted`
  stays true: later `play` events are not blocked and the safety-net
  observer no longer re-pauses. New videos still get the
  init/`loadedmetadata` pause while their paused-load guard is armed,
  but autoplay `play()` events after that are not re-blocked.
- Returning to the same video id as the last explicit play
  (`interactedVideoId`), without passing through a non-watch page, does
  not re-arm the guard: `interactedVideoId === videoId` makes `init` set
  `pausedLoadVideoId = null`, so that video is not re-paused.
- The timecode is written on **pause** (and on seek while paused) only
  — not continuously — to avoid URL churn while playing. Pausing or
  seeking within the first/last 10% removes `t` from the URL (see
  feature 4).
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

Version numbers match `@version` in `youtube-enhanced-playback.user.js`; commit hashes identify the source change and version bump.

| Version | Notes |
| --- | --- |
| 1.0.19 | Timecode URL 10% start/end bands remove `?t` (instead of stamping); fatal API errors (400/401) auto re-enable after 10 min; removed error popups (console-only `[YEP]` logging); `history.replaceState` preserves YouTube SPA state; fatal/transient backoff state cleanly separated; regression tests for timecode bands and fatal retry flow |
| 1.0.20 | Speed button survives SPA navigation (`appendChild` instead of `insertBefore`); title lock cleared on navigate via `init()`; paused-load guard null-safe against missing `interactedVideoId`; debounced button re-check reduced flicker (800 ms + visible check); API key prompt robust against `window.prompt` throws in private browsers; regression tests pass (124/124) |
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
