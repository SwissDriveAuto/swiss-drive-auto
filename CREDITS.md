# Credits

Works and data from others that this project uses. Thank you to everyone who shares their work.

**When you add something from others, add it here in the same change** (rules: "3D models and textures: reuse first" in [AGENTS.md](AGENTS.md)). Write the title, the author, the source link, the licence and what we changed. List CC0 works too: they need no credit, but it shows where they come from. The game shows the tables below on its page "Credits" (menu), and a test asks for a row for every sound, model and texture file, and for every library that the game loads: keep the columns, one row per work, the files in backticks (a folder ends in `/`), and in the title cell after `<br>` a short line about the source, when the title alone does not say it. MIT, BSD and Apache works also need their copyright and licence text in a file next to them. A share-alike work (CC BY-SA, Free Art License) stays in its own file.

## Models and textures

The shapes of the landmarks are open data of swisstopo. The other vehicles, the trees, the facades and the street objects are built by our own code.

| Title | Author | Files | Licence | Changes |
|---|---|---|---|---|
| [Marmotta](https://github.com/SwissDriveAuto/swiss-drive-auto/blob/main/tools/object/vehicles/marmotta.mjs) (invented car) | Swiss Drive Auto | `viewer/public/models/vehicles/marmotta/model.glb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | none, made for this game by our own script |
| [Lucertola](https://github.com/SwissDriveAuto/swiss-drive-auto/blob/main/tools/object/vehicles/lucertola.mjs) (invented motorbike) | Swiss Drive Auto | `viewer/public/models/vehicles/lucertola/model.glb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | none, made for this game by our own script |
| [Small Airplane](https://poly.pizza/m/7cvx6ex-xfL) | Vojtěch Balák | `viewer/public/models/aircraft.glb` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Real size, our colours |
| [Airplane](https://poly.pizza/m/a3XrQkLNna9) | Poly by Google | `viewer/public/models/aircraft.glb` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Real size, fewer triangles, plain colours |
| [Airplane](https://poly.pizza/m/fzIXe2paBN9) (large) | Poly by Google | `viewer/public/models/aircraft.glb` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Real size, our colours, windows and wheels added |
| [Castelgrande](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Shapes: swissBUILDINGS3D 3.0, sheet 1313-24, 2024 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/castelgrande/`, `tools/object/landmarks/shapes/castelgrande.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the shapes under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | Colours, stone, tiles, windows and merlons added by our own script |
| [Castello di Montebello](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Shapes: swissBUILDINGS3D 3.0, sheet 1313-24, 2024 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/castello-di-montebello/`, `tools/object/landmarks/shapes/castello-di-montebello.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the shapes under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | Colours, stone, windows, merlons, brackets, drawbridges and a footbridge added by our own script |
| [Castello di Sasso Corbaro](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Shapes: swissBUILDINGS3D 3.0, sheet 1313-24, 2024 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/castello-di-sasso-corbaro/`, `tools/object/landmarks/shapes/castello-di-sasso-corbaro.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the shapes under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | Colours, stone, tiles, windows and merlons added by our own script |
| [Kapellbrücke and Wasserturm](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Shapes: swissBUILDINGS3D 3.0, sheet 1150-41, 2024 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/kapellbruecke/`, `tools/object/landmarks/shapes/kapellbruecke.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the shapes under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | Open sides, posts, legs, flowers, gates, stone, windows and colours added by our own script |
| [Lugano football stadium](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Outline: swissBUILDINGS3D 3.0, sheet 1353-21, 2024 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/lugano-stadium/` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the outline under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | All shapes and pictures made by our own script, from published sizes and from looking at press photos |
| [Garage under Piazza Castello, Lugano](https://www.openstreetmap.org/copyright)<br>Numbers: published descriptions of the garage, SWISSIMAGE, OpenStreetMap | © OpenStreetMap contributors; © swisstopo; Swiss Drive Auto | `viewer/public/models/garages/lugano-piazza-castello.json` | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | our own shapes from measured numbers; the way to the second floor and the depths are invented |
| [Madonna del Sasso](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Shapes: swissBUILDINGS3D 3.0, sheet 1312-42, 2024 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/madonna-del-sasso/`, `tools/object/landmarks/shapes/madonna-del-sasso.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the shapes under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | Colours, stone, tiles, windows and merlons added by our own script |
| [Tell monument and its tower](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Shapes of the tower: swissBUILDINGS3D 3.0, sheet 1192-11, 2025 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/tell-monument-tower/`, `viewer/public/models/landmarks/tell-monument/`, `tools/object/landmarks/shapes/tell-monument-tower.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the shapes under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | Base, painted front, storeys, windows and colours of the tower added by our own script; the statue and its pedestal are all our own shape |
| [Zytglogge](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0)<br>Shapes: swissBUILDINGS3D 3.0, sheet 1166-42, 2021 | © swisstopo; Swiss Drive Auto | `viewer/public/models/landmarks/zytglogge/`, `tools/object/landmarks/shapes/zytglogge.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the shapes under the [terms of swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) | Dials, corner stones, frieze, upper walls, windows, dormers and colours added by our own script |
| [Furniture of the sample house](https://github.com/SwissDriveAuto/swiss-drive-auto/blob/main/examples/sample-house/sweet-home/make-models.ts) | Swiss Drive Auto | `examples/sample-house/sweet-home/`, `examples/sample-house/furniture.glb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | none, simple shapes made for the sample by our own script |

## Sounds

How the loops were made is in [viewer/public/sounds/README.md](viewer/public/sounds/README.md).

| Title | Author | Files | Licence | Changes |
|---|---|---|---|---|
| [Car Engine Loop 96kHz, 4s](https://opengameart.org/content/car-engine-loop-96khz-4s) | qubodup | `viewer/public/sounds/oga-car-2/` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Mixed down to mono |
| [Motorcycle Engine_50Km/h.wav](https://freesound.org/s/518178/) | Cmart94 | `viewer/public/sounds/fs-bike/` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Looped, mono, level changed |
| [Gilera Runner 2007 revs backfire cold idle](https://freesound.org/s/140384/)<br>A small two-stroke scooter, for the go-kart | lovretta | `viewer/public/sounds/fs-kart-2stroke/` | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | Cut, held at one engine speed, looped, mono, level changed |
| [Go kart start.wav](https://freesound.org/s/178666/) | Hanbaal | `viewer/public/sounds/fs-kart-4stroke/` | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | Cut, looped, faster loops built from its single strokes, mono, level changed |
| [racing car engine sound loops](https://opengameart.org/content/racing-car-engine-sound-loops) | domasx2 | `viewer/public/sounds/oga-car/` | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | Files renamed |
| [Mercedes-Benz 190E-16V](https://freesound.org/people/Chippy569/packs/9658/) | Chippy569 | `viewer/public/sounds/fs-car-4cyl/` | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | Cut, looped, mono, level changed |

## Map data

Not in this repository: the tools download it, and each built map names its sources. Whoever publishes a map must show these credits with it: the short line "© swisstopo · © OpenStreetMap contributors · Credits" on the map, and all notices one click behind it ([LICENSE-DATA.md](LICENSE-DATA.md)).

- **Swiss maps:** © swisstopo, under the [terms of use for free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices).
- **Maps made with OpenStreetMap:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. The other sources of these maps (heights, aerial look, tree cover) are in [tools/osm-import/README.md](tools/osm-import/README.md); the map carries the exact notices and the game shows them on its page "Credits".
- **Names of the map blocks** (in this repository): municipalities, peaks and passes © swisstopo, `viewer/src/block-names-data.ts`; the towns across the border and how well known a peak is, from [Wikidata](https://www.wikidata.org), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), `tools/blocks/known-places.json`.
- **Municipalities and their borders** (in this repository, for the town and the canton of a place): swissBOUNDARIES3D, © swisstopo, `viewer/src/municipalities-data.ts`; simplified to 20 m by `tools/blocks/municipalities.ts`.
- **Coarse borders of the neighbour countries** (in this repository, for the letters of race names): [Natural Earth](https://www.naturalearthdata.com), [public domain](https://www.naturalearthdata.com/about/terms-of-use/), `viewer/src/country-borders.ts`; six countries, simplified to about 1 km by `tools/blocks/country-borders.ts`.
- **Community map data:** see [LICENSE-DATA.md](LICENSE-DATA.md).

## Software

The libraries that the game loads. The tools use more: [package.json](package.json) lists them, and each has its own licence in its package.

| Title | Author | Files | Licence | Changes |
|---|---|---|---|---|
| [three.js](https://threejs.org/) | three.js authors | `three` | [MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE) | |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | Garrett Johnson | `three-mesh-bvh` | [MIT](https://github.com/gkjohnson/three-mesh-bvh/blob/master/LICENSE) | |
| [fflate](https://github.com/101arrowz/fflate) | Arjun Barrett | `fflate` | [MIT](https://github.com/101arrowz/fflate/blob/master/LICENSE) | |
