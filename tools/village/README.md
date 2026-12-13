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
| swissTLM3D | One national GeoPackage, zipped (about 4.8 GB; 10.8 GB unzipped) | Roads and paths: table `tlm_strassen_strasse` (3D lines; `objektart`, `belagsart`, `kunstbaute`, `richtungsgetrennt`, `kreisel`, `verkehrsbedeutung`). The first build extracts the GeoPackage next to the zip once (Node streams it, no unzip tool needed); after that the lines in the square are found through the GeoPackage's R-tree index with Node's built-in `node:sqlite`, in well under a second. Names are never read |

Per 1 km cell the coarsest resolution that is still fine enough is used; where a resolution covers only part of the square, the one that covers most of it wins.

## Output

```
data/village/
├── manifest.json        # origin (E0, N0), chunks, files, triangle counts, source dates, attribution
├── terrain/<c>_<r>.glb  # terrain chunk with its aerial image embedded (JPEG), unlit material
├── roads/<c>_<r>.glb    # roads and paths of the chunk: one mesh with road coordinates (TEXCOORD_0/1) and fallback vertex colours
├── roads/lines.json     # the road and path centrelines of the square with their driving profiles and the junction patches
└── buildings/<c>_<r>.glb
```

- **Frame:** spec §4.1, `x = E − E0`, `y = H` (LN02), `z = −(N − N0)`, metres, vertices already in the world frame. The origin is the site centre rounded to whole metres.
- **Chunks:** the square is cut into equal chunks of at most 500 m, named `<column>_<row>` from the north-west corner.
- **Detail by distance of the chunk centre from the site centre:** up to 500 m: 2 m height posts and a 2048 px image (≈ 24 cm per pixel); up to 1 km: 4 m posts, 1024 px (≈ 49 cm); beyond: 8 m posts, 512 px (≈ 98 cm). Every terrain chunk has a 20 m skirt along its edge, so chunks of different detail meet without cracks.
- **Budget for the 3 × 3 km square:** about 1.1 million terrain triangles in 36 chunks, and about 185 MB of GPU texture memory when the JPEGs are decoded to RGBA8 with mipmaps (4 × 2048², 12 × 1024², 20 × 512²). The JPEGs on disk are about 11 MB.
- **Buildings:** one node `building/<id>` per building with `extras` `{ kind: "building", id, egid, colours }` (`egids` as well when a volume has several), and two children `…/wall` and `…/roof` with meshes in two shared plain materials (`wall`, `roof`). Ground surfaces are left out. A building belongs to the chunk that contains the centre of its bounding box. Polygons with holes are triangulated with earcut.
- **Building colours:** the wall and roof meshes also carry vertex colours (`COLOR_0`) for the viewer's coloured look; `extras.colours` repeats them as `{ wall, roof, roofSampled }`. The roof colour is sampled from SWISSIMAGE at about 25 cm over the building's roof triangles seen from above: per-channel median of the pixels, after dropping green (vegetation) pixels unless they are the majority, then 20 % desaturated. The wall colour is one of eight light plaster tones, picked by a hash of the building id, ±3 % brightness, with 6 % of the roof colour mixed in. Walls get a vertical gradient from 80 % brightness (linear) at their lowest vertex to full at the highest, as a cheap ambient-occlusion cue. No photographic textures on walls (spec §3.1). The plain materials `wall` and `roof` keep the plain look's colours. The manifest counts `totals.buildingsWithRoofColour`.
- **Roads and paths:** the swissTLM3D road lines of the square become a network of ribbons and junction patches on a smoothed driving profile, with the terrain fitted just under them. Details below.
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

- **Surface:** `belagsart` Hart → paved (asphalt); Natur → track (gravel) when 2 m or wider, else path (earth). Unknown surfaces count as paved from 3 m up. Each surface has a soft shoulder drawn beyond its width (`ROAD_SHOULDERS`: 0.45 m paved, 0.35 m track, 0.25 m path) where the viewer fades the road into the terrain.
- **Bridges, dams, footbridges** (`kunstbaute` Bruecke…, Steg, Staudamm, Staumauer): drawn at the line's own 3D heights, lightly smoothed, with 0.8 m deck sides. **Tunnels** and lines inside buildings are left out and counted in the manifest; their ends are tunnel mouths.
- **Motorways:** a line with `richtungsgetrennt` = Wahr is one carriageway, digitised along its inner edge; it is moved by half its width less 0.5 m to the carriageway's centre (to its right, the direction of travel).
- **Markings** (a style per line, drawn by the viewer): motorway carriageways lane and hard-shoulder lines; other motorways and expressways a solid centre and edge lines; ramps edge lines; paved roads of 7 m drawn width and more a dashed centre and edge lines (lane lines when one-way); 5 m roads a dashed centre only on through routes (`verkehrsbedeutung` Durchgangs-, Verbindungs- or Hochleistungsstrasse); roundabouts (`kreisel`), narrower roads, tracks and paths none. The GeoPackage has no lane counts, kerbs, sidewalks or crossings, so none are drawn.
- **Network** (`road-network.ts`): the lines of the square plus a 60 m margin are split where another line ends on them and at bends of more than 60°. Line ends meet at nodes (2 cm grid): a dead end, a tunnel mouth, a join (two lines continuing within 60°: both end on the same mitred edge) or a junction. At a junction every arm is trimmed back to where its edges cross the neighbouring arms' edges (at most 0.45 of its length and three times the widest half-width plus 2 m) and the hole is one patch polygon: per arm its two corners and centre, then the crossing point to the next arm, an arc where arms leave more than 210° free, or a straight edge. Ribbons never overlap at junctions, and the patch shares the arm ends' vertices.
- **Driving profile:** per line, the terrain under the centreline every ≤ 2 m from a 2 m height grid of the area (so the chunks' post spacing does not matter), continued past each end by a straight-line fit of the line's own last 2σ (a valley under the next bridge does not pull the end down), smoothed with a Gaussian of σ = clamp(width, 4, 8) m. The cross-fall (bank) is the terrain's own slope across the road, smoothed the same way and limited to 5 %. At a node the lines get one height: a bridge's own where one ends there, else their mean weighted by width² (lines shorter than 2σ less); the difference fades out with a smoothstep over 15–24 m. A junction is one plane through the node, sloped like its main roads (the widest arms, paved first, fitted by least squares with a small ridge so a direction no main road runs in stays level): every arm follows the plane up to its trim and fades back to its own profile beyond. The profile is thinned to knots where linear interpolation stays within 1 cm (height, and bank × half-width). A 0.3 m step or short bumps disappear; real crests and dips longer than about 2σ stay.
- **Terrain under the roads:** before a chunk's terrain mesh is made, its height posts within a road's drawn width (with shoulder) plus half a post spacing are set to the road's plane minus 4 cm plus 1 cm per metre of spacing (so coarse posts cutting the corners of a curve stay under the road), posts up to 1.5 spacings further out are only lowered to that plane, and past a dead end or tunnel mouth they go down with the end's grade. Past a road end under a bridge nothing is changed. The build log counts the fitted posts. The result depends only on the post positions, so neighbouring chunks agree on their shared edge.
- **Mesh** (`road-mesh.ts`): stations across each line at its vertices, at the profile's knots and wherever the bank changes enough to twist a quad by more than 1 cm; mitred at bends and joins, a round cap only at dead ends, square where a chunk edge cuts a line (the neighbour continues with the same edge points). Patches are a fan from the node. Everything is lifted 3 cm above the profile. Each vertex has `TEXCOORD_0` = (u across the road in metres, −ext … +ext with the shoulder; v along the line in metres from its start, continuous over chunk edges) and `TEXCOORD_1` = (half-width, style code = marking style × 4 + surface; junction patches and deck sides have their own codes), plus `COLOR_0` with the plain colours for viewers that do not know the codes. Triangles are ordered unpaved, paved by width, junction patches, bridges, so the viewer can draw them in that order without depth writes.
- **Budget:** about 92,000 triangles for the 3 × 3 km square (about 87,000 before v0.12), one mesh and one draw call per chunk.
- **Centrelines:** `roads/lines.json` (`format: "village-twin-road-lines"`, version 1) lists every network line clipped to the square: class, surface, width, whether it is carried (bridge), and its points in the world frame rounded to centimetres, their y the profile height. Since v0.12 each line also has `profile` (`[s, h, b, …]`: distance along the points, height on the centreline, cross-fall to the left; linear in between, the cross-fall held beyond the edge) and `shoulder`, and the file has `junctions` (each patch as drawn: the node, then its ring). All three are optional; older files without them stay valid (the viewer then drives on the terrain). The viewer's driving mode uses the file for the road surface, placing the car, checkpoints and the minimap.
- **Manifest:** `roads` lists the line features and their length inside the square per class, the lines left out, the road triangles, and `lines: { file, count, length }` for the centrelines; each chunk with roads has `roads: { file, triangles, length }`; `sources` names swissTLM3D with its release year.

## Tests

`npm test` runs the tests against tiny synthetic GeoTIFFs, CityGML and a GeoPackage (written with `node:sqlite`) generated at fictional coordinates around E 2'600'000 / N 1'200'000 (`test-helpers.ts`); no real tiles.

## Data credit

© swisstopo (open government data). The viewer shows this credit, with the dataset years from the manifest.
