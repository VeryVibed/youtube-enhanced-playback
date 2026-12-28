# Potentially AI-Assisted Code

This document flags code that has characteristics which **may** indicate AI
assistance or generated-and-patched code and therefore deserves careful manual
review. It does **not** claim any code was written by AI. Evidence is separated
from speculation.

## Evidence (observable in the repository)

### 1. Single massive IIFE with layered, patch-like structure

- `youtube-enhanced-playback.user.js` is 1652 lines in one closure with no
  modules, yet has distinct "eras" of style: numbered-step comments with emoji
  (`168-200`), long single-purpose comment blocks (`54-64`, `643-657`,
  `974-976`), and later added defensive checks (`1028-1030`, `1343-1356`).
- Duplicate or near-duplicate comments appear for the same concept, e.g.
  `explainApiError` is described twice with almost identical wording
  (`98-101` and `581-586`).
- Version bookkeeping was inconsistent: before the 2026-12-28 README refresh,
  its version history was out of order and omitted 1.0.16/1.0.17; in git,
  several PR commits kept the previous `@version` until a later bump (`1d68384`
  and `a998406` still `1.0.14`; `2cc6a49` still `1.0.15`), and `package.json:4`
  still says `1.0.15` while script/README say `1.0.17`.

### 2. Dead code and commented-out UI left in place

- `antiTranslateFetch` (`165-208`) has no callers; its related lock/queue
  variables (`216-219`) are unused by live code.
- `alertError()` was replaced by an empty function (`86-89`); all call sites
  were commented out instead of removed (`626`, `640`, `734`, `810`, `1178`),
  leaving unused constants `ERROR_ALERT_TEXT`, `ERROR_ALERT_COOLDOWN_MS`,
  `lastErrorAlertAt` (`67-72`) and a stale header comment claiming a popup is
  shown (`60-64`).
- `antiTranslateFailureNotified` is set but never consumed (`222`, `624-626`).

### 3. Verbose, defensive, repetitive implementation

- Nearly every optional DOM/browser access is guarded with optional chaining,
  duck-typing, or try/catch, often with explanatory comments (e.g. `471-521`,
  `658-700`, `1358-1372`, `1408-1418`).
- `restoreMainVideoTitleOnPage` runs twice per scan through two call paths
  (`1020-1026`, `1070-1075`); settings load callbacks are duplicated
  (`1578-1595`).
- `promptForApiKey` builds a multi-line instruction string inline (`1110-1119`)
  containing full API setup directions, typical of AI-generated UX copy.

### 4. Large stub-based test harness coupled to historical patches

- `tests/test-harness.js` implements a mini DOM/selector engine (`18-154`),
  microtask MutationObserver shim (`156-169`), fake XHR/GM layers
  (`215-313`), and 23 tests with version-tagged names such as
  `(1.0.12)`, `(1.0.13+)`, `(1.0.13)` (`813`, `934`, `840`).
- Tests contain meta-commentary about previous bugs:
  "previously double-incremented, so it only retried ~10 times / 5 s"
  (`tests/test-harness.js:911-914`), "the old code stopped at ~10" (`929`).
  This is consistent with iterative AI-assisted bug fixing, but equally with
  human regression test authoring.
- Tests sleep in real time (`sleep(10500)` at `766`), suggesting generated tests
  optimized for directness over speed.

### 5. History signals (git metadata, not file content)

- Recent commit history includes merge branches named
  `freeai/youtube-enhanced-playback-*` and repeated "Bump version ..." commits
  (`git log --oneline`: `a392361`, `7b0c2cc Bump version to 1.0.17`,
  `277d4f7 Merge pull request #12 from VeryVibed/freeai/...`,
  `a756a83 Bump version from 1.0.15 to 1.0.16`, `2cc6a49 initial`). Branch
  naming is a weak signal only.

### 6. Suspicious implementation details likely under-tested

- `player.contentWindow.postMessage(...)` where `player` is
  `document.getElementById('movie_player')` (`278-281`, `1388-1392`); in a
  real page that element normally has no `contentWindow`, so the call throws
  and is swallowed. The harness never gives `player` a `contentWindow`
  (`tests/test-harness.js:341-347`), so this branch's behavior is unverified.
- `userInteracted` is set to `true` in two places and never reset (`244`,
  `1325`, `1381`, `1434`, `1639`), silently disabling parts of the paused-load
  guard after first play.
- `stampTimecode` deletes an existing `?t=` in the first/last 10% band
  (`1297-1304`); README now documents this (`README.md:144-149`), but it can
  still remove `t` from a shared deep link.

## Speculation (clearly not proven)

- The mix of Turkish comments in the workflow file
  (`.github/workflows/opencode.yml:1-6`, `27-36`) and English code comments
  suggests the workflow was added by a different author/tool than the main
  script.
- The fine-grained version bumps `1.0.15 -> 1.0.16 -> 1.0.17` with one-line
  "Bump version" commits and PR merges from `freeai/*` branches is consistent
  with an automated code-assistant workflow, but could also be normal manual
  releases.

## Review recommendations

Prioritize manual review of:

1. `clearPausedLoadOnUserPlay` / `onAutoplayPlay` / `userInteracted` lifecycle
   (`1324-1435`).
2. The `pageXmlHttpRequest` -> `gmXmlHttpRequest` fallback and HTTP error paths
   (`658-836`) including the 10-minute re-enable timer (`609-628`).
3. `ensureSpeedButton` / body observer registration timing (`1558-1568`).
4. Remaining version drift (`package.json:4` says `1.0.15` vs script/README
   `1.0.17`) and stale code comments/log text
   (`youtube-enhanced-playback.user.js:60-64`, `619-622`).
5. Remove or wire up dead code (`antiTranslateFetch`, `alertError` remnants).
