# osm-import

Builds a world **outside Switzerland**. The map build (`tools/map`) reads swisstopo files; this tool makes files in the same formats for a square anywhere in the world from free global data, so the build and the viewer work on them unchanged.

```sh
npm run osm:import -- --osm data/osm/<country>-latest.osm.pbf --center <lat,lon> --size 16 --out data/osm-<name>
npm run map:world -- --data-dir data/osm-<name> --area data/osm-<name>/area.json
npm run play -- osm-<name>
```

The last line starts the game in the new map and opens the browser (the same as `MAP_DIR=data/osm-<name>/world npm run viewer:dev`).

`--osm` is an OpenStreetMap extract that holds the area, for example a country from [download.geofabrik.de](https://download.geofabrik.de). The other data is read over the network, only the part around the square (a few MB). Everything is written below `data/`, which is git-ignored: a world shows a place, so it stays private like every package.

## Cells of the Swiss grid (LV95)

With `--frame lv95` the tool writes 1 km cells of the Swiss grid instead of a square of its own, on the same 1 km cells and 16 km blocks as the swisstopo maps (`tools/lib/blocks.ts`). Two imports side by side then join, and a block built from them lies at its real LV95 place. It is meant for the ground near the Swiss border: the block grid ends about 20 km beyond it, and the tool refuses cells outside the grid.

```sh
npm run osm:import -- cut --osm data/osm/<country>-latest.osm.pbf --box 2600000,1200000,2603000,1202000 --out data/osm-<name>
npm run osm:import -- --frame lv95 --box 2600000,1200000,2603000,1202000 --out data/osm-<name>
npm run blocks -- build --data-dir data/osm-<name> --area data/osm-<name>/area.json --yes
MAP_DIR=data/osm-<name>/ch npm run viewer:dev
```

- **Which cells:** `--box minE,minN,maxE,maxN` (every cell that shares ground with it), `--cells 2600-1200,2601-1200` (south-west corners in km), `--blocks 2592-1200` (all 256 cells), or several of them together. Cells that lie far apart cost time and memory for the ground between them, which is read but not written.
- **The cut (needs osmium-tool):** `cut` writes one extract per 16 km block, with 2 km around it, to `swisstopo/org.openstreetmap.extract/` in the data folder. It records each with its SHA-256 in `swisstopo/manifest.json` and leaves the other entries as they are. The import reads the cuts of its blocks. The files are named after their contents: a new cut takes the place of the old one in the manifest, and the old file stays on the disk until you remove it. To import without a cut, name an extract with `--osm`.
- **Only what changed is built again:** the same data gives the same bytes and checksums, so a second import and build skip what did not change. The roads, land cover and addresses of one import are one file, though: a change in them rebuilds those layers in every block of the import. Import blocks into folders of their own to keep them apart.
- **Heights:** LN02 is taken as EGM2008 + 0.24 m, the mean over Switzerland of the difference between the two geoid models. The real difference runs from −0.7 m to +0.8 m, so there is a step at the seam with swisstopo terrain, on top of the errors of GLO-30 itself.
- **Positions:** the conversion uses swisstopo's approximate formulas (`tools/lib/lv95.ts`), good to 1 or 2 metres.
- **The manifest** says LV95 and LN02 (`crs`) and carries the credits of the open data. `area.json` lists the cells: `blocks --area` builds these and leaves the rest of each block coarse.
- **Other cells later:** an import replaces the source files listed in its folder. Name all the cells again, or use a new folder; else a later build of the same blocks finds no data for the cells of before.

## A square across a border

An extract holds one country or region. For a square that touches two of them, join their extracts into one file first. You need [osmium-tool](https://osmcode.org/osmium-tool/) (`dnf install osmium-tool`, `apt install osmium-tool` or `brew install osmium-tool`).

```sh
mkdir -p data/osm
curl -fL -o data/osm/<country-a>-latest.osm.pbf <url of the extract of country A>
curl -fL -o data/osm/<region-b>-latest.osm.pbf <url of the extract of region B>
curl -fL -o data/osm/<country-a>-latest.osm.pbf.md5 <url of the extract of country A>.md5
(cd data/osm && md5sum -c <country-a>-latest.osm.pbf.md5)   # the same for B; where a provider has no .md5:
osmium fileinfo -e data/osm/<region-b>-latest.osm.pbf       # a structural check: "unexpected EOF" means a cut file
osmium merge data/osm/<country-a>-latest.osm.pbf data/osm/<region-b>-latest.osm.pbf -o data/osm/<name>.osm.pbf
```

Then run the three commands at the top with `--osm data/osm/<name>.osm.pbf`. `osmium merge` keeps an object that both extracts hold once only when both have the same version of it: take both extracts from the same provider on the same day, else an object changed in between comes twice.

- **Where to download:** [download.geofabrik.de](https://download.geofabrik.de) has countries and their regions. When it is slow, [download.openstreetmap.fr](https://download.openstreetmap.fr/extracts/) is another provider: its regions and dates are not the same, so take both extracts from one of them. Take the smallest regions that hold the square. Check a download with the provider's `.md5` file where there is one; `osmium fileinfo -e` finds only a file cut inside a block.
- **A faster import:** osm-import reads the whole extract. To read less, first cut the merged file to the square with a margin of a few kilometres: `osmium extract --strategy smart -b <min lon>,<min lat>,<max lon>,<max lat> data/osm/<name>.osm.pbf -o data/osm/<name>-cut.osm.pbf`. The `smart` strategy keeps every way of a lake or a forest that reaches into the box, also the ways outside it, so the area stays closed.
- **Aerial look:** a square across a border often also lies across Sentinel-2 tiles. The tool joins the scenes by itself (see "Aerial look" below).
- **Heights at the border:** the terrain comes from GLO-30 on both sides, so it has no seam. Roads join where OpenStreetMap joins them.

## OpenStreetMap world or swisstopo world

Inside Switzerland, the swisstopo world (`npm run setup`, `npm run blocks`) is much more exact. Outside it, OpenStreetMap is the only source this project can use. A world is made from one source or the other: the two are not mixed yet.

| | swisstopo world | OpenStreetMap world (this tool) |
|---|---|---|
| Where | Switzerland | Anywhere on Earth, except a square across the 180° meridian |
| Size | A canton or the whole country, in 16 km blocks that load while you drive | One square of the size you choose (16 km fills one root tile), loaded as one world |
| Coordinates | LV95, the Swiss grid: the `?at=` links and races match the real place | A grid of its own, centred on the square: positions do not match LV95, and every import starts at the same coordinates. Near Switzerland also LV95 (`--frame lv95`) |
| Terrain | swissALTI3D, 0.5 to 2 m, bare ground | GLO-30, 30 m, a surface model: no kerbs, embankments or ditches; tree tops stay under closed forest |
| Aerial look | SWISSIMAGE, 10 cm to 2 m | Sentinel-2, 10 m |
| Buildings | swissBUILDINGS3D, measured walls and roofs | Footprints from OpenStreetMap; heights and roofs from tags, else estimated |
| Roads | swissTLM3D, 3D lines with real heights, bridges and tunnels | OpenStreetMap lines; heights from the terrain, bridges and tunnels estimated from the crossings. Junctions follow the mapped curves |
| Map, places, addresses | The map, the Swiss place names and the official addresses | The map, the place search and the addresses, from what OpenStreetMap has mapped; the Swiss outline and the Swiss place list are left out |
| Licence of a published package | swisstopo open data, with the credit | ODbL: share-alike |
| Network | Downloaded once, then offline | The extract once; GLO-30, Sentinel-2 and WorldCover read over the network for each import |

## Sources

| Data | Used as | Terms |
|---|---|---|
| OpenStreetMap | Roads, buildings, water, railways, land use, names, addresses | © OpenStreetMap contributors, ODbL: a package built from it that you publish is share-alike |
| Copernicus DEM GLO-30 | Terrain heights (30 m) | Free with the credit |
| Sentinel-2 L2A | Aerial look (10 m), the least cloudy summer scenes | Free with the credit |
| ESA WorldCover 2021 | Tree cover (10 m) | CC BY 4.0 |

The manifest of the files carries the credits (`open.attribution`); the build copies them to the package and the viewer shows them.

## What is mapped and what is estimated

- **Coordinates:** (without `--frame lv95`) a transverse Mercator centred on the square, whose centre is E 5 500 000, N 5 200 000. The viewer shows the right latitude and longitude from it (`crs.projection` in the manifest) and leaves out the Swiss outline and places. `?at=E,N` takes these coordinates.
- **Terrain:** GLO-30 is a surface model, with roofs and tree tops in it. Where buildings stand the ground is taken from the lower pixels around (`bareGround`). Under closed forest the tree tops stay. There is no finer relief than 30 m: no kerbs, embankments or ditches.
- **Building heights:** `height` or `building:levels` where mapped, else an estimate from the kind and size of the building. Roofs follow `roof:shape` and `roof:colour`, else small and low buildings get a pitched tile roof and the others a flat one. Chimneys on houses and lift houses on flat-roofed blocks are invented.
- **Roads:** width from the class and the number of lanes. OpenStreetMap has no heights, so bridges are raised over the roads and railways they cross and tunnels lowered, with ramps of at most 6 %. Near a bridge or a tunnel the lines get a height every 10 m, because the map build takes a road's own heights there. Footway underpasses and tunnels of service roads are left out, as are sidewalks mapped beside a road: instead every paved street gets a pavement on both sides where at least 7 % of the land around is built over.
- **What is read from the extract:** a way only when one of its nodes lies within 300 m of the square. A long way with no node in that margin is not read, and a lake larger than the whole square can be lost. A second pass over the extract would find them; that is planned for later.
- **Aerial look:** at 10 m per pixel it is blurred from near the ground. The game look (the default) does not use it. Sentinel-2 comes in tiles of about 110 km that overlap by 10 km. The tool takes the least cloudy summer scene whose data covers the whole square; for a square across tiles, the scenes of one day that cover the most of it, so their colours match, and for what they leave the clearest scenes of other days. The imagery is looked for before the extract is read, so a missing scene stops the tool at once. A black patch of deep shadow larger than about 50 m is taken as a part without data, and another scene or the mean colour fills it. To choose the scenes yourself, repeat `--imagery <url of a TCI.tif>`, the first preferred where they overlap. A square kilometre no scene covers takes the mean colour of the area, and the part of one that no scene covers the mean colour of the rest of it.
