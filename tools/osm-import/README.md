# osm-import

Builds a world **outside Switzerland**. The map build (`tools/map`) reads swisstopo files; this tool makes files in the same formats for a square anywhere in the world from free global data, so the build and the viewer work on them unchanged.

```sh
npm run osm:import -- --osm data/osm/<country>-latest.osm.pbf --center <lat,lon> --size 16 --out data/osm-<name>
npm run map:world -- --data-dir data/osm-<name> --area data/osm-<name>/area.json
npm run play -- osm-<name>
```

The last line starts the game in the new map and opens the browser (the same as `MAP_DIR=data/osm-<name>/world npm run viewer:dev`).

`--osm` is an OpenStreetMap extract that holds the area, for example a country from [download.geofabrik.de](https://download.geofabrik.de). The other data is read over the network, only the part around the square (a few MB). Everything is written below `data/`, which is git-ignored: a world shows a place, so it stays private like every package.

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
| Coordinates | LV95, the Swiss grid: the `?at=` links and races match the real place | A grid of its own, centred on the square: positions do not match LV95, and every import starts at the same coordinates |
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

- **Coordinates:** a transverse Mercator centred on the square, whose centre is E 5 500 000, N 5 200 000. The viewer shows the right latitude and longitude from it (`crs.projection` in the manifest) and leaves out the Swiss outline and places. `?at=E,N` takes these coordinates.
- **Terrain:** GLO-30 is a surface model, with roofs and tree tops in it. Where buildings stand the ground is taken from the lower pixels around (`bareGround`). Under closed forest the tree tops stay. There is no finer relief than 30 m: no kerbs, embankments or ditches.
- **Building heights:** `height` or `building:levels` where mapped, else an estimate from the kind and size of the building. Roofs follow `roof:shape` and `roof:colour`, else small and low buildings get a pitched tile roof and the others a flat one. Chimneys on houses and lift houses on flat-roofed blocks are invented.
- **Roads:** width from the class and the number of lanes. OpenStreetMap has no heights, so bridges are raised over the roads and railways they cross and tunnels lowered, with ramps of at most 6 %. Footway underpasses and tunnels of service roads are left out, as are sidewalks mapped beside a road: instead every paved street gets a pavement on both sides where at least 7 % of the land around is built over.
- **What is read from the extract:** a way only when one of its nodes lies within 300 m of the square. A long way with no node in that margin is not read, and a lake larger than the whole square can be lost. A second pass over the extract would find them; that is planned for later.
- **Aerial look:** at 10 m per pixel it is blurred from near the ground. The game look (the default) does not use it. Sentinel-2 comes in tiles of about 110 km that overlap by 10 km. The tool takes the least cloudy summer scene whose data covers the whole square; for a square across tiles, the scenes of one day that cover the most of it, so their colours match, and for what they leave the clearest scenes of other days. The imagery is looked for before the extract is read, so a missing scene stops the tool at once. A black patch of deep shadow larger than about 50 m is taken as a part without data, and another scene or the mean colour fills it. To choose the scenes yourself, repeat `--imagery <url of a TCI.tif>`, the first preferred where they overlap. A square kilometre no scene covers takes the mean colour of the area, and the part of one that no scene covers the mean colour of the rest of it.
