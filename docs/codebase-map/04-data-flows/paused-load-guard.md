# Flow 2 — Paused load and play guard

Archetype strategy: **Frontend application** — start from the visible result
(video stays paused on load, starts only after a deliberate play) and trace
backward through DOM events and capture listeners. Diagram:
[paused-load-guard.mmd](./paused-load-guard.mmd)

```mermaid
sequenceDiagram
    autonumber
    participant YT as YouTube page / video element
    participant S as Script
    participant U as User

    Note over S,YT: init(): pausedLoadVideoId=videoId, video.autoplay=false, video.pause() (1514-1525)
    YT->>S: 'play' event (autoplay)
    S->>S: onAutoplayPlay: if userInteracted return (1324-1326)
    S-->>S: setTimeout(0): re-check guardFor & videoId, then video.pause() (1334-1339)
    alt no user interaction landed before timer
        S->>YT: pause()
    end
    U->>S: pointerdown (capture) on play button / video / miniplayer / autonav
    S->>S: isPlayControlElement(el) (1358-1365)
    S->>S: preventDefault, pausedLoadVideoId=null, interactedVideoId, userInteracted=true (1377-1381)
    S->>YT: video.play() attempt + postMessage playVideo (1382-1393)
    U->>S: keydown (capture): ' ' or 'k' (no Ctrl/Cmd/Alt, not editable/control focus, not 'K')
    S->>S: pausedLoadVideoId=null, interactedVideoId, userInteracted=true (1432-1434)
    YT->>S: loadedmetadata after source swap
    S->>S: re-tag ytBoundVideoId; if guard set: autoplay=false, pause() (1449-1461)
    S->>YT: applySpeed(video)
```

## Trigger

- Initial watch-page `init()` and every SPA navigation `init(true, 0)` set
  `pausedLoadVideoId` (`youtube-enhanced-playback.user.js:1514-1517`).
- YouTube's `play` event on the `<video>` (autoplay or source swap)
  (`youtube-enhanced-playback.user.js:1444`, `1324-1341`).
- User `pointerdown` and `keydown` captured on `document`
  (`youtube-enhanced-playback.user.js:1572-1573`).
- `loadedmetadata` on the reused `<video>` element
  (`youtube-enhanced-playback.user.js:1449-1461`).
- Safety-net `MutationObserver` when a late video appears
  (`youtube-enhanced-playback.user.js:1638-1642`).

## Path — CONFIRMED

1. **Arm the guard.** In `init`, when `resetSpeed` is true:
   `pausedLoadVideoId = interactedVideoId === videoId ? null : videoId`
   (`youtube-enhanced-playback.user.js:1514-1517`). Then `ensureVideoListeners`
   sets `video.autoplay = false` and attaches `play` -> `onAutoplayPlay`
   (`youtube-enhanced-playback.user.js:1437-1444`). If the guard is armed for
   this video, `init` calls `video.autoplay = false; video.pause()`
   (`youtube-enhanced-playback.user.js:1522-1525`).
2. **Block YouTube autoplay.** On the `play` event, `onAutoplayPlay(event)`
   (`youtube-enhanced-playback.user.js:1324-1341`):
   - Returns immediately if `userInteracted` is true (`1325`).
   - If `pausedLoadVideoId` equals `getVideoId()`, schedules
     `setTimeout(..., 0)` that re-checks `guardFor === pausedLoadVideoId` and
     `getVideoId() === pausedLoadVideoId`, then calls `video.pause()`
     (`1327-1340`). The one-tick delay exists so a play event fired inside
     YouTube's own play-button handler can still be honoured if the user's
     click/pointer event cleared the guard in between.
3. **Release by pointer.** `clearPausedLoadOnUserPlay(event)`
   (`youtube-enhanced-playback.user.js:1367-1396`) runs in capture phase:
   - Requires `event.target.closest` to exist (duck-typed instead of
     `instanceof Element`, because at `document-start` the sandbox realm may
     differ) (`1369-1372`).
   - `isPlayControlElement(el)` (`1358-1365`) checks
     `el.closest(USER_PLAY_SELECTOR)` where
     `USER_PLAY_SELECTOR = '.ytp-play-button, .ytp-large-play-button, video, .ytp-miniplayer-button, .ytp-autonav-toggle-button'`
     (`1349-1350`), or, failing that, a `<button>` whose `title` +
     `aria-label` match
     `/(?:^|\b)(play|abspielen|reproducir|lectura)(?:\b|[\s(])/i`
     (`1356`, `1361-1364`).
   - On match: calls `event.preventDefault()` (`1378`), clears
     `pausedLoadVideoId = null` (`1379`), sets
     `interactedVideoId = getVideoId()` and `userInteracted = true`
     (`1380-1381`), then tries `video.autoplay = false` and `video.play()`
     (`1383-1386`), and attempts
     `document.getElementById('movie_player').contentWindow.postMessage(...)`
     inside a try/catch (`1388-1393`).
4. **Release by keyboard.** `clearPausedLoadOnUserKey(event)`
   (`youtube-enhanced-playback.user.js:1398-1435`):
   - Accepts only `event.key === ' '` or `event.key.toLowerCase() === 'k'`
     (`1400`); ignores events with `ctrlKey`/`metaKey`/`altKey` (`1402`);
     rejects `event.key === 'K'` (Shift+K) (`1406`).
   - Ignores editable targets and `INPUT`/`TEXTAREA`/`SELECT` (`1411-1418`).
   - Ignores Space on the speed button (`1420-1421`) and Space on
     `.ytp-chrome-bottom, .ytp-right-controls` (`1428-1430`).
   - Otherwise clears `pausedLoadVideoId`, sets `interactedVideoId` and
     `userInteracted = true` (`1432-1434`). Unlike the pointer path, it does
     not call `video.play()`.
5. **Re-assert on source swap.** `loadedmetadata` handler re-tags
   `ytBoundVideoId = getVideoId()`, and if the guard still matches the current
   video, sets `autoplay = false` and `pause()`; then calls `applySpeed`
   (`youtube-enhanced-playback.user.js:1449-1461`).
6. **Safety net.** `debouncedPlayerCheck` sets `video.autoplay = false`; if
   `!userInteracted && pausedLoadVideoId === getVideoId()`, it pauses the video
   (`youtube-enhanced-playback.user.js:1638-1642`).

## Data touched

| Value | Where it is stored | Which flow writes it |
| --- | --- | --- |
| `pausedLoadVideoId` | IIFE closure | Flow 2: armed in init (`1516`), cleared on play release (`1379`, `1432`), cleared off-watch (`1490`) |
| `interactedVideoId` | IIFE closure | Flow 2: set on play release (`1380`, `1433`); read at init (`1516`); reset off-watch (`1491`) |
| `userInteracted` | IIFE closure | Flow 2: set `true` on release (`1381`, `1434`); never reset to `false` anywhere in the file |
| `video.autoplay` | DOM property | Flow 1/2 (`1440`, `1456`, `1523`, `1638`) |
| `video.dataset.ytBoundVideoId` | DOM element | Flow 1/2 (`1441`, `1453`) |
| Playback state (`paused`) | Browser media element | `video.pause()` / `video.play()` |

No persistent storage or network access is involved.

## Failure modes — CONFIRMED from code, not observed

| Failure | What the code does | What the user sees |
| --- | --- | --- |
| YouTube calls `play()` without user input | `onAutoplayPlay` pauses on next tick (`1334-1339`) | Video stays paused (TEST 2, `tests/test-harness.js:404-432`; TEST 7, `509-528`) |
| User clicks play in the same tick as autoplay `play` | Capture `pointerdown` clears `pausedLoadVideoId` before timer; timer sees mismatch and does not pause (`1335-1338`, `1379`) | Play honoured (TEST 7, `509-528`) |
| User clicks seek bar / settings / volume / speed button | `isPlayControlElement` false -> guard kept (`1358-1365`, `1349-1350`) | Autoplay remains blocked (TEST 17, `tests/test-harness.js:773-802`; TEST 19, `813-838`) |
| User presses Ctrl/Cmd/Alt+K or Shift+K | Rejected (`1402`, `1406`) | Guard kept (TEST 2, `tests/test-harness.js:426-431`; TEST 21, `872-888`) |
| User presses Space while focus is in controls | Rejected for Space inside `.ytp-chrome-bottom`/`.ytp-right-controls` (`1428-1430`); `k` still accepted | Guard kept (TEST 21, `tests/test-harness.js:890-907`) |
| User types Space/`k` in a comment/input | Ignored (`1411-1418`) | Guard kept |
| Click on a non-player area (e.g. playlist item) | `isPlayControlElement` false -> no release (`1367-1377`) | Playlist navigation does not release guard for current video |
| Click on `.ytp-autonav-toggle-button` | It **is** in `USER_PLAY_SELECTOR` (`1349-1350`), so guard is released | Autoplay guard released by the autoplay toggle button (see Observations) |
| Any play interaction has occurred earlier in this page session | `userInteracted` stays `true` forever; `onAutoplayPlay` returns at `1325`, and the safety-net pause condition at `1639` is false | The `play`-event block no longer runs for later videos; later videos rely only on the explicit `pause()` calls in `init`/`loadedmetadata` |
| `#movie_player` lacks `contentWindow` | `player.contentWindow.postMessage(...)` throws inside try/catch, swallowed (`1388-1393`) | No visible effect; `video.play()` above still runs |
| `video.play()` promise rejects (autoplay policy) | `.catch(() => {})` swallows (`1386`) | Play may not start; user must click again |
| `event.preventDefault()` on `pointerdown` | Unconditionally called for play controls (`1378`) | Whether this suppresses YouTube's own click handling is not covered by tests; `video.play()` compensates synchronously |
| Keyboard release but YouTube's own key handler does not start playback | Script only clears flags; no `video.play()` in key path (`1432-1434`) | Video stays paused despite guard release (possible when focus/overlay prevents YouTube handler) — INFERRED |
| No `<video>` ever appears | Pause code never runs; no guard release needed | Nothing on page |

## What is NOT in this flow

- No user setting to disable paused load; it always applies on watch pages.
- `userInteracted` is never reset to `false` — there is no per-video reset of
  that flag anywhere in the file (search shows only lines `244`, `1325`,
  `1381`, `1434`, `1639`).
- No handling of media session / autoplay APIs other than the `video` events.
- No popup/toast telling the user why playback did not start.

## Observations — INFERRED, not verified at runtime

- **`userInteracted` permanence changes guard behavior after the first play.**
  After any real play interaction, `onAutoplayPlay` never blocks again (early
  return at `1325`). For later videos, `init` sets a new `pausedLoadVideoId`
  (because `interactedVideoId` is the old video) and immediately pauses the
  video (`1516`, `1522-1525`); `loadedmetadata` re-pauses it too
  (`1455-1458`). But if YouTube fires its own `play` after `init`'s pause
  without a metadata event, nothing re-pauses it. Whether the suite intends
  `userInteracted` as "this page has ever been played" or per-video is
  ambiguous (see `09-open-questions.md`).
- **`interactedVideoId` persists across SPA navigations.** It is updated on
  each play, so returning to the same video id without passing through a
  non-watch page would skip re-arming the guard (`1516`).
- **Keyboard path does not call `play()` itself**, while the pointer path does
  (`1383-1386` vs `1432-1434`). In the harness, tests press `k` then explicitly
  call `video.play()` (`tests/test-harness.js:422-424`), so they do not prove
  the key alone starts playback in a real browser.
- `.ytp-autonav-toggle-button` is in the play selectors even though the
  surrounding comment describes deliberate play controls (`1343-1350`).
  Clicking the autoplay toggle therefore releases the guard before any play
  happens.
- The deferred `setTimeout(..., 0)` block checks `getVideoId() === pausedLoadVideoId`
  again (`1336`) but not `generation`; if navigation happens between schedule
  and tick, `pausedLoadVideoId` is usually changed/null by `init`, so it is
  safe, but the video reference is the old element (`1326`).

## Where the trace stops

- YouTube's own event ordering: when it fires `play`, whether its play-button
  click handler calls `play()` synchronously, how it handles a cancelled
  `pointerdown`, and native keyboard shortcuts. These are page/browser
  behaviors with no source in this repository.
- Real browser autoplay policies and the `video.play()` promise outcome.
