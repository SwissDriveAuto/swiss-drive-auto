# Changelog of the engine API

The engine's public API is what `viewer/src/engine.ts` exports (the package's `./engine` entry) plus the stylesheets exported next to it; see [viewer/ENGINE.md](viewer/ENGINE.md). Versions follow the `version` in `package.json`. While it is 0.x, a minor version (0.1 → 0.2) may break hosts and a patch version (0.1.0 → 0.1.1) does not. Every breaking change is listed here with what a host has to change.

## 0.1.2 — 2026-12-17

Streaming published maps. Not breaking: everything is new or optional.

- `PublishedSource` (a `TileSource`): plays a block published by `npm run blocks -- publish` from any storage. `PublishedSource.open({ catalog, block, resolve, revision?, indexSha256?, cache?, records?, batchWindowMs?, batchSize?, concurrency? })`; `resolve(objects, signal, { renew })` gives the URLs (`baseUrlResolver(base)` for a static server or a public bucket; a hosted service passes its signing API). `preload(areas, onProgress, { signal, kinds })` loads LV95 circles into the cache; `stats` counts cache hits, downloads, bytes, renewals and hash failures. Files are kept in Cache Storage by their SHA-256 (`openContentCache`, `CONTENT_CACHE_NAME`, `memoryContentCache`), the index seen in IndexedDB (`indexedDbRecords`, `memoryRecords`).
- `TileSource.credits` (optional, `SourceCredits`): a source that knows its data's credits; the engine shows the text and links to the terms pages.
- The engine retries tiles that failed to load (2 s, doubling up to 30 s); a vehicle whose terrain or roads are not loaded waits with a note, and Retry once a file failed.
- Performance marks `yourmap:first-frame` and `yourmap:drivable` (measurements).
- After review, the same day: `PublishedSource.open` plays the cache only when the catalog cannot be reached (no connection, 5xx); a refused (401, 403) or missing catalog and an active revision without `indexSha256` are errors. Cached files are checked against their hash, `preload` counts a file as done once it is kept in the cache, and hashing works without Web Crypto (plain http on a LAN).

## 0.1.1 — 2026-12-17

- `GameFeatures.addresses` (optional, default on): off, the engine ignores the package's address layer (location line, building addresses as map destinations, removal labels). Not breaking: hosts that pass no value keep the layer.

## 0.1.0 — 2026-12-17

First versioned API.

- `startGame(options)` with the options of the engine split (container, tile source, house, user store, settings storage, features, start point, visit options, loading screen) and `plugins`.
- Plugins: `GamePlugin` with `setup(ctx)` returning an optional dispose; the context gives events, slots, the user store, the settings and notes.
- Slots: `beforeStart`, `settings.sections`, `races.tabs`, `races.raceActions`, `race.startPanel`, `race.finished`, `hud.corner`.
- Events: `worldReady`, `raceReady` (on the start line), `raceStarted` (drove off, the clock started), `raceFinished`, `teleported`, `settingsChanged`.
- Package exports: `./engine`, `./engine/style.css`, `./engine/map.css`.
- Breaking against the unversioned engine split: `GameFeatures.blockPicker` is removed; the local app adds the block picker link with a plugin (`viewer/src/local-plugins.ts`).
