# Recommended Reading Order

Read in this order to go from "what is this?" to "I can change it safely".
Every path is relative to the repository root.

1. **`README.md` (`README.md:1-443`)**
   - *What:* feature list, usage table, internals summary, constants,
     limitations, version history with commit references.
   - *Why:* fastest orientation to the product and its intended behavior;
     refreshed on 2026-12-28 to match current code (1.0.17).
   - *Concept taught:* the five features and their user-visible rules.
   - *Caveat:* `package.json:4` still says version `1.0.15`, and some code
     comments/log text are older than the README; verify claims against code.

2. **`package.json` (`package.json:1-10`)**
   - *What:* version and test commands.
   - *Why:* shows there are no dependencies and tests need Node.
   - *Concept taught:* how to run the test harness.

3. **Userscript header and constants (`youtube-enhanced-playback.user.js:1-52`)**
   - *What:* metadata grants, match pattern, `@run-at document-start`,
     tunable constants, GM storage keys/API URL/dedupe limits.
   - *Why:* establishes the sandbox contract and every magic number in the file.
   - *Concept taught:* userscript execution environment and configuration.

4. **Helpers and shared state (`youtube-enhanced-playback.user.js:54-315`)**
   - *What:* `[YEP]` logging, `debounce`, `getVideoId`, `isWatchPage`,
     `convertToMinutes`, state variable declarations.
   - *Why:* every later function reads/writes this closure state.
   - *Concept taught:* how watch-page detection and shared per-video state work.

5. **Boot and SPA lifecycle (`youtube-enhanced-playback.user.js:1466-1652`)**
   - *What:* `init` retry loop, `yt-navigate-finish` debounce, observers,
     capture listeners, `boot`.
   - *Why:* it is the control center; understanding it makes every feature flow
     easy to follow.
   - *Concept taught:* retries with generation counters, debounce vs. throttle,
     SPA navigation cleanup.

6. **Speed control (`youtube-enhanced-playback.user.js:1187-1274`)**
   - *What:* `applySpeed`, `syncButtonLabel`, `ensureSpeedButton`.
   - *Why:* simplest feature; teaches the DOM injection/repair pattern.
   - *Concept taught:* triple speed write (`playbackRate`,
     `defaultPlaybackRate`, player API) and button re-insertion.

7. **Paused-load guard and timecode (`youtube-enhanced-playback.user.js:1276-1464`)**
   - *What:* `stampTimecode`, `onPause/onSeeked/onAutoplayPlay`, interaction
     classifiers, `ensureVideoListeners`.
   - *Why:* where most race conditions live; read after `init` to see when
     listeners are registered.
   - *Concept taught:* capture-phase listeners, deferred tick checks, reused
     video elements across SPA navigation.

8. **Title locker (`youtube-enhanced-playback.user.js:317-459`)**
   - *What:* selectors, candidate formatting, 500 ms stability gate, head
     MutationObserver, retry budget.
   - *Why:* second retry/generation pattern; shows how the page title is kept
     stable without fighting SPA navigation.
   - *Concept taught:* two-identical-reads rule, live stream handling, lock
     invalidation.

9. **Original-title enricher (`youtube-enhanced-playback.user.js:461-1185`)**
   - *What:* GM storage wrappers, settings load, failure classification and
     backoff, two XHR transports, batching/cache, DOM restore, scan scheduler,
     menu prompt.
   - *Why:* the most complex and independent subsystem; only relevant if you
     touch the opt-in feature.
   - *Concept taught:* opt-in credential storage, page-XHR-first transport,
     negative caching, fatal vs. transient failures, text-only DOM restore.

10. **Test harness (`tests/test-harness.js:1-365` infrastructure, then
    `365-963` tests)**
    - *What:* fake DOM, VM sandbox, fake GM/XHR, watch-page builder, 23 tests.
    - *Why:* shows concrete expected behavior and edge cases (guard release
      rules, retry budgets, 403 handling). Skim infrastructure first, then read
      tests by feature group.
    - *Concept taught:* how the script is tested without a browser.

11. **Workflow (`.github/workflows/opencode.yml:1-39`)**
    - *What:* manual GitHub Action running OpenCode.
    - *Why:* last because it does not affect the userscript.
    - *Concept taught:* repository automation surface.

Optional deep dives after the above:

- `docs/codebase-map/04-data-flows/*.md` for end-to-end traces.
- `docs/codebase-map/07-potentially-ai-assisted-code.md` and
  `09-open-questions.md` before reviewing or refactoring the original-title
  subsystem.
