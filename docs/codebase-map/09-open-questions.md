# Open Questions

## Confirmed unknowns

These cannot be answered from the repository content alone:

1. **Real runtime behavior in a browser/YouTube.** All analysis is static plus
   code reading of the stub test harness. After map generation, portable Node
   v26.15.1 was installed; the 23 harness tests pass on commit `a392361`
   (102 passed, 0 failed) and `node --check` passes. Real browser/YouTube
   runtime remains unverified.
2. **YouTube DOM contract in production.** Selectors such as
   `h1.ytd-watch-metadata yt-formatted-string`, `#upload-info a`,
   `.ytp-right-controls`, `.ytp-time-duration`,
   `.ytp-title-link` (`youtube-enhanced-playback.user.js:319-346`, `410`,
   `923`, `915`) may differ by YouTube rollout, language, or experiment; the
   repository has no contract test against live YouTube.
3. **Google API referrer/CORS behavior.** The comment at
   `youtube-enhanced-playback.user.js:643-657` asserts googleapis allows the
   youtube.com origin via CORS and that page XHR carries the referrer needed
   by restricted keys; this is not verifiable from repository evidence.
4. **`@opencode/cli` package and `anthropic/claude-sonnet-5-5` model.** The
   workflow (`.github/workflows/opencode.yml:32-39`) invokes
   `npm install --global @opencode/cli` and
   `opencode run --standalone --auto --model anthropic/claude-sonnet-5-5`;
   whether that package and model ID are valid/current was not verified.
   Whether the `ANTHROPIC_API_KEY` secret is configured is unknown.
5. **License status.** `README.md:424` states no license file has been
   added. Reuse/distribution rights are therefore unspecified.
6. **Why `userInteracted` is never reset.** Code evidence: set at `1381` and
   `1434`, read at `1325` and `1639`, never assigned `false`; off-watch init
   resets `interactedVideoId` but not `userInteracted` (`1490-1491`). Whether
   this is intentional ("once the user has played anything, leave autoplay
   alone") or an oversight cannot be determined from the repo.
7. **Why `.ytp-autonav-toggle-button` is classified as a play control**
   (`youtube-enhanced-playback.user.js:1349-1350`). Toggling autoplay does not
   start playback, yet it releases the paused-load guard; README now lists the
   selector as a deliberate-play target (`README.md:99-105`), but the design
   intent is still unclear.
8. **`player.contentWindow.postMessage` target**
   (`youtube-enhanced-playback.user.js:1388-1392`). `getPlayer()` returns the
   `#movie_player` element (`278-281`); on YouTube that is normally a `<div>`
   with no `contentWindow`. What the author expected this to post to is
   unclear; tests never exercise it successfully.
9. **Test-only timing vs. production.** The harness drives `MutationObserver`
   callbacks via a microtask queue and fires events manually
   (`tests/test-harness.js:156-169`, `298-303`); real YouTube event ordering
   (e.g. `play` vs `pointerdown`, `loadedmetadata` timing, control-bar
   re-render) is not modeled.
10. **`describeError` and `explainApiError` duplicate exports** — not a bug, but
    legacy wrapper `describeApiError` (`587-589`) has no remaining callers
    besides logs; whether it is kept for compatibility is unknown.
11. **Returning to the last-played video id skips paused load.** `init` sets
    `pausedLoadVideoId = null` when `interactedVideoId === videoId` (`1514-1517`),
    so navigating back to the same video id as the last explicit play (without
    passing through a non-watch page) does not re-pause it (README now documents
    this under Limitations, `README.md:407-410`). Whether this is intended is
    unknown.

## Documentation vs. implementation status

`README.md` was refreshed on 2026-12-28 (uncommitted at map update time) to
match the current code and git history; the earlier README conflicts (version
1.0.15, popup claim, "disabled for session", undocumented 10% `t` deletion,
unordered history missing 1.0.16/1.0.17) are resolved there. Remaining
mismatches:

1. **Version:** `youtube-enhanced-playback.user.js:5` and `README.md:11` say
   `1.0.17`; `package.json:4` still says `1.0.15`. README version history
   (`README.md:426-443`) is now ordered and includes 1.0.16/1.0.17 with commit
   references.
2. **Error popup (code comments vs implementation/README):** README now says
   there is no popup (`README.md:219-225`); the script header comment still
   describes `alertError` showing a popup (`youtube-enhanced-playback.user.js:60-64`),
   implementation is a no-op (`86-89`), call sites are commented out (`626`,
   `640`, `734`, `810`, `1178`), and `ERROR_ALERT_TEXT` /
   `ERROR_ALERT_COOLDOWN_MS` / `lastErrorAlertAt` (`67-72`) are unused.
3. **"Session" log vs. 10-minute re-enable:** the log at
   `youtube-enhanced-playback.user.js:620` still says "disabled for this
   session"; code re-enables after 600 000 ms (`612-617`) and README documents
   the 10-minute re-enable (`README.md:204-208`, `420-422`).
4. **Dead `antiTranslateFetch` comment** claims cross-tab rate limiting
   (`youtube-enhanced-playback.user.js:165-208`, `219`); function has no
   callers.
5. **Timecode comment vs. 10% deletion:** the comment at `1283-1284` only
   mentions protecting shared deep links from `t=0`, while code deletes `t` in
   both the first/last 10% bands (`1296-1304`); README now documents the
   deletion (`README.md:144-149`, `267`, `411-414`, `434`).

## Questions for the developer

1. Should `userInteracted` be reset per video/navigation? If yes, where — on
   `init(resetSpeed=true)` or on `yt-navigate-finish`? Should returning to an
   already-played video re-arm the paused-load guard?
2. Was `.ytp-autonav-toggle-button` intentionally included in
   `USER_PLAY_SELECTOR`, or should clicking it leave the guard armed?
3. Is deleting an existing `?t=` inside the 10% bands intentional (to avoid
   deep links near start/end), or should those branches leave the URL alone?
   README now documents the deletion.
4. Was removing the error popup deliberate (README now documents console-only
   logging)? If so, should the stale header comment (`60-64`), unused constants
   (`67-72`), and no-op `alertError` (`86-89`) be removed?
5. Should a fatal API failure stay latched for the whole page session instead
   of re-enabling after 10 minutes? README now documents the 10-minute behavior.
6. Now that README says `1.0.17`, should `package.json`'s `version` field be
   bumped from `1.0.15` to `1.0.17`?
7. Is `.github/workflows/opencode.yml` meant to be active? It requires
   `ANTHROPIC_API_KEY` and only runs via `workflow_dispatch`.
8. Is the `player.contentWindow.postMessage` branch meant to target an iframe
   player in some embeds? If not, should it be removed?
9. Should `ensureSpeedButton` use `POST /watch` observer registration that does
   not depend on `DOMContentLoaded` alone (`1564-1568`)?

## What was not explored

- **No browser execution:** the Node test harness was run with portable Node
  v26.15.1 (`102 passed, 0 failed`), but no browser or userscript manager ran
  the script and no live YouTube page was inspected. Tests were not run during
  initial map generation, only after Node installation.
- **No network/API calls:** YouTube Data API v3 behavior (quota, key
  restrictions, response shapes) was not exercised.
- **No GitHub Actions run inspected:** `.github/workflows/opencode.yml`
  execution, secret availability, and OpenCode CLI behavior on
  `ubuntu-latest` are unverified.
- **Git history** was inspected via one-line log plus diffs of the feature and
  version-bump commits used to rebuild the README version history; GitHub PR
  discussions and pre-repository 1.0.5 history (not in git) were not inspected.
- **Userscript manager internals** (Tampermonkey/Violentmonkey semantics for
  `@grant` APIs, sandbox realm, `GM_xmlhttpRequest` headers) were only inferred
  from code comments and option handling.
- **CSS/DOM rendering** of the injected button (`ytp-button`, style block)
  was not evaluated in a real page.

Everything else in the repository (all five files) was read in full for this
map; coverage of source content is complete, only runtime and external
behavior remain unexplored.
