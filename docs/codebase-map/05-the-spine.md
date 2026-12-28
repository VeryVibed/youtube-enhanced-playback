# The Spine

If you only have one hour to understand this repository, start with these
files and sections. The repo has five files; nearly all complexity is inside
one of them.

## 1. `youtube-enhanced-playback.user.js` — the whole application

- **Path:** `youtube-enhanced-playback.user.js` (1652 lines)
- **Responsibility:** Entire runtime: boot/SPA handling, speed control,
  paused-load guard, title lock, timecode stamping, opt-in original titles.
- **Why it matters:** There is no other source code; every feature and bug lives
  here.
- **What it connects to:** YouTube DOM/player, browser history, GM storage and
  menu APIs, YouTube Data API v3.
- **Read before:** Nothing inside the codebase; read the UserScript metadata
  header first (`youtube-enhanced-playback.user.js:1-25`), then the constants
  (`36-52`) and IIFE guard (`27-32`).

### 1a. UserScript metadata block (`youtube-enhanced-playback.user.js:1-25`)

- Declares name, `@version 1.0.17`, match pattern `*://www.youtube.com/*`,
  `@run-at document-start`, update/download URLs, and grants
  (`GM.getValue/setValue/deleteValue`, `GM.registerMenuCommand`,
  `GM_xmlhttpRequest`, `@connect www.googleapis.com`).
- Explains why original-title requests use page XHR first: requests need the
  youtube.com `Referer`/`Origin` for referrer-restricted API keys.
- **Understand first:** this is the contract with the userscript manager; the
  rest of the file assumes these grants.

### 1b. Logging and helpers (`youtube-enhanced-playback.user.js:54-315`)

- `[YEP]`-prefixed logging (`66-84`), no-op `alertError` (`86-89`), API error
  explanations (`102-152`), dead `antiTranslateFetch` (`165-208`), shared state
  variables (`210-250`), `debounce`, `getVideoId`/`isWatchPage`, duration
  conversion helpers (`254-315`).
- **Why it matters:** every feature depends on `isWatchPage()`/`getVideoId()`
  and the shared closure state declared here.

### 1c. Boot / SPA / observers (`youtube-enhanced-playback.user.js:1466-1652`)

- `init()` retry loop, `debouncedInit` on `yt-navigate-finish`, body observer
  for the speed button, capture listeners, original-title startup, `boot()`,
  and the `documentElement` safety net.
- **Why it matters:** this is the hub that wires all features per video and
  cleans state on navigation.
- **Read before:** `getVideoId`/`isWatchPage` (`266-276`), constants (`36-43`).

### 1d. Paused-load guard and timecode (`youtube-enhanced-playback.user.js:1276-1464`)

- `stampTimecode`, `onPause`, `onSeeked`, `onAutoplayPlay`,
  `isPlayControlElement`, `clearPausedLoadOnUserPlay/Key`,
  `ensureVideoListeners`.
- **Why it matters:** highest density of event-ordering and race handling in
  the playback features; explains why listeners are capture-phase and
  duck-typed.
- **Understand first:** `pausedLoadVideoId` / `userInteracted` /
  `interactedVideoId` state (`242-247`).

### 1e. Title locker (`youtube-enhanced-playback.user.js:317-459`)

- `getChannelName`, `getVideoTitle`, `applyLockedTitle`, `setupTitleObserver`,
  `clearTitleLock`, `scheduleTitleRetry`, `tryLockTitle`.
- **Why it matters:** central example of the retry + generation-counter +
  stability-gate pattern; also where stale-navigation protection for titles is
  implemented.
- **Understand first:** `titleLockGeneration`, `pendingTitle`, `pendingChecks`
  (`231-240`).

### 1f. Speed button (`youtube-enhanced-playback.user.js:1187-1274`)

- `ensureButtonStyles`, `applySpeed`, `syncButtonLabel`, `ensureSpeedButton`.
- **Why it matters:** the only visible UI the script adds; shows the
  `playbackRate` + `defaultPlaybackRate` + `movie_player.setPlaybackRate`
  triple-write and DOM re-insertion strategy.

### 1g. Original-title enricher (`youtube-enhanced-playback.user.js:461-1185`)

- GM storage wrappers, settings, API failure classification/backoff, XHR
  transports, batching/cache, DOM link collection, text restoration, scan
  scheduling, menu command.
- **Why it matters:** ~45% of the file and the only code that touches network,
  persistent storage, and user credentials.
- **Read before:** flow 5 in `04-data-flows/original-title-restore.md`; keep in
  mind it is inert unless enabled.

## 2. `tests/test-harness.js` — executable specification (963 lines)

- **Path:** `tests/test-harness.js`
- **Responsibility:** Stub DOM (`El`, `MutationObserver`), VM sandbox
  (`makeEnv`), fake GM APIs/XHR, watch-page builder, and 23 numbered tests
  (`365-963`).
- **Why it matters:** documents intended behavior and regressions with exact
  expectations; tests 1–8 cover playback features, 9–15 and 23 original titles,
  16–22 edge cases (retries, guards, timecode, live, keys).
- **What it connects to:** reads and runs the userscript via `fs.readFileSync`
  + `vm.runInContext` (`4-9`, `314-316`); requires Node (`package.json:7-8`).
- **Read before:** README's features and version history; the script's state
  variables.
- **Caveats:** runs on real timers (several tests sleep seconds; TEST 16 sleeps
  10.5 s+), fake DOM is an approximation of the browser — e.g. `contentWindow`
  is absent, `El` has no `isContentEditable`, and `style`/CSS is inert.

## 3. `README.md` — user-facing contract and changelog

- **Path:** `README.md`
- **Responsibility:** feature descriptions, install/usage, internals summary,
  constants table, limitations, version history with commit references.
- **Why it matters:** best high-level description of expected behavior; refreshed
  on 2026-12-28 to match current code (1.0.17), including the 10% timecode band,
  10-minute fatal-failure re-enable, console-only error handling, and the shared
  init retry budget. `package.json` version is still `1.0.15`.
- **Read before:** implementation remains the source of truth for details
  (see `09-open-questions.md`).

## 4. `package.json` — scripts and metadata

- **Path:** `package.json:1-10`
- **Responsibility:** name/version (`1.0.15`, behind the script's `1.0.17`),
  tests scripts invoking `node`.
- **Why it matters:** no dependencies; shows how tests are meant to be run
  (`npm test`, `npm run check`); Node is required (portable Node v26.15.1 was
  installed at `R:\Apps_Box\opencode-windows-x64\portable-node`).

## 5. `.github/workflows/opencode.yml` — manual OpenCode GitHub Action

- **Path:** `.github/workflows/opencode.yml:1-39`
- **Responsibility:** `workflow_dispatch` job that checks out the repo,
  installs `@opencode/cli` with npm, and runs
  `opencode run --standalone --auto --model anthropic/claude-sonnet-5-5 "$PROMPT"`
  using secret `ANTHROPIC_API_KEY`.
- **Why it matters:** shows repo automation intent, but has no connection to
  the userscript runtime and requires a configured secret.
- **Read before:** knowing the repo has no CI tests; this workflow is manual and
  does not run `npm test`.

## Optional: external contract of userscript APIs

You do not need to read any external documentation to navigate the repo, but
understanding what the script expects from the host (userscript manager
`GM.*` promise/legacy APIs, Tampermonkey/Violentmonkey menu commands) helps
when debugging the opt-in feature.
