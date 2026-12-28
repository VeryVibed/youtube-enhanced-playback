# Flow 4 — Timecode URL stamping on pause

Archetype strategy: **Frontend application** — start from the visible result
(`?t=<seconds>` in the address bar after pausing) and trace backward through
media events and guards. Diagram:
[timecode-url-stamping.mmd](./timecode-url-stamping.mmd)

```mermaid
flowchart TD
    A["video 'pause' event"] --> S["onPause -> stampTimecode(video)"]
    B["video 'seeked' event"] --> C{"video.paused?"}
    C -- no --> X["return: no URL change"]
    C -- yes --> S
    S --> G1{"video exists and currentTime finite?"}
    G1 -- no --> X
    G1 -- yes --> G2{"currentTime >= 1?"}
    G2 -- no --> X
    G2 -- yes --> G3{"video.ended, not /watch, or boundVideoId mismatch?"}
    G3 -- yes --> X
    G3 -- no --> U["new URL(location.href)"]
    U --> G4{"duration > 0 and currentTime <= 10% or >= 90%?"}
    G4 -- yes --> D["delete t param; history.replaceState; return"]
    G4 -- no --> E["t = floor(currentTime); history.replaceState"]
```

## Trigger

- `pause` event on the bound `<video>` -> `onPause` -> `stampTimecode`
  (`youtube-enhanced-playback.user.js:1309-1311`, registered at `1442`).
- `seeked` event while the video is paused -> `onSeeked` -> `stampTimecode`
  (`youtube-enhanced-playback.user.js:1318-1322`, registered at `1443`).
- Listeners are attached once per `<video>` element by `ensureVideoListeners`
  (`youtube-enhanced-playback.user.js:1437-1444`); YouTube reusing the same
  element across SPA navigations is handled by `dataset.ytBoundVideoId`
  (`1441`, re-tagged on `loadedmetadata` at `1453`).

## Path — CONFIRMED

1. `onPause(event)` calls `stampTimecode(event.currentTarget)`
   (`youtube-enhanced-playback.user.js:1309-1311`).
2. `onSeeked(event)` returns immediately unless `video && video.paused`; then
   calls `stampTimecode(video)` (`youtube-enhanced-playback.user.js:1318-1322`).
3. `stampTimecode(video)` (`youtube-enhanced-playback.user.js:1281-1307`):
   - Returns if no video or `!Number.isFinite(video.currentTime)` (`1282`).
   - Returns if `video.currentTime < 1` (`1285`).
   - Returns if `video.ended` (`1287`).
   - Returns if `!isWatchPage()` (`1291`).
   - Returns if `video.dataset.ytBoundVideoId` is truthy and differs from
     `getVideoId()` (`1292-1293`).
   - Constructs `new URL(window.location.href)`, preserving all existing
     query parameters and hash (`1295`).
   - Computes `lower = duration * 0.1` and `upper = duration * 0.9` only when
     `Number.isFinite(duration) && duration > 0`; otherwise `lower = 0`,
     `upper = Infinity` (`1296-1298`).
   - If `duration > 0 && (currentTime <= lower || currentTime >= upper)`:
     deletes the `t` parameter and calls
     `history.replaceState(null, '', url.toString())`, then returns
     (`1299-1304`).
   - Otherwise sets `t = String(Math.floor(video.currentTime))` and calls
     `history.replaceState(null, '', url.toString())` (`1305-1306`).

## Data touched

| Value | Where it is stored | Which flow writes it |
| --- | --- | --- |
| URL query `t` | Browser history entry via `replaceState` (no new entry) | Flow 4 (`1301-1306`) |
| `video.dataset.ytBoundVideoId` | DOM element | Flow 1/2 (`1441`, `1453`), read here (`1292-1293`) |
| `video.currentTime`, `duration`, `ended`, `paused` | Media element (read only) | — |

No persistent storage, no network.

## Failure modes — CONFIRMED from code, not observed

| Failure | What the code does | What the user sees |
| --- | --- | --- |
| Pause at `currentTime < 1` (e.g. fresh source loading) | Returns before touching URL (`1285`) | Existing URL (including a shared `?t=` deep link) stays intact (TEST 1, `tests/test-harness.js:395-397`) |
| Pause when video ended | Returns (`1287`) | URL not stamped with end position (TEST 1, `tests/test-harness.js:398-400`) |
| Pause in first 10% or last 10% of a finite video | Deletes `t` param and replaces URL (`1299-1304`) | Any `?t=` (including the user's shared deep link) is removed; README feature 4 now documents this deletion and the shared-link caveat (`README.md:144-149`) |
| Pause on Shorts/Home (listener on reused `<video>`) | `!isWatchPage()` returns (`1291`) | URL untouched (TEST 3, `tests/test-harness.js:458-464`) |
| Pause after SPA nav but before `loadedmetadata` re-tags the video | `ytBoundVideoId` differs from new `getVideoId()` -> returns (`1292-1293`) | No stale timestamp on the new video |
| Seek while playing | `onSeeked` returns because `!video.paused` (`1320`) | URL unchanged until the next pause (TEST 20, `tests/test-harness.js:850-858`) |
| Seek while paused | `stampTimecode` runs (`1318-1322`) | URL follows the paused frame (TEST 20, `tests/test-harness.js:846-849`) |
| Paused seek to `< 1` or while ended | Guarded in `stampTimecode` (`1285`, `1287`) | URL unchanged (TEST 20, `tests/test-harness.js:859-869`) |
| `history.replaceState` throws (sandboxed/blocked history) | No try/catch around call (`1302`, `1306`) | No URL update; exception surfaces in console from the event listener; other features unaffected |
| `video.duration` is `NaN` | `duration > 0` false -> skips 10% band, stamps (`1297-1300`) | Stamps floor of currentTime |
| Live stream (`duration === Infinity`) | `Number.isFinite` false -> lower 0, upper Infinity; `Infinity > 0` is true but `currentTime >= Infinity` is false | Stamps timecode while paused during a live stream |

## What is NOT in this flow

- No continuous URL updates while playing — by design (`README.md:411-414`).
- No `t` parameter cleanup on `play`, navigation, or when leaving the page.
- Only the `t` parameter is managed; existing `list`, `index`, `v`, hash are
  preserved (`1295`; comment at `1295`).
- Does not use `pushState`, so no new history entry or reload (`README.md:136-138`).
- No `start` or `time_continue` parameters.

## Observations — INFERRED, not verified at runtime

- The 10% guard deletes `t` even if the script did not write it (e.g. the user
  opened `watch?v=...&t=30` and paused at 25 s of a 10-minute video). The
  comment at `1283-1284` only mentions protecting shared `?t=` deep links from
  `t=0`; README feature 4 documents both the deletion and the shared-link caveat
  (`README.md:144-149`), and the 1.0.15 history row records the change
  (`README.md:434`).
- For a paused seek to exactly `currentTime = 1` or `duration * 0.1`, `<=`
  triggers the delete branch (`1300`).
- The condition `duration > 0` with `duration = Infinity` is true, but both
  band comparisons are false (`currentTime <= 0` false since currentTime >= 1;
  `currentTime >= Infinity` false), so live streams stamp.
- URL parameter ordering can change: deleting and re-adding `t` appends it at
  the end via `URLSearchParams`.

## Where the trace stops

- YouTube's player event emission: when `pause`, `seeked`, and `loadedmetadata`
  fire around SPA navigation and source swaps.
- Browser history/replaceState semantics and whether the host page observes or
  rewrites the URL afterward.
