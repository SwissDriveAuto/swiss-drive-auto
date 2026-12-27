# Swiss Drive Auto

**Your map, your rules.** Race, fly and explore the place you live, built from open map data.

Swiss Drive Auto (until December 2026 "Your Map, Your Rules") is an open-source driving game and its engine. It builds a 3D world of a Swiss canton (or any square you choose) from the free swisstopo open data, terrain, aerial imagery, buildings with their roofs, roads and addresses, and plays it in the browser. Everything runs on your own machine: the data is downloaded once, built into a local package and served to your browser by a small dev server.

## What you can do today

- **Walk and fly** over the terrain, through the streets and across the canton, with the rest of Switzerland around it in a simplified form. By day or by night, with snow or falling snow.
- **Drive** a car, a motorbike or a go-kart on the real road network, tunnels included. There are several models, and you choose the colour. On a map with railway tracks you can also ride the trains.
- **Race:** design your own races on the map or in the world (checkpoints, ramps) and drive them against the clock and against your ghost, on a clear road or with parked cars in the way. The car, the motorbike and the go-kart each have their own times. Several players on one computer each keep their own times.
- **Two on one screen:** drive, fly and race together on a split screen, with gamepads or one keyboard.
- **Pictures:** stop the world at any moment, move the camera freely and save a picture. Open it again later to see the same view.
- **Map:** a full-screen map with place search, routes and teleport to any point. Change the look of roads, add zebra crossings, and place trees, fences, benches, street lamps, sports pitches, pools, playgrounds and garden furniture, one by one, in rows and areas, or as groups.
- **More detail, if you build it into your map:** lanes, crossings, street lamps, sports pitches, parks and airports from OpenStreetMap, and measured road widths and walls from the cadastral survey ([map blocks](tools/blocks/README.md)). 3D objects that people made can come from a [workshop](tools/workshop/README.md), when you set its address, or from a file that you drop on the game.
- **Outside Switzerland (experimental):** build a square anywhere from open data, or let a Swiss map go on beyond the border ([osm-import](tools/osm-import/README.md)).
- **Your own house:** import a Sweet Home 3D model of your house and walk through it, placed in the world: [build your own house, step by step](docs/build-your-house.md) (details in [house schema and tools](docs/house-schema.md)).
- **Controls:** keyboard and mouse or a gamepad, keys re-mappable in the settings. On a phone or a tablet, touch controls to walk, drive and race; the editors still need a mouse. The touch controls and the gamepad are tested by scripts only, not yet with a real device.
- **VR (experimental):** a WebXR mode with smooth locomotion for a headset browser such as the Quest 2; it is not yet tested on a device.
- **Languages:** thirteen, chosen from the browser or in the settings.

Early development: where the project is going is in the [vision](docs/VISION.md). The planned work is on the [project board](https://github.com/orgs/SwissDriveAuto/projects/1) and in the [milestones](https://github.com/SwissDriveAuto/swiss-drive-auto/milestones): look there first if you want to help. Ideas that are not planned yet go to [Discussions](https://github.com/SwissDriveAuto/swiss-drive-auto/discussions).

## Run it locally

**Everyday command,** once a world and your house are built (steps 4 and 5 below):

```sh
MAP_DIR=data/world-ti HOUSE_DIR=data/personal/house npm run viewer:dev
```

Or, without a house and in any shell, by a part of the map's name: `npm run play -- world-ti` (it opens the browser; without a name it lists your maps).

`MAP_DIR` is the built world package and `HOUSE_DIR` your house package; leave out `HOUSE_DIR=…` for the world without the house. Then open `https://localhost:5173/`.

### 1. Prerequisites

- **Node.js 24.2 or newer** (it runs the TypeScript tools directly, without a build step) and **git**.
- **Disk:** about 6 GB for a small square, about 21 GB for a whole canton (11 GB download, 4.5 GB package, 5.5 GB build cache that can be deleted afterwards). Most of the download is the national landscape model (4.8 GB), needed for any area.
- **A desktop browser** with WebGL 2 (Chromium or Firefox). A gamepad is optional.
- **OS:** developed on Linux. The commands below use the POSIX shell form `VAR=value npm run …`; on Windows use WSL, or set the variable first in PowerShell (`$env:MAP_DIR="data/world-ti"`) and then run `npm run viewer:dev`.

### 2. Clone and install

```sh
git clone https://github.com/SwissDriveAuto/swiss-drive-auto.git
cd swiss-drive-auto
npm install
```

### 3. Try it without any download

```sh
npm run viewer:dev
```

This serves the fictional sample house (`examples/sample-house/`, built on the first start). Open the `Local` URL it prints, `https://localhost:5173/`. The dev server uses HTTPS with a self-signed certificate (WebXR needs a secure context), so the browser warns that the connection is not private: this is expected for your own machine; choose **Advanced**, then **Proceed to localhost** (Chromium) or **Accept the risk and continue** (Firefox). Stop the server with Ctrl+C.

### 4. Build a world

All downloaded and built data goes to `data/`, which is git-ignored. The `setup` command downloads the swisstopo data and builds a world package from it. Without `--yes` it is a dry run: it lists what it would download, how large it is and what is already on disk, and stops. Both steps resume where they stopped when you run the same command again.

**Fast path, a small square.** Write an area file with the centre (Swiss LV95 coordinates, metres; read them off [map.geo.admin.ch](https://map.geo.admin.ch)) and the side of the square, for example `data/personal/area-small.json`:

```json
{ "aoi": { "center_lv95_e": 2600000, "center_lv95_n": 1200000, "size_m": 2000 } }
```

```sh
npm run setup -- --area data/personal/area-small.json --base none          # dry run: about 5.5 GB to download
npm run setup -- --area data/personal/area-small.json --base none --yes    # download, then build data/world-area-small
MAP_DIR=data/world-area-small npm run viewer:dev
```

The package is named after the area file (`data/world-<file name>`). `--base none` leaves out the coarse rest of Switzerland around the area, which saves about 8 minutes of build time.

**A whole canton**, by its two-letter code:

```sh
npm run setup -- --canton TI          # dry run
npm run setup -- --canton TI --yes    # download, then build data/world-ti (hours; run again to resume)
MAP_DIR=data/world-ti npm run viewer:dev
```

Measured for one canton of about 2,800 km² on a 16-core machine:

| | |
|---|---|
| Download | 11.0 GB in about 6,300 files (4.8 GB of it is the national landscape model and 0.27 GB the national 25 m heights, shared by every canton) |
| Build | about 75 minutes with 10 parallel jobs (11 CPU hours; it included 10 cm imagery for a part of the area, so a low-imagery build is somewhat shorter), plus about 8 minutes for the national base |
| Built package | about 4.5 GB with the national base (0.5 GB of it), plus a build cache of about 5.5 GB that makes later builds faster and can be deleted |
| Building again | seconds when nothing changed; only the jobs whose inputs changed are redone |

Options (`npm run setup -- --help` lists them all): `--imagery high` and `--heights 0.5m` download the 10 cm imagery and the 0.5 m terrain, which are much larger; `--jobs <n>` sets the parallel build jobs (default: CPU cores − 2); `--data-dir <path>` puts the data elsewhere (default `data/` in the repository, or `DATA_DIR`).

The package is built from the swisstopo data as it is on the day of the download. swisstopo updates its datasets (new flights, new buildings and roads, addresses daily), so a package built later can differ from one built earlier.

**Map blocks (in progress).** Switzerland is being cut into blocks of 16 km that are downloaded, built and loaded one at a time, so you can grow your map block by block across cantons. With the viewer running, open `https://localhost:5173/blocks.html`: a map of Switzerland with the canton borders, lakes, motorways and main roads, coloured by what is already downloaded and built; select blocks or cantons and download or build them with one click. The same from the terminal: `npm run blocks -- list|download|build` (see [`tools/blocks`](tools/blocks/README.md)). To play the built blocks as one world: `MAP_DIR=data/ch MAP_START=2704-1088 npm run viewer:dev` (`MAP_START` is the block whose frame the world takes; `2704-1088` holds Lugano), then open `https://localhost:5173/?at=2717700,1095800` to start over Lugano's centre (`?at=E,N` is any LV95 point).

### 5. Your own place and house (optional, private)

For your house, follow [Build your own house, step by step](docs/build-your-house.md). Put your own site in `data/personal/site.json`. It stays on your machine: all of `data/` is git-ignored, so never copy it into a tracked folder.

```json
{
  "aoi": { "center_lv95_e": 2600000, "center_lv95_n": 1200000, "size_m": 3000 },
  "house": { "lv95_e": 2600000, "lv95_n": 1200000, "egid": null }
}
```

- `aoi` centre: where the world starts (your start view) when you build a world; without `site.json` the start is the centre of the area or canton. Build again after adding it.
- `house`: the anchor of your house. Import a Sweet Home 3D model with `npm run house -- import-sh3d <file.sh3d> --out data/personal/house --site data/personal/site.json`, then start the viewer with `MAP_DIR=data/world-ti HOUSE_DIR=data/personal/house npm run viewer:dev`. See [house schema and tools](docs/house-schema.md).

### 6. Controls

The on-screen help (H) shows the keys in use; the settings page (comma key, or the menu ☰ top right) re-maps the keyboard and the gamepad.

| Key | Action |
|---|---|
| Mouse drag, or L to lock the mouse | Look around |
| W A S D or arrow keys | Walk and turn; Shift runs, Space jumps |
| F | Fly on / off (Space up, Z down; = and − change the speed) |
| V | Get into a car on the nearest road, and out again; F3 switches car, motorbike and go-kart |
| M | Map: search, destination, routes, teleport; the races panel and race designer |
| J or Pause | Pause with a free camera, for a screenshot |
| Y | Ground look: game textures, or the aerial imagery |
| O | Graphics quality |

Everything else, including the gamepad, races, VR on the Quest 2 (open the `Network` URL on the headset) and the URL options, is in the [viewer README](viewer/README.md).

## Repository layout

| Path | Contents |
|---|---|
| `docs/` | [Vision](docs/VISION.md), [manual tests](docs/manual-tests.md), [build your house](docs/build-your-house.md), [house schema](docs/house-schema.md), [make a 3D object](docs/make-an-object.md), [make a car or a motorbike](docs/make-a-vehicle.md), [report on street-level data](docs/street-level-data.md) and [design for the cadastral survey](docs/cadastral-survey.md) |
| `tools/` | Command-line tools in TypeScript: [`setup`](tools/setup/main.ts), [`swisstopo-download`](tools/swisstopo-download/README.md), `house` (import, validate, build), `object` (check and show a 3D object), [`map`](tools/map/README.md) (world packages), `blocks` (the 16 km block grid), [`osm-import`](tools/osm-import/README.md) (a map outside Switzerland from OpenStreetMap and Copernicus data) |
| `viewer/` | Web viewer (three.js, WebXR, Vite), see [`viewer/README.md`](viewer/README.md) |
| `examples/sample-house/` | Fictional sample house: documentation example and test fixture |
| `examples/objects/` | Example of a 3D object made for the map |
| `AGENTS.md` | Rules for contributors and their coding agents (`CLAUDE.md` points to it) |
| `data/` | Git-ignored: `personal/` for your private inputs, `swisstopo/` for the downloads, `world-*/` for built packages, `user/` for your races and results |

For step-by-step control of the download and the build (single datasets, rebuilding single layers), see [`tools/swisstopo-download`](tools/swisstopo-download/README.md) and [`tools/map`](tools/map/README.md).

**A place outside Switzerland (experimental).** `npm run osm:import` makes a square anywhere in the world from OpenStreetMap, Copernicus and ESA data in the formats the map build reads. Most building heights are estimated there and the terrain is coarser; see [`tools/osm-import`](tools/osm-import/README.md) for the steps, the limits and the licences.

## Contributing

`npm run check` runs the type checks and the tests; it must pass before a change is merged. `npm run viewer:build` builds the static viewer. Read [`AGENTS.md`](AGENTS.md) first: commits follow Conventional Commits, and nothing personal is ever committed.

## Private data

This repository is kept generic: no names, locations, coordinates, floor plans or photos of a real house are ever committed. Put your own house files, measurements, photos and site coordinates in `data/personal/`. All of `data/` is git-ignored, and `*.sh3d` and `*.vtpkg` are ignored everywhere as a safeguard. A built package shows your area and your house, so it stays private too. See `AGENTS.md` for the full rule.

## Licence

The code is released under the [MIT licence](LICENSE). Map data that the community contributes is released under the ODbL (share-alike, like OpenStreetMap); see [LICENSE-DATA.md](LICENSE-DATA.md), and [CONTRIBUTING.md](CONTRIBUTING.md) for the contributor terms. A closed service may run the engine; a service that publishes derived community map data follows the data licence. Third-party data keeps its own terms. This is not legal advice.

Works from others (sounds, models, textures) are listed with their authors and licences in [CREDITS.md](CREDITS.md).

The map data is not part of this repository and is not covered by the MIT licence. The tools download it from swisstopo, the Swiss Federal Office of Topography, as open government data under the [swisstopo terms of use](https://www.swisstopo.admin.ch/ogd-conditions): free for any use, including commercial use and redistribution, with the source credited as "© swisstopo". This covers the terrain (swissALTI3D, DHM25), the aerial imagery (SWISSIMAGE), the buildings (swissBUILDINGS3D), the landscape model (swissTLM3D), the boundaries (swissBOUNDARIES3D) and the official directory of building addresses (Federal Statistical Office, published by swisstopo under the same terms). The viewer shows the credit with the dataset years. If you share a built package or screenshots of it, keep the credit "© swisstopo".
