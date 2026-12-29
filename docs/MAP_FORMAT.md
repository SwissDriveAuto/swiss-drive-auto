# The format of a published map

This guide is for people who write their own client: in Unity, Godot or own code. It says how to read a map that `npm run blocks -- publish` wrote. The links give more details. Where this guide and the code differ, the code is right.

A published map is a folder of static files on a web server or in a bucket. It needs no server code and no database. It is cut into **blocks**: squares of 16 km on a fixed grid. All paths below that start with `files/`, `indexes/` or `catalog.json` are relative to the address of the published folder.

## The files

| File (name in the block) | `format` or magic | Version | What is in it | Details |
|---|---|---|---|---|
| `catalog.json` | `yourmap-catalog` | 1 | The published blocks | [publish-format.ts](../tools/blocks/publish-format.ts) |
| `indexes/<block>/<revision>.json` | `yourmap-block-index` | 1 | All files of one block revision | [publish-format.ts](../tools/blocks/publish-format.ts) |
| the `places` entry of the catalog | `yourmap-places` | 1 | Place overview of all active blocks | [place-overview.ts](../tools/blocks/place-overview.ts) |
| `manifest.json` | `yourmap-world` | 2 (also 1) | Grid, tile lists, file patterns | [world/types.ts](../tools/map/world/types.ts) |
| `terrain/{level}/{x}_{y}.bin` | magic `VTTH` | 1 or 2 | Heights | [terrain-format.ts](../tools/map/world/terrain-format.ts) |
| `ground/{level}/{x}_{y}.bin` | magic `VTG1` | none | Land cover, single trees | [ground-format.ts](../tools/map/world/ground-format.ts) |
| `imagery/{set}/{level}/{x}_{y}.jpg` | JPEG | none | Aerial image | [world/types.ts](../tools/map/world/types.ts) |
| `buildings/{x}_{y}.glb` | glTF 2.0 binary | none | Buildings | [map README](../tools/map/README.md) |
| `buildings-far/{x}_{y}.glb` | glTF 2.0 binary | none | One box for each building | [map README](../tools/map/README.md) |
| `roads/{x}_{y}.glb` | glTF 2.0 binary | none | Road surfaces | [map/types.ts](../tools/map/types.ts) |
| `roads/lines/{x}_{y}.json` | `yourmap-road-lines` | 1 | Road centre lines | [map/types.ts](../tools/map/types.ts) |
| `roads/tunnels.json` | `yourmap-tunnels` | 1 | Tunnel portals | [tunnels.ts](../tools/map/tunnels.ts) |
| `walls/{x}_{y}.glb` | glTF 2.0 binary | none | Walls, guardrails, fences | [walls-format.ts](../tools/map/world/walls-format.ts) |
| `map/{level}/{x}_{y}.json`, `nav/border.json` | `yourmap-map-tile` | 1 | A flat map for the screen | [nav-format.ts](../tools/map/world/nav-format.ts) |
| `nav/graph.json` | `yourmap-nav` | 1 | Road graph for routes | [nav-format.ts](../tools/map/world/nav-format.ts) |
| `nav/places.json` | `yourmap-places` | 1 | Place names for search | [nav-format.ts](../tools/map/world/nav-format.ts) |
| `nav/address/{x}_{y}.json` | `yourmap-address-tile` | 1 | Addresses, road names, exits | [address-format.ts](../tools/map/world/address-format.ts) |
| `objects/{x}_{y}.json` | `yourmap-objects` | 1 | Crossings, lamps, benches and more | [objects-format.ts](../tools/map/world/objects-format.ts) |
| `rails/rails.json` | `yourmap-rails` | 1 | Railway tracks | [rails-format.ts](../tools/map/world/rails-format.ts) |
| `.gpkg` and `.zip` files | GeoPackage, ZIP | none | Source data with OpenStreetMap data (not needed to draw) | [blocks README](../tools/blocks/README.md) |

Not every block has every file. A package with a national base also has `roads/tunnels-national.json`; a block build makes none. By default a publisher leaves out `imagery`, `address`, `objects` and `rails`.

## From a place to a block

### Find the block

Coordinates are Swiss LV95 (EPSG:2056): E grows to the east, N to the north, in metres. To convert from latitude and longitude, see [lv95.ts](../tools/lib/lv95.ts). An address or a place name must first become coordinates: use your own geocoder, or the place names in the map ([Places and routes](#places-and-routes)).

The block grid starts at E 2 464 000, N 1 056 000. The south-west corner of the block of a point is:

```text
be = 2464000 + floor((E - 2464000) / 16000) * 16000
bn = 1056000 + floor((N - 1056000) / 16000) * 16000
block id = (be / 1000) + "-" + (bn / 1000)      for example "2592-1200"
```

### Load in this order

1. `catalog.json`. Do not use a cached copy: it changes.
2. Look up the block id in `blocks`. No entry, or no `active`, means that you cannot play this block.
3. The index, `indexes/<block>/<active>.json`. Its SHA-256 must be `indexSha256` of the catalog entry.
4. The manifest. It is the entry `manifest` of the index.
5. Then the files that you need. The manifest tells which tiles exist and how they are named. The index says where each file is.

### Addresses of files, versions and hashes

Every entry of the index is `{ "sha256", "size", "type" }`. The file is not stored under its name. It is at:

```text
files/<first 2 characters of sha256>/<sha256>.<extension of the file name>
```

So `roads/lines/9_6.json` with the hash `ab12…` is at `files/ab/ab12….json`. The two entries that have no file name, `manifest` of the index and `places` of the catalog, have the extension `.json`. Check `size` and SHA-256 of each file. A file at such an address never changes, so you can cache it for ever by its hash. A file name that the manifest gives but the index does not list is missing.

A **revision** is one build of a block. Treat its name as an opaque string. The catalog lists all `revisions` and names the `active` one. It has the hash of the active index only. `coverage` in the index lists the 1 km cells that were built, as `"E,N"` of their south-west corner in km (`"2601,1209"`). Outside them the terrain may be filled in or missing.

### Unknown versions and fields

- Ignore fields that you do not know.
- A catalog or an index with another `format` or `version`: stop. A manifest with a version other than 1 or 2: do not load the block.
- Another file with a version that you do not know: do not read it, treat it as missing.
- Skip an object `kind`, a wall node kind or a flag bit that you do not know.
- The project had another name before. Accept `village-twin-<name>` wherever you expect `yourmap-<name>`.

## World frame and units

Every block has its own flat frame. Its `origin` (`e0`, `n0`, in the index and the manifest) is the centre of the block.

| Axis | Direction | From LV95 |
|---|---|---|
| `x` | east | `x = E - e0` |
| `y` | up | `y` = height in the Swiss height system LN02 |
| `z` | **south** | `z = n0 - N` |

All units are metres, unless a file says another unit. This is right-handed with Y up, as glTF and Godot have it, so north is `-z`. Unity is left-handed: use `(x, y, -z)` and reverse the triangles. A glTF library for Unity may convert GLB files by itself, often in another way (`-x`): check that meshes and road lines agree. Vertex positions and line points are already in this frame: do not move them by the tile.

To show two blocks together, keep the frame of one. For the other one, `dx = e0_other - e0_first` and `dz = n0_first - n0_other`. Add them only to absolute positions, in the unit of the file:

- GLB vertex positions, and the boxes in `extras.groups` of the buildings.
- `points` of road lines and junctions; `x`, `z` of objects, places and tunnel portals, and the first two numbers of each portal opening.
- In a file with a corner `x0`, `z0` (map and address tiles, rails, the border): only the corner. Also the `originX`, `originZ` of `map` and `address` in the manifest.
- In the road graph: the nodes and the first point of each edge, in decimetres.

Do not add them to differences from point to point, to directions, to `profile`, or to shapes relative to an object (`outline`, `paths`, `pieces`). Terrain, ground and imagery are placed by the grid. [block-stitch.ts](../viewer/src/block-stitch.ts) does all this, and also joins the road graphs and place lists.

A published block is always on the Swiss grid, also where it crosses the border. Beyond the border its heights come from another model and are only near LN02. Packages of places far from Switzerland, which are not published as blocks, have `crs.horizontal: "local"` in the manifest: their own transverse Mercator frame ([tmerc.ts](../tools/lib/tmerc.ts)) and heights from EGM2008.

## The manifest and the tiles

The manifest names the files with patterns such as `roads/lines/{x}_{y}.json`. Replace `{level}`, `{x}`, `{y}` (and `{set}` for imagery).

The tiles form a quadtree on the manifest's `grid`: `originE`, `originN` (the **north-west** corner of the block), `rootSize` (16 000), and the number `levels`: the levels run from 0 (one tile, the whole block) to `levels - 1`. Do not mix it up with the list `levels` of the manifest (spacing and more for each level), or with the `grid` of the index, which has the south-west corner. At level `L` a tile has the side `rootSize / 2^L`. `x` counts to the east, `y` counts to the **south**:

```text
x = floor((E - originE) / side)
y = floor((originN - N) / side)
```

| Manifest key | Entry in `tiles` | Level of the tiles |
|---|---|---|
| `terrain` | `[level, x, y, minY, maxY, flags]` | in the entry |
| `buildings`, `buildingsFar`, `roads`, `roadLines`, `walls`, `objects` | `[x, y, minY, maxY, count, triangles]` | `level` of the key |
| `map.levels[i]`, `address` | `[x, y]` | their own grid ([below](#places-and-routes)) |

For `objects`, `minY` and `maxY` are always 0: do not cull by them. For `walls`, `count` is metres of wall. `ground` and `imagery` have no list of their own: the flags of each terrain tile say which exist.

Terrain flags: bits 1, 2, 4, 8 = the children NW, NE, SW, SE are built. 16 = all planned children are built, so you may draw them instead of this tile. 32 = partly without data, 64 = without data, 128 = has a ground file, 256 and 512 = has an image in the set `low` or `high`, 1024 = fitted under the national roads, 2048 = no imagery under the tile. The four children of `(L, x, y)` are `(L+1, 2x, 2y)`, `(2x+1, 2y)`, `(2x, 2y+1)` and `(2x+1, 2y+1)`.

## Terrain

The finest terrain at a point is the tile of the highest level whose `[level, x, y]` is in `terrain.tiles`. A `.bin` terrain file is **gzip**. The web server does not say so: unpack it yourself. All numbers are little-endian. The header has 24 bytes:

| Offset | Type | Value |
|---|---|---|
| 0 | uint32 | magic `VTTH` |
| 4 | uint16 | version, 1 or 2 |
| 6 | uint16 | `n`, the cells per side |
| 8 | float64 | `lo`, the lowest height |
| 16 | float32 | `step` |
| 20 | float32 | `skirt`, depth of the edge skirt |

Then `(n+1)²` values of type uint16, row by row from the north-west corner: west to east, rows to the south. Each is a difference, modulo 65536, to the value on its west. The first value of a row is a difference to the first value of the row above, and the very first one to 0. Height = `lo + value * step`. The posts lie on the edges of the tile, `side / n` apart. Version 2 adds `4n` bytes with shorter skirt depths. You can ignore the skirt: it only hides gaps between levels.

Split each cell from its north-east to its south-west corner, as the roads are fitted to that surface. A manifest of version 1 has `.glb` terrain with the image inside.

## Ground and imagery

A ground file is gzip too. Its 16-byte header is: magic `VTG1`, uint16 `size`, uint16 number of channels (8), uint32 number of trees, uint32 flags. Then two RGBA images of `size × size` pixels, north-west first: **A** = forest, rock, scree, snow; **B** = water, wetland, gravel, asphalt (share 0 to 255). The rest is grass. Then per tree two uint16: east and south of the north-west corner, in 1/65536 of the tile side. Optional planes follow ([ground-format.ts](../tools/map/world/ground-format.ts)).

An imagery file covers the square of its terrain tile, north up. A tile shows its part of the image of the nearest tile, itself or above, that has one. With the set `high` this is the nearest with a `high` or a `low` image (`high` first), with the set `low` the nearest with a `low` one. A tile with flag 2048 shows no image, also not one from above.

## Buildings and walls

GLB positions are float, in the block frame. There is no compression.

- `buildings`: a root node `buildings/<x>_<y>` with the children `walls` and `roofs`. Colours are in `COLOR_0`. The `extras` of the root list each building with its id, EGID (the Swiss building number) and triangle ranges `[first, count]`, and `groups` for collision. The attributes `_FACADE` and `_FACADE_SHAPE` only serve to draw windows ([facades.ts](../tools/map/facades.ts)).
- `buildingsFar`: 10 triangles for each building. Draw them far away instead of the detailed ones. `TEXCOORD_0.x` says in which detailed tile the box is: `(y mod k) * k + (x mod k)`, with `k = 2^(buildings.level - buildingsFar.level)`.
- `walls`: each node has `extras.walls` (`wall`, `island`, `barrier`, `island-barrier`) and `extras.sides`. The first `sides` quads are the upright sides, where a car stops.

## Roads

There are two forms of the same roads, on the same tiles. `roads` are meshes to draw. `roadLines` are the centre lines, to drive on, to draw your own roads, or for physics.

### Road lines

To get the road lines at a place: take `manifest.roadLines`, compute the side `rootSize / 2^roadLines.level`, then `x` and `y` as [above](#the-manifest-and-the-tiles). Check that `[x, y, …]` is in `roadLines.tiles`, fill the pattern `roadLines.files`, look the name up in `files` of the index, and fetch `files/<aa>/<sha256>.json`.

The file is `{ "format", "version": 1, "source"?, "lines": [...], "junctions"?: [...] }`. A line is one road or path, cut at the edge of the tile:

| Field | Meaning |
|---|---|
| `points` | Flat `[x, y, z, x, y, z, …]`, block frame, along the centre line |
| `kind` | Class of the road in swissTLM3D, for example `"6m Strasse"` or `"Autobahn"` ([table](../tools/map/README.md#roads-and-paths)) |
| `surface` | `paved`, `track` (gravel) or `path` |
| `width` | Drawn width |
| `shoulder`? | Soft shoulder beyond each side |
| `carried` | On a bridge or dam: `y` is the deck |
| `profile`? | Flat `[s, h, b, …]`: at the distance `s` along the line (measured in the `x`, `z` plane), the height `h` and the cross-fall `b`. Linear between. `b` is in metres of height per metre. At `u` metres to the left of the centre the surface is at `h + b * u`; beyond `width / 2 + shoulder` (plus the taper) it stays level |
| `taper`? | Flat `[s, by, …]`: each side reaches `by` further than `width / 2` (negative: less far) |
| `tunnel`? | The line is in a tunnel: `{ name?, roof?, walkway? }` |
| `lanes`? | `[forward, backward]`, in the direction of the points |
| `caps`? | Per end: round end cap |
| `endOffsets`? | Per end: the sideways offset `[x, z]` to the left for each metre of half width. It is not a unit vector (length 1 to 2 at a join): do not normalise it. The edges are at `point ± offset * half width`, where half width is `width / 2` (with `shoulder` added for the outer edge). `null`: use the left normal of the end segment |
| `classWidth`?, `widthSource`?, `source`? | Where the width and the line come from |

`?` marks a field that can be absent. For a direction `(dx, dz)` of length 1, left is `(dz, -dx)`. A junction has `points`: the middle first, then the ring, counter-clockwise from above. It is the road surface where lines meet: draw a fan of triangles from the middle, one for each pair of neighbours in the ring, and one from the last point to the first. A point can appear twice. Street names are not in this file (only tunnel names): they are in `nav/graph.json` and `nav/address/`.

### Road meshes

One mesh per tile, with plain colours in `COLOR_0`. `TEXCOORD_0` is (metres left of the centre, metres along the line). `TEXCOORD_1` is (half width, style code), for road markings. The style code is a sum: `style * 4 + surface`, plus 64 in a tunnel, plus 128 times a code for the lanes. The codes are at the top of [map/types.ts](../tools/map/types.ts).

The mesh lies 3 cm above `profile` on purpose, so that it is drawn on top of the ground ([road-mesh.ts](../tools/map/road-mesh.ts)). Drive on the profile. Expect this gap, and about 1 cm more or less where the cross-fall changes.

A tunnel line lies under the terrain. `tunnels.files` list the portals, where you must open the terrain and can build a tube ([tunnels.ts](../tools/map/tunnels.ts)).

## Places and routes

- `map.places` (`nav/places.json`): `places` is a list of `[name, kind, x, z, rank, area?]`, with `x`, `z` in metres in the block frame. `kind` is an index into `town, locality, station, stop, pier, lift, street`.
- The catalog can name a `places` file, an entry like those of the index: the bigger places of all active blocks, without stops and streets. Use it to search before you load a block. It has its own `origin` (`e0`, `n0`): `E = e0 + x`, `N = n0 - z`.
- `map.graph` (`nav/graph.json`): the roads as a graph, in decimetres, with street names. Its fields are in [nav-format.ts](../tools/map/world/nav-format.ts).
- `map.levels`: each has `size`, `files` and `tiles` (`[x, y]`), with the corner at `map.originX + x * size`, `map.originZ + y * size`. Lines and areas are differences from point to point, in units of `q` from the corner of the tile.
- `address`: the same scheme with `size`, `originX`, `originZ`; units are decimetres.

`objects` are points and shapes with a `kind`, `x`, `z` and often a `heading` (radians clockwise from north). They have no height: put them on the road or the ground. An object or a barrier piece (`extras.pieces` of a wall node) without an `osm` id, and a part named in `guessed`, was made up by the build: never send it to OpenStreetMap. `rails` are tracks. Only their `points` are in **centimetres**: `x`, `z` from the corner `x0`, `z0` (in metres), and the height `y`. `spans`, `switches`, `at` and `platform` of a stop are metres along the track; a span can start below 0 or end after the track.

## Example: from the catalog to the road lines

**All values here are made up.** The JSON is cut short and the hashes are not real.

You want the roads at E 2 601 250, N 1 209 700.

1. Block: `be = 2592000`, `bn = 1200000`, so `2592-1200`.
2. `catalog.json`:

```json
{ "format": "yourmap-catalog", "version": 1, "updated": "2030-01-02T00:00:00.000Z",
  "blocks": { "2592-1200": { "active": "20300101-0123456789ab", "revisions": ["20300101-0123456789ab"], "indexSha256": "1111…" } } }
```

3. `indexes/2592-1200/20300101-0123456789ab.json`. Its SHA-256 must be `1111…`.

```json
{ "format": "yourmap-block-index", "version": 1, "block": "2592-1200", "revision": "20300101-0123456789ab",
  "origin": { "e0": 2600000, "n0": 1208000 }, "coverage": ["2601,1209"],
  "credits": { "attribution": "© swisstopo" },
  "manifest": { "sha256": "2222…", "size": 900, "type": "application/json" },
  "files": { "roads/lines/9_6.json": { "sha256": "3333…", "size": 400, "type": "application/json" } } }
```

4. The manifest is at `files/22/2222….json`:

```json
{ "format": "yourmap-world", "version": 2,
  "grid": { "originE": 2592000, "originN": 1216000, "rootSize": 16000, "cols": 1, "rows": 1, "levels": 6 },
  "roadLines": { "level": 4, "files": "roads/lines/{x}_{y}.json", "tiles": [[9, 6, 540, 541, 1, 0]] } }
```

5. Side = 16000 / 2^4 = 1000. `x = floor((2601250 - 2592000) / 1000) = 9`, `y = floor((1216000 - 1209700) / 1000) = 6`. The file is `roads/lines/9_6.json`, so fetch `files/33/3333….json`:

```json
{ "format": "yourmap-road-lines", "version": 1,
  "lines": [{ "kind": "6m Strasse", "surface": "paved", "width": 7, "shoulder": 0.45, "carried": false,
              "points": [1200, 540, -1700, 1300, 541, -1700], "profile": [0, 540, 0, 100, 541, 0] }] }
```

The road goes 100 m to the east. It starts at E `2600000 + 1200` = 2 601 200, N `1208000 - (-1700)` = 1 209 700, at a height of 540 m.

## Credits that a client must show

This is not legal advice. The linked licences and terms are binding; [LICENSE-DATA.md](../LICENSE-DATA.md) explains them in plain words.

- **Show `credits.attribution` of each block that you show**, whenever the map is on screen. Keep the whole text, word for word, in its language: it holds the notices of all sources. On the map a short line may stand in its place, for example "© swisstopo · © OpenStreetMap contributors · Credits", when it names swisstopo and OpenStreetMap for the data that the map has, links "OpenStreetMap" to its copyright page, and "Credits" opens the whole text with one click ([rules](../LICENSE-DATA.md#blocks-across-the-swiss-border)). Several credits in one text are separated by `"; "`; one notice has such a sign inside ([credits.ts](../tools/lib/credits.ts)).
- **Place overview:** when its places come from OpenStreetMap, the file has its own `attribution` and `licences`. Show them when you use it.
- **swisstopo:** `© swisstopo` ([terms](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices)). The terms pages of the block are in `credits.terms`.
- **OpenStreetMap:** `© OpenStreetMap contributors (ODbL)`. Link "OpenStreetMap" to [its copyright page](https://www.openstreetmap.org/copyright).
- **ODbL:** `credits.licences` names the licence (`ODbL-1.0`, [text](https://opendatacommons.org/licenses/odbl/1-0/)) and the `layers` that are under it as a whole. If you pass on these layers or data made from them, the licence applies to you. If you host such a map, offer these layers, and the files in `credits.licences[].data`, for download free of charge; each file has a `name` and is at the address made from its `sha256`, as above. Add no terms and no technical lock that take these rights away.
- **Community map data:** the publisher puts none into a block, so a published block asks for no extra credit. If you add such data to a map yourself, [LICENSE-DATA.md](../LICENSE-DATA.md) has its credit.
- **Other sources** (cadastral survey of a canton, Copernicus, Sentinel-2, ESA WorldCover) have their own notices. They are in `attribution` already ([source-terms.ts](../tools/lib/source-terms.ts)).

The code of this project is MIT. Its licence does not cover the map data.

## More

- [tools/blocks/README.md](../tools/blocks/README.md): how to publish.
- [tools/map/README.md](../tools/map/README.md): how the parts are built.
- [viewer/ENGINE.md](../viewer/ENGINE.md), "Published maps": how the browser game streams a map. A JavaScript client can use that engine.
