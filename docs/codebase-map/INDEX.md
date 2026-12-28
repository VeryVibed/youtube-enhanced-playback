# Codebase Map — YouTube Enhanced Playback

Persistent, evidence-based map of the `youtube-enhanced-playback` repository:
a single-file userscript that enhances YouTube watch pages with speed control,
clean tab title, paused load, timecode URLs, and opt-in original-title
restoration.

- **Generated:** 2026-12-28
- **Commit:** `a392361` (branch `main`)
- **Archetype:** Frontend application (client-side browser userscript; no backend)

## Start here

- [TL;DR](./01-tldr.md)
- [System Architecture](./02-system-architecture.md)
- [The Spine](./05-the-spine.md)
- [Recommended Reading Order](./06-recommended-reading-order.md)

## Architecture

- [System Architecture Diagram](./02-system-architecture.mmd)
- [Dependency Graph](./03-dependency-graph.md)
- [Dependency Graph Diagram](./03-dependency-graph.mmd)

## Data Flows

- [Flow 1 — Watch page boot and speed control](./04-data-flows/watch-page-boot-and-speed.md)
  ([diagram](./04-data-flows/watch-page-boot-and-speed.mmd))
- [Flow 2 — Paused load and play guard](./04-data-flows/paused-load-guard.md)
  ([diagram](./04-data-flows/paused-load-guard.mmd))
- [Flow 3 — Title lock and SPA navigation](./04-data-flows/title-lock-and-spa-navigation.md)
  ([diagram](./04-data-flows/title-lock-and-spa-navigation.mmd))
- [Flow 4 — Timecode URL stamping on pause](./04-data-flows/timecode-url-stamping.md)
  ([diagram](./04-data-flows/timecode-url-stamping.mmd))
- [Flow 5 — Original-title restoration (opt-in)](./04-data-flows/original-title-restore.md)
  ([diagram](./04-data-flows/original-title-restore.mmd))

## Understanding

- [Key Concepts](./08-key-concepts.md)
- [Potentially AI-Assisted Code](./07-potentially-ai-assisted-code.md)
- [Open Questions](./09-open-questions.md)
