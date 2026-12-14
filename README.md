# Village Twin

> Working title. A walkable 3D twin of a Swiss village, built on open swisstopo data and viewable in a browser or in VR.

## Status

Early development. The project is defined by its specification, which is still under review. Three tool sets exist in `tools/`: a downloader for swisstopo open data, the house tools (import, validate, build), and the village build (terrain, aerial imagery, roads and paths, and buildings for the site square, or for a large area such as 40 × 40 km as a world package with levels of detail). The web viewer in `viewer/` walks through a house package on the desktop and in the Quest 2 browser, and flies over the village with the house placed in it, loading a world package's tiles by distance (`npm run viewer:dev`, see [`viewer/README.md`](viewer/README.md)).

## Quick start

Node 24.2 or newer. A whole canton with the low-quality aerial imagery (SWISSIMAGE 2 m) and 2 m terrain:

```sh
npm install
npm run setup -- --canton TI          # dry run: what would be downloaded, and what is already on disk
npm run setup -- --canton TI --yes    # download, then build data/world-ti (hours; run again to resume)
VT_VILLAGE_DIR=data/world-ti npm run viewer:dev
```

`--area <file>` takes the square of a file in the `site.json` format instead of a canton (the package goes to `data/world-<file name>`). `--imagery high` and `--heights 0.5m` download the 10 cm imagery and the 0.5 m terrain, which are much larger. The viewer starts in the game look (ground textures and trees); `Y` switches to the aerial imagery, low or high, for comparison. Around the canton the rest of Switzerland is added in simplified form (coarse terrain and ground cover, motorways and main roads you can drive; `--base none` leaves it out).

What to expect, measured for one canton of about 2,800 km² on a 16-core machine:

| | |
|---|---|
| Download | 11.0 GB in about 6,300 files (4.8 GB of it is the national landscape model and 0.27 GB the national 25 m heights, shared by every canton) |
| Build | about 75 minutes with 10 parallel jobs (11 CPU hours; it included 10 cm imagery for a part of the area, so a low-imagery build is somewhat shorter), plus about 8 minutes for the national base |
| Built package | about 4.5 GB with the national base (0.5 GB of it), plus a build cache of about 5.5 GB that makes later builds faster and can be deleted |
| Building again | seconds when nothing changed; only the jobs whose inputs changed are redone |

The package is built from the swisstopo data as it is on the day of the download. swisstopo updates its datasets (new flights, new buildings and roads, addresses daily), so a package built later can differ from one built earlier. Files already downloaded are not replaced unless they are downloaded again.

## Step by step

```sh
npm install
npm run swisstopo:download -- --profile canton --data-dir data --yes   # swisstopo data for the canton (see tools/swisstopo-download)
npm run swisstopo:download -- --profile site --data-dir data --yes     # 10 cm imagery and 0.5 m terrain for the site
npm run village:build                                                  # data/village from data/personal/site.json
VT_VILLAGE_DIR=data/village VT_HOUSE_DIR=data/personal/house npm run viewer:dev
npm run world:build -- --area data/personal/area-40km.json             # optional: a large area -> data/world (resumable)
VT_VILLAGE_DIR=data/world VT_HOUSE_DIR=data/personal/house npm run viewer:dev
```

- [Project specification](docs/PROJECT_SPEC.md) (currently v0.21)
- [House schema and tools](docs/house-schema.md)
- [Roadmap and progress](docs/ROADMAP.md)

## Repository layout

| Path | Contents |
|---|---|
| `docs/` | Specification and design documents |
| `tools/` | Command-line tools in TypeScript (Node 24.2+ runs them directly, no build step). `npm install`, then `npm run check` for type checks and tests. [`tools/swisstopo-download/`](tools/swisstopo-download/README.md) fetches geodata; `tools/house/` builds the house package ([schema](docs/house-schema.md)); [`tools/village/`](tools/village/README.md) builds the village package |
| `viewer/` | Web viewer (three.js, WebXR, Vite): first-person walk through a house package, fly-over of the village package |
| `examples/sample-house/` | Fictional sample house: documentation example and test fixture |
| `AGENTS.md` | Rules for coding agents and contributors (`CLAUDE.md` points to it) |
| `data/` | Git-ignored. `data/personal/` for your private house inputs, `data/swisstopo/` for downloaded geodata, `data/village/` for the built village package, `data/world/` for a world package |

## Private data

This repository is kept generic: no names, locations, coordinates, floor plans or photos of a real house are ever committed. Put your own house files, measurements, photos and site coordinates in `data/personal/`. All of `data/` is git-ignored, and `*.sh3d` and `*.vtpkg` are ignored everywhere as a safeguard. See `AGENTS.md` for the full rule.

## Data credits

Base geodata: © swisstopo (open government data).

## Licence

Not decided yet; see the open questions in the specification.
