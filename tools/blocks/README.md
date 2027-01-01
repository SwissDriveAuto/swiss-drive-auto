# Map blocks

Switzerland cut into blocks of 16 km on a fixed LV95 grid, built and loaded one at a time. A block's id is its south-west corner in km, for example `2592-1200`; its package goes to `data/ch/<id>`.

```sh
npm run blocks -- list --canton UR,SZ                 # the blocks and cells of a selection, and what is built
npm run blocks -- download --canton UR,SZ             # dry run: what would be downloaded
npm run blocks -- download --canton UR,SZ --yes       # download, one block at a time
npm run blocks -- build --blocks 2592-1200            # dry run: the jobs of each layer
npm run blocks -- build --blocks 2592-1200 --yes      # build into data/ch/2592-1200
npm run blocks -- download --survey --canton TI --yes  # the cadastral survey of a canton (below)
npm run blocks -- survey-cut --blocks 2592-1200 --yes  # cut it into one file per block
npm run blocks -- build --blocks 2592-1200 --survey --yes  # build with what it says
npm run blocks -- osm-cut --blocks 2592-1200 --yes     # crossings, lamps, parking, squares, lanes … of OpenStreetMap (below)
npm run blocks -- build --blocks 2592-1200 --osm --yes  # build with them
npm run blocks -- race-build --yes                    # the race build of blocks built before it existed (below)
npm run blocks -- overview                            # rewrite viewer/public/ch-overview.json, ch-places.json and viewer/src/swiss-border.ts
npm run blocks -- countries                           # rewrite viewer/src/country-borders.ts (Natural Earth), after a new line in COUNTRY_LETTERS of viewer/src/race-name.ts
npm run blocks -- municipalities                      # rewrite viewer/src/municipalities-data.ts, after a new swissBOUNDARIES3D (once a year)
npm run blocks -- names                               # rewrite the names of the blocks, viewer/src/block-names-data.ts (below)
```

Selection (combine freely):

- `--canton <A,B>`: the cantons' 1 km cells plus a margin of 1 km (`--margin <km>`), over the blocks they touch.
- `--blocks <ids>`: whole blocks.
- `--around site` or `--around E,N` with `--radius <m>` (default 8000): whole blocks of the square around a point.
- `--area <path>`: the 1 km cells listed in a file, the `area.json` of an LV95 import of open data (`tools/osm-import`).

Base and extras:

- The base is the 2 m heights, buildings, roads, addresses and the 2 m imagery for the roof colours. `download --imagery none` leaves the imagery out (all roofs one plain colour); `--imagery high` adds the 10 cm imagery (58 MB/km²).
- `build --aerial` also builds the aerial imagery tiles for the Y key. A block built with them keeps them in later builds.
- **Missing buildings:** a build stops when buildings of the block are not there in a file that it can read, and names the map sheets. A block that was downloaded with an older version can miss whole sheets: download it again, then the older buildings (swissBUILDINGS3D 2.0, DXF) come for the sheets without CityGML. Or build without these buildings on purpose with `build --allow-missing-buildings` ([`tools/map/README.md`](../map/README.md)).
- A later build of a block adds cells and never removes them (`block.json` in the block folder).

**Race build.** A build writes the ids of the layers that affect race times into each block's manifest (`raceBuild`, `tools/map/README.md`), and race results name them. `race-build` gives them to blocks built before: it reads their files and changes only that key of `manifest.json`; nothing is downloaded or built. Blocks with rails get the id of their ballast at their next build; to run this for it is optional. A block that is being built is refused (`build.lock` in its folder, which also keeps two builds out of one package). Without `--yes` it lists the blocks that have it. `--blocks <ids>` picks blocks (default: every built block of the map folder), `--map-dir <dir>` another map folder or one world package. Reload the viewer afterwards.

Files: `tools/lib/blocks.ts` (grid), `select.ts` (selection to blocks and cells), `build.ts` (one block as a world package), `overview.ts` (overview map), `country-borders.ts` (coarse borders of other countries), `municipalities.ts` (borders of the municipalities), `publish.ts` and `publish-format.ts` (publishing), `../survey/` (cadastral survey), `../osm-additions/` (street objects from OpenStreetMap), `main.ts` (commands).

## Names of the blocks

A player reads a name in place of a number: `2720-1072` is "Como, Mendrisio, Chiasso · TI, Italy". `names` makes them for every block with Swiss land and the ones beside it, and writes `viewer/src/block-names-data.ts`, which is part of the game. Run it again after a new swissBOUNDARIES3D or swissTLM3D.

- **Up to three places, the most important first.** Important is the number of inhabitants (swissBOUNDARIES3D). Of places that are about as large, those further apart win.
- **Mountains:** a peak or pass of swissTLM3D counts as many inhabitants as the number of its articles in Wikipedia and its sister projects, squared. So a well-known pass wins against a village, but not against a town. At most two peaks or passes are in a name.
- **Across the border** the inhabitants count 30 %, because most of the map is in Switzerland.
- **The cantons and countries** of these places, and each canton with a quarter of the block.
- The towns abroad and the numbers of articles come from [Wikidata](https://www.wikidata.org) (CC0) and are kept in `known-places.json`. `names --refresh` downloads them again.
- No two blocks have the same name: the tool stops when it happens.

Files: `block-names.ts` (the choice), `known-places.ts` (Wikidata), `grid-blocks.ts` (the blocks with Swiss land).

## Rebuild some layers

`build --layers <list>` builds only the named layers of blocks that are built already, for example after a fix of the roads. It can be used with `--survey` and `--osm`. Give the options that the block was built with, or the layers lose what came from them.

The build overwrites files in the block folder. To keep the map that you use, copy the blocks into a new map folder first and build there with `--map-dir`:

```sh
mkdir data/ch-new-roads
cp -aL data/ch/2592-1200 data/ch/2608-1200 data/ch-new-roads/   # with the hidden .cache folders (saves time); check the free disk space first (du -shL)
npm run blocks -- build --blocks 2592-1200,2608-1200 --layers roads,terrain,map,ground,address --map-dir data/ch-new-roads         # dry run
npm run blocks -- build --blocks 2592-1200,2608-1200 --layers roads,terrain,map,ground,address --map-dir data/ch-new-roads --yes
MAP_DIR=data/ch-new-roads MAP_START=2592-1200 npm run viewer:dev   # look at it
```

- **Layers:** `terrain`, `imagery`, `buildings`, `roads`, `far`, `map`, `ground`, `address`, `objects` (only with `--osm`), `rails`, `walls` (walls with `--survey`, guardrails and noise barriers with `--osm`). An unknown name stops the command. `imagery` also turns the aerial imagery on, as `--aerial` does.
- **What stays:** the other layers, the cells of the block (the selection only picks the blocks) and the `sources` in its manifest, so saved races do not show "made on other data" for them. When the downloaded data is of another year or dataset than the earlier build, the build says so and still keeps the `sources`; build all layers to name the new data. Open data that was not named before is always added, because its licence needs it. The race build (`raceBuild`) does change with the roads.
- **What belongs together:** the terrain is fitted to the roads, and the ground, the map and the addresses follow them, so rebuild these five together, and `walls` where the block has them. Add `buildings` where a tunnel changed. The command warns about layers that no longer fit. A build of `terrain` also builds the road tiles again where the road network changed.
- **Without the `.cache` folder:** a build makes the files it needs from there again, so it takes longer and gives the same map. It stops with a message when the downloaded data, the options or the program changed since the block was built: build the layers that it names too. It also stops when a sheet with buildings of the block is not on this computer any more: download the block again (`download --blocks <id>`).
- **Not built yet:** such a block is skipped and named at the end. Build it once without `--layers`.
- Rebuild neighbouring blocks together, so the roads fit at the edge.

## Cadastral survey

The Swiss cadastral survey (amtliche Vermessung) has what swissTLM3D lacks beside the streets: pavements, traffic islands, the area of each road, paved yards and walls. The design is in [docs/cadastral-survey.md](../../docs/cadastral-survey.md), the code in `tools/survey/`. Only a build with `--survey` reads it; without the option nothing changes.

**Download.** `download --survey` reads the catalogue of [geodienste.ch](https://www.geodienste.ch) and downloads one file per canton (30 to 760 MB zipped, about three times that unzipped, both stay on disk).

- `--canton <A,B>` names the cantons. With `--blocks`, `--around` or `--area` the command takes every canton that the blocks touch.
- Without `--yes` it only says what it would download.
- Only cantons with free data: a canton that needs an approval is refused when you name it, and left out when a block touches it.
- **At most one download a day for each canton.** The platform allows no more, also after a failed one, so a download that fails before any data came is tried again the next day only. The day is the one just before the request, so do not start a download in the second around midnight. A canton whose file did not change is not downloaded again. A download that stopped goes on where it was, as long as the file is still the same.
- Only one run at a time for each canton (`download.lock` in its folder).
- The file is checked against the MD5 of the catalogue, unzipped, and its tables are checked. Only then does it get its entry in `swisstopo/manifest.json`, with the date of the extract, its SHA-256 and the terms page of the canton (`survey`).
- It goes to `data/swisstopo/ch.geodienste.av/<canton>/`, with its date in the name. A newer file never replaces an older one. The command names the older one; you may delete it.
- The web feature service (WFS) of the platform is never used.

**Cut.** `survey-cut` writes one small GeoPackage per block (60 to 95 MB in dense areas, 5 to 15 seconds) to `data/swisstopo/ch.geodienste.av.cut/`. Its format is in [tools/map/README.md](../map/README.md#cadastral-survey). A cut has no date inside and its name holds its checksum, so a new download gives another file only for the blocks whose data changed. A block without survey data gets no cut. Older cuts stay on disk. The step also measures the width of every road that the build of the block reads, so it needs swissTLM3D on disk; after a new swissTLM3D release, cut again. Near a canton border it uses the survey of the cantons around the block too. When two runs cut the same block, the cut for the newest swissTLM3D release stays, then the one from the survey files of now.

**Build.** `build --survey` gives the roads the widths measured in the cut ([Road widths](../map/README.md#road-widths)) paints its pavements, traffic islands and paved yards ([Pavements, islands and yards](../map/README.md#pavements-islands-and-yards)) and builds the walls beside the roads ([Walls](../map/README.md#walls)). It is off by default, and the option takes no value (`--survey off` stops with a message).

- A block without a cut is built as without the option, and the command says so.
- Give the option at every build of such a block. Without it, the roads get the width of their class again; the command warns.
- Cut and build neighbouring blocks together, so a road is as wide on both sides of the edge.
- Saved races stay, but best times on wider or narrower roads are not the same.

## Street objects from OpenStreetMap

swissTLM3D has no pedestrian crossings, street lamps, traffic lights or benches, and only a few fountains. OpenStreetMap has many of them, the bus stops on each side of the road, speed tables and humps, the sport, the surface, the baskets and the fences of the sports pitches, the running tracks, the parks and playgrounds, the ways and places in the car parks, and the runways, taxiways, stands, lights and fences of the airports. With `--osm` a build adds them as the layer `objects`, puts guardrails and noise barriers beside the roads ([Guardrails, fences and noise barriers](../map/README.md#guardrails-fences-and-noise-barriers)), and gives the roads their lanes and widths ([Lanes](../map/README.md#lanes)); without it, a build gives the same files as before. The viewer draws all of them, the crossings and the lamps instead of its guessed ones ([viewer/README.md](../../viewer/README.md#ground-game-look)).

```sh
npm run osm:import -- cut --osm <country>.osm.pbf --blocks 2592-1200 --out data   # once: the extract of the block, into data/swisstopo (needs osmium)
npm run blocks -- osm-cut --blocks 2592-1200 --yes                                 # what the build uses of it
npm run blocks -- build --blocks 2592-1200 --osm --yes
```

- **Cut.** `osm-cut` finds the road of each crossing in swissTLM3D and the lanes of each road in OpenStreetMap, and writes one small GeoPackage per block (1 to 5 MB, 20 to 60 seconds) to `data/swisstopo/org.openstreetmap.additions/`. Its format, the matching and the format of the layer are in [tools/map/README.md](../map/README.md#openstreetmap-additions). Without `--yes` the command lists the extracts that it would read. A new extract gives another file only when an object or its road changed. Older files stay on disk.
- **Cut again** after a new extract, after a new edition of swissTLM3D, and when a new version of the tool takes more kinds: the build stops when the file belongs to another edition or version.
- **Neighbouring blocks: the same extract.** An object that was moved over the edge between two days would be in both blocks, or in none. Cut the extracts of all neighbours from one country file, then `osm-cut` them all and build them again. A build warns when a neighbour is from another day.
- **Off means off.** When you build a block again without `--osm`, the layer and the lanes go, with their credit. Give `--osm` each time to keep it.
- **Newer roads.** Where a junction was rebuilt after the last revision of swissTLM3D, the file also has the roads of OpenStreetMap in its place ([tools/map/README.md](../map/README.md#newer-roads)). The log of `osm-cut` counts these places. Build the neighbours of such a block with `--osm` too.
- A block without a file is not built with `--osm`; the command goes on with the next one and names it at the end.

## Publishing

`publish` copies the playable files of built blocks to object storage, so a streaming client can play them from any static web server or S3-compatible bucket, without a server or a database.

```sh
npm run blocks -- publish --blocks 2592-1200 --to dir:/srv/map          # dry run: counts, bytes, exclusions, manifest changes
npm run blocks -- publish --blocks 2592-1200 --to dir:/srv/map --yes    # publish into a folder (plain web server, tests)
npm run blocks -- publish --blocks 2592-1200 --to s3 --yes              # publish to the bucket in .env (tools/storage/README.md)
```

Options: `--layers <a,b>` (default `terrain,ground,buildings,buildingsFar,roads,roadLines,walls,map,tunnels`; `imagery`, `address`, `objects` and `rails` are left out unless named: check the terms of the first two, `objects` brings the ODbL), `--no-activate` (upload and index, keep the catalog's active revision), `--public` (`Cache-Control: public` for a public bucket or web server; default `private`), `--dry-run` (also the default without `--yes`). Library: `publishBlocks(options)` and `planBlock(mapDir, id, layers)`, package export `./tools/publish` (each block's result also names its index object, `indexKey`, with the SHA-256 of the index and of the manifest, for a host that keeps its own database of revisions); the formats below are typed in `./tools/publish-format` (browser-safe).

What leaves the machine:

- **Allow-list.** The files are listed from the manifest (terrain tiles, ground and imagery tiles by their flags, the tile lists of the buildings, far buildings, roads, road lines, objects and walls layers, map tiles, the road graph, the place index and the border, tunnel files, rail files, address tiles), never by walking the folder. A referenced file that is missing, a path that is not a plain relative path, a symbolic link leading out of the block folder and a file type without a known content type stop the publish. `.cache/`, `build-state.json`, `block.json`, the original `manifest.json` and the files of the layers not published are never uploaded, also when a published layer names them or a link points at them; the dry run lists every file left out and why.
- **The block itself.** The block folder must be a real folder in the map folder (the map folder may be a link), `block.json` and `manifest.json` plain files; `block.json` must name the block, and the manifest's grid and origin must be the block's (its root and its centre), so a package built for another area and written into the folder is refused. A version 1 package (aerial images inside the terrain tiles) is published only with the imagery layer; a manifest without a built root terrain tile is refused.
- **Sanitized manifest.** Rebuilt from the top-level fields classified in `MANIFEST_FIELDS` (`publish.ts`); a field not listed there stops the publish until it is decided. Layers not published are removed, and so are the imagery and ground flags of the terrain tiles that point at them. `format` becomes the current world format id (`yourmap-world`), as in the manifest the local server serves. `version`, `origin` and `sources` are kept, so a race made on the published block has the same package stamp as one made locally on the same build. `raceBuild` is kept, less the groups whose layer is not published, so a result names the same build here and there. No string or key in it may look like a local path (also inside a sentence), URL or e-mail address.

### Object layout

```text
files/<aa>/<sha256>.<ext>          each file once, named by the SHA-256 of its bytes (aa: the first two hex characters)
indexes/<block>/<revision>.json    one index per block revision, immutable
catalog.json                       the active revision of each block, written last
```

A file already in storage with the same size is not uploaded again, so a publish after a rebuild uploads only the files that changed, and revisions share the rest. The extension stays on the object name so that stores and web servers serve the right content type. Objects under `files/` and `indexes/` get `Cache-Control: … max-age=31536000, immutable`; `catalog.json` gets `no-cache`. After the upload every new object is checked by its size; a sample of 16 objects of the revision (always the same ones, new or already there) and the manifest are read back byte for byte, and a sampled object that differs is uploaded again; then the index is written and read back, and only then the catalog. A run that stops leaves the old catalog; running it again skips what is already there. One publisher at a time per store: two runs at once could each write the catalog.

`catalog.json` is the one object that is written again under the same name, and some storages return the version before for a moment. So it is read back up to six times, for about 15 seconds. `verify failed for catalog.json` then says what the storage returns:

- **the version before this publish**, or **no catalog** at a first publish: the storage is still behind. The files are there. Run the same command again in a few minutes.
- **another catalog**: somebody else wrote it, for example a second publish at the same time. This stops at once and writes nothing over it. Look which blocks the catalog names, wait for the other publish to end, then run the command again: it reads the catalog new and adds its blocks to it.

### Block index (`yourmap-block-index`, version 1)

```json
{
  "format": "yourmap-block-index", "version": 1,
  "block": "2592-1200", "revision": "20260102-a1b2c3d4e5f6",
  "grid": { "crs": "EPSG:2056", "blockSize": 16000, "cellSize": 1000, "e": 2592000, "n": 1200000 },
  "origin": { "e0": 2600000, "n0": 1208000 },
  "coverage": ["2593,1201", "2594,1201"],
  "worldFormatVersion": 2,
  "credits": { "attribution": "© swisstopo", "datasets": [{ "dataset": "swissTLM3D", "collection": "ch.swisstopo.swisstlm3d", "dates": ["2026"] }], "terms": ["https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices"] },
  "manifest": { "sha256": "…", "size": 4120, "type": "application/json" },
  "files": { "roads/10_10.glb": { "sha256": "…", "size": 51234, "type": "model/gltf-binary" } }
}
```

- `grid`: the block grid, LV95 m, and the block's south-west corner. `origin`: the block's world origin (its centre), the frame of its world-frame files. `coverage`: the 1 km cells built, as `E,N` of their south-west corner in km.
- `manifest`: the sanitized world manifest, a file under `files/` like any other. `files`: every file of the block by its package-relative path, the paths the manifest's patterns resolve to. The object of an entry is `files/<sha256[0..2]>/<sha256><extension of the path>`.
- `revision`: the manifest's build date (UTC, `YYYYMMDD`) and the first 12 hex characters of the SHA-256 of the index without its `revision`: the same build published twice has the same revision.
- `credits`: the text a client must show (`attribution`), the source datasets and the terms pages. A client shows it whenever the map is on screen: whole, or as a short line with the whole text one click away ([LICENSE-DATA.md](../../LICENSE-DATA.md#blocks-across-the-swiss-border)). The manifest keeps all its `sources` whatever layers are published (race stamps are made from them); the viewer's list of datasets leaves out the imagery and the addresses when those layers are not loaded, never a credit of `attribution`. The roof colours of the buildings come from the aerial imagery, so keep its provider's credit. `licences` is there only when a published layer holds OpenStreetMap data: `[{ "licence": "ODbL-1.0", "url": "https://opendatacommons.org/licenses/odbl/1-0/", "layers": ["terrain", "roads", …], "tools": "<the open build tools>" }]`; the `layers` are under that licence as a whole.

### Catalog (`yourmap-catalog`, version 1)

```json
{
  "format": "yourmap-catalog", "version": 1, "updated": "2026-12-17T09:00:00.000Z",
  "blocks": { "2592-1200": { "active": "20260102-a1b2c3d4e5f6", "revisions": ["20260102-a1b2c3d4e5f6"], "indexSha256": "…" } },
  "places": { "sha256": "…", "size": 1234, "type": "application/json" }
}
```

`places` (optional) names the place overview, `files/<aa>/<sha256>.json`: the settlements, localities, stations, boat piers and cable cars of every active block (no stops or streets) in one places file with an LV95 `origin` (x east and z south of the block grid's north-west corner) and the revisions it was made from (`blocks`; with places of OpenStreetMap also the credits of all its blocks, `attribution`, and its licence, `licences`), so a client can search the whole map before it opens the blocks. The publisher writes it after the blocks, from their published place indexes in the store, only when the active revisions changed (`placeOverview: false` in the library skips it); a block whose place index cannot be read is left out. A host that keeps its own catalog makes the same file with `publishPlaceOverview(store, { [block]: revision })`.

`revisions` lists every revision published, oldest first; `active` is the one clients stream and `indexSha256` the SHA-256 of its index file (absent until a revision of the block is activated, with `--no-activate`). A client reads the catalog, then the active index, checks the index against `indexSha256`, then fetches files by their hashes. A hosted service may keep its own catalog and ignore this one.

### Playing a published map

Serve the built viewer (`npm run viewer:build`, folder `viewer/dist`) and the published folder from any static web server, then open `…/?published=<URL of the published folder>[&block=<id>]` (without `block`, the first block of the catalog with an active revision). The viewer starts in that block and the other published blocks join as the player comes within 10 km of them (`&reach=<m>`; `&neighbours=0` plays the one block; `&release=<block>:<revision>,…` plays those revisions only), streamed through `PublishedWorld` (`viewer/ENGINE.md`, "Several blocks"). Each file is read through `PublishedSource` (`viewer/ENGINE.md`, "Published maps"): it checks every file against its hash and keeps it in the browser's cache, so a second visit downloads nothing that did not change. The page must be served over https or from `localhost` for the cache; elsewhere every visit downloads again. The local viewer's page connects to its own origin only (its Content Security Policy), so serve the published folder from the same origin (the same web server, or a path proxied to the bucket). A host with its own page that streams from a bucket on another origin lists that origin in its CSP `connect-src`, and the bucket needs CORS allowing `GET` from the page's origin.

### Data sources and credits

The blocks are built from swisstopo's free geodata (swissALTI3D, SWISSIMAGE for the roof colours and the optional imagery layer, swissTLM3D, swissBUILDINGS3D 3.0 Beta, and 2.0 where 3.0 has no CityGML file, the official directory of building addresses). swisstopo's [terms of use for free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) allow use, distribution and commercial use with a source reference ("© swisstopo" or "Federal Office of Topography swisstopo"); the listed exceptions (swissALTIRegio, swissEO) are not used. Community map data, once a map contains it, is under the ODbL ([LICENSE-DATA.md](../../LICENSE-DATA.md)): the credits shown with such a map name that licence next to "© swisstopo". Not legal advice: the terms of the individual swisstopo datasets were not read one by one.

A block across the Swiss border (`npm run osm:import -- strip`) also holds the data below. `tools/lib/source-terms.ts` has the terms, by the name of the dataset in the manifest's `sources` (their collection is always `open-data`). Pages read on 2026-12-23:

| Source | Terms | What it asks for |
|---|---|---|
| Copernicus DEM GLO-30 | [Licence for the use of the Copernicus WorldDEM-30](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf) | Use, change and distribution are free. The notice "produced using Copernicus WorldDEM-30 © DLR e.V. …" for changed data (6b), the sentence that the Copernicus organisations are not liable (6c), no impression of an endorsement (6d), and the same duties for those who distribute it further (6e) |
| Sentinel-2 | [Legal notice on the use of Copernicus Sentinel data](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice) | Use, change and distribution are free. The notice "Contains modified Copernicus Sentinel data [year]" |
| OpenStreetMap | [Copyright and licence](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | The credit, the name of the licence, and share-alike |
| ESA WorldCover 2021 | [Data access](https://esa-worldcover.org/en/data-access), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | The attribution text of the project, a link to the licence, and a note that the data was changed (this table: we take the tree cover from it, as forest areas) |


A block made with the cadastral survey says so in the manifest's `survey`: for each layer the cantons and the full date of each extract. The survey is not in `sources`, because the stamps of races come from there and a new extract would mark every race. `publish` takes the terms from `survey`: it adds a missing credit, writes `ch.geodienste.av.<canton>` into `credits.datasets`, and stops for a canton that is not in this table. A block built before the terms of its canton were read has a plain credit ("Amtliche Vermessung, Kanton …"): `publish` replaces it, so you need not build the block again. Terms of GE, TI and ZH read on 2026-12-23, the others on 2026-12-24:

| Canton | Terms | What they ask for |
|---|---|---|
| GE | [Conditions of use of the SITG data](https://sitg.ge.ch/ressources/conditions-utilisation-donnees) and the general conditions linked there | Open data (level A): use, change and distribution are free, also commercial. At least "Source : Portail des données SITG (État de Genève), extrait en date du …", a note that the data was changed, and a link to the terms |
| TI | [Conditions of use](https://www4.ti.ch/dt/sg/sai/ugeo/temi/geoportale-ticino/geoportale/condizioni-utilizzo/) and the general conditions linked there | Public data (level A): use, change and distribution are free, also commercial. At least "Fonte: Amministrazione cantonale - Canton Ticino", also when the data is passed on |
| UR | [Terms of use](https://documents.lisag.ch/PDF/Nutzungsbestimmungen/Nutzungsbestimmungen_GIS_Uri.pdf) (June 2024), 2 | Copying, passing on, changes and commercial use are free. "Quelle: Lisag AG" |
| ZG | [Terms of use](https://zg.ch/de/planen-bauen/geoinformation/geoinformationen-nutzen/nutzungsbedingungen) and the page [Open Government Data](https://zg.ch/de/gesundheitsdirektion/fachstelle-fuer-daten-und-statistik/open-government-data) | Commercial use, reuse and passing on are free. "Quelle: GIS Kanton Zug" |
| ZH | [Terms of use](https://geo.zh.ch/terms-of-use) | Open data without limits. A credit is recommended |
| AG, not published | [Terms of use](https://www.ag.ch/geoportal/geodatenshop/Nutzungsbedingungen.aspx?Typ=NutzungsbedingungenAGIS1) (August 2024), 1 | Not clear: geodienste.ch says free use, but the canton gives only the rights that its terms name, and changes are not named |
| BE, not published | [Terms of use](https://geofiles.be.ch/internet/geo/geodaten/agi-dv-nutzungsbedingungen-de.pdf) (20 January 2026), 1 to 3 | Not clear: free for everybody, also commercial, without copyright in the data, and it may be reproduced and passed on; but changes are not named. It asks for the note of the source from the product's metadata, a link to the metadata, and a hint at the terms for those who get the data. The product of geodienste.ch has no such note; after those of the canton's other survey products it would be "Amtliche Vermessung © Amt für Geoinformation des Kantons Bern" |
| GL, not published | [Terms of use](https://geodienste.ch/pdfs/GL/av/data/ktgl-ogd-geo-20180601.pdf) (1 June 2018) | Not clear: use, also commercial, and passing on are free ("konform zur Open Definition"), but only under the same conditions, and it is open if the ODbL of some layers fits these. A credit in a suitable form, for example "Amtliche Vermessung, Kanton Glarus" |
| GR, not published | [Terms of use](https://geo.gr.ch/fileadmin/user_upload/Geodaten/Nutzungsbedingungen/Nutzungsbestimmungen.pdf) (24 March 2017), 3 and 4 | Not clear: geodienste.ch says free use, but all rights in what is derived from the data stay with its owner, and more rules for the survey apply that the text does not name |
| LU, not published | [Terms of use](https://geoportal.lu.ch/Nutzungsbedingungen) | Data with a fee, which may not be passed on |
| NW and OW, not published | [Terms of use](https://www.gis-daten.ch/geodaten/nutzungsbedingungen-fuer-geodaten-und-geodienste/) (6 January 2025), 2.6 | Publishing and commercial use need a permission |
| SG, not published | [General conditions](https://www.sg.ch/bauen/geoinformation/datenbezug/agb.html) | Free display in one's own application, when that is internal or free for the public (18b). Passing the data on needs the permission of the canton, and a published block passes it on. Local maps are fine |
| SZ, not published | [Terms of use](https://geodienste.ch/pdfs/SZ/av/data/Nutzungsbestimmungen_Geodaten_Kanton%20SZ%20AV.pdf) (13 December 2024), 4 | Not clear: commercial use and passing on need no permission, but the canton's [ordinance](https://www.sz.ch/public/upload/assets/5600/214_111.pdf) (§ 9) asks for the same conditions, and it is open if the ODbL of some layers fits these. The words "Amtliche Vermessung Schweiz" on every publication and everything derived |
| VS, not published | [Geodata page](https://geo.vs.ch/geodonnees) | Not clear: geodienste.ch says free use, the canton's page CC BY-SA 4.0, and the metadata name a third text that forbids changes without a permission |

For UR and ZG (also AG, BE, GR, SZ and VS), geodienste.ch says "Freie Nutzung. Quellenangabe ist Pflicht.", which asks for a link to the dataset: it is in `credits.terms`, beside the terms of the canton. Not legal advice.

A block built with `--osm` says so in the manifest's `osm`: for each layer with OpenStreetMap data the days of the extracts. `publish` takes the terms and the credit from there, and names only these layers as ODbL layers. When none of them is published, the credit goes too. The layer `objects` is not among the default layers: name it with `--layers`. Give `publish` the `--data-dir` of the build: it uploads the additions file with the block (below).

- **Checks.** The publish stops when a dataset has no known terms, or when the manifest's `attribution` lacks the credit of one of its sources (for Sentinel-2: a year of its images). Of swisstopo's collections only those the builds use are known. Blocks built from an import before 2026-12-23 have shorter credits for GLO-30 and WorldCover; the publish writes them in full (the dry run says so), so you need not build them again. A border block built before that date without roads and ground (for example only `terrain` and `map`) does not say that its map comes from OpenStreetMap: the publish refuses it, and a new `blocks -- build` writes its sources.
- **ODbL layers.** Decided by the owner (#32): a published layer that holds OpenStreetMap data is under the ODbL as a whole. In a block built with `--osm` these are `objects`, and with the lanes also `roads`, `roadLines`, `terrain`, `tunnels`, `ground`, `buildings` and `rails`: they are all fitted to the width of the roads (`rails` has their heights at its level crossings). The aerial imagery, the far buildings, the map and the addresses are not. In a block across the border these are all layers except `imagery`, and except `rails` when its tracks and stations are all surveyed ones (`rails.surveyed` in the manifest), also the terrain alone: the import clears its heights with the buildings of OpenStreetMap. The dry run lists them, and the block index names them in `credits.licences`.
- **The data behind them.** `publish` uploads the source files with OpenStreetMap data beside the block and names them in the index, `credits.licences[].data`: `[{ "name": "…", "sha256": "…", "size": 1234, "type": "application/zip" }]`, each stored as `files/<aa>/<sha256>.<extension>` (`fileKey(sha256, name)` of `publish-format.ts`). For a block built with `--osm` this is its additions file (`org.openstreetmap.additions/`), behind all of these layers. For a block across the border these are the files of the import with OpenStreetMap data: the roads GeoPackage (`osm_*.gpkg.zip`, which also holds the swissTLM3D features of the strip that it was joined with), the building sheets (`osm_buildings_*.citygml.zip`) of the block and, only with the address layer, `osm_addresses.csv.zip`. The heights of the import (Copernicus DEM, cleared of the OpenStreetMap buildings), the images and the raw extracts are not uploaded: the buildings and the open tools are the changes and the method (ODbL 4.6). Files that several blocks share are stored once.
- **Which files.** The world build records them per layer in the manifest (`osmFiles`: path in the data folder, checksum, size; not published). So run `publish` with the same `--data-dir` as the build. It stops when a layer under the ODbL has no record (a block built before this existed: build it again), or when a file is missing or has other bytes (imported or cut again since: build the block again).

  ```sh
  npm run blocks -- publish --blocks 2592-1200 --data-dir data/ch-border --map-dir data/ch-border/ch --to dir:out/published
  ```

- **What you must do as the publisher** (ODbL 4.2 to 4.7): keep the credits and the licence with the data. Let people download the ODbL layers and the files in `credits.licences[].data` free of charge, and say where (for example links on your credits page); a login is allowed, further terms or a technical lock are not. Keep these files as long as a revision that names them is served: do not delete them as unused. A host with its own catalog or store copies them as well as `files`. If you changed the build tools, offer your version (`tools` in the index names the open ones).
- **On screen:** a world of several blocks names the credits and the terms pages of all its open blocks on the page "Credits", also of a block that joins while you play.
