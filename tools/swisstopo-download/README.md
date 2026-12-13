# swisstopo-download

Downloads swisstopo open geodata through the public [STAC API](https://data.geo.admin.ch/api/stac/v1) ([docs](https://docs.geo.admin.ch/download-data/stac-api/overview.html)) into `<data-dir>/swisstopo/`. Reading the API needs no registration or key. Download only: no conversion or processing.

```sh
# dry run (default): tile counts and total size per dataset
npm run swisstopo:download -- --profile canton --data-dir /path/to/data

# download
npm run swisstopo:download -- --profile canton --data-dir /path/to/data --yes
```

`--data-dir` (or `VT_DATA_DIR`) is the project's `data/` folder, the one that holds `personal/` and `swisstopo/`. Run with `--help` for all options.

## Profiles

| Profile | Area | Datasets |
|---|---|---|
| `canton` | Canton outline from the geo.admin.ch API (`--canton`, default `TI`) | swissALTI3D 2 m, SWISSIMAGE 2 m, swissBUILDINGS3D 3.0 Beta tiles as CityGML (2.0 DXF tiles as fallback), swissTLM3D (GeoPackage, national file), swissBOUNDARIES3D (GeoPackage, national file) |
| `site` | Square from `data/personal/site.json` (`aoi.center_lv95_e`, `aoi.center_lv95_n`, `aoi.size_m`); skipped with a message when not filled in | swissALTI3D 0.5 m, SWISSIMAGE 10 cm |

Raster tiles are kept when their 1 km cell shares area with the area of interest; other tiled items are tested by their bounding box. swissTLM3D and swissBOUNDARIES3D are only published for the whole country.

## Behaviour

- **Newest version only:** items are grouped by tile (item id without its year) and only the newest dataset date is kept. A tile may therefore come from a different year than its neighbours.
- **Resumable:** files are written as `*.part` and renamed only after the size and the SHA-256 checksum (from the STAC `file:checksum` multihash, else the `x-amz-meta-sha256` header) are verified. Complete files are skipped; partial files resume with an HTTP Range request.
- **Polite:** at most 4 parallel requests; retries use truncated exponential backoff with jitter, as the geo.admin.ch docs recommend. 4xx errors other than 429 are not retried.
- **Manifest:** `<data-dir>/swisstopo/manifest.json` lists every complete file: dataset, collection, item, dataset date, asset, size, SHA-256, path (relative to the manifest) and source URL. Entries from earlier runs and other profiles are kept.

Files are stored as `<data-dir>/swisstopo/<collection>/<asset file name>`.

## Data credit

© swisstopo (open government data).
