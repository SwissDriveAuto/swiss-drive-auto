# Map blocks

Switzerland cut into blocks of 16 km on a fixed LV95 grid, built and loaded one at a time (spec §12, "Map blocks"). A block's id is its south-west corner in km, for example `2592-1200`; its package goes to `data/ch/<id>`.

```sh
npm run blocks -- list --canton UR,SZ                 # the blocks and cells of a selection, and what is built
npm run blocks -- download --canton UR,SZ             # dry run: what would be downloaded
npm run blocks -- download --canton UR,SZ --yes       # download, one block at a time
npm run blocks -- build --blocks 2592-1200 --yes      # build into data/ch/2592-1200
npm run blocks -- overview                            # rewrite viewer/public/ch-overview.json
```

Selection (combine freely):

- `--canton <A,B>`: the cantons' 1 km cells plus a margin of 1 km (`--margin <km>`), over the blocks they touch.
- `--blocks <ids>`: whole blocks.
- `--around site` or `--around E,N` with `--radius <m>` (default 8000): whole blocks of the square around a point.
- `--area <path>`: the 1 km cells listed in a file, the `area.json` of an LV95 import of open data (`tools/osm-import`).

Base and extras:

- The base is the 2 m heights, buildings, roads, addresses and the 2 m imagery for the roof colours. `download --imagery none` leaves the imagery out (all roofs one plain colour); `--imagery high` adds the 10 cm imagery (58 MB/km²).
- `build --aerial` also builds the aerial imagery tiles for the Y key. A block built with them keeps them in later builds.
- A later build of a block adds cells and never removes them (`block.json` in the block folder).

Files: `tools/lib/blocks.ts` (grid), `select.ts` (selection to blocks and cells), `build.ts` (one block as a world package), `overview.ts` (overview map), `publish.ts` and `publish-format.ts` (publishing), `main.ts` (commands).

## Publishing

`publish` copies the playable files of built blocks to object storage, so a streaming client can play them from any static web server or S3-compatible bucket, without a server or a database.

```sh
npm run blocks -- publish --blocks 2592-1200 --to dir:/srv/map          # dry run: counts, bytes, exclusions, manifest changes
npm run blocks -- publish --blocks 2592-1200 --to dir:/srv/map --yes    # publish into a folder (plain web server, tests)
npm run blocks -- publish --blocks 2592-1200 --to s3 --yes              # publish to the bucket in .env (tools/storage/README.md)
```

Options: `--layers <a,b>` (default `terrain,ground,buildings,buildingsFar,roads,roadLines,map,tunnels`; `imagery` and `address` are left out unless named, check their terms first), `--no-activate` (upload and index, keep the catalog's active revision), `--public` (`Cache-Control: public` for a public bucket or web server; default `private`), `--dry-run` (also the default without `--yes`). Library: `publishBlocks(options)` and `planBlock(mapDir, id, layers)`, package export `./tools/publish` (each block's result also names its index object, `indexKey`, with the SHA-256 of the index and of the manifest, for a host that keeps its own database of revisions); the formats below are typed in `./tools/publish-format` (browser-safe).

What leaves the machine:

- **Allow-list.** The files are listed from the manifest (terrain tiles, ground and imagery tiles by their flags, the tile lists of the buildings, far buildings, roads and road lines layers, map tiles, the road graph and the place index, tunnel files, address tiles), never by walking the folder. A referenced file that is missing, a path that is not a plain relative path, a symbolic link leading out of the block folder and a file type without a known content type stop the publish. `.cache/`, `build-state.json`, `block.json`, the original `manifest.json` and the files of the layers not published are never uploaded, also when a published layer names them or a link points at them; the dry run lists every file left out and why.
- **The block itself.** The block folder must be a real folder in the map folder (the map folder may be a link), `block.json` and `manifest.json` plain files; `block.json` must name the block, and the manifest's grid and origin must be the block's (its root and its centre), so a package built for another area and written into the folder is refused. A version 1 package (aerial images inside the terrain tiles) is published only with the imagery layer; a manifest without a built root terrain tile is refused.
- **Sanitized manifest.** Rebuilt from the top-level fields classified in `MANIFEST_FIELDS` (`publish.ts`); a field not listed there stops the publish until it is decided. Layers not published are removed, and so are the imagery and ground flags of the terrain tiles that point at them. `format` becomes the current world format id (`yourmap-world`), as in the manifest the local server serves. `version`, `origin` and `sources` are kept, so a race made on the published block has the same package stamp as one made locally on the same build. No string or key in it may look like a local path (also inside a sentence), URL or e-mail address.

### Object layout

```text
files/<aa>/<sha256>.<ext>          each file once, named by the SHA-256 of its bytes (aa: the first two hex characters)
indexes/<block>/<revision>.json    one index per block revision, immutable
catalog.json                       the active revision of each block, written last
```

A file already in storage with the same size is not uploaded again, so a publish after a rebuild uploads only the files that changed, and revisions share the rest. The extension stays on the object name so that stores and web servers serve the right content type. Objects under `files/` and `indexes/` get `Cache-Control: … max-age=31536000, immutable`; `catalog.json` gets `no-cache`. After the upload every new object is checked by its size; a sample of 16 objects of the revision (always the same ones, new or already there) and the manifest are read back byte for byte, and a sampled object that differs is uploaded again; then the index is written and read back, and only then the catalog. A run that stops leaves the old catalog; running it again skips what is already there. One publisher at a time per store: two runs at once could each write the catalog.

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
- `credits`: the text a client must show (`attribution`), the source datasets and the terms pages. A client shows the attribution whenever the map is on screen.

### Catalog (`yourmap-catalog`, version 1)

```json
{
  "format": "yourmap-catalog", "version": 1, "updated": "2026-12-17T09:00:00.000Z",
  "blocks": { "2592-1200": { "active": "20260102-a1b2c3d4e5f6", "revisions": ["20260102-a1b2c3d4e5f6"], "indexSha256": "…" } },
  "places": { "sha256": "…", "size": 1234, "type": "application/json" }
}
```

`places` (optional) names the place overview, `files/<aa>/<sha256>.json`: the settlements, localities, stations, boat piers and cable cars of every active block (no stops or streets) in one places file with an LV95 `origin` (x east and z south of the block grid's north-west corner) and the revisions it was made from (`blocks`), so a client can search the whole map before it opens the blocks. The publisher writes it after the blocks, from their published place indexes in the store, only when the active revisions changed (`placeOverview: false` in the library skips it); a block whose place index cannot be read is left out. A host that keeps its own catalog makes the same file with `publishPlaceOverview(store, { [block]: revision })`.

`revisions` lists every revision published, oldest first; `active` is the one clients stream and `indexSha256` the SHA-256 of its index file (absent until a revision of the block is activated, with `--no-activate`). A client reads the catalog, then the active index, checks the index against `indexSha256`, then fetches files by their hashes. A hosted service may keep its own catalog and ignore this one.

### Playing a published map

Serve the built viewer (`npm run viewer:build`, folder `viewer/dist`) and the published folder from any static web server, then open `…/?published=<URL of the published folder>[&block=<id>]` (without `block`, the first block of the catalog with an active revision). The viewer starts in that block and the other published blocks join as the player comes within 10 km of them (`&reach=<m>`; `&neighbours=0` plays the one block; `&release=<block>:<revision>,…` plays those revisions only), streamed through `PublishedWorld` (`viewer/ENGINE.md`, "Several blocks"). Each file is read through `PublishedSource` (`viewer/ENGINE.md`, "Published maps"): it checks every file against its hash and keeps it in the browser's cache, so a second visit downloads nothing that did not change. The page must be served over https or from `localhost` for the cache; elsewhere every visit downloads again. The local viewer's page connects to its own origin only (its Content Security Policy, spec §3.2), so serve the published folder from the same origin (the same web server, or a path proxied to the bucket). A host with its own page that streams from a bucket on another origin lists that origin in its CSP `connect-src`, and the bucket needs CORS allowing `GET` from the page's origin.

### Data sources and credits

The blocks are built from swisstopo's free geodata (swissALTI3D, SWISSIMAGE for the roof colours and the optional imagery layer, swissTLM3D, swissBUILDINGS3D 3.0 Beta, the official directory of building addresses). swisstopo's [terms of use for free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) allow use, distribution and commercial use with a source reference ("© swisstopo" or "Federal Office of Topography swisstopo"); the listed exceptions (swissALTIRegio, swissEO) are not used. Community map data, once a map contains it, is under the ODbL ([LICENSE-DATA.md](../../LICENSE-DATA.md)): the credits shown with such a map name that licence next to "© swisstopo". A source whose collection has no known terms stops the publish (`TERMS` in `publish.ts`). Not legal advice: the terms of the individual datasets were not read one by one.
