# Hosting, storage and distribution

Notes on where the game's data lives and how maps reach players. The specification (`PROJECT_SPEC.md`, §4.4) stays the source of truth for decisions; this file records the reasoning, the measurements and the open checks. Nothing here is built yet unless it says so.

## Direction (spec v0.42)

- **Clone and play stays the default.** Someone clones the repository, runs the setup command, builds the blocks they want and plays locally, exactly as today. Nothing in the plan below takes that away.
- **This repository is the engine, the tools and the formats**, open source (MIT). The game runs as an engine started by one function with options and plugins, plus a small default app that starts it for local play (spec §4.4). Other apps, including a hosted service run by anyone, start the same engine with their own options; they never copy or patch engine files. When an app needs different behaviour, the engine gains a hook or an option for it first.
- **Published maps can be served from any static or S3-compatible storage.** The publisher copies the playable files of built blocks to storage, content-addressed, with a versioned index per block revision; the viewer streams a block by distance through a tile source (`PublishedSource`), as it loads tiles from the local server. Neighbouring blocks join in the browser as the player comes near them (`PublishedWorld`); offline maps are not built yet: see the roadmap, "Published maps".
- **User data stays behind the `UserStore` interface.** Locally it is JSON files in the user folder, written through the viewer's server. Any other backend (a database behind a web service, for example) works through the same API shape (`/api/user/<collection>/<id>`), so the game code does not change.
- **Personal settings stay in the browser** (`localStorage`): key and gamepad mapping, graphics and display choices.
- **A hosted service may run the engine.** Accounts, sign-in, sharing between players, leaderboards and their operations belong to such a service, not to this repository; the engine offers the hooks it needs (plugins, UI slots, feature switches, a tile source and a user store).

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

## Published maps and streaming

World files are too large for an application host and do not belong in a database. The plan:

- **Publishing** (built: `npm run blocks -- publish`, layout and formats in [`tools/blocks/README.md`](../tools/blocks/README.md#publishing)). Blocks are built on the operator's machine with the tools of this repository, as today. A publisher reads each block's manifest and tile indexes, hashes every playable file and uploads only files whose content is not in storage yet (objects named by their SHA-256). Each block revision gets an index of logical paths, sizes and hashes, plus its grid, origin, coverage, format and credits. Old revisions stay readable; a new revision costs only the files that changed. Private inputs (site metadata, house anchors, personal edits, raw downloads, build caches) are never published.
- **Neighbouring blocks** (`PublishedWorld`, [`viewer/ENGINE.md`](../viewer/ENGINE.md#several-blocks-publishedworld)): the blocks of a published map play as one world; a neighbour's index and manifest (about 0.5 MB for a full block) are read when the player comes within 10 km of it, then only its tiles near the player are downloaded. Each block is published on its own; a new block joins for players on their next approach, without a new release of the others. Measured with three real blocks served from a folder: driving along a main road across the seam into the north neighbour downloaded 45 MB of it (9 % of its 474 MB), no file was downloaded twice, the car crossed at 70 km/h without a step, and frames stayed at 16.7 ms (one of 100 ms) while the neighbour's tiles came in.
- **Streaming** (built for one block: `PublishedSource`, [`viewer/ENGINE.md`](../viewer/ENGINE.md#published-maps); the local app's `?published=<URL>`). The viewer reads a published block through a tile source that resolves logical paths through the index, fetches only what is near the player, verifies the bytes and caches them in the browser by their hash. Where the storage is private, the tile source asks the hosting app for short-lived signed URLs in batches (its resolver) and renews them when refused; where it is public, it fetches directly. Storage on another origin than the viewer needs CORS allowing `GET` from it. Measured on a real 16 km block (about 600 MB published): about 12 % of it (75 MB) was downloaded before the player could drive at the block's centre, about 19 % after a minute standing there, and a second visit downloaded nothing but the catalog.
- **Without imagery and addresses.** A published map can leave out the aerial imagery and the address layer; the game look needs neither. Imagery could later stream from swisstopo when a player switches it on, after the terms check below.
- **Neighbouring blocks.** Blocks are published independently and joined in the browser, the start block's origin fixed, so adding a neighbour does not touch the published files of a block.
- **Other clients.** The formats are documented and public, so another web app or a native engine can use published maps too; a 3D Tiles export for engines such as Cesium for Unreal or Unity is on the roadmap.
- **Terms.** Check the redistribution conditions of every source dataset before publishing, and show the required credits ("© swisstopo") in the viewer and next to every download.

### Object storage

The adapter for this is `tools/storage` ([README](../tools/storage/README.md)): any S3-compatible endpoint (path-style or virtual-host URLs), or a folder on disk. Against a **private** bucket the server signs short-lived GET URLs (AWS Signature V4 in the query string, 60 s to 1 h) and the browser fetches the files directly, so the server never proxies tile bytes; against a public bucket or a static web server the viewer fetches plain URLs. A deployed server holds a read-only key; the write key stays with the publisher.

What a bucket must provide for the private setup, and what `npm run storage:check` verifies: presigned GETs that expire and reject a changed signature; no anonymous reads or listings; CORS for the viewer's origin so the browser may `fetch` the signed URLs (`GET`, `HEAD`, exposing `ETag` and `Content-Length`); a runtime key that cannot write; range requests (nice to have). S3-compatible services differ here: some implement only part of the API (for example no `PutBucketCors`, where CORS is set through the provider's own metadata or console), so run the check against a new provider before relying on it.

Checked on an OpenStack Swift object store with an S3 gateway (2026-12-17; details in [`tools/storage/README.md`](../tools/storage/README.md#live-check)):

- **Works:** single `PUT` with content type and `Cache-Control` kept; presigned GETs (lifetimes up to 7 days accepted) refused once expired or when the signature is changed (403); unsigned reads and listings refused; range requests (206).
- **Different:** the S3 signing region is `us-east-1`, not the cloud's region name. `PutBucketCors` is not implemented (501): CORS is set as container metadata through the OpenStack API, and the S3 gateway honours it for presigned GETs, also in a real browser.
- **Not possible there:** a read-only runtime key. S3 keys (EC2 credentials) carry the user's full project rights, so the key a deployed server holds can also write and delete. Two key pairs still allow revoking one alone; a narrower key needs a provider user or role limited to the bucket.
- **Streaming from it:** a real 16 km block (2,976 objects, 605 MB) uploaded in about 5 minutes from a home connection. The local app streamed it through signed URLs with the same results as from a local folder: about 81 MB (13 %) before the player could drive, no file downloaded twice, a second visit downloading only the catalog, and the offline, damaged-file and expired-URL cases handled.
- **The page's CSP:** the browser only connects where the page's Content Security Policy allows. The local viewer allows its own origin only (spec §3.2), so a host that streams from a bucket on another origin must list that origin in its `connect-src`.

Player data is small. A hosted service keeps it in its own database behind its own API; a public world contains only public data, never private houses.

## Trees and manual edits

Forest trees are not stored. The viewer plants them from the forest areas of the ground layer by a fixed rule, so every tree stands at the same spot on every machine. Manual edits can therefore be saved as small records: "no tree at this spot", a manually placed tree, a forest outline with its species mix. These records are user-generated data and follow the storage decision above.
