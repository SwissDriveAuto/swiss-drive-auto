# osm-import

Builds a world **outside Switzerland**. The map build (`tools/map`) reads swisstopo files; this tool makes files in the same formats for a square anywhere in the world from free global data, so the build and the viewer work on them unchanged.

```sh
npm run osm:import -- --osm data/osm/<country>-latest.osm.pbf --center <lat,lon> --size 16 --out data/osm-<name>
npm run map:world -- --data-dir data/osm-<name> --area data/osm-<name>/area.json
npm run play -- osm-<name>
```

The last line starts the game in the new map and opens the browser (the same as `MAP_DIR=data/osm-<name>/world npm run viewer:dev`).

`--osm` is an OpenStreetMap extract that holds the area, for example a country from [download.geofabrik.de](https://download.geofabrik.de). The other data is read over the network, only the part around the square (a few MB). Everything is written below `data/`, which is git-ignored: a world shows a place, so it stays private like every package.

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
- **Aerial look:** at 10 m per pixel it is blurred from near the ground. The game look (the default) does not use it. Sentinel-2 comes in tiles of about 110 km that overlap by 10 km. The tool takes the least cloudy summer scene whose data covers the whole square; for a square across tiles, the scenes of one day that cover the most of it, so their colours match, and for what they leave the clearest scenes of other days. The imagery is looked for before the extract is read, so a missing scene stops the tool at once. To choose the scenes yourself, repeat `--imagery <url of a TCI.tif>`, the first preferred where they overlap. A square kilometre no scene covers takes the mean colour of the area, and the part of one that no scene covers the mean colour of the rest of it.
