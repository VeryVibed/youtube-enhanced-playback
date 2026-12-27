# YouTube Enhanced Playback

A userscript that enhances YouTube's watch page with quality-of-life
features: a playback-speed button, a cleaner tab title, a paused load,
a shareable timecode URL, and optional restoration of original
(untranslated) video titles/descriptions — all without changing
YouTube's own UI beyond adding one small button to the player controls.

- **File:** [`youtube-enhanced-playback.user.js`](youtube-enhanced-playback.user.js)
- **Version:** 1.0.15
- **Runs on:** `*://www.youtube.com/*` (document-start), but only acts
  on `/watch?v=…` pages; all per-video state is cleared when you
  navigate away (Shorts, Home, …)
- **Requires:** a userscript manager such as
  [Tampermonkey](https://www.tampermonkey.net/) or
  [Violentmonkey](https://violentmonkey.github.io/)
- **Permissions:** GM storage + `GM_xmlhttpRequest` to
  `www.googleapis.com`, used **only** by the opt-in original-title
  feature (see below). With no API key stored the script makes no
  network requests and stores nothing beyond what your manager keeps
  for other scripts. (Since 1.0.13 the request itself is a page
  `XMLHttpRequest` — like the original script — with
  `GM_xmlhttpRequest` only as a fallback; see “Logging” below.)

## Features

### 1. Speed button (defaults to 2×)

A small `2x` button is inserted at the left of the player's right-side
controls (next to settings/fullscreen). Clicking it cycles the playback
rate:

```
2x → 1x → 1.5x → 2x → …
```

- Every new video starts at **2×**; clicking during playback changes
  the speed for the current video only (it resets on the next navigation).
- The speed is re-applied when YouTube loads a new source during
  in-page (SPA) navigation, since YouTube otherwise resets it to 1×.
- Both `playbackRate` and `defaultPlaybackRate` are set, so a fresh
  `<video>` element YouTube injects inherits the chosen speed.
- If YouTube re-renders the control bar (e.g. entering fullscreen) and
  drops the button, a `MutationObserver` puts it back automatically.

### 2. Cleaner tab title

YouTube's tab title (e.g. `My Video Title - YouTube`) is replaced with:

```
Channel Name — 12m - My Video Title
```

- The channel name and video title are read from the watch page.
- The duration is shown in whole minutes, rounding up a partial minute
  (`12:01` → `13m`). It is read from the player's time display, falling
  back to the `<video>` element's metadata. Live streams (no finite
  duration) lock as `Channel — LIVE - Title` instead.
- The title is only locked after **two identical reads 500 ms apart**,
  so a half-rendered page can't produce a wrong title.
- Once locked, a `MutationObserver` on `<head>` restores the title if
  YouTube tries to overwrite it — but only for that same video. After
  navigating to a new video the old lock is dropped, so the script
  never fights YouTube during in-page navigation.

Example: watching a 12-minute video titled *“Lo-fi beats to code to”*
by *Chill Channel* gives the tab title:

```
Chill Channel — 12m - Lo-fi beats to code to
```

### 3. Paused load

Videos load **paused** instead of autoplaying. Playback starts only
when you explicitly press play — clicking/tapping the play button or
the video, or pressing Space or `K`.

How it works:

- The script sets `autoplay = false` and pauses the video on load,
  and blocks YouTube's own autoplay `play()` call for that video.
- Capture-phase `pointerdown`/`keydown` listeners run *before*
  YouTube handles your click or keypress, so a deliberate play always
  wins over the autoplay block.
- Browser shortcuts such as Ctrl/Cmd/Alt+`K` do **not** count as a
  play press, and typing in inputs/comments is ignored. Likewise,
  `Shift+K`, clicking the speed button (or seek/settings/volume
  controls), and Space with focus inside the control bar do **not**
  release the guard — only an explicit play (play button, video,
  Space/`k` outside controls) does.

### 4. Timecode URL on pause

Pausing (or letting the video end via pause-space) writes the current
position into the URL as `?t=SECONDS`, e.g.:

```
https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=123
```

- Existing parameters (`list`, `index`, hash, …) are preserved; only
  `t` is added/updated, via `history.replaceState` (no page reload,
  no extra history entry).
- Copying the URL from the address bar while paused gives a link that
  starts at that exact second.
- The stamp is skipped when the pause happens at `t=0` (e.g. while a
  new source is loading) or at the end of the video, so shared `?t=`
  deep links are never clobbered.
- Seeking **while paused** also updates `t` (a `seeked` event fires
  with no following `pause`), so the copied URL matches the frame you
  are looking at. Seeking while playing does not touch the URL.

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
  ([get one](https://developers.google.com/youtube/v3/getting-started),
  enable **YouTube Data API v3**, create an API key). The key is stored
  only in your userscript manager's storage on this device and sent
  only to `www.googleapis.com`.
- **Toggle behaviour:** invoking the menu item again while enabled
  prompts again — paste a (new) key to keep/replace it, or leave the
  box empty / Cancel to remove the stored key and disable the feature.
  If you disabled it with a stored key, invoking the menu re-enables it.
- **What gets restored:** the main video title (and fullscreen title),
  the locked tab title, the main description, and titles of
  related/referenced videos visible on the page. Restores are
  text-only (no HTML injection), snippets are cached per session
  (deleted/private videos are cached as misses and never re-requested),
  and a failed request (bad key/quota/offline) disables fetching for
  that session instead of retrying — the rest of the script keeps
  working either way. (Since 1.0.13 a `403 PERMISSION_DENIED` /
  “Permission denied on the service.” is treated as transient rather
  than “invalid key”: it usually means a youtube.com-restricted
  browser key could not be validated from a background request.
  Requests now go through a page `XMLHttpRequest` first — visible in
  the Network tab — with `GM_xmlhttpRequest` as a fallback.)
- **Logging:** every console message from this script starts with
  `[YEP]` (filter the console by `[YEP]`). On any error the script
  logs the full explanation there — request URL with the API key
  **redacted** (`key=***`), video ids, transport, HTTP status,
  Google’s reason/message, a response snippet and a hint — and shows
  one generic popup: *“YouTube Enhanced Playback: an error occurred.
  Please open the browser console (F12) and look for the [YEP] log
  messages for details.”* The popup is throttled to once a minute so
  a flapping network cannot stack dialogs.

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
| Click the play button / video, or press Space / `K` | Playback starts (the paused-load guard is released) |
| Click the `2x` speed button | Cycles `2x → 1x → 1.5x → 2x` for the current video |
| Pause mid-video | URL gains/updates `?t=<seconds>` — copy it to share that moment |
| Navigate to another video in-page (SPA) | Speed resets to 2×, new video loads paused, title lock moves to the new video |
| Navigate to Shorts / Home / Subscriptions | Script does nothing there — all per-video state is cleared |

## How it works (internals)

The script is a single IIFE with `'use strict'`. A guard flag
(`window.__YT_ENHANCED_PLAYBACK_LOADED__`) prevents two installed
copies from fighting over the title/speed.

- **Init & SPA handling** — the script runs at `document-start`, so
  boot `init()` runs immediately (the first call simply retries until
  the player exists) and on YouTube's `yt-navigate-finish` event
  (debounced 300 ms). It binds listeners to the `<video>` element once
  (tracked via `dataset.ytEnhancedBound`), applies the speed, pauses
  for the paused-load, ensures the button, and starts the title lock.
  A debounced `MutationObserver` safety net on the document element
  binds a `<video>` that appears after the init retries are exhausted
  (or never passes through `yt-navigate-finish`).
- **Stale-work guards** — generation counters (`initGeneration`,
  `titleLockGeneration`) invalidate retry timers from a previous
  navigation, so a slow retry from the old video can never act on the
  new one. If the play already happened during the startup window,
  `interactedVideoId` stops the delayed init from re-pausing you.
- **Per-video listeners** — `pause` stamps the timecode (with the
  `t=0`/`ended`/wrong-page checks above; the element is tagged with
  `dataset.ytBoundVideoId` and re-tagged on `loadedmetadata`, since
  YouTube reuses one `<video>` across navigations), `play` enforces
  the paused load, and `loadedmetadata` re-applies speed + paused
  state after YouTube swaps the source.
- **Title lock** — `tryLockTitle` retries ( up to 20 × 500 ms) until
  channel, title, and a valid duration are all readable, requires two
  identical candidate titles 500 ms apart, then locks. A
  `MutationObserver` on `<head>` re-applies the locked title only
  while that video is still the current one. Durations like `12:99`
  from a half-rendered player are rejected rather than converted.
- **Speed button** — created once, inserted as the first child of
  `.ytp-right-controls`, styled with a fixed `<style>` element
  (`#yt-enhanced-playback-style`). Clicking cycles the speed, blur()
  after click so Space toggles play instead of re-clicking the
  button. A debounced observer on `<body>` re-inserts it if YouTube
  re-renders the controls.

## Customisation

A few constants at the top of the script control behaviour:

| Constant | Default | Meaning |
| --- | --- | --- |
| `SPEEDS` | `[1, 1.5, 2]` | Speeds the button cycles through |
| `DEFAULT_SPEED_INDEX` | `2` | Index into `SPEEDS` for each new video (2 → `2x`) |
| `BUTTON_ID` | `'custom-speed-button'` | DOM id of the speed button |
| `NAVIGATE_DEBOUNCE_MS` | `300` | Debounce for SPA navigation handling |
| `MAX_ATTEMPTS` | `20` | Title-lock retries (500 ms apart) |

For example, to start videos at 1× instead, set
`DEFAULT_SPEED_INDEX = 0`; to add a 2.5× step, extend `SPEEDS`.

## Limitations

- Only applies to full watch pages (`/watch?v=…`). It intentionally
  does nothing on Shorts, Home, embeds, or the homepage player.
- Relies on YouTube's current DOM (`.ytp-right-controls`,
  `.ytp-time-duration`, watch-page title/channel elements). If
  YouTube changes its markup, the title/button may need selector
  updates — the script fails soft (missing pieces are simply skipped
  or retried, never throwing).
- The speed choice is per-video and is not remembered across
  navigations or reloads.
- The timecode is written on **pause** (and on seek-while-paused)
  only (not continuously), by design, to avoid URL churn while playing.

## License

No license file has been added to this repository yet.

## Version history

| Version | Notes |
| --- | --- |
| 1.0.14 | Unified `[YEP]` logging: every console message is prefixed, errors log full request/response detail (key redacted) with a plain-English hint, and any error shows the same generic “check the console” popup (throttled 60 s); seek-while-paused stamps `?t=`; speed-button click, `Shift+K` and Space-on-a-control no longer release the paused-load guard; title/init retry budgets fixed (were double-incremented, ~10 instead of 20) |
| 1.0.15 | Timecode stamping excludes first 10% and last 10% of video duration; on guard release, attempts to play the video if ready; `video.autoplay = false` set proactively; commit 1f23bb3 "initial" playback fix and related improvements |
| 1.0.13 | Original-title requests now use a page `XMLHttpRequest` first (like the original YoutubeAutotranslateCanceler, so youtube.com-restricted browser keys validate and the request shows in the Network tab), `GM_xmlhttpRequest` fallback with an explicit youtube.com Referer; `403 PERMISSION_DENIED` (“Permission denied on the service.”) is transient, not fatal — only `400` api-key-invalid / `401` latch the feature off |
| 1.0.9 | Original-title restoration installed from the menu now also watches for later-rendered videos (observer installed on enable, and only once); titles/descriptions overwritten in place by YouTube are re-restored instead of being skipped behind a stale marker; clearing a title lock also clears channel/title state and the primary title lock records them, so an SPA relock can't inherit the previous video's channel; `init()` retry attempts now advance on both the no-video and no-controls paths, so retries terminate instead of looping forever |
| 1.0.7 | `@run-at document-start` + immediate boot (no 1.5s post-load delay, raced autoplay less); deferred autoplay-block tick so YouTube's own play-button `play` event after a real click is honoured; `movie_player.setPlaybackRate` driven alongside the `playbackRate` property; title-retry chains from a previous navigation can no longer cancel the new video's lock; player-appearance safety net for late `<video>` elements; `getVideoId()` returns `''` off `/watch` so stale locks can't match a non-watch page |
| 1.0.6 | Added `@updateURL`/`@downloadURL`; stale-retry generation guards; delayed-init no longer re-pauses an already-playing video; pause no longer stamps `t=0`/ended/stale-video times; non-watch SPA pages ignored; speed button restored after control-bar re-renders; invalid durations rejected; Ctrl/Cmd/Alt+`K` no longer releases the paused-load guard |
| 1.0.5 | Original: timecode URL, 2× speed button, locked `Channel — Nm - Title` tab title, paused load |
