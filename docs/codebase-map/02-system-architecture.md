# System Architecture

## Overview (CONFIRMED)

The system is a **client-only browser userscript** with one optional external
service. It has no server, no build pipeline, and no database.

- **Deployment boundary 1 — YouTube watch page (browser):** the userscript
  IIFE runs at `document-start`, manipulates the page DOM, listens to DOM/
  keyboard/pointer events, observes mutations, and edits the URL with
  `history.replaceState`.
- **Deployment boundary 2 — userscript manager sandbox:** provides persistent
  GM storage (two keys), the menu command, and `GM_xmlhttpRequest`.
- **Deployment boundary 3 — Google:** YouTube Data API v3
  (`www.googleapis.com/youtube/v3/videos`), contacted only when the user enables
  original-title restoration.

## Components

### Boot and SPA controller (`youtube-enhanced-playback.user.js:1466-1652`)

- `boot()` runs at script load (`youtube-enhanced-playback.user.js:1603-1616`).
- `init(resetSpeed, attempt, generation)` resolves the current watch page,
  resets per-video state, applies speed, binds video listeners, pauses for the
  paused-load, ensures the speed button, locks the title, and queues an
  original-title scan (`youtube-enhanced-playback.user.js:1475-1537`).
- Retries: 20 retries (attempts 0-20), 500 ms apart, shared by the `<video>` and
  control-bar waits (`youtube-enhanced-playback.user.js:42-43`, `1468-1473`,
  `1500-1507`, `1527-1533`).
- SPA navigation: `yt-navigate-finish` on `document` and `window`, debounced
  300 ms (`youtube-enhanced-playback.user.js:40`, `1542-1553`).
- Safety-net `MutationObserver` on `documentElement` catches late `<video>`
  elements after retries end (`youtube-enhanced-playback.user.js:1622-1651`).

### Speed control (`youtube-enhanced-playback.user.js:1187-1274`)

- `applySpeed(video)` sets `playbackRate` and `defaultPlaybackRate`, and calls
  `movie_player.setPlaybackRate` when present
  (`youtube-enhanced-playback.user.js:1222-1232`).
- `ensureSpeedButton()` creates/inserts `#custom-speed-button` as the first child
  of `.ytp-right-controls` and wires the click cycle
  (`youtube-enhanced-playback.user.js:1241-1274`).
- A body observer re-inserts the button if YouTube re-renders the controls
  (`youtube-enhanced-playback.user.js:1558-1568`).

### Paused-load guard (`youtube-enhanced-playback.user.js:1324-1464`)

- `onAutoplayPlay` blocks YouTube's autoplay `play` event by pausing on the
  next tick, unless a genuine user interaction cleared the guard first
  (`youtube-enhanced-playback.user.js:1324-1341`).
- `clearPausedLoadOnUserPlay` (capture `pointerdown`) and
  `clearPausedLoadOnUserKey` (capture `keydown`) release the guard only for
  deliberate play inputs (`youtube-enhanced-playback.user.js:1367-1435`).

### Title locker (`youtube-enhanced-playback.user.js:317-459`)

- `tryLockTitle` retries until channel, title, and (unless live) a valid
  duration exist, then requires two identical candidate titles 500 ms apart
  before writing `document.title` and recording the lock
  (`youtube-enhanced-playback.user.js:391-459`).
- A head `MutationObserver` restores the locked title while the same video is
  still current (`youtube-enhanced-playback.user.js:354-371`).

### Timecode stamper (`youtube-enhanced-playback.user.js:1278-1322`)

- `stampTimecode(video)` runs on `pause` and on `seeked` while paused; it guards
  on position/ended/page/video-id and updates `?t=` with
  `history.replaceState` (`youtube-enhanced-playback.user.js:1281-1322`).

### Original-title enricher (`youtube-enhanced-playback.user.js:461-1185`)

- Opt-in via userscript-manager menu; key and enabled flag live in GM storage
  (`youtube-enhanced-playback.user.js:47-48`, `1109-1185`).
- Throttled mutation scans collect video ids from the page, fetch missing
  snippets in batches of ≤50 from YouTube Data API v3 (page XHR first, GM
  fallback), cache results, and restore titles/descriptions text-only
  (`youtube-enhanced-playback.user.js:658-836`, `884-1087`).
- Failures are classified fatal (400 api-key / 401) vs. transient (403, 429,
  5xx, network), with exponential backoff from 30 s to 5 min (or a 10-minute
  re-enable window after fatal) (`youtube-enhanced-playback.user.js:591-641`).

### Logging (`youtube-enhanced-playback.user.js:54-163`)

- All output goes through `yepLog`/`yepWarn`/`yepError` with prefix `[YEP] `
  (`youtube-enhanced-playback.user.js:66-84`).
- `alertError()` exists but is an empty no-op (`youtube-enhanced-playback.user.js:86-89`).
- API keys are redacted from log URLs (`youtube-enhanced-playback.user.js:703-705`).

## Data stores

| Store | Location | Contents | Lifetime |
| --- | --- | --- | --- |
| GM storage | Userscript manager | `youtubeEnhancedPlayback.youtubeDataApiKey`, `ytEnhancedPlayback.originalTitlesEnabled` | Persistent until key deleted / user clears manager storage |
| Snippet cache | In-memory `Map` | `videoId -> {title, description, channelTitle}` or `null` for misses, max 100 entries | Page session |
| Per-video state | In-memory closure variables | speed index, title lock fields, paused-load flags, generation counters | Page session |
| DOM markers | `dataset` on links/description/video | `ytEnhancedBound`, `ytBoundVideoId`, `ytEnhancedOriginalTitle`, `ytEnhancedOriginalDescription` | Lifetime of DOM node |
| URL `?t=` | Browser history (replaceState) | Current playback second on pause | Until replaced by script/YouTube/navigation |

## External dependencies

| Dependency | Direction | Used by |
| --- | --- | --- |
| YouTube DOM / player | Read/write | Every feature |
| `history.replaceState`, `URL`, `XMLHttpRequest`, `MutationObserver` | Browser APIs | Timecode, original titles, DOM resilience |
| Userscript manager (`GM.*`, `GM_registerMenuCommand`, `GM_xmlhttpRequest`) | Host API | Original-title settings, menu, fallback transport |
| `https://www.googleapis.com/youtube/v3/videos` | HTTPS GET | Original-title restoration (opt-in only) |

## Diagram

See [02-system-architecture.mmd](./02-system-architecture.mmd), also embedded
below. Groups follow deployment boundaries; external systems use stadium
shapes; data stores use cylinders.

```mermaid
flowchart TB
  subgraph Browser["Browser — youtube.com watch page"]
    subgraph Script["youtube-enhanced-playback.user.js (IIFE, document-start)"]
      Boot["Boot & SPA controller<br/>init / debouncedInit"]
      Speed["Speed control<br/>speedIndex / applySpeed / button"]
      Pause["Paused-load guard<br/>pausedLoadVideoId / capture listeners"]
      Title["Title locker<br/>tryLockTitle / head observer"]
      Timecode["Timecode stamper<br/>stampTimecode"]
      Orig["Original-title enricher<br/>scan / fetch / restore"]
      Log["[YEP] logging"]
    end
    YTDOM["YouTube watch page DOM & player"]
    Hist["history.replaceState"]
    XHR["Page XMLHttpRequest"]
  end

  subgraph Mgr["Userscript manager sandbox"]
    GMStore[("GM storage<br/>API key + enabled flag")]
    GMXhr(["GM_xmlhttpRequest"])
    Menu["GM menu command"]
  end

  API(["www.googleapis.com<br/>YouTube Data API v3"])

  YTDOM -->|"yt-navigate-finish / DOM mutations"| Boot
  Boot -->|"await video, controls"| Speed
  Boot -->|"pause, bind listeners"| Pause
  Boot -->|"lock tab title"| Title
  Boot -->|"queue scan"| Orig
  Speed -->|"playbackRate, defaultPlaybackRate, setPlaybackRate"| YTDOM
  YTDOM -->|"play event"| Pause
  YTDOM -->|"capture pointerdown / keydown"| Pause
  YTDOM -->|"pause / seeked events"| Timecode
  Timecode -->|"replaceState ?t="| Hist
  Title -->|"document.title"| YTDOM
  Orig -->|"textContent restore, dataset markers"| YTDOM
  Orig <-->|"getValue / setValue / deleteValue"| GMStore
  Menu -->|"toggle command"| Orig
  Orig -->|"primary transport"| XHR
  Orig -.->|"fallback transport"| GMXhr
  XHR -->|"HTTPS GET videos.list"| API
  GMXhr -->|"HTTPS GET fallback with Referer"| API
  API -->|"JSON snippets / error status"| Orig
  Orig --> Log
  Boot --> Log
```
