# Flow 5 — Original-title restoration (opt-in)

Archetype strategy: **Frontend application** with an external API integration —
start from the visible result (page text/tab title restored to the original
language) and trace backward through DOM restoration, caching, transport, and
the opt-in setting. Diagram:
[original-title-restore.mmd](./original-title-restore.mmd)

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant M as GM storage / menu command
    participant S as Script (settings + scan)
    participant D as YouTube DOM
    participant X as Page XMLHttpRequest
    participant G as GM_xmlhttpRequest
    participant A as YouTube Data API v3

    U->>M: click "toggle original (untranslated) titles"
    M->>S: toggleAntiTranslate() (1153-1163)
    alt enabled, or no stored key
        S->>U: window.prompt for API key (1109-1127)
        U-->>S: key or empty
        S->>M: persist key + enabled flag (or delete key on empty) (1128-1146)
    else disabled with stored key
        S->>S: setAntiTranslateEnabled(true) (1155-1158)
    end
    S->>D: setupAntiTranslateObserver + queueAntiTranslateScan (1104-1105, 1145-1146)
    D->>S: DOM mutation -> queueAntiTranslateScan -> 350 ms timer (1033-1042, 1089-1095)
    S->>S: scanForOriginalTitles: collect watch + link video ids (1044-1068)
    S->>S: fetchOriginalSnippets: drop cached ids, batch <= 50 (740-752)
    loop each batch
        S->>X: GET videos?part=snippet&id=...&key=... timeout 15 s (658-672, 761)
        alt page XHR rejects
            S->>G: fallback GET with Referer https://www.youtube.com/ (707-738)
            G->>A: HTTPS GET
        else page XHR resolves
            X->>A: HTTPS GET
        end
        A-->>S: status + responseText
        alt non-2xx status
            S->>S: log redacted; fatal (400 api key / 401) -> unavailable 600 s; else backoff 30 s..5 min (591-641, 773-781)
        else valid JSON youtube#videoListResponse
            S->>S: cache snippets; cache null for ids missing from response (817-833)
        end
    end
    S->>D: applyOriginalTexts: textContent restore + dataset markers (1020-1026)
    S->>D: relockTitleWithOriginal + main title/description restore (1072-1075)
```

## Trigger

- **Menu command** registered at boot:
  `YouTube Enhanced Playback: toggle original (untranslated) titles`
  (`youtube-enhanced-playback.user.js:1165-1185`).
- **Boot settings load** twice: immediately and on `DOMContentLoaded`
  (`youtube-enhanced-playback.user.js:1578-1595`). If active, installs the
  observer and queues a scan.
- **`init()`** calls `queueAntiTranslateScan()` on every watch page / bind
  (`youtube-enhanced-playback.user.js:1536`, `1643`).
- **DOM mutations** while active: `MutationObserver` on `body || documentElement`
  (`youtube-enhanced-playback.user.js:1089-1095`).
- **SPA navigation** bumps `antiTranslateGeneration` through `debouncedInit`
  (`youtube-enhanced-playback.user.js:1543`), invalidating in-flight work.

## Path — CONFIRMED

1. **Settings load.** `loadAntiTranslateSettings()`
   (`youtube-enhanced-playback.user.js:528-544`) returns a singleton promise;
   reads GM keys `ytEnhancedPlayback.youtubeDataApiKey` (default `''`) and
   `ytEnhancedPlayback.originalTitlesEnabled` (default `false`) via
   `gmGetValue` (`471-487`); trims the key string; sets
   `antiTranslateEnabled = storedEnabled === true && Boolean(key)`;
   marks settings loaded even on error (`539-541`).
2. **Active predicate.** `isAntiTranslateActive()` =
   `antiTranslateEnabled && Boolean(antiTranslateApiKey) && !antiTranslateUnavailable`
   (`youtube-enhanced-playback.user.js:546-548`).
3. **Toggle from menu.** `toggleAntiTranslate()`
   (`youtube-enhanced-playback.user.js:1153-1163`):
   - Awaits settings.
   - If disabled **and** a key is stored: `setAntiTranslateEnabled(true)`
     (resets `antiTranslateUnavailable`, installs observer, queues scan,
     `1097-1107`), stores enabled flag `true`, returns.
   - Otherwise (enabled, or no key): `promptForApiKey()`.
4. **Key prompt.** `promptForApiKey()` (`youtube-enhanced-playback.user.js:1109-1147`):
   - Calls `window.prompt` with instructions; falls back to `''` on throw.
   - Empty/cancel: bumps generation, clears key/enabled/unavailable in memory,
     `gmDeleteValue(key)` and `gmSetValue(enabled, false)`, queues scan
     (`1128-1137`).
   - Non-empty: sets key, enabled true, unavailable false, bumps generation,
     stores key and enabled flag in GM, installs observer, queues scan
     (`1139-1146`).
5. **Scan scheduling.** `queueAntiTranslateScan()`
   (`youtube-enhanced-playback.user.js:1033-1042`):
   - Returns if `antiTranslateScanTimer` already pending.
   - Returns if settings are loaded and `!isAntiTranslateActive()` (`1035`).
   - Sets a single 350 ms timer (`ANTI_TRANSLATE_SCAN_DEBOUNCE_MS`, `52`) whose
     callback nulls the timer and calls `scanForOriginalTitles()`, logging a
     `yepWarn` on failure. This is a throttle (one pending timer), not a
     resetting debounce (`1028-1030`).
6. **Observer.** `setupAntiTranslateObserver()` installs once
   (`antiTranslateObserver` guard) on `document.body || document.documentElement`
   with `{childList: true, subtree: true, characterData: true}` and queues a
   scan on any mutation (`youtube-enhanced-playback.user.js:1089-1095`).
   Installed only on enable / when settings active on boot.
7. **Scan.** `scanForOriginalTitles()` (`youtube-enhanced-playback.user.js:1044-1087`):
   - If `antiTranslateScanInFlight`, sets `antiTranslateScanQueued = true` and
     returns (`1045-1048`).
   - Snapshots `generation = antiTranslateGeneration`; awaits settings; returns
     if inactive or generation changed (`1050-1054`).
   - Builds id set: current watch video id + ids extracted from links returned
     by `collectAntiTranslateTitleLinks()` (`1056-1064`).
   - `missing` = ids not in `originalSnippetCache`; if any, awaits
     `fetchOriginalSnippets(missing)` (`1066-1067`).
   - Re-checks generation/active (`1068`); `applyOriginalTexts()` (`1070`).
   - On watch page: `relockTitleWithOriginal(getVideoId())`,
     `restoreMainVideoTitleOnPage()`, `restoreMainVideoDescription()`
     (`1072-1075`).
   - `catch` logs `yepWarn`; `finally` clears in-flight flag and re-queues if
     queued (`1077-1086`).
8. **Collect ids.** `collectAntiTranslateTitleLinks()`
   (`youtube-enhanced-playback.user.js:884-906`) queries title anchors/spans
   with a list of selectors (`891-897`), dedupes by element identity, requires
   a video id in href or a `closest('a')`, excludes `/clip/` hrefs, and
   excludes `.ytd-video-preview` (`899-905`). `extractVideoIdFromHref` supports
   `?v=` and `/shorts/<id>` paths with regex fallbacks
   (`869-882`).
9. **Batch fetch.** `fetchOriginalSnippets(ids)`
   (`youtube-enhanced-playback.user.js:740-836`):
   - Unique non-empty ids; returns `{ok:false, transient:false}` if none or
     inactive (`741-742`).
   - Returns `{ok:false, transient:true}` without a request if
     `Date.now() < antiTranslateRetryAt` (`743`).
   - Filters out ids already present in `originalSnippetCache`; returns ok if
     none missing (`745-747`).
   - Splits missing ids into batches of `ANTI_TRANSLATE_API_MAX_IDS = 50`
     (`50`, `749-752`).
   - For each batch: re-checks generation/active (`755`); builds URL
     `` `${YOUTUBE_DATA_API_URL}?part=snippet&id=${encodeURIComponent(csv)}&key=${encodeURIComponent(key)}` ``
     (`757`); awaits `requestOriginalSnippets(url, 15000)` (`761`).
10. **Transport.** `requestOriginalSnippets(url, timeoutMs)`
    (`youtube-enhanced-playback.user.js:707-738`):
    - First `pageXmlHttpRequest(url, timeoutMs)` (`658-672`): `XMLHttpRequest`
      GET, `timeout = timeoutMs || 15000`, resolves `{status, responseText}` on
      `load`, rejects on `error`/`ontimeout`/synchronous throw.
    - On rejection: logs a `yepWarn` with redacted URL + ids, then calls
      `gmXmlHttpRequest` (`674-700`) with `method: 'GET'`, `url`,
      `timeout: timeoutMs || 15000`, `headers: { Referer: 'https://www.youtube.com/' }`.
    - If GM also rejects: `logApiRequestFailure` (redacted URL, transport,
      ids, error) and rethrows the GM error (`726-736`).
11. **Response handling.** Back in `fetchOriginalSnippets`
    (`youtube-enhanced-playback.user.js:758-835`):
    - Non-2xx status: `logApiRequestFailure`; `fatal = isFatalApiFailure(status, responseText)`;
      fatal -> `markAntiTranslateUnavailable(...)`, else `noteTransientFailure()`;
      returns `{ok:false, transient: !fatal}` (`764-782`).
    - Transport throw: logs `yepError` unless already unavailable; calls
      `noteTransientFailure()`; returns `{ok:false, transient:true}`
      (`783-797`).
    - Re-checks generation (`799`); `JSON.parse` (catch -> null) (`801-802`);
      requires `data.kind === 'youtube#videoListResponse' && Array.isArray(data.items)`
      else logs error + `noteTransientFailure()` + returns transient (`803-813`).
    - Valid response: resets `antiTranslateFailureCount = 0` and
      `antiTranslateRetryAt = 0` (`814-815`).
    - Caches each item's `{title, description, channelTitle}` via
      `rememberOriginalSnippet` (`817-828`); caches `null` for batch ids absent
      from the response (deleted/private) (`829-833`).
12. **Cache.** `rememberOriginalSnippet` stores in `originalSnippetCache`
    (`Map`), evicting the oldest inserted key while `size > ANTI_TRANSLATE_CACHE_MAX`
    (100) (`youtube-enhanced-playback.user.js:51`, `559-567`).
    `getOriginalSnippet` returns the entry or `null` (`550-553`).
13. **Failure classification.**
    - `isFatalApiFailure` (`591-607`): `status === 400 && /api[_ ]key/i.test(bodyText)`
      or `status === 401`.
    - `markAntiTranslateUnavailable` (`609-628`): sets
      `antiTranslateUnavailable = true`, schedules a **600 000 ms** timer to set
      it back to `false`, logs `yepError` with the reason; sets
      `antiTranslateFailureNotified = true` (no popup — line `626` is commented
      out).
    - `noteTransientFailure` (`630-641`): increments
      `antiTranslateFailureCount`; backoff
      `Math.min(30_000 * 2 ** (count - 1), 5 * 60_000)` ms; sets
      `antiTranslateRetryAt = now + backoff`; logs `yepWarn`.
    - `explainApiError` (`102-130`) builds log summaries/hints per status;
      `logApiRequestFailure` (`135-152`) logs with `redactApiKey`
      (`703-705`, replaces `?key=...` with `key=***`).
14. **Apply restored text.** `applyOriginalTexts()`
    (`youtube-enhanced-playback.user.js:1020-1026`) returns unless active, then:
    - `restoreTitleElement(link)` for each collected link (`848-867`): looks up
      cached original title via `extractVideoIdFromHref`; resolves target through
      `findTitleTextElement` (`840-846`; playlist panel item -> `#video-title`,
      else `yt-formatted-string, span`, else the link itself); skips when
      marker matches **and** current text matches; skips empty or already
      matching text after setting marker; otherwise writes
      `target.textContent = originalTitle` and marker
      `dataset.ytEnhancedOriginalTitle`.
    - `restoreMainVideoTitleOnPage()` (`908-928`): sets main `h1` title text and
      `.ytp-title-link` fullscreen title text to the original title if
      non-empty and different.
    - `restoreMainVideoDescription()` (`994-1009`): tries selectors
      `#description-text`, `#expanded yt-attributed-string > span`,
      `#snippet yt-attributed-string > span`,
      `#description yt-attributed-string > span`; delegates to
      `restoreDescriptionText` (`977-992`): text-only write, marker
      `dataset.ytEnhancedOriginalDescription`, same stale-marker-safe check.
    - `restoreReferencedDescriptions()` (`1011-1018`): for each
      `#description-text`, finds an anchor in `parentElement`, extracts its
      video id, and restores cached description.
    - `relockTitleWithOriginal(videoId)` (`930-972`): recomputes the tab title
      using the original title and channel/duration rules; updates locked
      fields, calls `applyLockedTitle()`, `setupTitleObserver()`.

## Data touched

| Value | Where it is stored | Which flow writes it |
| --- | --- | --- |
| `ytEnhancedPlayback.youtubeDataApiKey` | GM storage | Flow 5: prompt/delete (`1133`, `1143`) |
| `ytEnhancedPlayback.originalTitlesEnabled` | GM storage | Flow 5: `1134`, `1144`, `1157` |
| `antiTranslateApiKey`, `antiTranslateEnabled`, `antiTranslateUnavailable`, `antiTranslateFailureCount`, `antiTranslateRetryAt`, `antiTranslateGeneration` | IIFE closure | Flow 5 (many sites: `210-227`, `609-641`, `1128-1151`) |
| `originalSnippetCache` | IIFE closure `Map`, max 100 entries | Flow 5 (`559-567`, `817-833`) |
| `antiTranslateObserver`, scan timers/flags | IIFE closure | Flow 5 (`1031-1048`, `1089-1095`) |
| `dataset.ytEnhancedOriginalTitle` | DOM elements (titles) | Flow 5 (`861`, `865`, `920`) |
| `dataset.ytEnhancedOriginalDescription` | DOM elements (descriptions) | Flow 5 (`986`, `990`) |
| Restored text | DOM `textContent` | Flow 5 (`864`, `919`, `926`, `989`) |
| Tab title | DOM `document.title` via flow 3 lock | Flow 5 `relockTitleWithOriginal` (`930-972`) |
| HTTP request `?key=...` | Network URL (unavoidable API key query param; logs redact it) | Flow 5 (`757`, `703-705`) |

## Failure modes — CONFIRMED from code, not observed

| Failure | What the code does | What the user sees |
| --- | --- | --- |
| No key stored / feature disabled | `isAntiTranslateActive()` false; scans short-circuit (`546-548`, `1035`, `1053`); no requests, no rewrites | Playback features unaffected; menu command still registered (TEST 9, `tests/test-harness.js:544-570`) |
| GM storage unavailable | `gmGetValue` resolves fallback (`''`/`false`); `gmSetValue`/`gmDeleteValue` resolve `false` (`471-521`) | Feature stays inert; enabling appears to succeed in-memory only until reload |
| `window.GM?.registerMenuCommand` and `GM_registerMenuCommand` both missing | `registerAntiTranslateMenuCommand` returns (`1166-1168`) | No menu entry; feature cannot be enabled (unless storage pre-populated elsewhere) |
| Page XHR throws synchronously / network error / timeout | Caught; `yepWarn` (redacted); fallback to `GM_xmlhttpRequest` with `Referer: https://www.youtube.com/` (`658-672`, `707-725`) | If fallback succeeds, no visible error |
| Page XHR resolves with HTTP 403 | Not a rejection; no GM fallback (`709-710`, `764-781`) | Logged error with 403 hint; transient -> backoff, not latched (TEST 23, `tests/test-harness.js:934-958`) |
| Page XHR resolves 400 with `api key` in body, or 401 | `markAntiTranslateUnavailable` -> `antiTranslateUnavailable = true`; re-enable timer 600 000 ms; logged | Fetching stops for 10 minutes; then may retry on a later scan; no popup |
| Page XHR resolves 429 / 5xx | Transient -> `noteTransientFailure`; backoff 30 s, 60 s, ... capped 5 min | Requests pause then resume; tabs title/playback keep working |
| Page XHR + GM fallback both fail | `logApiRequestFailure` (key redacted) + transient backoff (`726-736`, `783-797`) | No UI alert (popup removed); console has `[YEP]` details |
| Response not `youtube#videoListResponse`/items array, or invalid JSON | Logged + transient backoff (`801-813`) | No restore for that batch; later retry after backoff |
| Video missing from API response (deleted/private) | Cached as `null` (`831-833`); `missing` filter treats cached ids as resolved | Title/description left as YouTube rendered them; never re-requested this session (TEST 10, `tests/test-harness.js:603`) |
| Feature disabled or key changed while fetch in flight | Generation checks at `755`, `799`, `1054`, `1068` abort further batches/apply | Partial cache only; no stale restore |
| Mutation storm on page | One 350 ms scan timer (`1033-1042`); scans in flight coalesce into one queued rerun (`1045-1048`, `1082-1085`) | Bounded request/scan rate |
| Error inside scan (DOM/Api) | Caught at `1077-1079`, logs `yepWarn`; `finally` resets in-flight flag | No crash; pause/speed features continue |
| Cache exceeds 100 entries | Oldest inserted entries evicted (`562-566`) | Old videos may be re-fetched if they reappear |
| User clicks menu while enabled | Prompts for key again (`1153-1163`); empty/cancel deletes key and disables (`1128-1136`) | Re-enter key or turn off |
| Page has no `MutationObserver` | `setupAntiTranslateObserver` returns (`1092`) | No automatic rescans after the initial queued scan |
| Log popup expectation | `alertError()` is a no-op (`86-89`); all `alertError()` calls are commented out (`626`, `640`, `734`, `810`, `1178`) | **No popup ever appears**; README now documents console-only logging (`README.md:219-225`), and the stale header comment (`60-64`) still claims a popup |

## What is NOT in this flow

- No polling loop; restoration is observer + throttle driven
  (README internals describe the observer/throttled scan, `README.md:355-364`;
  comment at `465-468`).
- No HTML injection: restoration writes `textContent` only, explicitly to avoid
  XSS/Trusted Types issues (`974-976`).
- No OAuth or server-side proxy; the user supplies their own YouTube Data API
  v3 key, sent only to `www.googleapis.com` (`757`).
- No retry of negative-cached ids (deleted/private) during the page session
  (`829-833`).
- No restoration of comments, chapters, playlist names, or other text.
- The error popup still described in the logging header comment
  (`youtube-enhanced-playback.user.js:60-64`) is not implemented
  (`alertError()` at `86-89` is a no-op); README now documents that there is no
  popup (`README.md:219-225`). `ERROR_ALERT_TEXT`, `ERROR_ALERT_COOLDOWN_MS`,
  and `lastErrorAlertAt` (`67-72`) are unused.
- Cross-tab request serialization described by the dead `antiTranslateFetch`
  comment (`168-174`) is not active; `antiTranslateFetch` has no callers
  (`165-208`).

## Observations — INFERRED, not verified at runtime

- **"Session" wording vs. 10-minute re-enable.** `markAntiTranslateUnavailable`
  logs "disabled for this session" (`620`), but schedules a 600 000 ms timer
  that sets `antiTranslateUnavailable = false` (`612-617`). The next mutation
  or scan after that can retry the same key. README now documents the
  10-minute re-enable (`README.md:204-208`, `420-422`); the log text at `620`
  is the stale statement.
- **No popup.** `antiTranslateFailureNotified` is set (`625`) but nothing reads
  it to show UI; `alertError` is empty (`86-89`).
- **Backoff does not affect `queueAntiTranslateScan` directly**; it returns
  early inside `fetchOriginalSnippets` when `Date.now() < antiTranslateRetryAt`
  (`743`), so scans still run, only requests are skipped. Each retry adds no
  request until the window elapses; when a request succeeds, counters reset
  (`814-815`).
- **Cache eviction is FIFO, not LRU.** `getOriginalSnippet` does not re-insert
  the key in the Map (`550-553`), so recently read older entries can still be
  evicted first.
- **In-flight page XHR after disable** is not aborted (no AbortController);
  generation checks discard its results when it resolves.
- **Page XHR 403 never falls back to GM** because fallback only happens on a
  rejected promise (transport error), not on non-2xx response
  (`707-738` vs `764-781`). Test 23 asserts this (`tests/test-harness.js:949`).
- **Redaction covers logs only.** The API key is part of the request URL
  (`757`) and appears in the browser Network tab (README `README.md:195-202`).
- **Duplicate settings load.** Immediate and `DOMContentLoaded` callbacks
  (`1578-1595`) both attach the observer and queue a scan if active; guards
  (`antiTranslateObserver`, scan timer) make the repeats no-ops.
- **Restored fullscreen title** (`.ytp-title-link`, `923-927`) is not marked
  with a dataset marker, unlike the main `h1` (`920`); it will be rewritten on
  each scan if different, which is fine because the `textsMatch` check is cheap.
- **Site-wide activation when enabled.** Boot/DOMContentLoaded settings loading
  and the menu toggle call `setupAntiTranslateObserver()` and
  `queueAntiTranslateScan()` regardless of `isWatchPage()` (`1578-1595`,
  `1097-1106`). On non-watch pages, `scanForOriginalTitles()` skips the
  watch-page relock/main-title/description calls (`1072-1075`) but still
  collects link ids, fetches snippets, and runs `applyOriginalTexts()` and
  `restoreReferencedDescriptions()` (`1070`, `1020-1026`), so title links (and
  matching `#description-text` blocks) in lists on other YouTube pages can be
  rewritten. README documents this site-wide behavior (`README.md:12-16`,
  `184-190`, `388-393`).

## Where the trace stops

- YouTube Data API v3 server-side behavior: key/referrer validation, quota,
  `videoListResponse` contents for deleted/private/region-blocked videos.
- Browser CORS/referrer rules that determine whether a page XHR succeeds
  (comment at `653-657` asserts googleapis allows the youtube.com origin; not
  verifiable from this repository).
- Userscript manager implementations of `GM.*` async APIs, `GM_xmlhttpRequest`,
  and menu command hosting.
- YouTube's own DOM rendering/rerendering timing for titles/descriptions.
