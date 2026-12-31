# osm-import

Builds a world **outside Switzerland**. The map build (`tools/map`) reads swisstopo files; this tool makes files in the same formats for a square anywhere in the world from free global data, so the build and the viewer work on them unchanged.

```sh
npm run osm:import -- --osm data/osm/<country>-latest.osm.pbf --center <lat,lon> --size 16 --out data/osm-<name>
npm run map:world -- --data-dir data/osm-<name> --area data/osm-<name>/area.json
npm run play -- osm-<name>
```

The last line starts the game in the new map and opens the browser (the same as `MAP_DIR=data/osm-<name>/world npm run viewer:dev`).

`--osm` is an OpenStreetMap extract that holds the area, for example a country from [download.geofabrik.de](https://download.geofabrik.de). The other data is read over the network, only the part around the square (a few MB). Everything is written below `data/`, which is git-ignored: a world shows a place, so it stays private like every package.

The import places motorways for the build of the same version, which moves them to the middle of their carriageway (`tools/map/README.md`, "Motorways and expressways"). A build of the roads or the ground stops with a message when an area with motorways was imported by an earlier version: import it again. Where a motorway bends within a few metres of the end of a way, it can lie up to 2 m beside its place; the ways stay joined. An exit whose first way is only a few metres long and leaves at a right angle can turn back at its start.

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
- **Heights:** LN02 is taken as EGM2008 + 0.24 m, the mean over Switzerland of the difference between the two geoid models. The real difference runs from −0.7 m to +0.8 m, so there is a step where such a block meets swisstopo terrain, on top of the errors of GLO-30 itself. A [strip](#blocks-across-the-swiss-border-strip) measures the difference and has no step.
- **Positions:** the conversion uses swisstopo's approximate formulas (`tools/lib/lv95.ts`), good to 1 or 2 metres.
- **The manifest** says LV95 and LN02 (`crs`) and carries the credits of the open data. `area.json` lists the cells: `blocks --area` builds these and leaves the rest of each block coarse.
- **Other cells later:** an import replaces the source files listed in its folder. Name all the cells again, or use a new folder; else a later build of the same blocks finds no data for the cells of before.

## Blocks across the Swiss border (strip)

`strip` lets a Swiss map go on beyond the border. It makes the source files of whole 16 km blocks: the swisstopo files inside the country, open data outside it. The blocks take the place of the Swiss blocks of the same name, because the viewer shows one block per place.

```sh
npm run osm:import -- cut --osm data/osm/<neighbour>.osm.pbf --blocks 2592-1200 --out data/ch-border-<name>
npm run osm:import -- strip --blocks 2592-1200 --width 3 --out data/ch-border-<name>
npm run blocks -- build --data-dir data/ch-border-<name> --area data/ch-border-<name>/area.json --yes
MAP_DIR=data/ch-border-<name>/ch npm run viewer:dev
```

- **The extract:** only the ground outside Switzerland is read from it, so the extract of the neighbouring region is enough. Where two countries meet at the Swiss border, join theirs (see the next section).
- **With the survey and the street objects of the Swiss side:** the build takes `--survey` and `--osm` as for other blocks (tools/blocks/README.md).
  - `--survey`: the strip lists the downloaded files of the cadastral survey too. After the import, cut it from the joined roads: `npm run blocks -- survey-cut --data-dir data/ch-border-<name> --blocks 2592-1200 --yes`. Do it again after each import, as the roads file is a new one.
  - `--osm`: the import writes the additions of the blocks itself, from the extract that it reads (no `osm-cut`). With the extract of the neighbouring region alone, the Swiss side has almost no objects and lanes: join the extracts of both countries first (see the next section).
- **What you need:** swissBOUNDARIES3D, swissTLM3D and the terrain, imagery and buildings of the blocks in the normal data folder (`npm run blocks -- download`; another folder with `--swiss`). They are read where they are and never changed: the new `manifest.json` lists them by relative path, so do not move one of the two folders alone. When you change `--width` or the blocks, use a new folder.
- **Which cells:** `--blocks`, `--box` or `--cells` say where to look. Of these, the strip takes the 1 km cells up to `--width` km (default 3) beyond the border, and those the border runs through. An enclave counts as outside. `area.json` lists them together with the country's own cells in the same blocks.
- **Terrain and imagery** are chosen per cell: a cell with a swisstopo file keeps it, also where the border runs through it. A few of these files end a little beyond the border; the strip writes a copy with open data in the holes and lists that instead.
- **The seam of the terrain** (`seam.ts`) lies where swisstopo's height files end, which is not the border line itself. Only the open data changes, the Swiss heights stay as they are:
  1. **Offset:** the strip compares GLO-30 with swissALTI3D where both exist, and moves the open heights by the median difference within 3 km (6 km where there is too little to compare), for each square kilometre. Open ground and forest are measured apart, because GLO-30 shows the tree tops; built-up ground is left out. The import prints the range of both. It reads the Swiss height files up to 7 km round the open cells for this, also from the blocks beside the ones you name: with these on the disk, blocks imported one by one get the same offset.
  2. **Blend:** what still differs along the edge is added in full beside it and fades out over 300 m (`SEAM_BLEND`). So the first 300 m can rise or fall a little more than the real ground.
  3. **Lakes** of GLO-30 stay level: each moves as a whole, by the difference measured on the lake itself.
  4. The cells within 300 m of the edge are written at 2 m, as fine as the Swiss ground, the others at 10 m. Each file reaches one pixel into its neighbours, so the build finds no step between two of them.
- **The border on the map:** the full-screen map and the minimap show the national border as a red dash-dot line on a pale band. Roads and most buildings change from swisstopo to OpenStreetMap at this line. The ground does not: it changes in squares of 1 km, so swisstopo's ground can go on for a short distance beyond the line. The strip lists swissBOUNDARIES3D in its `manifest.json` for this. For a strip made before, run the import again.
- **Roads, streams and railways** of both sources are cut at the border line, so each side has its own. A Swiss line may leave the country for up to 50 m and come back, so a road along the border stays whole.
- **Areas and buildings** of OpenStreetMap are kept when most of their corners lie outside, water when any does. A building beyond the border that swissBUILDINGS3D has already is not added again. Buildings and roads beyond the border stand on the ground the map shows there: swisstopo's in the cells that have a height file of it, the open data joined to it in the others.
- **Buildings look like the Swiss ones** (`swissModel` in `buildings.ts`). Beyond the border the map often says only the outline, so a strip takes the rest from what the Swiss side shows: the map build chooses the wall material and the wall colour as for swissBUILDINGS3D, pitched roofs are grey and brown instead of tile red, and more roofs are flat. What OpenStreetMap says stays (heights, storeys, `roof:shape`, `roof:colour`, `building:colour`), and churches have the look of churches. Heights are estimated as everywhere. Imports without `strip` are not changed. For a strip made before, run the import and `blocks -- build` again.
- **The seam of the aerial imagery is accepted for now:** the cells without a swisstopo image have Sentinel-2 at 10 m beside the finer SWISSIMAGE. The game look (the default) draws the ground from the land cover and the buildings without the imagery, so the seam shows only with the aerial imagery on (key Y), in a block built with `--aerial`.
- **One GeoPackage** (`osm_<id>.gpkg.zip`) holds both sides. The manifest of the built map credits swisstopo and the open data, and the block falls under the ODbL when you publish it.
- **The roads are joined** at the border (`joins.ts`), so the car and the route planner go across. The Swiss line keeps its place and height, only the open one moves:
  1. **Double pieces:** a Swiss road can run up to 50 m beyond the border. An open road is left out for as long as it runs beside such a line (within 6 m, in the same direction). So is a loose piece up to 50 m long that the border cuts off at both ends.
  2. **Pairs:** a Swiss and an open road end are the same road when they go on in each other's direction (within 45°), lie at most 10 m apart across the road and 25 m along it, and, for separated carriageways, have the same direction of travel. Roads come before paths, then the nearest and most similar ends. An open end that is left over joins a Swiss road within 6 m: at its end, or at a new node in the middle of the line. It does not when a bridge or a tunnel is more than 3 m over or under the other road. Nor does a carriageway that runs against the traffic of the Swiss one. A one-way Swiss road that ends up to 30 m inside the country (the exit of a customs yard) pairs with a one-way open end as well, but a bridge only with a road on the ground within 3 m of its height, or with a bridge within 8 m (the open heights are estimates), and never with a tunnel. A one-way open lane that is still left over joins a Swiss carriageway beside it within 12 m, when both run the same way (within 30°) and at most 3 m apart in height.
  3. **Place:** the open end moves onto the Swiss one. The move fades out along the road over 8 times its length (at least 20 m).
  4. **Height:** the difference fades out along roads on the ground at a grade of 6 %. A bridge or a tunnel goes straight from the join to its other end, which keeps its height unless the deck would be steeper than 6 %.

  The import prints how many ends it joined. An open road without a Swiss one near it still ends at the border: for example a path that only one source has. No road ends in the air (`landEnds` in `grades.ts`, also away from the border): where nothing goes on and the end is more than 0.3 m over the ground, a ramp becomes a road on the ground, and a bridge is left out back to the road it leaves. The ramp goes down as steeply as its class allows, also where the ground under it drops faster; the map build fills the terrain up to it, so a short one ends on a mound. A ramp for cars where only ways for walkers go on (paths and pedestrian streets) becomes a road on the ground too, at its height. These stay in the air: bridges for walkers (they often end at a building), a bridge for cars that ends at a way for walkers, one that goes on from a Swiss bridge that would then end in the air itself (not one that starts at a Swiss road on the ground, also where that lies a little over the terrain), one over an edge that a neighbouring import shares, also the edge of each 16 km block of a strip (the import of the neighbour may not know that the bridge leads nowhere, and would keep its half), and the bridges of swissTLM3D that end like that. Streams and railways are not joined. After the joins, the bridges beyond the border and the roads near them get a grade their class allows (see "Grade of bridges" below), starting from the Swiss heights.
- **Next to other Swiss blocks:** to see the blocks with their neighbours, put them in one map folder, for example with links to the blocks of `data/ch`.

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

Inside Switzerland, the swisstopo world (`npm run setup`, `npm run blocks`) is much more exact. Outside it, OpenStreetMap is the only source this project can use. A world is made from one source or the other; only blocks across the border hold both, each on its own side ([strip](#blocks-across-the-swiss-border-strip)). A design for adding OpenStreetMap details to the Swiss maps is [at the end of this page](#design-openstreetmap-additions-to-the-swiss-maps).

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
| Copernicus DEM GLO-30 | Terrain heights (30 m) | [Free with the credit](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf) and a sentence on liability |
| Sentinel-2 L2A | Aerial look (10 m), the least cloudy summer scenes | [Free with the credit](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice) |
| ESA WorldCover 2021 | Tree cover (10 m) | [CC BY 4.0](https://esa-worldcover.org/en/data-access) |

The manifest of the files carries the credits (`open.attribution`); the build copies them to the package and the viewer shows them. The texts are the ones the sources ask for (`tools/lib/source-terms.ts`); how to publish such a block is in [tools/blocks/README.md](../blocks/README.md), "Data sources and credits".

## What is mapped and what is estimated

- **Coordinates:** (without `--frame lv95`) a transverse Mercator centred on the square, whose centre is E 5 500 000, N 5 200 000. The viewer shows the right latitude and longitude from it (`crs.projection` in the manifest) and leaves out the Swiss outline and places. `?at=E,N` takes these coordinates.
- **Terrain:** GLO-30 is a surface model, with roofs and tree tops in it. Where buildings stand the ground is taken from the lower pixels around (`bareGround`). Under closed forest the tree tops stay. There is no finer relief than 30 m: no kerbs, embankments or ditches.
- **Building heights:** `height` or `building:levels` where mapped, else an estimate from the kind and size of the building. A block of flats (`building=apartments`) without mapped storeys gets those of the block within 250 m that is most like it in its plan (`likelyStoreys`), and four where there is none: an estate repeats a few designs. Measured in a town with 1,134 mapped blocks, each guessed from the others: 4 % are wrong by three storeys and more (9 % without the blocks within 60 m), instead of 21 % with four for all. Roofs follow `roof:shape` and `roof:colour`, else small and low buildings get a pitched tile roof and the others a flat one. Chimneys on houses and lift houses on flat-roofed blocks are invented.
- **Churches:** `building=church`, `cathedral` and `chapel`, and buildings with `amenity=place_of_worship` and `religion=christian`, get the look of the Swiss churches ([tools/map/README.md](../map/README.md#layout), "Churches"): the import names their outlines as swissTLM3D does. Buildings of other religions keep their look. A mapped `building:colour` stays; without one the map build chooses plaster or stone. Bell towers (`building=bell_tower` or `campanile`, or an area with `man_made=tower` and `tower:type=bell_tower`) have louvres and clocks. Without a mapped height they are five times as high as wide (12 to 40 m), and without `roof:shape` they have a pointed roof. The tower of a church that is drawn as one outline is not in the data, so such a church has none.
- **Representative buildings** (`isGrand`): palaces and manors, and in closed streets also town halls, theatres, courthouses, listed or historic buildings from 300 m² on, buildings with a palace in their name, and those with an architect and a year before 1940. They get storeys of 4.3 m, tall windows with hoods or round tops, pilasters, a stone base, a deep cornice and a hipped roof. A castle counts only with `castle_type` `palace`, `manor` or `stately`. One from 1940 on or with more than six storeys never counts.
- **Clock towers:** `tower:type=clock`, `building=clock_tower`, and an old tower without a type (`historic=tower`) look like bell towers. Towers of fortresses and water works have a type and do not.
- **Mansard roofs:** `roof:shape=mansard` has its steep lower part, also round a courtyard. Other mapped shapes of pitched roofs are drawn as gabled, hipped or pyramidal.
- **Houses with wings and courtyards** (`even-roof.ts`): the roof rises evenly from every wall, and the slopes meet in hips, valleys and ridges (the straight skeleton of the outline). It is cut off flat 5.5 m above the eaves, or runs up to its ridge where only a narrow strip would be left. Steps in the walls of up to 0.6 m do not show in it: its edge runs straight over them. Where an outline is too narrow for slopes, the roof is flat.
- **Trams:** the rails of a tram (`railway=tram`) lie flush with the street, with paving under and beside them, because the map mostly does not say how they lie. With `surface=grass` there is grass between them. One with `embedded=no`, or with a loose `surface` such as `ballast` or `gravel`, has a bed of stones like a railway, and so has one on a bridge.
- **Roads:** width from the class and the number of lanes. OpenStreetMap has no heights, so bridges are raised over the roads and railways they cross and tunnels lowered (a tunnel of several lines goes evenly from mouth to mouth, not up and down with the hill; where the ground comes down between them it stays under it), with ramps of 6 % on top of the ground's own slope. Near a bridge or a tunnel the lines get a height every 10 m, because the map build takes a road's own heights there. A bridge and the roads near it are then made no steeper than their class allows (see the next point). Footway underpasses and tunnels of service roads are left out, as are sidewalks mapped beside a road: instead every paved street gets a pavement on both sides where at least 7 % of the land around is built over (the rule is shared with the map build: [tools/map/README.md](../map/README.md#pavements)).
- **Grade of bridges** (`grades.ts`): the height of a bridge's end comes from the terrain, and GLO-30 shows the bank or the hillside beside a road rather than the road (also the bridges themselves). So a deck of a few metres could climb by a half of its length. Now a bridge or a tunnel, the ramps and the roads up to 100 m from it get at most 6 % on motorways and their ramps, 10 % on main roads, 15 % on other roads, 25 % on paths and 70 % on stairs. Each point gets the middle between the highest and the lowest road that keep this grade and touch the old heights, so a road that is not too steep does not change.
  - Joins with the Swiss roads and tunnels keep their heights, and nothing moves by more than 8 m, so no bridge ends deep in a hillside. Where that leaves too little room, the road stays steeper, evenly.
  - The mouths of a tunnel lie about 8 m under the terrain, as GLO-30 does not show the step in the ground at a mouth. A mouth moves only where the tunnel or the road in front of it would be too steep: down, or up as far as the hill over the tunnel leaves room, at most to the ground.
  - A bridge keeps 5.5 m over a road, 3.5 m over a path and 6.5 m over a railway (from surface to surface; over a railway bridge a storey more). Where it cannot go up that far, the road or ramp under it goes down, and the map build digs its cutting. A road that goes down does not take a bridge below the height that it needs itself.
  - Roads of one layer whose lanes touch near a bridge (a fork, a bridge beside a ramp, or lanes that cross on a wide bridge without a shared node) are one surface: they keep nearly the same height there. On the ground, where the map build brings each road back to the terrain at its own distance from the bridge, a step of up to about 0.3 m can stay.
  - The map build keeps the heights of an imported road for these 100 m (of a Swiss road for 30 m), then fades to the terrain. So the grade of the import is the grade in the game.
  - Further from a bridge a road follows the terrain, with every slope the terrain has there.
  - Blocks with `--frame lv95` that are imported on their own meet at one height (`edges.ts`): the roads near each kilometre of a block edge are graded first from what both imports have, and their heights on the edge then stay. The blocks of a strip do not need this when you import them in one run. Two strips imported on their own can still differ at their edge, because each measures its own difference between the open and the Swiss terrain: name all neighbouring blocks in one `strip` command.
- **Walls** go down to the lowest ground within 15 m, looked for every 5 m along the wall, and to the cutting of a road that was lowered beside them (see the point before). The map build digs the ground beside a road down to the road, and on a slope a wall that ends at the open terrain would hang over that cutting. The ground floor does not change, so on the low side a plinth shows.
- **Lanes on a motorway** (`onCarriageways` in `grades.ts`, only in a strip across the border): the lanes of a customs yard are often drawn over the motorway they come from. A narrow one-way road on a bridge that lies on a wider carriageway of the same direction and layer takes the height of that carriageway; behind it, the difference to its own height fades out over 40 m.
- **Buildings over a road** (`passages.ts`): OpenStreetMap draws a building by the outline of its roof, so a customs roof looks like a house across the road. The import looks for the centre lines of roads (not of ways for walkers, tunnels or high bridges) that run through a building, and keeps 4.2 m free over the road as the map build makes it: a motorway where its lanes are drawn (beside its line), smoothed and with its cross-fall.
  - A roof on posts: `building=roof`, `canopy` and `carport`, buildings with `barrier=border_control` or `toll_booth` over a road, and a building of 60 m² or more that two or more carriageways of main roads run through, when these take a fifth of its plan (one carriageway through two wings is one). This last guess is only for a building whose tags leave open what it is (`building=yes`, `public`, `government` and the like, not `office` or `house`), with less than two storeys, and not over a `building_passage`; any other gets an opening. The posts stand at the corners, along the edge and inside, never on a lane. A roof that is mostly lanes can have few posts or none.
  - In a strip the Swiss roads near the border count too: they take the place of the open roads there, with the tags of these for a passage.
  - An opening as wide as the road, in a building that stays a house: where the road is mapped as a passage (`tunnel=building_passage` or `covered`), where the building is mapped as raised (`layer`, `min_height`, `building:min_level`), and where a street open to all runs through a building without any of these tags, with its middle inside for 2 m or more. Where a street only cuts a corner of an outline, the building ends beside the lane instead (also when another road has an opening in it), as long as it keeps three quarters of its plan; the import prints how many it could not cut. (The outline on the map tiles stays whole.) The lane stays free as long as the road goes on along the wall. A courtyard that the road crosses stays open to the sky. A house that is too low gets higher.
  - Solid as before: a building beside a road, also when the edge of the lane touches it, and one that a service road or a track runs into without such a tag (a garage, a farm yard).
  - Only buildings from OpenStreetMap change. Those of swissBUILDINGS3D have their own walls and roofs, and a road that runs into one still ends at its wall.
- **What is read from the extract:** every way with a node within 300 m of the square, and every way that crosses the square or its margin with no node in it (a straight railway or canal). Only a road tunnel without a node there is left out: its height comes from the ground at its mouths, which is not read so far out. Also every area with such a way, and every area that holds the whole square, such as a lake or a forest. Of the boundaries that have no node there only those of municipalities are read, for the town in the addresses. All of these are read whole. The extract must be ordered by id, as those of Geofabrik are; the log warns when it is not. A cut of a block (`osm-import cut`) has only what has a node within 2 km of the block: a way or an area without one there is missing in the cut, so it is missing in the import too.
- **Aerial look:** at 10 m per pixel it is blurred from near the ground. The game look (the default) does not use it. Sentinel-2 comes in tiles of about 110 km that overlap by 10 km. The tool takes the least cloudy summer scene whose data covers the whole square; for a square across tiles, the scenes of one day that cover the most of it, so their colours match, and for what they leave the clearest scenes of other days. The imagery is looked for before the extract is read, so a missing scene stops the tool at once. A black patch of deep shadow larger than about 50 m is taken as a part without data, and another scene or the mean colour fills it. To choose the scenes yourself, repeat `--imagery <url of a TCI.tif>`, the first preferred where they overlap. A square kilometre no scene covers takes the mean colour of the area, and the part of one that no scene covers the mean colour of the rest of it.

## Looks of single buildings

OpenStreetMap often knows only the outline of a building. A file of looks adds what a person found out: the colour, the storeys, the height or the roof of single buildings. It works for any place.

```sh
npm run osm:import -- --osm <file.osm.pbf> --center <lat,lon> --size 16 --looks data/looks-<name>.json --out data/osm-<name>
```

```json
{
  "format": "yourmap-looks",
  "version": 1,
  "buildings": [
    {
      "osm": "way/123456",
      "name": "Town hall",
      "source": "own photo, 2026-12-01",
      "tags": { "building:colour": "#e6cf98", "building:levels": "3", "height": "17", "roof:shape": "mansard", "roof:colour": "#4d443f" }
    }
  ]
}
```

- **`osm`:** `way/<id>` or `relation/<id>`, as in the address of the building on openstreetmap.org. The import names the IDs that produced no exported building, including those left out of a border strip.
- **`source`** is needed: where the facts come from. Use your own photos or openly licensed ones, not Google Street View ([AGENTS.md](../../AGENTS.md), section 3).
- **`tags`:** `building:colour` and `roof:colour` (`#rrggbb`), `building:levels`, `height` (of the walls, always in metres), `roof:shape`, `historic`, `tower:type`. They win over the mapped tags. The wall colour applies with any facade material. Any other tag stops the import, so a typing mistake shows.
- `name` and `note` are for people. The tool does not read them.
- A fact that you know from your own look at the building helps everybody in OpenStreetMap itself. Then the file does not need it.

## Design: OpenStreetMap additions to the Swiss maps

Design for [issue #32](https://github.com/SwissDriveAuto/swiss-drive-auto/issues/32), December 2026. **Built so far:** `osm-cut`, the matching of the roads and the layer `objects` with crossings, street lamps, traffic lights, benches, fountains and bus stops (#43), street-side parking and squares (#112), speed tables, humps, bumps and cushions (the first step of #158), and the viewer that draws them (#57, #157, #158). The formats are in [tools/map/README.md](../map/README.md#openstreetmap-additions), the commands in [tools/blocks/README.md](../blocks/README.md#street-objects-from-openstreetmap). The rest is a plan. It says which OpenStreetMap (OSM) data goes into the Swiss blocks, how it is matched with swisstopo, and under which terms. It follows the order of sources of the [cadastral survey design](../../docs/cadastral-survey.md): swissTLM3D, then the survey, then OSM, then a rule. The numbers come from the OSM extract of 2026-12-20 and swissTLM3D 2026 (see "What was measured").

### Decided by the owner

On 2026-12-22, in the pull request of this design:

| # | Question | Decision |
|---|---|---|
| 1 | Is the addition on by default? | No. It is an option (`--osm`), off by default: a build without it is the map of today. The owner looks at a test block first and then decides if it goes on. The same counts for published blocks, and these also wait for the credit and the terms (#58). |
| 2 | May a published layer that holds OSM data be under the ODbL as a whole? With this design these are the new `objects` layer, `roads`, `roadLines`, `ground`, the building layers when they use wall colours, and the barrier layer. `terrain` and `tunnels` follow when a road width comes from OSM, because both are fitted to the roads. | Yes. It is the licence of our community map data already. The other layers keep the terms of swisstopo. |
| 3 | Narrowings and chicanes are mapped as points, without their shape. May the game invent the shape? | Yes, but as a second step, marked as a guessed shape. Tables and humps come first, because a point is enough for them. |
| 4 | May the agent create the new tasks and change the issues listed in "Tasks"? | Yes. Done on the same day. |

### Short answer

- OSM adds three things: **objects** beside and on the road, **attributes** of the roads, and **areas** where the survey has no data.
- Roads, buildings, terrain, trees and churches stay from swisstopo. swissTLM3D has 11.5 million single trees, OSM 1.07 million, and more than half of these are the same trees.
- Each object kind comes from **one source only**. So no distance rule is needed, nothing stands twice, and the share-alike terms stay in few layers.
- The roads of the two sources fit well: 97% to 99% of the length of the roads of 4 m and wider has an OSM road within 5 m.
- An object never changes the road layer. A hump or a chicane stands on top of the normal road, so an arcade race leaves it out and has the flat, free road back.
- First step: crossings and street lamps in one block. The game has the models for both already.

### Decisions per kind

**This table is only for the Swiss maps.** "Never" means: not from OSM in Switzerland, because swisstopo has it better, or because of privacy. The worlds of this tool, for other countries, keep taking everything they take today from OSM, for example buildings with churches, and trees.

"Later" means: not in the first version, with the task that can take it. The counts are for the whole of Switzerland.

| Kind | Count | Take it? | Reason | Task |
|---|---:|---|---|---|
| Marked crossings (`highway=crossing`) | 69,300 of 101,600 | **Now** | Replace the guessed ones. The unmarked ones (`unmarked`, `informal`, `no`, `crossing:markings=no`) are kept as "no paint here" and are not drawn. | #43, #57 |
| Street lamps | 84,000 | **Now** | Few, but at real places. The game guesses the other streets. | #43, #57 |
| Traffic lights | 10,100 | **Now** | swisstopo has none. 69% say for which direction they are. | #43, #57 |
| Benches | 114,700 | **Now** (data), drawn later | 51% stand more than 10 m from a paved road: more for a walk than for a drive. Only 2% have a direction. | #43, #157 |
| Fountains and drinking water | 24,900 | **Now** (data), drawn later | swissTLM3D has only 272 (`Brunnen`), and the build does not read them. | #43, #157 |
| Bus stops | 40,200 | **Now** (data), drawn later | A sign, and a shelter or a bench where tagged (44% and 37% have the tag). The stops of swissTLM3D stay for the search only: one point per stop, not per side of the road. | #43, #157 |
| Give way and stop points | 38,600 / 10,800 | **Now** | About 9 in 10 have a direction. | #113 |
| Other road signs (`traffic_sign`), speed limits | 14,800 | **Now** | As #113 says. | #113 |
| Tables, humps, bumps, cushions | 6,700 | **Now** | They lift the car. A point on the road is enough to draw them. | #158 |
| Chicanes and narrowings (`chicane`, `choker`) | 3,200 | Later | More than 9 in 10 are points: the side and the shape are missing. | #158, second step |
| Traffic islands | 2,100 points, 1,900 areas | Later | The survey has them as areas. OSM only where the survey has no data. | #158, second step |
| Street-side parking (`street_side`, `lane`) | 30,700 | **Now** | Real places for parked cars. 1% to 5% lie in a car park of swissTLM3D. | #112 |
| Squares and pedestrian areas | 4,400 | **Now**, only where the survey has no data | The survey has them as paved areas. | #112 |
| Pavements | - | **Now**, only where the survey has no data | Order of the sources. "No" counts as an answer. | #42 |
| Guardrails, concrete and noise barriers | 157 / 18 / 211 km | **Now** | No other source has them. Too few for the motorways: see "What was measured". | #147 |
| Fences | 43,600 | **Now**, only along a road | Garden fences stay out (#140). | #147 |
| Walls | 51,600 | Later | The survey comes first, then the walls of swissTLM3D. A third source for one kind brings share-alike to all walls. | - |
| Hedges | 100,700 | Later | Most are the edges of private gardens. Wait for the privacy rules (#140). | - |
| Bollards | 12,400 | Later | 45% stand on the drawn road, where they would block cars. | - |
| Wall colour of buildings | 9,600 | **Now** | The game invents this colour today. The build has the place for a known one (`wallColour` in `tools/map/citygml.ts`). | #159 |
| Roof colour | 22,600 | **Never** | The build measures it in the aerial image. | - |
| Churches and bell towers | 6,600 / 1,100 | **Never from OSM** in Switzerland | swissTLM3D marks more: 11,746 churches, 4,512 chapels and 4,457 church towers (`tlm_bauten_gebaeude_footprint`). Abroad they come from OSM. | #160 |
| Single trees, tree rows | 1,072,000 / 8,700 | **Never** | 62% have a tree of swissTLM3D within 5 m (11% by chance). The rest is not worth double trees. | - |
| Wayside crosses and shrines | 4,500 | **Never** for now | swissTLM3D has 5,080 (`Bildstock`). | #54 |
| 3D models (`3dmr`) | 2 | **Never** | Only two in the country. | #85, #131 |
| Private pools, garden objects | 53,100 pools | **Never** | Private gardens. | #140 |
| Pitches, playgrounds, power lines, bins, artwork | - | Later | For the tool "Place objects", when its models exist. | #24, #49, #55 |

**Road attributes.** The share is the length of the swissTLM3D roads whose OSM road has the tag.

| Tag | 8-10 m roads | 6 m | 4 m | 3 m | Decision |
|---|---:|---:|---:|---:|---|
| `lanes` | 78% | 58% | 11% | 4% | Take it (motorways: 100%). It gives the lane lines, and the width where no better source has one. |
| `oneway` | 29% | 19% | 13% | 6% | Take it: a one-way road has no centre line. The routes stay as they are. |
| `width` | 1% | 3% | 4% | 3% | Take it, but only after the width of the survey. It is rare. |
| `turn:lanes` | 11% | 2% | 0% | 0% | Later, for arrows on the road. |
| `maxspeed` | 88% | 79% | 53% | 20% | Take it, for the signs (#113). It does not limit the car. |
| `lit` | 60% | 42% | 30% | 12% | Take only `no` (2% to 4%): no guessed lamps there (#57). |
| `sidewalk*` | 59% | 45% | 31% | 13% | Take it only where the survey has no data. |
| `surface` | 92% | 86% | 66% | 41% | Later, only for paving stones. Hard or soft ground stays from swisstopo. |

### Driving, arcade and realistic races

One list says what stands in the way (`viewer/src/obstacles.ts`, #63). Each new kind joins it with one line.

| Kind | Obstacle | Arcade race | Realistic race |
|---|---|---|---|
| Crossings, squares, pavements | No, paint only | Drawn | Drawn |
| Street lamps | Post, solid | Not there by day. At night drawn and lit, not solid (#121). | Solid |
| Traffic lights, signs, bus stops, benches, fountains | Solid | Not there | Solid |
| Parked cars in mapped parking | Solid | Not there | Solid |
| Tables, humps, bumps, cushions | Lift the car | Not there, flat road | Lift the car |
| Chicanes, narrowings, islands | Solid kerb on the drawn road | Not there, full width | Narrow the road |
| Guardrails, fences and noise barriers along the edge | Solid | Drawn and solid (decided for #63), the car slides along | Drawn and solid, the car slides along |
| The same on an island or in a roundabout | Part of the island | Not there | Solid, the car slides along |

- **The road layer never knows about traffic calming.** Its width, its heights and its mesh stay the same. The viewer adds a hump to the height under the wheels, and puts the kerbs of a chicane on the road. Without them the normal road is there at once: this is how an arcade race gets the free road back.
- **A table with a crossing** (more than half of the tables): the arcade race keeps the crossing as flat paint.
- **Lanes and widths change the road itself**, in every race. So #42 needs the road build in the race results (#145).
- In a free drive, traffic calming follows the setting "Roundabouts and road humps" of #150.
- **Every racer meets the same objects.** What collides is loaded at the same distance at every graphics quality. A vehicle also waits until the objects and barriers near it are loaded, as it waits for the road lines today (`drivableAt` in `viewer/src/world-package.ts`). A file that failed to load is handled like a failed road file.
- **A new build can change a race without a new road.** So the id of #145 covers, for each race mode, all that can collide: roads and barriers in every race, and also `objects` and `ground` in a realistic race (`ground` decides where guessed cars and lamps stand). A kind collides in races only when #145 covers it.

### Matching

**Objects: one source per kind.** The table above gives each kind to one source. So this design has no "leave it out when swisstopo has one within 5 m". If a later kind needs two sources, its task sets the distance.

**Position.** An OSM point fits the OSM road, not the drawn one. The `objects` job puts it right, because only the build knows the final width of each road:

| Kind | Rule |
|---|---|
| On the road: crossings, tables, humps, chicanes | The point is a node of an OSM road. Take the swissTLM3D line that this road was matched to (below), and move the point to its middle, at most 8 m. Take the direction of the line. When the OSM road has no match, take the nearest drawn paved road only if it runs in the same direction (within 20°) and no other such road lies within 8 m. Else leave the object out. (The direction came with the first build: most crossings without a match are on driveways that swissTLM3D does not have, and would land on the main street.) |
| For one direction: traffic lights, give way, stop | Take the road in the same way, then place the post at the right edge, seen in the direction of travel. |
| Beside the road: lamps, bus stops, benches, fountains | Keep the place. When it lies on a drawn road (8% of the lamps, 35% of the bus stops), move it 0.5 m beyond the nearest edge. |

- **Direction:** `forward` and `backward` are relative to the OSM road, which can run against the swissTLM3D line. The cut turns them into a compass direction. `both` gives two posts. Without a direction, take the one towards the nearest junction. A point in the middle of a junction gives one post at each arm.
- **Last check:** a solid object beside the road stands on no drawn road and in no building, also after it was moved. Else it is left out. Only traffic calming stands on the road.
- **Block edges:** the job reads objects from 50 m around the block, places them, and then keeps those whose final place is in the block. West and south edges belong to a tile, east and north edges do not. So an object near an edge comes exactly once.

An object in a tunnel is left out. The build log counts what was moved and left out, per kind.

**Road attributes: the line decides.** A value belongs to a swissTLM3D line by its `uuid`, as the measured width of the survey does.

1. Take a station every 10 m on the drawn line. For a motorway this is the middle of the drawn carriageway (`axisOffset`), not the line itself.
2. Look for the nearest OSM road within 5 m that is parallel to within 20°, in either direction. Both are a bridge, both a tunnel, or both neither.
3. Compatible classes only: motorways and expressways with `motorway` and `trunk`, ramps with `*_link`, other roads with other roads. A carriageway of a divided road takes only a road with the same direction of travel (mind `oneway=-1`). When the OSM road runs against the line, swap its left and right, and its forward and backward.
4. **One value per line** for what shapes the road: `lanes`, `width`, `oneway`. A line takes a value when 60% of its stations have it. Else it has no value, and the next source decides.
5. **Values per stretch** for what changes along a road: `sidewalk*`, `lit`, `maxspeed`. They are stored from station to station, so "no sidewalk" counts exactly where it is mapped.
6. Match each line once, over its whole length, and write the result into every block that it touches. So a road has the same width on both sides of a block edge. (The first build reads the roads from the extract of the block, which ends 2 km beyond it and holds whole ways. Checked on three blocks in a row: all of the 14,000 lines that two of them share have the same values in both.)

The numbers 10 m, 5 m, 20° and 60% were start values. #42 tried them on a town and a country block and kept them. What it changed: the place of a carriageway follows `road-shift.ts` and the middle of its own lanes, the classes of motorways and ramps overlap where nothing better is near, and places with two possible roads count as unclear. The motorway went from 83% to 92% matched in the town and from 96% to 100% in the country. **Built so far:** `lanes`, `width` and `oneway` ([tools/map/README.md](../map/README.md#lanes)). The values per stretch are the next step.

**Areas: the place decides.** Pavements, squares and pedestrian areas count only in the 10 m cells that the survey does not cover (the coverage grid of its cut). Without a cut of the survey, no cell is covered. Street-side parking is different: it says where cars stand, not what the ground is. It counts everywhere, and paints the ground only in cells that are not covered. The viewer fills the mapped places first and guesses no car within them, so no two cars stand in one place.

**Buildings.** A colour goes to a swissBUILDINGS3D building when the shared area is at least half of the OSM outline **and** at least half of the building's plan. So a coloured annex does not paint the whole house. When several outlines pass, the largest shared area wins. Without a match the invented colour stays. Accept a colour name of CSS or a hex value, and mix it with the plaster tones so that no wall is pure white or black.

### Where the data enters the build

OSM is an input next to swissTLM3D, as the survey is. It adds **no rows to the swissTLM3D tables**: these rows would look like swisstopo data, lose their OSM id, and change the road network.

1. **Extract per block:** exists (`cut`, see above). Cut from an extract of the whole country into the data folder of the Swiss maps.
2. **Additions per block (new):** `npm run blocks -- osm-cut` reads the extract of the block, the roads of the whole extract and swissTLM3D, and writes `data/swisstopo/org.openstreetmap.additions/<block>-<first 12 characters of its SHA-256>.gpkg`. The extract changes with every edit in the area. This file changes only when something changes that we use, so a block is not built again for nothing.
3. **Build:** the option `--osm` reads the additions. It is off by default. A block without them gives the same files as before, byte for byte.

| Table | Contents | Read by |
|---|---|---|
| `object` | OSM id, kind, place as mapped, compass direction, the `uuid` of the matched line, the few values the viewer needs | New job `objects`, after the `roads` job |
| `road_attr` (built) | `uuid` of the swissTLM3D line, `lanes`, `width`, `oneway`, the id of the OSM road | `roads`, `ground` |
| `road_span` | `uuid`, from and to in metres along the line, `sidewalk` left and right, `lit`, `maxspeed` | `ground` (pavements), `objects` (signs, no lamps) |
| `area` | OSM id, kind and outline of all pavements, squares and parking. The `ground` job leaves out the cells that the survey covers. | `ground`, `objects` (parking) |
| `barrier` (built) | OSM id, kind, height, line | `walls` |
| `building_look` | OSM id, outline, wall colour | `buildings` |
| `meta` | Fingerprint of the swissTLM3D file, version of the tool | The build stops when the fingerprint is not the one of its own swissTLM3D file |

As for the survey: fixed order of the rows, no dates in the file, one checksum per table in `swisstopo/manifest.json`, and a job names only the tables it reads. The file has no names of people or streets, no addresses and no OSM user names.

**New layer `objects`:** one file per road tile, `objects/<x>_<y>.json`, in the world frame of the block.

```json
{ "format": "yourmap-objects", "version": 1, "objects": [
  { "kind": "crossing", "osm": "n123", "x": 12.4, "z": -80.1, "heading": 1.57 },
  { "kind": "street-lamp", "osm": "n124", "x": 20.0, "z": -75.5, "heading": 0.2 }
] }
```

- The kinds use the ids of the object catalogue (#24). A reader skips a kind that it does not know.
- No height: the viewer takes it from the road or the ground.
- A crossing without paint has `"marked": false`. A second list, `unlit`, holds the stretches of road with `lit=no` as short lines. The viewer guesses no crossing and no lamp there.
- **Mapped or guessed:** `osm` is the id of the mapped object (`n`, `w` or `r` and the number). An object without `osm` is guessed, for example a motorway barrier made by a rule (#147). `"guessed": ["shape"]` marks a mapped object with an invented part, for example a chicane. #134 sends nothing back that is guessed.
- The layer is optional, for the publish (`MANIFEST_FIELDS`, `manifestFiles`, the default layers) and for the stitched world of several blocks (`viewer/src/block-stitch.ts`).
- The worlds of this tool write the same layer from the same code.

**Manifest:** a new key `osm` has one entry for each layer with OSM data, also for those that only depend on such a layer (`terrain`, `tunnels`), with the date of the extract. A build that makes a layer again writes or removes its entry. A layer that it does not touch keeps its entry. A build that includes the `objects` layer, but runs without `--osm`, removes the layer together with its entry. Without this, an old layer could be published without its credit (`writeMergedManifest` keeps every key that a build does not name). Do not use the switch `open`: it renames all sources of a package. Do not add OSM to `sources` either: the race stamp is made from it (`packageStamp`), so every old time would look like one from another map. #145 decides how a new road build shows in a result.

### Credits and the ODbL

This is our reading of the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and of the guidelines of the OpenStreetMap Foundation, read on 2026-12-22. It is not legal advice. `LICENSE-DATA.md` already asks for a lawyer before the first public service.

| Question | Answer |
|---|---|
| What is a block with OSM data? | A collection. The layers without OSM data keep their own terms (ODbL 4.5a). |
| Which part is share-alike? | The guidelines look at each [kind of feature](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Horizontal_Map_Layers_-_Guideline): a kind made only from other sources stays free, a kind that mixes OSM with another source is share-alike as a whole. We take the simple and safe side: **a layer that holds any OSM data is under the ODbL as a whole.** |
| May swisstopo data be in such a layer? | We read it so. Its terms ask for a credit, and OSM itself [accepts it as a source](https://wiki.openstreetmap.org/wiki/Swisstopo_data_use). |
| And survey data? | The same for the cantons whose terms were read ([list](../blocks/README.md#data-sources-and-credits)): they ask for a credit, and some for a link to the dataset. `ground` and `roads` can hold swisstopo, survey and OSM data together. Their credits all stay. The publish still stops for the other cantons. |
| Which credit? | "© OpenStreetMap contributors (ODbL)", next to "© swisstopo" and the cantons, with a link to `https://www.openstreetmap.org/copyright`. Only for a block with OSM data in a published layer. |
| Where? | A short line on the map names swisstopo and OpenStreetMap; its link "Credits" opens the page with every notice, word for word (#399). The [guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) allow the menu or the credits page for a game. In a world of several blocks, the credits of every block (#144). |
| What must a publisher do? | Name the licence and the ODbL layers in the block index. Offer the data behind the layers free of charge in a form a machine can read (ODbL 4.6). Painted ground tiles are not enough: they lose the outlines. So `publish` also uploads the additions file of the block and names it in the index, and the block index links the open build tools. Add no terms and no technical lock that takes this right away (ODbL 4.7). A login is allowed. |
| What about a closed game? | Its own code and its other data stay closed. The ODbL layers do not. |

Built (#168, #58): the terms, the credit and the licence of OpenStreetMap are in `tools/lib/source-terms.ts`; `publish` names the ODbL layers in the block index and uploads the source files behind them, as the world build records them in `osmFiles` ([tools/blocks/README.md](../blocks/README.md), "Data sources and credits"). The manifest may not hold a link (`checkNoLocalStrings`), so the link comes from `source-terms.ts`.

### First step

One block, two kinds, a visible result:

1. **#43, first pull request:** `osm-cut` with the tables `object` and `meta`, the matching of the roads (rules 1 to 3 and 6), the job and the layer `objects`, only for crossings and street lamps. The build log shows the counts.
2. **#57, first pull request:** the viewer draws them. Both models exist (`viewer/src/street-life.ts`). In a tile with a mapped crossing, marked or not, it guesses none: the guessed ones are random, so where OSM is mapped, no crossing is the better answer.

The test block lies in the canton of Zürich, around a city: such a block has thousands of both kinds. The median block has about 150 crossings and 100 lamps. Then traffic lights and the other kinds of #43, then #42.

### Tasks

The issues say the same since 2026-12-22.

| Task | What this design changes or adds |
|---|---|
| #43 | It builds `osm-cut` and the matching of the roads, because a crossing needs its road. Start with crossings and lamps. No matching of objects with swisstopo: one source per kind. |
| #42 | Needs the `osm-cut` and the matching of #43, and adds the attributes. Pavements also need the coverage grid of #144 and the switch per place of #111, else the rule paints a pavement where OSM says "no". Lanes and widths do not wait for these two. |
| #112 | **Built:** `areas.ts`, `world/parking.ts`. Needs the `osm-cut` of #43, and #144 for the squares. Parking counts everywhere, squares only where the survey has no data. |
| #145 | The id covers more than the roads: see "Driving, arcade and realistic races". |
| #147 | Needs the `osm-cut` of #43. Leave `barrier=wall` out. Plan the rule for motorways from the start: OSM has a guardrail beside about 5% of their length. Decide per edge (left, right, between the directions) and per stretch: the rule fills only a stretch of an edge without a mapped barrier, and joins it to the mapped one. |
| #57 | No change. |
| #58 | Needs #43, not #42: the first blocks with OSM data come from there. Do it before any such block is published. |
| **#157** (new): benches, fountains and bus stops in the viewer | Draws what #43 writes. Needs #43, #57, #131 (models). Claude Opus, medium. About 200k to 350k new tokens. |
| #326 | **Built:** `pitches.ts`, `world/pitches.ts`. A table `pitch` that carries all sports; the viewer draws football. |
| #327 | **Built:** courts for basketball, several sports, tennis, volleyball, handball and hockey (`world/courts.ts`), their fences (table `pitch_fence`), skateparks, and running tracks (`tracks.ts`, `world/tracks.ts`, table `track`). |
| #328 | **Built:** the lawn, the paths and the flower beds of public parks, and playgrounds with their equipment (`parks.ts`, `world/park-objects.ts`, tables `park`, `park_path`, `flower_bed`, `playground`, `playground_point` and `play_item`). |
| **#158** (new): traffic calming | Step 1, **built:** tables, humps, bumps and cushions lift the car. Step 2: chicanes, narrowings and islands. Needs #43 and #150 (the setting). #63 is done. Claude Opus, high. About 400k to 700k new tokens. |
| **#159** (new): wall colours from OSM | Table `building_look` and the `buildings` job. Needs #43. Claude Opus, medium. About 100k to 200k new tokens. |
| **#160** (new): churches look like churches | Church windows, stone or plaster, a clock on the tower. In Switzerland from swissTLM3D, so for the whole country and without the ODbL. Abroad from OSM, with the same style. Needs nothing. Claude Opus, medium. About 250k to 450k new tokens. |

### What was measured

Throw-away scripts, not in the repository, on the whole extract and on random samples of the whole country.

- **Roads:** 200 random squares of 1 km with 2,132 km of drawn paved roads, a station every 10 m, an OSM road for cars within the distance and 20°:

| swissTLM3D class | km | Within 3 m | Within 5 m | Within 8 m |
|---|---:|---:|---:|---:|
| Motorway, expressway | 60 | 98% | 99% | 100% |
| 8-10 m | 77 | 88% | 97% | 99% |
| 6 m | 216 | 94% | 98% | 99% |
| 4 m | 693 | 95% | 97% | 97% |
| 3 m | 507 | 77% | 78% | 80% |

- **Trees:** 1,500 random OSM trees. 50% have a tree of swissTLM3D within 3 m, 62% within 5 m, 76% within 10 m. The same points moved by 40 m: 11% within 5 m.
- **Churches:** the middle of 81% of 1,000 OSM churches and chapels lies in a church outline of swissTLM3D.
- **Objects and roads:** up to 700 random objects per kind, against the drawn paved roads. On the road: 83% of the crossings, 83% of the traffic lights, 79% of the tables, 8% of the lamps, 45% of the bollards.
- **Barriers:** along the 60 km of motorway and expressway in the squares, a guardrail lies within 10 m of 5% of the length, a concrete barrier 2%, a fence 5%. The sample is small, but the whole extract has only 157 km of guardrails.
- **Spread:** uneven. The five fullest blocks hold 24% of the crossings, 28% of the lamps, 47% of the traffic lights and 43% of the street-side parking.

### Limits

- One extract of one day. Nobody checked at the place if an object is right.
- "Within 5 m" does not prove that two roads are the same. #42 lists the lines without a match, in both directions.
- The conversion from WGS84 is good to 1 or 2 metres (`tools/lib/lv95.ts`). These errors are in the distances above.
- The terms of 17 free cantons were not read, and no lawyer checked the mix of sources.
