# Flow 3 — Title lock and SPA navigation

Archetype strategy: **Frontend application** — start from the visible result
(tab title `Channel — Nm - Title` stays locked) and trace backward through the
retry/stability logic and head observer. Diagram:
[title-lock-and-spa-navigation.mmd](./title-lock-and-spa-navigation.mmd)

```mermaid
sequenceDiagram
    autonumber
    participant I as init() / safety net
    participant T as tryLockTitle()
    participant D as YouTube DOM
    participant O as head MutationObserver
    I->>T: tryLockTitle(videoId, 0) (1535, 1646)
    T->>T: clear timer; bail if generation or videoId stale (392-395)
    T->>D: getChannelName(); getOriginalVideoTitle(videoId) || getVideoTitle() (402-407)
    T->>D: duration text / video.duration -> convertToMinutes (409-416)
    alt channel, title or minutes (when not live) missing
        T-->>T: retry in 500 ms while attempt < 20 (426-431, 384-389)
    else data present
        T->>T: build candidate; require 2 identical reads -> pendingChecks >= 2 (433-450)
        T->>D: document.title = candidate; store locked fields (452-458)
    end
    D->>O: head mutation (YouTube overwrites title)
    O->>D: applyLockedTitle() if lockedVideoId === getVideoId() (358-370)
    D->>I: yt-navigate-finish
    I->>I: debounce 300 ms: bumpAntiTranslateGeneration, clear or invalidate old title chain, init(true, 0) (1542-1553)
    I->>T: tryLockTitle(newVideoId, 0)
```

## Trigger

- `init()` calls `tryLockTitle(videoId, 0)` after the video and speed button
  are ready (`youtube-enhanced-playback.user.js:1535`).
- `debouncedPlayerCheck` (safety net) calls `tryLockTitle` for a bound video when
  not already locked to the current id (`youtube-enhanced-playback.user.js:1645-1647`).
- `relockTitleWithOriginal` re-locks the title when an original title arrives
  from the API (`youtube-enhanced-playback.user.js:930-972`, flow 5).
- Head mutations: `MutationObserver` on `document.head` with
  `subtree/characterData/childList` (`youtube-enhanced-playback.user.js:354-371`).
- `yt-navigate-finish` on `document` and `window` triggers debounced re-init
  (`youtube-enhanced-playback.user.js:1542-1553`).
- `clearTitleLock()` from `init` on non-watch pages or another video, and from
  `debouncedInit` (`youtube-enhanced-playback.user.js:1489`, `1495-1497`,
  `1544`).

## Path — CONFIRMED

1. **`tryLockTitle(videoId, attempt = 0, generation = titleLockGeneration)`**
   (`youtube-enhanced-playback.user.js:391-459`):
   - Clears `titleRetryTimer` and nulls it (`392-393`).
   - Returns if `generation !== titleLockGeneration` or
     `getVideoId() !== videoId` (`395`).
   - If already locked for this video with a locked title, re-applies it and
     returns (`397-400`).
2. **Read inputs.**
   - Channel: first non-empty `cleanText` among `#upload-info a`,
     `ytd-video-owner-renderer a`, `#channel-name a`, `#channel-name`
     (`youtube-enhanced-playback.user.js:319-331`).
   - Title: `getOriginalVideoTitle(videoId) || getVideoTitle()` where
     `getVideoTitle` tries `h1.ytd-watch-metadata yt-formatted-string`,
     `#title h1 yt-formatted-string`, `#title h1`, `h1 yt-formatted-string`,
     `h1` (`youtube-enhanced-playback.user.js:402-407`, `333-346`, `555-557`).
   - Duration: `.ytp-time-duration` text through `convertToMinutes`; if 0, then
     `formatDuration(video.duration)` through `convertToMinutes`
     (`youtube-enhanced-playback.user.js:409-416`).
   - `convertToMinutes` accepts 2 or 3 numeric colon-separated parts, rejects
     any trailing minutes/seconds > 59, strips a leading minus, and returns
     `Math.ceil(totalSeconds / 60)`
     (`youtube-enhanced-playback.user.js:287-303`).
3. **Live detection.** `isLive = !minutes && (/live/i.test(durationText) || video.duration === Infinity)`
   (`youtube-enhanced-playback.user.js:421-424`).
4. **Missing-data retry.** If channel, title, or (`!minutes && !isLive`):
   retry via `scheduleTitleRetry` (500 ms) when `attempt < MAX_ATTEMPTS` (20)
   (`youtube-enhanced-playback.user.js:426-431`, `384-389`). Attempt 0..20 =>
   at most 20 follow-up timers per chain.
5. **Candidate and stability gate.** Candidate is
   `` `${channelName} — LIVE - ${videoTitle}` `` or
   `` `${channelName} — ${minutes}m - ${videoTitle}` `` (`433-435`).
   If it differs from `pendingTitle`, set `pendingTitle = candidate`,
   `pendingChecks = 1`; else increment `pendingChecks` (`438-443`). If
   `pendingChecks < 2`, retry (while `attempt < 20`) and return (`445-450`).
6. **Lock.** Store `lockedVideoId`, `lockedTitle`, `lockedChannelName`,
   `lockedVideoTitle`; clear pending fields; `applyLockedTitle()` sets
   `document.title` if different (`452-458`, `348-352`).
7. **Observer re-assert.** `setupTitleObserver` creates one observer (guard
   `observingTitle`, requires `document.head`) whose callback calls
   `applyLockedTitle()` only when `lockedVideoId && getVideoId() === lockedVideoId`
   (`youtube-enhanced-playback.user.js:354-371`).
8. **Lock reset.** `clearTitleLock` nulls/empties all lock and pending fields,
   increments `titleLockGeneration` (invalidating in-flight retry chains), and
   clears `titleRetryTimer` (`youtube-enhanced-playback.user.js:373-382`).
9. **SPA navigation.**
   - `debouncedInit` (debounce 300 ms) bumps `antiTranslateGeneration`
     (`1543`).
   - If locked to a different video: `clearTitleLock()`. Else if a title retry
     timer is pending: increments `titleLockGeneration` and clears the timer
     (`1544-1549`).
   - Calls `init(true, 0)` (`1550`): bumps `initGeneration`; on non-watch pages
     clears lock and returns; on another video also clears stale lock
     (`1478-1497`); then calls `setupTitleObserver` and (once the new video
     exists) `tryLockTitle(videoId, 0)` (`1498`, `1535`).
10. **Original-title relock.** `relockTitleWithOriginal(videoId)`
    (`youtube-enhanced-playback.user.js:930-972`): requires watch page + same
    video + cache has original title + channel name (`lockedChannelName ||
    getChannelName()`); recomputes minutes/live; builds candidate; if locked
    video/title already match original, ensures candidate and observer and
    returns; otherwise updates lock fields, applies title, ensures observer.

## Data touched

| Value | Where it is stored | Which flow writes it |
| --- | --- | --- |
| `lockedVideoId`, `lockedTitle`, `lockedChannelName`, `lockedVideoTitle` | IIFE closure | Flow 3 (`452-455`), Flow 5 (`966-969`) |
| `pendingTitle`, `pendingChecks` | IIFE closure | Flow 3 (`438-457`) |
| `titleRetryTimer` | timer handle | Flow 3 (`385`, `392`, `381`) |
| `titleLockGeneration` | IIFE counter | Flow 3 (`380`, `1546`) |
| `observingTitle` | IIFE flag | Flow 3 (`355-356`) |
| `document.title` | Page DOM | Flow 3 (`350`), Flow 5 relock (`930-972`) |
| `initGeneration` | IIFE counter | Flow 1/3 (`1479`, `1631`) |

No GM storage or network access in this flow.

## Failure modes — CONFIRMED from code, not observed

| Failure | What the code does | What the user sees |
| --- | --- | --- |
| Duration text temporarily malformed (e.g. `12:99`) | `convertToMinutes` returns 0 (`294-296`); not live -> retries | Lock waits until valid data (TEST 22 style retry budget, `tests/test-harness.js:909-932`; README `README.md:63-66`) |
| Channel/title/duration never appear | Retries stop after attempt 20; no title write | YouTube's own tab title remains (TEST 22, `tests/test-harness.js:909-932`) |
| Live stream (`LIVE` text or `duration === Infinity`) | Locks immediately without minutes segment (`421-435`) | `Channel — LIVE - Title` (TEST 18, `tests/test-harness.js:804-811`) |
| YouTube overwrites `document.title` after lock | Head observer restores while `lockedVideoId === getVideoId()` (`358-370`) | Locked title restored (TEST 1, `tests/test-harness.js:387-390`) |
| SPA navigation to a new video | Debounced init clears/invalidates old state; observer condition fails for old id | Old title not restored on new page; new title locks (TEST 3, `tests/test-harness.js:434-468`) |
| SPA navigation to Shorts/Home | `init` clears title lock, paused state, returns (`1488-1493`); observer does nothing because `lockedVideoId` null | No tab-title lock/change on non-watch pages (TEST 3, `tests/test-harness.js:458-467`); the opt-in original-title feature can still rewrite list title links there (Flow 5) |
| Old retry timer fires after navigation | Generation or `getVideoId()` check bails (`395`) | No stale title write |
| `document.head` missing at setup | `setupTitleObserver` returns without creating observer (`355`) | Title written once but not restored if YouTube overwrites; observer might be installed on a later `init` call (`1498`) |
| Two title chains overlap (init + safety net, both attempt 0) | Single `titleRetryTimer` slot: the second call clears the first's timer (`392`); both may reset `pendingTitle`/`pendingChecks` if interleaved | Lock may be delayed by one 500 ms stability cycle; both eventually lock same candidate |

## What is NOT in this flow

- No `setInterval` title polling — comment notes it was removed because it
  caused flicker (`youtube-enhanced-playback.user.js:1597`).
- No tab-title lock/modification on non-watch pages (Shorts, Home, embeds).
  (The opt-in original-title feature is separate and can rewrite list title
  links site-wide; see Flow 5.)
- The tab title uses the **page channel name**, not the API's `channelTitle`
  (`319-331`, `402-407`); only the video title prefers the API original
  (`406-407`).
- The lock is not persisted; leaving the page loses it.
- No localized `"LIVE"` handling beyond regex `/live/i` plus `Infinity`
  duration (`421-424`).

## Observations — INFERRED, not verified at runtime

- The observer is created once and never disconnected; its callback is cheap
  when `lockedVideoId` is null, but it runs on every `<head>` mutation for the
  page lifetime.
- The stability gate needs two identical candidates 500 ms apart, after which
  `pendingChecks` resets to 0 (`456-457`); `lockedTitle` can later be updated
  by `relockTitleWithOriginal` when the API title arrives (flow 5).
- `convertToMinutes` strips a leading `-` and accepts hours > any bound
  (`291-300`); an `HH:MM:SS` with minutes/seconds > 59 is rejected (`296`).
- `formatDuration(video.duration)` floors to whole seconds before converting;
  `Math.ceil` in `convertToMinutes` means e.g. `12:00.9` becomes `13m` via the
  fallback but `12:00` text display becomes `12m`; a one-minute discrepancy
  between the player text and raw metadata is possible during load (duration
  text is preferred first, `409-416`).
- `tryLockTitle` clears `titleRetryTimer` even when invoked from the safety-net
  while another chain's timer is pending (`392`); the earlier chain's timer
  callback is cancelled, but its current invocation already finished.

## Where the trace stops

- YouTube's DOM structure and class names (`ytd-watch-metadata`,
  `#upload-info`, `.ytp-time-duration`, `#title`, etc.) and when they render
  or change, including localization of the live label and title text.
- YouTube's own title-writing behavior after the script sets `document.title`.
