# Hosting, storage and distribution: considerations

Notes from the planning discussion of December 2026. Nothing here is built yet unless it says so. The specification (`PROJECT_SPEC.md`) stays the source of truth for decisions; this file records the reasoning and the open checks.

## Decisions so far

- **User-generated data is saved as JSON files for now.** Races, ghost recordings, manually placed decorations and other map improvements go into plain files in a private folder next to the world package, written through the viewer's server. This keeps the setup simple and the data easy to back up and share.
- **A database comes only when the files become messy or are not enough** (many players, concurrent edits, queries). The likely choice then is Postgres with Prisma, unless a better alternative turns up. It would hold user-generated data only, never the world tiles.
- **Personal settings stay in the browser** (`localStorage`): key and gamepad mapping, graphics and display choices.
- **Distribution is by cloning the repository** and running a setup command that installs the dependencies and fetches the base swisstopo data, rather than by a hosted public site. See "Clone and set up" below.

## Where data lives today

| What | Where | Changed by playing |
|---|---|---|
| The world (terrain, buildings, roads, ground cover, map, addresses) | Files of the world package under `data/`, built from the swisstopo downloads | no |
| Settings and best times | The browser's `localStorage` | yes, per browser |
| A private house | House package files in the private data folder | no |

There is no database. Best times will move to the JSON files together with the race system.

## Size of a world package

Measured on a 40 × 40 km package:

| Layer | Size |
|---|---|
| Terrain tiles with the aerial imagery inside | 18 GB |
| Buildings (with facade attributes) | 763 MB |
| Roads | 357 MB |
| Far building boxes | 104 MB |
| Ground cover | 81 MB |
| Map and navigation (with addresses) | 53 MB |

The imagery is by far the largest part. How large the terrain tiles are without it has not been measured; the build cannot leave it out yet.

## Clone and set up (the chosen direction)

The aim: someone clones the repository, runs one setup command, and can play in the game look with a small download; when they switch the imagery on, it streams while they move.

What this needs:

- **A build without imagery.** Today the terrain tiles carry the imagery and the roof colours are taken from it. The build needs a mode that writes terrain geometry only and takes roof colours from defaults (or from a small, coarse imagery mosaic).
- **A smaller base download.** The imagery is the largest download and would no longer be needed. Still needed are the heights, the buildings, the landscape model (roads, land cover, names; one national file of several GB) and the address directory. Coarser heights (2 m instead of 0.5 m) would cut the download further at some cost in terrain detail close up.
- **A setup command.** It takes the area (a centre and a size) and runs the download and the build with sensible defaults. The build time grows with the area: the full 40 × 40 km package took about 38 minutes on a 16-core machine with imagery.
- **Imagery streamed at runtime.** swisstopo offers the aerial imagery as ready-made map tiles that a browser can load on demand. The viewer's tile loading already goes through a pluggable source with a documented fallback hook, so a streaming source fits in. Streamed tiles would be cached locally.
- **A sample area by default.** The setup needs a default area that is not anyone's private location, or it must ask for one.

Open checks before building it:

- The terms of use and traffic limits of the swisstopo tile service for this kind of use. The downloads are open data (free use, the source must be named); the tile service has not been checked.
- Whether the tile service allows loading from a locally served page (cross-origin access). If not, the viewer's own server can relay and cache the tiles.

## A hosted public version (not planned now)

If the game were hosted for everyone, two separate storage problems appear.

**World files.** They are too large for a free application host and do not belong in a database. They would go to object storage behind a delivery network; the viewer already loads tiles on demand, so pointing it at such a store is a small change. Hosting only the built tiles without imagery, and streaming the imagery from swisstopo when a player switches it on, keeps the hosted size small. Terrain, buildings and roads cannot be streamed from swisstopo: they are published as raw datasets that the build has to process first. The application host (for example a static-site host) would serve only the viewer itself.

**Player data.** It is small. A hosted Postgres (a free tier would do at first) fits, behind a small server part, because the browser must not talk to the database directly. The clean design is one storage interface with two backends: JSON files when run locally, Postgres when hosted.

A public version also needs:

- accounts, and a rule for whose edits count (a private layer per player, or shared edits with moderation);
- a check of the swisstopo terms for redistributing built tiles;
- a look at the current limits of the free tiers before choosing providers;
- private houses kept out: a public world contains only public data.

## Trees and manual edits

Forest trees are not stored. The viewer plants them from the forest areas of the ground layer by a fixed rule, so every tree stands at the same spot on every machine. Manual edits can therefore be saved as small records: "no tree at this spot", a manually placed tree, a forest outline with its species mix. These records are user-generated data and follow the storage decision above.
