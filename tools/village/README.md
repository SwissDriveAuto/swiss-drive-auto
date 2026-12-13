# village

Builds the village package: the site square (spec §5.1, phase P2) as terrain with draped aerial imagery, road and path surfaces, and buildings, ready for the viewer. It reads the swisstopo files downloaded by [`swisstopo-download`](../swisstopo-download/README.md) and the site centre from `data/personal/site.json`; nothing is fetched from the network.

```sh
npm run village:build                         # square of aoi.size_m around the site centre -> data/village/
npm run village:build -- --size 1000          # a smaller square, e.g. for a quick look
VT_VILLAGE_DIR=data/village npm run viewer:dev
```

Options: `--data-dir` (default `VT_DATA_DIR`, else the repository's `data/`), `--site`, `--size <m>`, `--chunk <m>` (default 500), `--out <dir>` (default `<data-dir>/village`). `npm run village -- --help` lists them.

The package shows the site, so it is private like everything in `data/`: it is git-ignored and served only by the local dev server.

## Inputs

| Dataset | Files | Used as |
|---|---|---|
| swissALTI3D | 1 km cloud-optimised GeoTIFFs, float32 heights (LZW), LN02, with overviews | Terrain heights. The 2 m canton tiles are enough for 2 m posts; the 0.5 m site tiles are used only where no 2 m tile exists |
| SWISSIMAGE | 1 km cloud-optimised GeoTIFFs, JPEG-compressed YCbCr, 10 cm (site) and 2 m (canton), with overviews | Aerial image per chunk, read from the overview closest to the wanted pixel size (e.g. the 20 cm overview for 24 cm pixels) |
| swissBUILDINGS3D 3.0 Beta | Zipped CityGML 2.0, one file per map sheet (some several hundred MB unzipped) | Buildings: LOD2 `WallSurface` and `RoofSurface` polygons, the `EGID` attribute. Streamed; sheets are picked by the envelope at the start of each file |
| swissTLM3D | One national GeoPackage, zipped (about 4.8 GB; 10.8 GB unzipped) | Roads and paths: table `tlm_strassen_strasse` (3D lines; `objektart`, `belagsart`, `kunstbaute`). The first build extracts the GeoPackage next to the zip once (Node streams it, no unzip tool needed); after that the lines in the square are found through the GeoPackage's R-tree index with Node's built-in `node:sqlite`, in well under a second. Names are never read |

Per 1 km cell the coarsest resolution that is still fine enough is used; where a resolution covers only part of the square, the one that covers most of it wins.

## Output

```
data/village/
├── manifest.json        # origin (E0, N0), chunks, files, triangle counts, source dates, attribution
├── terrain/<c>_<r>.glb  # terrain chunk with its aerial image embedded (JPEG), unlit material
├── roads/<c>_<r>.glb    # roads and paths of the chunk: one mesh, vertex colours, unlit material
├── roads/lines.json     # the road and path centrelines of the square (viewer driving mode)
└── buildings/<c>_<r>.glb
```

- **Frame:** spec §4.1, `x = E − E0`, `y = H` (LN02), `z = −(N − N0)`, metres, vertices already in the world frame. The origin is the site centre rounded to whole metres.
- **Chunks:** the square is cut into equal chunks of at most 500 m, named `<column>_<row>` from the north-west corner.
- **Detail by distance of the chunk centre from the site centre:** up to 500 m: 2 m height posts and a 2048 px image (≈ 24 cm per pixel); up to 1 km: 4 m posts, 1024 px (≈ 49 cm); beyond: 8 m posts, 512 px (≈ 98 cm). Every terrain chunk has a 20 m skirt along its edge, so chunks of different detail meet without cracks.
- **Budget for the 3 × 3 km square:** about 1.1 million terrain triangles in 36 chunks, and about 185 MB of GPU texture memory when the JPEGs are decoded to RGBA8 with mipmaps (4 × 2048², 12 × 1024², 20 × 512²). The JPEGs on disk are about 11 MB.
- **Buildings:** one node `building/<id>` per building with `extras` `{ kind: "building", id, egid, colours }` (`egids` as well when a volume has several), and two children `…/wall` and `…/roof` with meshes in two shared plain materials (`wall`, `roof`). Ground surfaces are left out. A building belongs to the chunk that contains the centre of its bounding box. Polygons with holes are triangulated with earcut.
- **Building colours:** the wall and roof meshes also carry vertex colours (`COLOR_0`) for the viewer's coloured look; `extras.colours` repeats them as `{ wall, roof, roofSampled }`. The roof colour is sampled from SWISSIMAGE at about 25 cm over the building's roof triangles seen from above: per-channel median of the pixels, after dropping green (vegetation) pixels unless they are the majority, then 20 % desaturated. The wall colour is one of eight light plaster tones, picked by a hash of the building id, ±3 % brightness, with 6 % of the roof colour mixed in. Walls get a vertical gradient from 80 % brightness (linear) at their lowest vertex to full at the highest, as a cheap ambient-occlusion cue. No photographic textures on walls (spec §3.1). The plain materials `wall` and `roof` keep the plain look's colours. The manifest counts `totals.buildingsWithRoofColour`.
- **Roads and paths:** every swissTLM3D road line in the square becomes a ribbon draped on the chunk's terrain mesh (heights interpolated exactly as the terrain triangles are). Details below.
- **Manifest:** `format: "village-twin-village"`, `version: 1`; see `types.ts` for every field.

## Roads and paths

| swissTLM3D `objektart` | Drawn width |
|---|---|
| Autobahn (one line per carriageway), 10m Strasse | 11 m |
| Autostrasse, 8m Strasse | 9 m |
| 6m Strasse | 7 m |
| 4m Strasse, Verbindung | 5 m |
| Ausfahrt, Einfahrt, Platz, Raststaette | 6 m |
| Zufahrt, Dienstzufahrt | 4 m |
| 3m Strasse | 3.4 m |
| 2m Weg, 2m Wegfragment | 2.2 m |
| 1m Weg, 1m Wegfragment | 1.2 m |
| Markierte Spur | 0.8 m |

The classes are width ranges (e.g. "4m Strasse" is 4–6 m); the drawn width is a typical value inside the range. Ferries, car trains and via ferratas are left out.

- **Colour (plain, close to the imagery's tones):** `belagsart` Hart → paved (grey asphalt); Natur → track (gravel) when 2 m or wider, else path (earth). Unknown surfaces count as paved from 3 m up.
- **Bridges, dams, footbridges** (`kunstbaute` Bruecke…, Steg, Staudamm, Staumauer): drawn at the line's own 3D heights (never below the terrain). **Tunnels** and lines inside buildings are left out and counted in the manifest.
- **Draping:** a ribbon is a row of stations across the road (columns about two post spacings wide). Stations sit at the line's vertices and wherever the terrain between two stations leaves the ribbon by more than 8 cm (down to an eighth of the post spacing). Where the terrain still bulges above the ribbon between the vertices of a station or a cap, those are raised by that much. The ribbon floats 10 cm above the terrain, plus 4 mm per metre of width and 1 cm for paved roads, so wider and paved roads win where ribbons overlap; the viewer also draws roads with a depth offset. On the real 3 km square fewer than 0.05 % of sampled points of the ribbons lie more than 3 cm below the terrain.
- **Joins:** the ribbon edges are mitred at the line's vertices (at most twice the half width), bends of more than 60° get a disc, and the line's own ends get a round cap, so lines that meet at a junction overlap instead of leaving gaps. Where a chunk edge cuts a line, it ends square and the neighbouring chunk continues it with the same edge points.
- **Budget:** about 90,000 triangles for the 3 × 3 km square (roughly 1 triangle per metre of line), one draw call per chunk.
- **Centrelines:** `roads/lines.json` (`format: "village-twin-road-lines"`) lists every drawn line clipped to the square: class, surface, width, whether it is carried (bridge), and its points in the world frame rounded to centimetres. Bridge points carry the deck heights; elsewhere the heights follow the terrain only roughly (the viewer uses the terrain). The viewer's driving mode uses them for the road surface, placing the car, checkpoints and the minimap. Packages built before it have no such file; the viewer then cannot drive.
- **Manifest:** `roads` lists the line features and their length inside the square per class, the lines left out, the road triangles, and `lines: { file, count, length }` for the centrelines; each chunk with roads has `roads: { file, triangles, length }`; `sources` names swissTLM3D with its release year.

## Tests

`npm test` runs the tests against tiny synthetic GeoTIFFs, CityGML and a GeoPackage (written with `node:sqlite`) generated at fictional coordinates around E 2'600'000 / N 1'200'000 (`test-helpers.ts`); no real tiles.

## Data credit

© swisstopo (open government data). The viewer shows this credit, with the dataset years from the manifest.
