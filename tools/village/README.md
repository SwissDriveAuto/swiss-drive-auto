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

## World package (large areas, loaded by distance)

For an area far larger than the site square (e.g. 40 × 40 km) `village world` builds a **world package**: the same data cut into a quadtree of tiles with levels of detail, which the viewer loads and unloads by distance. It is built incrementally and in parallel, and can be stopped and continued at any time.

```sh
npm run world:build -- --area data/personal/area-40km.json            # the whole area -> data/world/ (continues where it stopped)
npm run world:build -- --area data/personal/area-40km.json --max-minutes 60   # stop starting jobs after an hour
npm run world:build -- --area data/personal/area-40km.json --radius 5000      # only the tiles within 5 km of the site centre
npm run world:build -- --area data/personal/area-40km.json --only 2600000,1200000,2610000,1210000 --levels 4,5
npm run world:build -- --area data/personal/area-40km.json --layers map       # only the map, route graph and place index (about 11 s for 40 × 40 km)
VT_VILLAGE_DIR=data/world VT_HOUSE_DIR=data/personal/house npm run viewer:dev
```

`--area` names a file in the format of `site.json` whose `aoi` square is the extent (without it the site's own square is built); the origin stays the site centre of `site.json`, so the house and the start view are where they are in the village package. Other options: `--out` (default `<data-dir>/world`), `--jobs <n>` (default: CPU cores − 2, fewer when free memory is short), `--max-minutes <m>`, `--radius <m>` or `--only <e0,n0,e1,n1>` (LV95) for a sub-area, `--levels 0,1,…` and `--layers terrain,buildings,roads,far,map,ground` (default: all; `--layers ground` adds the land cover to a package built without it and touches nothing else). The build never writes outside `--out`; the village package in `data/village/` is left alone and still works.

### Layout

```
data/world/
├── manifest.json                    # format "village-twin-world": grid, levels, every built tile with its heights and flags, totals, progress, sources
├── build-state.json                 # per job: the hash of its inputs, its result and how long it took (what makes the build incremental)
├── terrain/<level>/<x>_<y>.glb      # one terrain tile: 250 × 250 posts with a skirt, its aerial image embedded (JPEG), unlit
├── buildings/<x>_<y>.glb            # the buildings of a 1 km tile merged into one wall and one roof mesh, with a building index in extras
├── buildings-far/<x>_<y>.glb        # the buildings of a 4 km tile as coloured boxes (10 triangles each)
├── roads/<x>_<y>.glb                # the road and path surfaces of a 1 km tile (as in the village package)
├── roads/lines/<x>_<y>.json         # their centrelines, profiles and junctions (the village package's lines.json, per tile)
├── map/<size>/<x>_<y>.json          # map tiles for the viewer's full-screen map (8000, 2000 and 1000 m levels)
├── nav/graph.json                   # the road graph for routes
├── nav/places.json                  # the place index for the map's search (names: private, like the whole package)
├── ground/<level>/<x>_<y>.bin       # the land cover of one terrain tile for the viewer's game look (gzip; see below)
└── .cache/                          # intermediate files (fill field, road shards, parsed building sheets, far boxes); not served
```

- **Quadtree:** the grid's origin is snapped to whole kilometres; roots are 16 km squares, and each level halves the tile: 16, 8, 4, 2, 1 km and 500 m (6 levels). Tile ids are `<level>/<x>_<y>`, x to the east and y to the south from the grid's north-west corner; children are numbered NW, NE, SW, SE.
- **Levels:** every terrain tile has 250 posts per side and a 2048 px image (roots: 1024 px), so a level halves the post spacing and the pixel size: 64 m / 15.6 m per pixel at the roots, then 32 m / 3.9 m, 16 m / 2 m, 8 m / 0.98 m, 4 m / 0.49 m and 2 m / 0.24 m at the 500 m leaves, the same detail as the centre of the village package. Each level's `geometricError` (half a pixel or a quarter of the post spacing, whichever is larger) is in the manifest. The terrain of the levels with posts of 8 m or less is fitted under the roads (`roadsFitted`), and the viewer draws road surfaces only over those levels.
- **Which tiles exist:** a tile exists when it overlaps the area and it or its parent has terrain data, so the tree stops one level below the last data and every tile with data has all its children. Tiles (or parts of tiles) without data get heights from a coarse fill field (32 m, holes filled outwards from the data and smoothed) and an artificial ground image: plain grey-beige with a faint 10 m and a clearer 100 m grid, so it is never mistaken for real imagery; the data's edge is blended into it over a few pixels. The manifest flags such tiles (`partly empty`, `empty`).
- **Tile flags:** per terrain tile the manifest stores `[level, x, y, minY, maxY, flags]`: bits 0–3 which children are built, 16 when all planned children are built (the viewer refines only then), 32 partly without data, 64 entirely without data.
- **Buildings:** each 1 km tile holds its buildings merged into two meshes (walls, roofs, with the coloured look's vertex colours); `extras` lists every building with its id, EGID(s) and its triangle ranges in both meshes (so the viewer can hide the one the house replaces), and collision groups of 250 m with their bounds. A building belongs to the tile that contains the centre of its bounding box. **Far buildings:** each 4 km tile holds every building as one box: its smallest rectangle around the plan, from 3 m below its lowest point to the middle of its roof, with its wall and roof colour, 10 triangles; the box's 1 km tile is in `TEXCOORD_0.x`, so the viewer hides the boxes where the detailed tile is shown; since v0.17 also `_TONE` (normalised bytes, linear): the walls in the average tone of the building's facade, the top in the roof colour darkened as the roof pattern does on average, so the viewer's facade look does not jump from far to near.
- **Facades (v0.17, spec §12):** the wall mesh of a building tile carries two custom vertex attributes for the viewer's facade look, int16 in units of 2 cm (`facade-style.ts`, `facades.ts`). swissBUILDINGS3D gives walls as triangles, so per building they are grouped into facades: triangles facing within about 18° whose corners lie within 15 cm of one vertical plane (planes taken from the largest triangles first), split where they leave a gap of more than 10 cm along the wall. Per facade the top and bottom are sampled every 25 cm along it; the top is modelled as eaves at both ends rising to a ridge (a rectangle, a gable or a mono-pitch), flat at its lowest point where that model would rise above the real edge; the bottom as a straight ground line, or the sampled profile where the line is more than 30 cm off. `_FACADE` = (u along the facade, v above the building's lowest wall point, the ground line at u, the facade length; 0 for facades under 1.5 m and for triangles steeper than about 17° from vertical); `_FACADE_SHAPE` = (eave height, ridge position, ridge height, style). The style packs the wall material (3 bits: plaster, stone, wood, industrial, modern, shed), a storey height of 2.5–3.55 m chosen so whole storeys of about 2.9 m fill the eave height (4 bits) and an 8-bit seed from a hash of the building id, so a building always looks the same. The material comes from simple cues: plan area of the walls' enclosing rectangle, length-weighted median eave height, the flat share of the roof, the altitude and the sampled roof colour (sheds under 22 m² or 2.3 m; halls over 500 m² when low or flat-roofed; modern render for flat roofs and tall large blocks; stone and wood more often for small buildings higher up and stone under grey roofs; plaster otherwise). The attributes add 16 bytes per wall vertex. Village packages are unchanged.
- **Roads:** the road network is built once for the whole area (so every tile agrees on every road), with the profiles on 2 m heights, then cut into shards per 1 km tile (the lines within 40 m of it). Each road tile gets its mesh and its centreline file from its shard; the files say which line ends are real ends (`caps`) and carry the mitre offsets of ends cut by a tile edge, so the viewer joins neighbouring tiles without a seam. Terrain tiles fitted to the roads read the shards of the road tiles they overlap.
- **Ground (land cover):** for the viewer's game look (textures and trees instead of the aerial image), every terrain tile at every level gets a `ground/<level>/<x>_<y>.bin` (manifest: `ground`, tile flag 128). It is a 256 × 256 mask over the tile (row 0 north) with the share (0–255) of eight classes per pixel in two RGBA planes: forest, rock, scree, snow and ice / water, wetland, gravel, asphalt; grass is what is left, so ground that is none of the classes is grass. It is painted from swissTLM3D with 4 × 4 supersampling: the land cover (`tlm_bb_bodenbedeckung`: forest, open forest 50 %, shrub forest, copses, rock, boulders and scree, glaciers and firn, lakes and rivers, wetland), the use areas (`tlm_areale_verkehrsareal`, `tlm_areale_nutzungsareal`: car parks, rail yards and quarries as asphalt or gravel), the streams (`tlm_gewaesser_fliessgewaesser`, 1.6 m wide), the road lines (paved as asphalt, others as gravel, narrow unpaved paths in a forest as a mix of forest and gravel, so they show as a trail) and the buildings' plan rectangles from the far boxes' cache, widened by 3 m, as gravel (the yard round a house). The 500 m leaves also list the single trees (`tlm_bb_einzelbaum`) as points (u16 x, y in 1/65536 of the tile from its north-west corner). The format is in `world/ground-format.ts`. Tables missing from the GeoPackage are skipped. Ground files are made from the vector data only (and the far boxes' cache), so they do not depend on the terrain tiles and adding them rebuilds nothing else. For 40 × 40 km: 6,150 files, 67 MB (81 MB on disk), built in 1.6 min with 14 workers (about 12 CPU minutes) on the reference machine.
- **Build order:** the fill field and the road network first, then the coarse levels (0–3) by level and distance from the site centre, then the 1 km building and road tiles with their 1 km and 500 m terrain tiles outwards from the centre; the building sheets are parsed after the coarse levels. A partly built package is usable: the manifest is rewritten every 20 s with what is built so far, and a tile whose children are not all built is simply not refined.
- **Incremental and resumable:** every job (one tile, one sheet, the fill field, the road network) has a key made of its parameters and the fingerprints (sha256 from the swisstopo manifest) of the source files it reads; its hash also covers its dependencies' hashes. A job is skipped when its hash is unchanged and its output files exist; a changed source file rebuilds exactly the tiles that read it and what depends on them. `build-state.json` is saved every 20 s, so an interrupted build loses at most the jobs that were running.
- **Map layer (`--layers map`):** read from swissTLM3D only, added to an existing package without touching its other files; the manifest gets a `map` key (written by re-reading the manifest, replacing only that key and renaming a temporary file over it, so builds of other layers keep their keys). One `nav` job writes `nav/graph.json` and `nav/places.json` for the area plus 500 m, and one `map` job per 8 km block writes the block's map tiles (`tools/village/world/navmap.ts`, formats in `nav-format.ts`):
  - **Map tiles:** three levels, `map/8000/` (lines simplified to 6 m, areas over 3 ha, quantised to 2 m), `map/2000/` (1.5 m, 0.15 ha, 0.5 m) and `map/1000/` (0.3 m, everything including building footprints, 0.1 m). A tile is JSON with its corner, its quantum and per class the lines and polygons clipped to its square, as delta-encoded integers relative to the corner. Line classes: roads (motorway, expressway, ramp, major, main, road, minor, track, path, trail, tunnel), rail, railtunnel, cable (cable cars and lifts) and stream; area classes: forest, scrub, rock, water and building. Small classes only appear in the finer levels.
  - **Route graph:** every road and path line of `tlm_strassen_strasse` (tunnels included) as edges between nodes where lines meet (5 cm grid): `nodes` as x, z in decimetres; `edges` as from, to, class, flags, name index (−1 without), length in decimetres; `counts` and `geom` with the line simplified to 1 m (x, z, y in decimetres, each edge's first point absolute and the rest as differences). Flags: 1 cars (not a path class, `befahrbarkeit` not `Falsch`, not closed, not stairs), 2 one way in digitising direction (cars on `richtungsgetrennt` carriageways and `kreisel` roundabouts), 4 tunnel, 8 bridge, 16 walkers (all but motorways, expressways and ramps), 32 roundabout. Street names come from `strassenname`, their municipality from the street-name tables.
  - **Place index:** `[name, kind, x, z, rank, area?]` for settlements and localities (`tlm_namen_siedlungsname_zentrum`, rank from the population class), stations, stops, boat piers and lifts (`tlm_oev_haltestelle`), and one point per named street with its municipality; duplicates of the same name and kind within 50 m are merged.
  - For 40 × 40 km: 26 jobs in about 11 s; 24 + 301 + 1,148 map tiles (36 MB); 54,035 nodes and 65,876 edges (8.1 MB); about 8,300 places (0.4 MB).
- **Parallel with bounded memory:** jobs run in worker threads (one job per thread at a time, each thread keeps at most 32 source files open); the default number of threads leaves two cores free and allows about 1.5 GB of memory per thread. Progress, the jobs left per kind and an estimate of the time left are printed every 15 s.

## Tests

`npm test` runs the tests against tiny synthetic GeoTIFFs, CityGML and a GeoPackage (written with `node:sqlite`) generated at fictional coordinates around E 2'600'000 / N 1'200'000 (`test-helpers.ts`); no real tiles.

## Data credit

© swisstopo (open government data). The viewer shows this credit, with the dataset years from the manifest.
