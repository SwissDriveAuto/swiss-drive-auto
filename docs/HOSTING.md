# Hosting, storage and distribution: considerations

Notes from the planning discussion of December 2026. Nothing here is built yet unless it says so. The specification (`PROJECT_SPEC.md`) stays the source of truth for decisions; this file records the reasoning and the open checks.
See the [hosted racing pilot](HOSTED_PILOT.md) for a proposed private deployment and implementation sequence awaiting review.

## Decisions so far

- **User-generated data is saved as JSON files for now.** Races, ghost recordings, manually placed decorations and other map improvements go into plain files in a private folder next to the world package, written through the viewer's server. This keeps the setup simple and the data easy to back up and share.
- **A database comes only when the files become messy or are not enough** (many players, concurrent edits, queries). The likely choice then is Postgres with Prisma, unless a better alternative turns up. It would hold user-generated data only, never the world tiles.
- **Personal settings stay in the browser** (`localStorage`): key and gamepad mapping, graphics and display choices.
- **Distribution is by cloning the repository** and running a setup command that installs the dependencies and fetches the base swisstopo data, rather than by a hosted public site. See "Clone and set up" below.

## Where data lives today

| What | Where | Changed by playing |
|---|---|---|
| The world (terrain, buildings, roads, ground cover, map, addresses) | Files of the world package under `data/`, built from the swisstopo downloads | no |
| Settings and the best times of the random checkpoint run | The browser's `localStorage` | yes, per browser |
| Races, their drafts, results (best times) and ghost recordings | JSON files in the user folder (`USER_DIR`, default `data/user`), written through the viewer's dev or preview server | yes |
| Removed buildings and trees, with the first removal date and a history | JSON files in the user folder (`removals/buildings.json`, `removals/trees.json`), written through the viewer's server | yes |
| A private house | House package files in the private data folder | no |

There is no database. The viewer's server has a small storage API for the user folder (`/api/user/<collection>/<id>`, see `viewer/README.md`, "Races"): ids are slugs, documents are JSON with a size limit and are schema-checked, writes are atomic and keep the previous version as `.bak`, and deletes move files into `trash/`. The viewer reaches it through one interface (`UserStore`), so a database backend could replace the files later without touching the game code. A static copy of the viewer without its server (`viewer/dist` on a plain web server) has no user folder: races cannot be saved there.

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

That package is format version 1. Measured since: geometry, not the imagery, was most of the 18 GB (about 2 MB of positions, texture coordinates and indices per terrain tile against about 0.9 MB of JPEG).

**Built since (spec v0.21): world format 2 and a whole canton.** Terrain tiles are compact heights (about 80 kB each, the mesh is made in the viewer) and the imagery is a separate layer in two sets, `low` (2 m, everywhere) and `high` (10 cm, where downloaded). Measured on a whole-canton package (Ticino, 60 × 90 km bounding box, full detail inside the outline, 10 cm imagery and 0.5 m heights inside a 40 × 40 km square, 2 m elsewhere):

| Layer | Size |
|---|---|
| Terrain heights (16,494 tiles) | 1.37 GB |
| Imagery, low set (360 images) | 0.31 GB |
| Imagery, high set (5,086 images, only where 10 cm exists) | 5.64 GB |
| Buildings (187,000, with facade attributes) | 1.15 GB |
| Roads | 0.74 GB |
| Far building boxes | 0.17 GB |
| Ground cover | 0.21 GB |
| Map and navigation (with addresses) | 0.16 GB |
| Total | 9.76 GB |

Without the high set (what a fresh setup with the low imagery gets) the package is about 4.1 GB, from a download of 10.7 GB (swissTLM3D alone is 4.8 GB). The build took 75 minutes with 10 parallel jobs on a 16-core machine (about 11 CPU hours, half of it parsing the building sheets), plus a 4.7 GB intermediate cache that can be deleted after the build.

**National base (spec v0.22).** Adding the rest of Switzerland around the canton (coarse terrain and ground cover at levels 0–2, motorways and main roads, the route graph, places and map for the country) grew the same package by 0.54 GB and its build cache by 0.48 GB, in 8.2 minutes with 12 parallel jobs, nothing inside the canton rebuilt but the terrain tiles whose heights changed near the border: terrain +237 MB (3,895 new tiles), roads +152 MB (6,647 new 1 km tiles), ground cover +118 MB, route graph and places +17 MB, map +13 MB. The national heights (DHM25, 25 m) are a 0.27 GB download.

## Clone and set up (the chosen direction)

The aim: someone clones the repository, runs one setup command, and can play in the game look with a small download; when they switch the imagery on, it streams while they move.

What this needs:

- **A build without imagery.** Built in v0.21 as far as needed: terrain tiles carry geometry only, the imagery is a separate layer, and the roof colours come from the 2 m imagery (0.5 GB for a canton), so a fresh setup downloads only that. A build with no imagery at all is not tested.
- **A smaller base download.** The imagery is the largest download and would no longer be needed. Still needed are the heights, the buildings, the landscape model (roads, land cover, names; one national file of several GB) and the address directory. Coarser heights (2 m instead of 0.5 m) would cut the download further at some cost in terrain detail close up.
- **A setup command.** Built in v0.21: `npm run setup -- --canton <code>` (or `--area <file>`), see the root README. It takes the area (a centre and a size) and runs the download and the build with sensible defaults. The build time grows with the area: the full 40 × 40 km package took about 38 minutes on a 16-core machine with imagery.
- **Imagery streamed at runtime.** Not built (v0.21, see below). swisstopo offers the aerial imagery as ready-made map tiles that a browser can load on demand. The viewer's tile loading already goes through a pluggable source with a documented fallback hook, so a streaming source fits in. Streamed tiles would be cached locally.
- **A sample area by default.** The setup needs a default area that is not anyone's private location, or it must ask for one.

Open checks before building it:

- Checked in v0.21. The geo.admin.ch WMTS (`wmts.geo.admin.ch`, SWISSIMAGE down to 10 cm at zoom 28) is free of charge and answers with `Access-Control-Allow-Origin: *`, so a page could load it directly. But the [general terms of use of the FSDI](https://www.geo.admin.ch/en/general-terms-of-use-fsdi) make use subject to fair use, ask to avoid automated querying at high intensity, and say that data outside the context of the web services should be obtained through the download service; the limits per time unit are in a table that could not be read (an older figure for the WMTS was 600 requests per minute, and [the limits were doubled from 2025](https://www.geo.admin.ch/en/change-limits-fair-use)); for high volumes swisstopo asks to be contacted first. A relay that fetches and caches 10 cm tiles for a 3D viewer is not clearly covered, so it was not built. Attribution would be "© swisstopo" ([WMTS docs](https://docs.geo.admin.ch/visualize-data/wmts.html)). Next step: ask swisstopo (info@geo.admin.ch) before building it.
- Only imagery could be streamed this way: terrain, buildings and roads must be downloaded and built.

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
