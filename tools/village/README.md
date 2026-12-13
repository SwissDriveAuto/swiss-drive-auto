# village

Builds the village package: the site square (spec §5.1, phase P2) as terrain with draped aerial imagery and buildings, ready for the viewer. It reads the swisstopo files downloaded by [`swisstopo-download`](../swisstopo-download/README.md) and the site centre from `data/personal/site.json`; nothing is fetched from the network.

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

Per 1 km cell the coarsest resolution that is still fine enough is used; where a resolution covers only part of the square, the one that covers most of it wins.

## Output

```
data/village/
├── manifest.json        # origin (E0, N0), chunks, files, triangle counts, source dates, attribution
├── terrain/<c>_<r>.glb  # terrain chunk with its aerial image embedded (JPEG), unlit material
└── buildings/<c>_<r>.glb
```

- **Frame:** spec §4.1, `x = E − E0`, `y = H` (LN02), `z = −(N − N0)`, metres, vertices already in the world frame. The origin is the site centre rounded to whole metres.
- **Chunks:** the square is cut into equal chunks of at most 500 m, named `<column>_<row>` from the north-west corner.
- **Detail by distance of the chunk centre from the site centre:** up to 500 m: 2 m height posts and a 2048 px image (≈ 24 cm per pixel); up to 1 km: 4 m posts, 1024 px (≈ 49 cm); beyond: 8 m posts, 512 px (≈ 98 cm). Every terrain chunk has a 20 m skirt along its edge, so chunks of different detail meet without cracks.
- **Budget for the 3 × 3 km square:** about 1.1 million terrain triangles in 36 chunks, and about 185 MB of GPU texture memory when the JPEGs are decoded to RGBA8 with mipmaps (4 × 2048², 12 × 1024², 20 × 512²). The JPEGs on disk are about 11 MB.
- **Buildings:** one node `building/<id>` per building with `extras` `{ kind: "building", id, egid }` (`egids` as well when a volume has several), and two children `…/wall` and `…/roof` with meshes in two shared plain materials (`wall`, `roof`). Ground surfaces are left out. A building belongs to the chunk that contains the centre of its bounding box. Polygons with holes are triangulated with earcut.
- **Manifest:** `format: "village-twin-village"`, `version: 1`; see `types.ts` for every field.

## Tests

`npm test` runs the tests against tiny synthetic GeoTIFFs and CityGML generated at fictional coordinates around E 2'600'000 / N 1'200'000 (`test-helpers.ts`); no real tiles.

## Data credit

© swisstopo (open government data). The viewer shows this credit, with the dataset years from the manifest.
