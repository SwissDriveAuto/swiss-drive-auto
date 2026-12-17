# Changelog of the engine API

The engine's public API is what `viewer/src/engine.ts` exports (the package's `./engine` entry) plus the stylesheets exported next to it; see [viewer/ENGINE.md](viewer/ENGINE.md). Versions follow the `version` in `package.json`. While it is 0.x, a minor version (0.1 → 0.2) may break hosts and a patch version (0.1.0 → 0.1.1) does not. Every breaking change is listed here with what a host has to change.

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
