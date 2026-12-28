# Flow 1 — Watch page boot and speed control

Archetype strategy: **Frontend application** — start from the visible result
(speed applied at 2x, speed button present) and trace backward to the boot and
DOM-binding code. Diagram: [watch-page-boot-and-speed.mmd](./watch-page-boot-and-speed.mmd)

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser / Userscript manager
    participant S as Userscript IIFE
    participant I as init()
    participant D as YouTube DOM
    participant U as User

    B->>S: inject at document-start (lines 7-8)
    S->>S: guard __YT_ENHANCED_PLAYBACK_LOADED__ (29-30)
    S->>D: register yt-navigate-finish, capture pointerdown/keydown, observers (1542-1651)
    S->>I: boot() -> init(true, 0) (1603-1616)
    I->>I: bump initGeneration, getVideoId()/isWatchPage()
    alt not /watch?v=
        I-->>S: clear title lock & paused state, return (1488-1493)
    else watch page
        I->>D: querySelector('video')
        alt no video yet
            I-->>I: retry every 500 ms, shared max 20 attempts (1468-1473, 1500-1507)
        else video found
            I->>D: reset speedIndex=2, mark pausedLoadVideoId (1514-1517)
            I->>D: applySpeed: playbackRate=2, defaultPlaybackRate=2, setPlaybackRate(2) (1222-1232)
            I->>D: ensureVideoListeners: pause/seeked/play/loadedmetadata, autoplay=false (1437-1464)
            I->>D: pause() while pausedLoadVideoId matches (1522-1525)
            I->>D: ensureSpeedButton() on .ytp-right-controls
            alt controls missing
                I-->>I: retry every 500 ms, shared max 20 attempts, resetSpeed=false (1527-1533)
            else controls found
                I->>D: insert #custom-speed-button as first child, label 2x (1241-1274)
            end
            I->>I: tryLockTitle(videoId, 0) (1535)
            I->>I: queueAntiTranslateScan() (1536)
        end
    end
    U->>S: click speed button
    S->>D: cycle speedIndex, applySpeed, sync label, blur (1253-1266)
    D->>S: body mutation -> debouncedEnsureButton (300 ms)
    S->>D: re-insert button if missing (1558-1568)
```

## Trigger

- Userscript manager injects the script on any `*://www.youtube.com/*` page at
  `document-start` (`youtube-enhanced-playback.user.js:7-8`).
- `boot()` runs at top level; it calls `init(true, 0)` once, immediately, and
  also registers `boot` for `window` `load` when `document.readyState` is not
  `complete` (`youtube-enhanced-playback.user.js:1603-1616`). `booted` guards
  against the second call.
- `yt-navigate-finish` on `document` and `window` schedules debounced
  `init(true, 0)` (`youtube-enhanced-playback.user.js:1542-1553`).
- Debounced `MutationObserver`s can also call `ensureSpeedButton` / `init`-like
  binding: body observer (`youtube-enhanced-playback.user.js:1558-1568`) and
  `documentElement` observer (`youtube-enhanced-playback.user.js:1622-1651`).

## Path — CONFIRMED

1. **Duplicate guard.** The IIFE returns immediately if
   `window.__YT_ENHANCED_PLAYBACK_LOADED__` is already set; otherwise sets it
   (`youtube-enhanced-playback.user.js:27-32`).
2. **Constants and state.** `SPEEDS = [1, 1.5, 2]`, `DEFAULT_SPEED_INDEX = 2`,
   `NAVIGATE_DEBOUNCE_MS = 300`, `MAX_ATTEMPTS = 20`, `INIT_MAX_ATTEMPTS = 20`,
   `INIT_RETRY_MS = 500` (`youtube-enhanced-playback.user.js:36-43`).
3. **Listeners registered before boot.**
   - `yt-navigate-finish` on `document` and `window`
     (`youtube-enhanced-playback.user.js:1552-1553`).
   - Body observer for the speed button attached inside a `DOMContentLoaded`
     listener (`youtube-enhanced-playback.user.js:1563-1568`).
   - Capture-phase `pointerdown`/`keydown` on `document`
     (`youtube-enhanced-playback.user.js:1572-1573`).
   - Original-title menu command and settings load
     (`youtube-enhanced-playback.user.js:1577-1595`).
   - `documentElement` observer for late players
     (`youtube-enhanced-playback.user.js:1650-1651`).
4. **`boot()` -> `init(true, 0)`** (`youtube-enhanced-playback.user.js:1604-1608`).
5. **`init` generation and page check.** Attempt `0` bumps `initGeneration`
   (`youtube-enhanced-playback.user.js:1478-1482`). `getVideoId()` returns `''`
   unless `pathname === '/watch'` with a `v` query param
   (`youtube-enhanced-playback.user.js:266-270`). `isWatchPage()` requires both
   (`youtube-enhanced-playback.user.js:272-276`). Off watch pages, `init` calls
   `clearTitleLock()`, nulls `pausedLoadVideoId` and `interactedVideoId`, and
   returns (`youtube-enhanced-playback.user.js:1488-1493`).
6. **Stale lock and title observer.** Clears the lock if it belongs to another
   video, then `setupTitleObserver()` (`youtube-enhanced-playback.user.js:1495-1498`).
7. **Wait for `<video>`.** `document.querySelector('video')`; if absent and
   `attempt < 20`, schedules `init(resetSpeed, attempt + 1, generation)` in
   500 ms, guarded by `generation !== initGeneration`
   (`youtube-enhanced-playback.user.js:1468-1473`, `1500-1507`).
8. **Per-video reset.** Only when `resetSpeed` is true: `speedIndex = 2` and
   `pausedLoadVideoId = interactedVideoId === videoId ? null : videoId`
   (`youtube-enhanced-playback.user.js:1514-1517`). Retries pass `resetSpeed`
   false for controls, so a user-picked speed is not clobbered
   (`youtube-enhanced-playback.user.js:1527-1531`).
9. **Apply speed.** `applySpeed(video)` writes `video.playbackRate` and
   `video.defaultPlaybackRate` from `SPEEDS[speedIndex]`, then calls
   `movie_player.setPlaybackRate(rate)` if `#movie_player` exists
   (`youtube-enhanced-playback.user.js:1222-1232`, `1519`).
10. **Bind video listeners once.** `ensureVideoListeners(video)` returns if
    `video.dataset.ytEnhancedBound` is set. Otherwise sets `video.autoplay = false`,
    `dataset.ytBoundVideoId = getVideoId()`, registers `pause`, `seeked`, `play`,
    and `loadedmetadata`, and sets `dataset.ytEnhancedBound = 'true'`
    (`youtube-enhanced-playback.user.js:1437-1464`). The `loadedmetadata`
    handler re-tags `ytBoundVideoId`, re-asserts paused load, and re-applies
    speed (`youtube-enhanced-playback.user.js:1449-1461`).
11. **Pause for paused load.** If `pausedLoadVideoId === videoId`, sets
    `video.autoplay = false` and calls `video.pause()`
    (`youtube-enhanced-playback.user.js:1522-1525`).
12. **Ensure speed button.** If `ensureSpeedButton()` returns false (no
    `.ytp-right-controls`), retries like step 7 with `resetSpeed = false`
    (`youtube-enhanced-playback.user.js:1527-1533`). On success:
    - `ensureButtonStyles()` injects `<style id="yt-enhanced-playback-style">`
      once (`youtube-enhanced-playback.user.js:1189-1220`).
    - `ensureSpeedButton` finds `.ytp-right-controls`, creates
      `<button id="custom-speed-button" class="ytp-button" type="button">` if
      missing, and moves it to be `controls.firstChild`
      (`youtube-enhanced-playback.user.js:1241-1274`).
    - Click handler: `event.stopPropagation()`, `speedIndex = (speedIndex + 1) % SPEEDS.length`,
      `applySpeed(document.querySelector('video'))`, `syncButtonLabel(button)`,
      `button.blur()` (`youtube-enhanced-playback.user.js:1253-1266`,
      `1234-1239`).
13. **Title and original-title kick-off.** `tryLockTitle(videoId, 0)` and
    `queueAntiTranslateScan()` (`youtube-enhanced-playback.user.js:1535-1536`).
14. **Ongoing repairs.**
    - Body observer: `debouncedEnsureButton` (300 ms) re-inserts the button when
      `.ytp-right-controls` re-renders (`youtube-enhanced-playback.user.js:1558-1568`).
    - `documentElement` observer: `debouncedPlayerCheck` (300 ms) binds a late
      `<video>`, applies speed, ensures autoplay false/pause, queues scan,
      locks title, ensures button (`youtube-enhanced-playback.user.js:1622-1651`).

## Data touched

| Value | Where it is stored | Which flow writes it |
| --- | --- | --- |
| `__YT_ENHANCED_PLAYBACK_LOADED__` | `window` (in-memory) | Flow 1 (script eval, `29-30`) |
| `speedIndex` | IIFE closure | Flow 1: reset in `init` (`1514-1515`), click cycle (`1260`), safety net preserves |
| `video.playbackRate`, `defaultPlaybackRate`, `autoplay` | DOM element | Flow 1 (`1224-1227`, `1440`, `1523`) |
| `#custom-speed-button`, `#yt-enhanced-playback-style` | Page DOM | Flow 1 (`1192-1219`, `1249-1271`) |
| `video.dataset.ytEnhancedBound`, `ytBoundVideoId` | DOM element | Flow 1 (`1438-1441`, `1463`), Flow 4 re-tags on `loadedmetadata` (`1453`) |
| `initGeneration` | IIFE closure | Flow 1 (`1479`, `1631`) |
| `pausedLoadVideoId`, `interactedVideoId` | IIFE closure | Flow 1 (`1516`), Flow 2 (guard release) |
| `titleRetryTimer` etc. | IIFE closure | Flow 3 |

No GM storage or network write occurs in this flow.

## Failure modes — CONFIRMED from code, not observed

| Failure | What the code does | What the user sees |
| --- | --- | --- |
| Script loaded twice | Second copy returns at the guard (`29-30`) | No duplicate button/listeners (harness TEST 5, `tests/test-harness.js:488-498`) |
| Page is not `/watch?v=...` | `init` clears title/paused state and returns (`1488-1493`); speed/player observers skip off-watch (`1559`, `1623`) | Playback features make no changes on Shorts/Home/embeds; the opt-in original-title feature can still rewrite list title links there (Flow 5) |
| `<video>` never appears | Stops retrying after 20 attempts (≈10 s wall clock) (`1500-1506`, `43`) | No speed applied, no title lock, no button? — controls retry is never reached because `init` returned before `ensureSpeedButton`; button absent |
| `.ytp-right-controls` never appears | Video gets speed + listeners, then `ensureSpeedButton` false -> retries 20 times with `resetSpeed=false`, then returns (`1527-1533`) | Video plays at 2x, but no speed button; title lock is never called (`tryLockTitle` is after the controls check at `1535`), so tab title is not rewritten |
| YouTube replaces `.ytp-right-controls` after boot (e.g. fullscreen) | Body observer calls `ensureSpeedButton` if missing (`1558-1568`) | Button re-inserted |
| `DOMContentLoaded` already fired before script runs | Body observer registration is inside a `document.addEventListener('DOMContentLoaded', ...)` callback that never runs (`1564-1568`) | Button is created at init; if YouTube later re-renders controls, it is gone until next `init`/safety-net pass (`1648`) |
| `document.body` is null at `DOMContentLoaded` | Observer is never attached (`1565-1567`) | Same as above |
| `#movie_player` missing | `applySpeed` checks `if (player && player.setPlaybackRate)` (`1230-1231`) | Speed still applied through `playbackRate` properties (TEST 6, `tests/test-harness.js:500-507`) |
| `video` element not present when `init` runs, but appears after retries stop | Safety-net observer calls `debouncedPlayerCheck`; if unbound it bumps `initGeneration` and binds (`1622-1651`) | Speed/listeners/title lock happen late (TEST 4, `tests/test-harness.js:470-486`) |
| `applySpeed` throws? | No try/catch around property writes; `setPlaybackRate` call is guarded only by existence of function | Uncaught error would abort remaining `init` steps (`ensureVideoListeners`, pause, button, title) — silent to user except console |

## What is NOT in this flow

- Speed is **not persisted** between videos or reloads: every genuine init
  resets `speedIndex` to 2 (`1514-1515`; README `README.md:38-39`, `400-401`).
- No speed UI customization; `SPEEDS`/`DEFAULT_SPEED_INDEX` are constants
  (`36-37`; README `README.md:279-280`, `292-293`).
- No player/API fallback if `movie_player` lacks `setPlaybackRate`; the raw
  `video.playbackRate` writes are the only mechanism (`1222-1232`).
- The speed button does not release the paused-load guard — that is flow 2, and
  the click handler deliberately omits any interaction flag (`1253-1266`,
  comment at `1255-1259`; TEST 19, `tests/test-harness.js:813-838`).
- No retry logic for `ensureButtonStyles` if `document.head` and
  `document.documentElement` are both null (`1219`); unreachable in normal pages.

## Observations — INFERRED, not verified at runtime

- The video and control-bar waits share one `INIT_MAX_ATTEMPTS = 20` retry
  budget: `init` advances the same `attempt` counter on either retry path
  (`1502-1505`, `1528-1531`), so boot gives up after at most 20 retries
  (attempts 0..20, ~10 s) in total, not per stage.
- `boot()` calls `init(true, 0)` while `document.readyState` is not complete;
  the `load` listener calls `boot` again but `booted` is already true
  (`1604-1616`).
- The `DOMContentLoaded` callback is installed unconditionally; with
  `@run-at document-start` it should fire after listeners are attached, so the
  late-injection gap only matters if a manager ignores `@run-at` or the script
  is injected manually later.
- `speedIndex` is shared across videos; a user cycling to 1x then navigating
  will see 2x on the new video because `init` resets it (`1514-1515`; TEST 3,
  `tests/test-harness.js:434-468`).

## Where the trace stops

- Inside YouTube's player implementation: when `<video>` and
  `.ytp-right-controls` render, how YouTube reacts to `playbackRate` vs.
  `setPlaybackRate`, and its control-bar re-render lifecycle are not in this
  repository.
- Userscript manager injection timing (`@run-at document-start`) is host
  behavior, not repository code.
