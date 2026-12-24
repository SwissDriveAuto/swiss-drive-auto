# Credits

Works and data from others that this project uses. Thank you to everyone who shares their work.

**When you add something from others, add it here in the same change** (rules: "3D models and textures: reuse first" in [AGENTS.md](AGENTS.md)). Write the title, the author, the source link, the licence and what we changed. List CC0 works too: they need no credit, but it shows where they come from. The game shows the two tables below (settings, "Credits"), and a test asks for a row for every sound, model and texture file: keep the columns, one row per work, the files in backticks (a folder ends in `/`). MIT, BSD and Apache works also need their copyright and licence text in a file next to them. A share-alike work (CC BY-SA, Free Art License) stays in its own file.

## Models and textures

The other vehicles, the trees, the facades and the street objects are built by our own code.

| Title | Author | Files | Licence | Changes |
|---|---|---|---|---|
| [Marmotta](https://github.com/firepol-ai/your-map-your-rules/blob/main/tools/object/vehicles/marmotta.mjs) (invented car) | Your Map, Your Rules | `viewer/public/models/vehicles/marmotta/model.glb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | none, made for this game by our own script |
| [Lucertola](https://github.com/firepol-ai/your-map-your-rules/blob/main/tools/object/vehicles/lucertola.mjs) (invented motorbike) | Your Map, Your Rules | `viewer/public/models/vehicles/lucertola/model.glb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | none, made for this game by our own script |
| [Small Airplane](https://poly.pizza/m/7cvx6ex-xfL) | Vojtěch Balák | `viewer/public/models/aircraft.glb` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Real size, our colours |
| [Airplane](https://poly.pizza/m/a3XrQkLNna9) | Poly by Google | `viewer/public/models/aircraft.glb` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Real size, fewer triangles, plain colours |
| [Airplane](https://poly.pizza/m/fzIXe2paBN9) (large) | Poly by Google | `viewer/public/models/aircraft.glb` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Real size, our colours, windows and wheels added |
| [Furniture of the sample house](https://github.com/firepol-ai/your-map-your-rules/blob/main/examples/sample-house/sweet-home/make-models.ts) | Your Map, Your Rules | `examples/sample-house/sweet-home/`, `examples/sample-house/furniture.glb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | none, simple shapes made for the sample by our own script |

## Sounds

How the loops were made is in [viewer/public/sounds/README.md](viewer/public/sounds/README.md).

| Title | Author | Files | Licence | Changes |
|---|---|---|---|---|
| [Car Engine Loop 96kHz, 4s](https://opengameart.org/content/car-engine-loop-96khz-4s) | qubodup | `viewer/public/sounds/oga-car-2/` | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Mixed down to mono |
| [Motorcycle Engine_50Km/h.wav](https://freesound.org/s/518178/) | Cmart94 | `viewer/public/sounds/fs-bike/` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Looped, mono, level changed |
| [racing car engine sound loops](https://opengameart.org/content/racing-car-engine-sound-loops) | domasx2 | `viewer/public/sounds/oga-car/` | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | Files renamed |
| [Mercedes-Benz 190E-16V](https://freesound.org/people/Chippy569/packs/9658/) | Chippy569 | `viewer/public/sounds/fs-car-4cyl/` | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | Cut, looped, mono, level changed |

## Map data

Not in this repository: the tools download it, and each built map names its sources. Whoever publishes a map must show these credits with it.

- **Swiss maps:** © swisstopo, under the [terms of use for free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices).
- **Maps made with OpenStreetMap:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. The other sources of these maps (heights, aerial look, tree cover) are in [tools/osm-import/README.md](tools/osm-import/README.md); the map carries the exact credit lines and the game shows them.
- **Community map data:** see [LICENSE-DATA.md](LICENSE-DATA.md).

## Software

The libraries are listed in [package.json](package.json). Each has its own licence in its package.
