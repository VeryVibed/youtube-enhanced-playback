# Dependency Graph

## File and directory dependencies

The repository has only five files. There are **no npm dependencies**
(`package.json:1-10` has no `dependencies` or `devDependencies` fields).

| From | To | Mechanism | Notes |
| --- | --- | --- | --- |
| `tests/test-harness.js` | `youtube-enhanced-playback.user.js` | `fs.readFileSync` (`tests/test-harness.js:4-9`) and `vm.runInContext` (`tests/test-harness.js:314-316`) | Harness never imports the script; it executes source text in a fake-DOM sandbox |
| `package.json` | `tests/test-harness.js`, `youtube-enhanced-playback.user.js` | `scripts.test` / `scripts.check` (`package.json:6-8`) | Both use `node` |
| `.github/workflows/opencode.yml` | `@opencode/cli` via npm, Anthropic API | `npm install --global @opencode/cli`; `opencode run --standalone --auto --model anthropic/claude-sonnet-5-5` (`opencode.yml:32-39`) | Manual `workflow_dispatch` only; unrelated to userscript runtime |
| `README.md` | — | Documentation only | No code dependency |

## External runtime dependencies of the userscript

`youtube-enhanced-playback.user.js` has no imports. Its runtime contracts are:

- Browser DOM: `document.querySelector*`, `MutationObserver`, `history.replaceState`,
  `XMLHttpRequest`, `URL`/`URLSearchParams`, `setTimeout`, `window.location`.
- Userscript manager: GM storage (`GM.getValue/setValue/deleteValue` or GM_*
  globals), menu registration, `GM_xmlhttpRequest` fallback
  (`youtube-enhanced-playback.user.js:471-521`, `674-700`, `1165-1185`).
- YouTube page: `yt-navigate-finish` event, `<video>`, `#movie_player`,
  `.ytp-right-controls`, `.ytp-time-duration`, `#upload-info a`, title nodes.
- Google: `https://www.googleapis.com/youtube/v3/videos` (only when the
  original-title feature is enabled).

## Internal module coupling

The single IIFE is organized into loosely coupled function groups that share
closure state (no classes, no exports):

- **Helpers + logging** (`youtube-enhanced-playback.user.js:54-315`) are used by
  every other group.
- **Init/SPA** (`youtube-enhanced-playback.user.js:1466-1652`) is the hub: it
  calls into speed, paused-load, title, and original-title functions, and owns
  the shared per-video state.
- **Title locker** and **original-title enricher** couple explicitly:
  `scanForOriginalTitles` calls `relockTitleWithOriginal`
  (`youtube-enhanced-playback.user.js:1072-1074`), and `tryLockTitle` prefers
  the cached original title (`youtube-enhanced-playback.user.js:406-407`).
  Both read `lockedChannelName`/write `lockedTitle`.
- **Paused-load guard** and **timecode stamper** share the single
  `ensureVideoListeners` registration and `getVideoId` / `isWatchPage` helpers.

### Suspicious coupling / anomalies

- `antiTranslateFetch` (`youtube-enhanced-playback.user.js:165-208`) is dead
  code: its only callers do not exist in the repository (verified by search).
  Its related globals (`antiTranslateGlobalLock`, `antiTranslateFetchQueue`,
  `antiTranslateLastTs`, `ANTI_TRANSLATE_MIN_INTERVAL`
  `youtube-enhanced-playback.user.js:216-219`) are never read by live code.
- `restoreMainVideoTitleOnPage` is called twice per active scan: once through
  `applyOriginalTexts` and again explicitly in `scanForOriginalTitles`
  (`youtube-enhanced-playback.user.js:1020-1026`, `1070-1075`). Idempotent, but
  redundant.
- `loadAntiTranslateSettings` is triggered both immediately and again on
  `DOMContentLoaded` with identical callback bodies
  (`youtube-enhanced-playback.user.js:1578-1595`); the singleton promise makes
  this harmless but duplicated.
- `clearPausedLoadOnUserPlay` attempts
  `player.contentWindow.postMessage(...)`, while `getPlayer()` returns the
  `#movie_player` DOM element (`youtube-enhanced-playback.user.js:278-281`,
  `1388-1392`). In a normal YouTube page that element has no `contentWindow`,
  so this call throws and is swallowed; the `video.play()` call above it is the
  effective path.

## Diagram

See [03-dependency-graph.mmd](./03-dependency-graph.mmd), also embedded below.
Groups follow directories; external services use stadium shapes; the dead
function is styled dashed grey.

```mermaid
flowchart TB
  subgraph Root["youtube-enhanced-playback/ (repo root)"]
    US["youtube-enhanced-playback.user.js"]
    README["README.md"]
    PKG["package.json"]
  end

  subgraph TestsDir["tests/"]
    TH["test-harness.js"]
  end

  subgraph Workflows[".github/workflows/"]
    WF["opencode.yml"]
  end

  subgraph Internal["Inside userscript IIFE (function groups)"]
    Init["Init & SPA<br/>1466-1652"]
    Title["Title locker<br/>317-459"]
    Guard["Paused-load & timecode<br/>1276-1464"]
    Speed["Speed button<br/>1187-1274"]
    Orig["Original-title enricher<br/>461-1185"]
    Helpers["Helpers + logging<br/>54-315"]
    ATF["antiTranslateFetch (dead)<br/>165-208"]
  end

  YTDOM(["YouTube DOM & player"])
  GM(["Userscript manager GM.*"])
  API(["YouTube Data API v3"])
  CLI(["@opencode/cli via npm"])
  LLM(["Anthropic API<br/>claude-sonnet-5-5"])

  TH -->|"fs.readFileSync"| US
  TH -->|"vm.runInContext"| US
  PKG -.->|"scripts.test: node tests/test-harness.js"| TH
  PKG -.->|"scripts.check: node --check"| US
  README -.->|"documents current behaviour (1.0.17)"| US
  WF -.->|"npm install -g"| CLI
  WF -.->|"opencode run --model"| LLM

  Init --> Title
  Init --> Guard
  Init --> Speed
  Init --> Orig
  Init --> Helpers
  Title --> Helpers
  Guard --> Helpers
  Speed --> Helpers
  Orig --> Helpers
  Orig --> Title
  Orig -.->|"never called"| ATF
  Speed --> YTDOM
  Guard --> YTDOM
  Title --> YTDOM
  Orig --> YTDOM
  Orig -->|"GM storage + menu"| GM
  Orig -->|"HTTPS GET (enabled only)"| API
  Helpers --> Log["[YEP] console logging"]

  classDef unwired stroke-dasharray: 5 5,stroke:#999,color:#999;
  class ATF unwired;
```
