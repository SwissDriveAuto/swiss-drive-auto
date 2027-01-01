# swisstopo-download

Downloads swisstopo open geodata through the public [STAC API](https://data.geo.admin.ch/api/stac/v1) ([docs](https://docs.geo.admin.ch/download-data/stac-api/overview.html)) into `<data-dir>/swisstopo/`. Reading the API needs no registration or key. Download only: no conversion or processing.

```sh
# dry run (default): tile counts and total size per dataset
npm run swisstopo:download -- --profile canton --data-dir /path/to/data

# download
npm run swisstopo:download -- --profile canton --data-dir /path/to/data --yes

# only some datasets of a profile, e.g. the building addresses
npm run swisstopo:download -- --profile canton --datasets addresses --data-dir /path/to/data --yes

# the 10 cm imagery and 0.5 m heights for a square of your choice (a file in the site.json format)
npm run swisstopo:download -- --profile site --area /path/to/area.json --data-dir /path/to/data
```

**Qualities:** `--imagery low|high|none` (SWISSIMAGE 2 m, SWISSIMAGE 10 cm, or no imagery) and `--heights 2m|0.5m` (swissALTI3D) replace the imagery and heights datasets of the profile; the defaults are the profile's own (canton: low and 2 m; site: high and 0.5 m). `--area <file>` takes the `aoi` square of a site-format file instead of the canton outline or the site. The viewer's default game look needs no imagery at all, but the world build takes the roof colours of the buildings from it, so the low imagery is the recommended minimum. `npm run setup` (root README) runs this with the canton defaults.

Measured dry run for a whole canton (Ticino) with the defaults (`--profile canton --canton TI --imagery low --heights 2m`): terrain-2m 3,019 files 3.52 GB, imagery-2m 3,019 files 536 MB, buildings 247 files 1.64 GB, roads (swissTLM3D, national) 4.80 GB, boundaries 37.4 MB, addresses 144 MB, national heights (DHM25) 269 MB; 6,289 files, 11.0 GB in all. The same canton's 10 cm imagery would be far larger (about 1 GB per 4 km² of 10 cm tiles in a built package's terms, hundreds of GB on disk), which is why it is downloaded per area.

`--data-dir` (or `DATA_DIR`) is the project's `data/` folder, the one that holds `personal/` and `swisstopo/`. Run with `--help` for all options.

## Profiles

| Profile | Area | Datasets |
|---|---|---|
| `canton` | Canton outline from the geo.admin.ch API (`--canton`, default `TI`) | swissALTI3D 2 m, SWISSIMAGE 2 m, swissBUILDINGS3D 3.0 Beta tiles as CityGML (2.0 as DXF for each sheet that has no CityGML, and for the sheets beside one), swissTLM3D (GeoPackage, national file), swissBOUNDARIES3D (GeoPackage, national file), the official directory of building addresses (`addresses`: CSV, national file), the national height model DHM25 (`heights-national`: 25 m grid, national file) |
| `site` | Square from `data/personal/site.json` (`aoi.center_lv95_e`, `aoi.center_lv95_n`, `aoi.size_m`); skipped with a message when not filled in | swissALTI3D 0.5 m, SWISSIMAGE 10 cm |

Raster tiles are kept when their 1 km cell shares area with the area of interest; other tiled items are tested by their bounding box. swissTLM3D, swissBOUNDARIES3D and the building addresses are only published for the whole country.

**Building addresses** (`addresses`, collection `ch.swisstopo.amtliches-gebaeudeadressverzeichnis`): the official directory of building addresses (Amtliches Verzeichnis der Gebäudeadressen) of the Federal Statistical Office, published by swisstopo as open government data under the [swisstopo terms of use](https://www.swisstopo.admin.ch/ogd-conditions) (free use, also commercial, with the source credited: "© swisstopo"). The item `amtliches-gebaeudeadressverzeichnis_ch` holds the whole of Switzerland as a zipped semicolon-separated CSV in LV95 (about 144 MB zipped, 470 MB unzipped); FileGDB and INTERLIS versions and a separate Liechtenstein item exist but are not downloaded. The file is republished every day under the same name, so it is stored in a folder of its dataset date (`<collection>/<yyyy-mm-dd>/<file>`): a later run adds the newer release next to the older one, and the build uses the newest in the manifest.

**National heights** (`heights-national`): the DHM25 matrix model of swisstopo, the coarse height model of Switzerland and Liechtenstein that the world build uses for its national base (terrain outside the canton). One zipped ESRI ASCII grid of 25 m cells in LV03 (15,401 × 9,121 cells, 269 MB zipped, 864 MB unzipped), at <https://cms.geo.admin.ch/ogd/topography/DHM25_MM_ASCII_GRID.zip>, linked from the [DHM25 product page](https://www.swisstopo.admin.ch/en/height-model-dhm25); free geodata of swisstopo under the [terms of use for free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) (free use, also commercial, with the source credited: "© swisstopo"). It is not in the STAC API, so it is a direct download: the size and date come from the server (HTTP `HEAD`), and because no checksum is published the archive is checked instead: every entry is inflated and compared with its CRC-32 and size from the zip directory before the file is renamed into place; the SHA-256 of the verified file is recorded in the manifest (and kept on later runs), so builds fingerprint it like the other files. Its newer successor swissALTIRegio (10 m, in STAC as `ch.swisstopo.swissaltiregio`) was considered and rejected for size: a 10 GB cloud-optimised GeoTIFF or 10 km XYZ tiles of about 5 MB each, and its own attribution of foreign sources.

## Behaviour

- **Newest version only:** items are grouped by tile (item id without its year) and only the newest dataset date is kept. A tile may therefore come from a different year than its neighbours.
- **Resumable:** files are written as `*.part` and renamed only after the size and the SHA-256 checksum (from the STAC `file:checksum` multihash, else the `x-amz-meta-sha256` header) are verified. Complete files are skipped; partial files resume with an HTTP Range request.
- **Polite:** at most 4 parallel requests; retries use truncated exponential backoff with jitter, as the geo.admin.ch docs recommend. 4xx errors other than 429 are not retried.
- **Manifest:** `<data-dir>/swisstopo/manifest.json` lists every complete file: dataset, collection, item, dataset date, asset, size, SHA-256, path (relative to the manifest) and source URL. Entries from earlier runs and other profiles are kept. Every tool that changes the manifest takes the lock `manifest.json.lock` for the moment of the change, so two tools at once do not drop the entries of each other; the previous manifest is `manifest.json.bak`. The lock of a process of this computer (since its last start, and in the same container) that ended is taken over. When a tool says that the manifest is in use and no such process runs any more (for example after a crash on another computer), delete the lock file.

Files are stored as `<data-dir>/swisstopo/<collection>/<asset file name>`.

## Freeing disk space

`--prune` removes the downloads a rebuild does not need, from a keep list. It is a dry run unless you add `--yes`.

```bash
# a summary per dataset: files and size kept and removed, and the files it does not know
npm run swisstopo:download -- --prune --data-dir data
# really remove them (and their manifest entries, so a later download fetches them again)
npm run swisstopo:download -- --prune --data-dir data --yes
```

The keep list is `<data-dir>/personal/swisstopo-keep.json` (or `--keep <file>`); it holds your areas, so it stays in the git-ignored data folder. Format `your-map-swisstopo-keep`, version 1, here with fictional blocks and cells:

```json
{ "format": "your-map-swisstopo-keep", "version": 1,
  "keep": [
    { "blocks": ["2592-1200"], "datasets": ["terrain-2m", "imagery-2m", "buildings"] },
    { "cells": ["2600,1200", "2601,1200"], "datasets": ["terrain-0.5m", "imagery-0.1m"] }
  ] }
```

- A block keeps its whole 16 km square, also when only some of its cells were built: its coarse terrain tiles span the whole block and read every raster there. A cell is a 1 km square, "E,N" in km. Blocks and cells must lie on Switzerland's grid, so swapped E and N are refused.
- Tile datasets (`terrain-2m`, `terrain-0.5m`, `imagery-2m`, `imagery-0.1m`, `buildings`) are kept only where a group lists them: a tile dataset in no group is removed completely. A tile is kept when it touches a kept cell plus the 100 m margin a build reads around it; a buildings map sheet when its extent touches one (a sheet whose extent cannot be read is kept).
- National files (`roads`, `addresses`, `heights-national`, `boundaries`) are always kept; `--drop roads,…` removes the named ones.
- Files in the folder that the manifest does not list (an extracted `.gpkg`, `*.bak`, `*.unreadable-*`) are listed and never removed.
- Do not prune while a download runs: the download could list a file again that the prune just removed. It refuses a missing, empty or wrong keep list, and while a `.part` file shows a download is running or was interrupted. The previous manifest is kept as `manifest.json.bak`. Files are deleted first and the manifest written after, without the entries of the files that are gone: a file that cannot be deleted (or whose folder is a link leading out of the download folder) stays on disk and in the manifest, and the command exits with 1.
- The swissTLM3D GeoPackage extracted next to the zip is only a cache: the build extracts it again from the zip when it is missing (10 GB of disk while building). Keep the zip, which the downloader tracks; the extracted file can be deleted by hand.

## Data credit

© swisstopo (open government data).
