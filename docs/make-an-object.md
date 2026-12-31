# Make a 3D object for the map

You can make a bench, a fountain or a famous tower for the game. Use Blender, a script or an AI. This page is the standard: when your object follows it, it works in the game. A check finds the mistakes and says how to correct them.

You need this project on your computer ([README](../README.md#run-it-locally), step 1). You need no map.

## In five steps

1. **Look for a free model first.** Often somebody made it already ([AGENTS.md](../AGENTS.md), "3D models and textures: reuse first"). You may change a model with one of the licences below, also a non-commercial one.
2. **Copy the example:** the folder [`examples/objects/wooden-fountain/`](../examples/objects/wooden-fountain/). Give the copy the name of your object.
3. **Make the model** and write `object.json`.
4. **Check it:** `npm run object -- check <your folder>`. Correct what it says, and check again.
5. **Look at it:** `npm run object -- show <your folder>`. It stands beside a car and a person. Is the size right? The yellow arrow must point away from the front of your object. After a change, reload the page. To see it in the map, drop the `model.glb` or the zip on the game: you can move and turn it, it stays in your browser, and nobody else sees it.

## The files

```text
wooden-fountain/        the id of the object
  object.json           what it is
  model.glb             the 3D model, with its images inside
  source/               optional: the script or the Blender file that made it
  LICENSE.txt           only when the licence asks for its text (MIT, BSD, Apache)
```

To send it, pack the folder as a zip. The zip and its content have at most 30 MB and 200 files.

## The model

- **Format:** GLB (binary glTF 2.0). In Blender: File → Export → glTF 2.0, format "glTF Binary", without compression.
- **Size:** the real size. One unit is one metre.
- **Direction:** y is up and the front looks to +z. In Blender, the front is what you see with the key 1 of the number pad.
- **Origin:** on the ground, in the middle of the base. The base is what touches the ground: for a lamp it is the post, not the arm.
- **On a slope:** a part may go into the ground, at most half of the height and 5 m. It does not count as height.
- **Look:** simple shapes in plain colours, like the cars and the houses of the game. Set "Metallic" to 0.
- **Images:** PNG, JPEG or WebP. Use only colour images, no normal or roughness images.
- **Not allowed:** animations, skeletons, shape keys, cameras, lights, links to other files, compressed meshes (Draco, meshopt) and compressed textures (KTX2). The game cannot read these compressions.
- **Never:** a brand that one can read, a face, a number plate, a private home. The check cannot see this. You must look.

### Limits

| Kind (`kind`) | Triangles | Materials | Images | Longest side of an image | `model.glb` |
|---|---|---|---|---|---|
| `bench`, `street-lamp`, `traffic-light`, `street-furniture` (bins, bollards, racks, signs) | 1,500 | 3 | 2 | 256 px | 500 kB |
| `bus-stop`, `fountain`, `playground`, `garden`, `animal`, `structure` (cranes, pylons, towers), `other` | 5,000 | 5 | 4 | 512 px | 2 MB |
| `landmark` (one famous building or monument) | 30,000 | 8 | 4 | 1024 px | 5 MB |
| `vehicle` (a car or a motorbike, [with rules of its own](make-a-vehicle.md)) | 20,000 | 12 | 2 | 512 px | 2 MB |

These are the largest values. Use less when you can: a good bench needs 100 to 700 triangles. `other` is for everything without a kind of its own.

## `object.json`

```json
{
  "format": "yourmap-object",
  "version": 1,
  "id": "wooden-fountain",
  "kind": "fountain",
  "name": "Wooden fountain",
  "size": { "width": 2, "length": 1, "height": 1.36 },
  "author": "Your Map, Your Rules",
  "licence": "CC0-1.0",
  "sources": [],
  "real": false,
  "collision": [
    { "shape": "box", "at": [0, 0], "width": 2, "length": 0.6, "height": 0.6 },
    { "shape": "box", "at": [0, -0.4], "width": 0.2, "length": 0.2, "height": 1.36 }
  ]
}
```

| Field | Write |
|---|---|
| `format`, `version` | Always as in the example |
| `id` | The name of the folder: a to z, 0 to 9 and single dashes. It never changes |
| `kind` | One of the table above |
| `name` | What it is, in English, at most 80 characters |
| `size` | Metres: `width` (left to right), `length` (front to back), `height` (above the ground). The whole object, with everything that hangs over |
| `author` | The name for the credits. It is public. It can be an invented name |
| `licence` | Your own work: `CC0-1.0` (everybody may do everything) or `CC-BY-4.0` (they must name you). A changed model: its own licence |
| `sources` | What you used; `[]` for nothing. See below |
| `real` | `true` when it looks like one that really stands somewhere, `false` when you invented it or when it is gone |
| `reality` | Optional, only for a building at a place: which side of it is real, made up or gone. See [below](#a-made-up-or-a-former-building) |
| `place` | Optional, only for a real object that exists once, or with `reality`: `{ "map": "lv95", "at": [east, north], "heading": 90 }`. Swiss coordinates (LV95) in metres, and the direction of the front in degrees from north, clockwise. For a place in another country see [below](#a-place-anywhere-in-the-world). A landmark that stands for buildings of the map also has `replaces`, and `height` when it is known: see [below](#a-landmark-in-the-place-of-plain-buildings). One [on free ground](#a-landmark-on-free-ground) can have `height`. Both can have [`clears`](#what-is-gone) |
| `collision` | What stops a car: `"none"`, `"box"` (a box of the whole size), or a list of at most 24 shapes on the ground, with x and z of the model. `"replaced"` only for a landmark with `replaces`; a landmark with a `place` and without `replaces` cannot use `"box"` |
| `garage` | Optional: an [underground garage](#an-underground-garage) that players drive into. Only for a real `landmark` or `structure` with a `place` in Swiss coordinates and a `height` |

The shapes are `{ "shape": "box", "at": [x, z], "width": 2, "length": 1, "height": 1 }`, `{ "shape": "cylinder", "at": [x, z], "radius": 0.5, "height": 1 }` and `{ "shape": "ramp", "at": [x, z], "width": 2, "length": 4, "low": 0, "height": 1, "up": "-z" }`. A ramp is a box with a sloping top, on which people walk up stairs, stands and slopes, and which stops vehicles as a box does: `height` is its high side, which `up` names (`-x`, `+x`, `-z` or `+z`), and `low` the height of the side across from it (down to -5).

A model and its place are two things: the same bench can stand at many places. Without `place`, each player decides where it stands.

### A place anywhere in the world

Each point has one way to be written:

- **In Switzerland and just outside of its border** (east 2480000 to 2840000, north 1070000 to 1300000): `"map": "lv95"`, `"at": [east, north]` in metres.
- **Everywhere else:** `"map": "wgs84"`, `"at": [longitude, latitude]` in degrees, for example `[7.3586, 48.0779]`. East comes first, as on every map of this standard. Maps on the web show the latitude first: turn the two around. West and south are negative.

`heading` is from true north there. In `replaces` and `clears`, each `at` is in the same system as that of the place; each `size` stays in metres. The check refuses degrees where Swiss coordinates are possible, and says what to write. A game without a map of the place leaves the object out.

### Sources

Each source is `{ "use": …, "title": …, "author": …, "url": …, "licence": … }`:

- `"use": "model"` or `"texture"`: a part of that work is in your model. All fields are necessary. Allowed licences: `CC0-1.0`, `CC-BY-4.0`, `CC-BY-3.0`, `CC-BY-SA-4.0`, `CC-BY-SA-3.0`, `CC-BY-NC-4.0`, `CC-BY-NC-3.0`, `CC-BY-NC-SA-4.0`, `CC-BY-NC-SA-3.0`, `LAL-1.3` (Free Art License), `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`. When the source has a share-alike licence (`SA`, `LAL`), your model must have the same licence. When the source is non-commercial (`NC`), your model must be too: a game that earns money leaves it out. A share-alike source without `NC` and one with `NC` cannot be in one model. A shape from swissBUILDINGS3D or other open data of swisstopo has the licence `LicenseRef-swisstopo` (use it, change it, name the source): only for a source, your model needs one of the others. Write the name of the dataset and its year in `title`.
- `"use": "measure"`: you only measured there or looked at it. `title` is enough. **OpenStreetMap** should also have its licence: `{ "use": "measure", "title": "OpenStreetMap", "author": "OpenStreetMap contributors", "url": "https://www.openstreetmap.org/copyright", "licence": "ODbL-1.0" }`. Then the credits of the game name it. `ODbL-1.0` is only for `"measure"`: take the width, the length and the outline as measures, and make the shape yourself.

## A landmark in the place of plain buildings

A famous building is already in the map, as a plain shape with invented windows. A landmark says which of these shapes it stands for. The game then shows the model and leaves out exactly those.

```json
"kind": "landmark",
"real": true,
"place": {
  "map": "lv95",
  "at": [2600000, 1200000],
  "heading": 180,
  "height": 541.2,
  "replaces": [
    { "id": "ID_0A1B2C3D-…", "at": [2600004.5, 1199998.2], "size": [24.4, 12.1] }
  ]
},
"collision": "replaced"
```

- `height` is the height above the sea (LN02) of the ground of the model, its y = 0. Leave it out when you do not know it well, for example for a building that you know only from OpenStreetMap: then y = 0 stands on the finest ground of the map at `at`, and stays there when the ground gets coarser with the distance. On a new map with another ground it stands right again.
- **On a slope,** y = 0 is the ground at one point, `at`. On the high side the ground covers a part of the walls, on the low side it lies below y = 0. So let the walls go down into the ground (see below), and put a door at the height of the ground where the door is.
- `replaces` names 1 to 32 buildings of the map: the number (the `gml:id` of swissBUILDINGS3D; just outside of the border `osm-w` or `osm-r` and the number of the way or the relation in OpenStreetMap), the middle of the box around it, and the size of this box from west to east and from south to north. The game looks for the number. When a new map has other numbers, it takes the building at the same place (3 m) with the same size (3 m). When it does not find all of them, it shows the plain buildings.
- Name each part that your model shows, and nothing else. The house next door stays.
- `"collision": "replaced"` is necessary: people and cars stop at the plain buildings as before, for everybody, also while the model loads. So keep the outer walls where they are in the data, and do not make a new passage or a new wall on the ground.
- The walls must go at least as deep into the ground as those in the data, or there is a gap on a slope. A model may go 5 m below its y = 0.

To add one to the game:

1. Take the plain shapes out of a sheet of swissBUILDINGS3D with [`tools/object/landmarks/extract.mjs`](../tools/object/landmarks/extract.mjs) (the command is at its top).
2. Write a script beside it that gives them colours, windows and other details, with the help of `building.mjs`; the scripts there are examples. Write in its comment what comes from the data and what is a guess. A finished model of somebody else with CC0 or CC BY fits as well: keep its author and licence in `object.json`, and turn and scale it so that it stands where the plain building stands.
3. Put the two files in `viewer/public/models/landmarks/<id>/`, add `{ "id", "at" }` to `index.json` there (more fields for one on free ground, see below), and a row to [CREDITS.md](../CREDITS.md) with the dataset and its year. `npm test` looks at all of it.
4. Compare in the game, with and without `?landmarks=0` in the address: from near, from the air, at night and with snow.

## A landmark on free ground

A monument that the map does not have as a building replaces nothing. Leave `replaces` out:

```json
"kind": "landmark",
"real": true,
"place": { "map": "lv95", "at": [2600000, 1200000], "heading": 90 },
"collision": [
  { "shape": "box", "at": [0, 0], "width": 6, "length": 5, "height": 20 }
]
```

- It stands on the ground of the map at `at`. With `"height"` (metres above the sea, LN02) it stands at that height: use it when the ground of the map is not the ground of the monument, for example on a bridge.
- `collision` is a list of shapes, or `"none"`. `"box"` is not allowed here: the game must know what is solid before the model is there. Make the shapes a little smaller than the model, never larger, and leave open what is open.
- Write `heading`, `height` (when there is one) and `collision` with the same values in the line of `index.json` too: `{ "id", "at", "heading", "collision" }`. The game takes what is solid from this list only, so it is the same for everybody in a race, whether the model is there, still loads or is missing. `npm test` compares the two files.
- As long as the model is not there, and when it cannot be loaded, the game draws the shapes in plain grey. So nothing solid is ever invisible.
- The game does not clear the place: trees, parked cars and roads of the map stay (buildings and pitches can go, see [below](#what-is-gone)). Do not put a landmark on a road; routes do not go around it.

## A made-up or a former building

A building that you invented can stand in the place of one of the map, and a building that is gone can stand where it once stood. Everybody must see which it is, so the object says it in `reality`:

| Field | Write |
|---|---|
| `outside` | `"real"`: it looks like the building that stands there. `"made-up"`: you invented it. `"former"`: it stood there and is gone |
| `inside` | The same three words for the rooms. Leave it out when your model has no inside. The inside of a made-up building is made up; that of a former one is `"former"` or `"made-up"` |
| `note` | One line of at most 300 characters. Necessary when a side is `"former"`: when it stood there, and what is a guess |

Without `reality`, nothing changes: `real` says it all. With it, these rules count:

- The kind is `landmark`, and there is a `place`.
- `real` is about the outside: `false` for `"made-up"` and `"former"`, `true` for `"real"`.
- **A made-up building** stands in the place of a building of the map: name it in `replaces`, as [above](#a-landmark-in-the-place-of-plain-buildings). It needs no source. Do not say that you measured it. When the outline and the height come from the map, name that map with `"use": "measure"` and its licence, `LicenseRef-swisstopo` or `ODbL-1.0`: the credits then say "Outline and height from". It cannot have `clears`, which would take other buildings away. Give it an invented name.
- **A former building** needs a `note` and at least one source. It stands in the place of what is there today (`replaces`), or on free ground where it once stood.
- **Only the inside is made up:** `"real": true` and `"reality": { "outside": "real", "inside": "made-up" }`.

A program from before this field leaves out an object that is made up or gone outside, because it refuses `"real": false` with a place. One with a real outside it shows as before; it knows nothing of the inside and says nothing about it.

A made-up building (all of it is invented, also the place):

```json
{
  "format": "yourmap-object",
  "version": 1,
  "id": "green-shutter-tower",
  "kind": "landmark",
  "name": "Green Shutter Tower",
  "size": { "width": 12, "length": 8, "height": 11 },
  "author": "Your Map, Your Rules",
  "licence": "CC-BY-4.0",
  "sources": [
    { "use": "measure", "title": "swissBUILDINGS3D 3.0, 2024 (outline and height)", "licence": "LicenseRef-swisstopo" }
  ],
  "real": false,
  "reality": { "outside": "made-up", "inside": "made-up" },
  "place": {
    "map": "lv95",
    "at": [2600000, 1200000],
    "heading": 180,
    "replaces": [{ "id": "ID_EXAMPLE-1", "at": [2600000, 1200000], "size": [12, 8] }]
  },
  "collision": "replaced"
}
```

A former building on free ground:

```json
{
  "format": "yourmap-object",
  "version": 1,
  "id": "old-market-hall",
  "kind": "landmark",
  "name": "Old Market Hall",
  "size": { "width": 20, "length": 12, "height": 9 },
  "author": "Your Map, Your Rules",
  "licence": "CC-BY-4.0",
  "sources": [{ "use": "measure", "title": "Postcard of the market square, about 1910" }],
  "real": false,
  "reality": {
    "outside": "former",
    "inside": "made-up",
    "note": "It stood here from 1890 to 1962. The colours and the back are a guess."
  },
  "place": { "map": "lv95", "at": [2600100, 1200000], "heading": 90 },
  "collision": [{ "shape": "box", "at": [0, 0], "width": 19.8, "length": 11.8, "height": 9 }]
}
```

**What the check cannot see,** so a person must look: whether a made-up building is clearly different from the real one; whether the building in `replaces` is really in the map; whether a building stood on the free ground, and is gone; whether the note and the sources are true (also that a made-up building does not say it was measured), and the note says when it stood there and what is a guess; whether something marked as real is real.

## What is gone

The map can be older than the landmark: a building was pulled down for it, or the map has it as a building site. Name what is gone in `clears`:

```json
"place": {
  "map": "lv95", "at": [2600000, 1200000], "heading": 90,
  "clears": {
    "buildings": [{ "id": "ID_…", "at": [2600010, 1200000], "size": [20, 12] }],
    "pitches": [{ "at": [2600050, 1200000], "size": [40, 40] }]
  }
}
```

- `buildings` are written as in `replaces`, but they are neither drawn nor solid any more: for everybody, near and far, also while the model loads or when it cannot be loaded. Name only what is really gone, and say in the script how you know it.
- `pitches`: the sports pitches and running tracks of the map whose middle lies in such a box are not drawn.
- Each list has 1 to 32 entries. Write the same `clears` in the line of `index.json`.

`replaces` is for a model with the walls that the map has; `clears` with shapes of its own is for one that has other walls. An example is [`lugano-stadium.mjs`](../tools/object/landmarks/lugano-stadium.mjs).

## An underground garage

A building can bring the garage below it, or below the square beside it. You write numbers, and the game builds the halls, the ramps and the stairs from them, and opens the ground there. Do not model the garage.

**To try it:** drop the zip on the game. The object goes to its own place when that is on your map, and you go there with it. Leave the tool with Escape, step away from the ramp, and the ground opens. A preview is not solid. A game from before this field shows the building without its garage.

```json
"kind": "landmark",
"real": true,
"place": { "map": "lv95", "at": [2600000, 1200000], "heading": 180, "height": 541.2 },
"collision": "none",
"garage": {
  "floors": [
    {
      "depth": 3.2,
      "clear": 2.4,
      "outline": [[-25, 10], [25, 10], [25, 28], [-25, 28]],
      "lamps": [19],
      "rows": [
        { "from": [-20, 15], "to": [19, 15], "count": 14, "length": 5, "pillarEvery": 3 },
        { "from": [19, 23], "to": [-20, 23], "count": 14, "length": 5, "pillarEvery": 3 }
      ]
    }
  ],
  "ways": [{ "shape": "straight", "from": [49, 19], "to": [25, 19], "width": 6, "floor": 0 }],
  "stairs": [{ "at": [-23, 19], "width": 2.6, "length": 6, "up": "+z" }],
  "parapet": 0.9
}
```

This is one hall of 50 × 18 m in front of the building, with 28 places. One drives in from the right.

**Points** are `[x, z]` in metres from the origin of the model, seen from above, as in `collision`: +x is right and +z is the front. **Depths** go down from the height 0 of the model. **Angles** are degrees against the clock: 0 points to +x, 90 to the back (-z). The point of a circle at the angle a is `[x + r * cos(a), z - r * sin(a)]`. **Left** of a line is left for a person who walks from `from` to `to`.

| Field | Write |
|---|---|
| `floors` | 1 to 4 floors, first the highest |
| `floors[].depth` | How far the floor is below the height 0 of the model |
| `floors[].clear` | The free height, 2.1 to 6 m. It stands on the sign at the entrance |
| `floors[].outline` | The corners around the hall. An arc is `{ "around": [x, z], "radius": 13.6, "from": 270, "to": 90 }` |
| `floors[].rows` | Optional. Parking places side by side: their open ends are on the line, and they lie to the left of it. `count` places, each `length` deep. `pillarEvery: 3` puts a solid pillar at the open end after every third place |
| `floors[].lamps` | Optional. The z of each row of lamps. The rows go along x. At most 4 rows in the whole garage |
| `ways` | 1 to 4 ways in for vehicles, each with a `shape`. See below |
| `ramps` | Optional, at most 6. Straight ramps inside the halls, from one floor to the next. See below |
| `stairs` | Optional, at most 4. A box in the hall with a flight of steps for each floor, one beside the other along x. `at` is its middle, `up` (`+z` or `-z`) the side where one comes out at the ground. The doors are in the middle of its two ends |
| `parapet` | The height of the low walls around the openings, 0 to 1.5 m. 0 when your model has its own |
| `ground` | Optional. How much higher than the height 0 of the model the ground over the garage is. Without it: 0. When the building stands 2 m lower than the square with the ramp, write 2 |
| `at`, `turn` | Optional. A frame of its own for the garage when it is not parallel to the building: its middle, and how many degrees it is turned against the clock. All other points are then in this frame |
| `noWalls` | Optional. Areas (lists of corners) where the map shows walls of the garage itself on the street, and where they must go |

**The ways in:** a ramp from the ground, straight or round, or a level way.

- `{ "shape": "straight", "from": [x, z], "to": [x, z], "width": 6, "floor": 0 }` goes from the ground down to the edge of a floor. `floor` is its number in `floors`; the first is 0. It ends at a right angle to a straight side of the hall.
- `{ "shape": "level", "from": [x, z], "to": [x, z], "width": 6, "floor": 0 }` is a road as high as the floor of the hall: at the side of a hill, or into the hall below a building. It goes from the open ground to the edge of the hall, at a right angle to it, and is at least 3 m long. It is open to the sky: the game takes the ground of the map away over it, and puts walls beside it and over the door where the ground is higher. So begin (`from`) where the real ground is as high as the floor, and end (`to`) at the door.
- `{ "shape": "round", "around": [x, z], "core": 4.2, "divider": 9.2, "outside": 13.6, "top": [100, 185], "landing": [80, 158] }` is a spiral with two lanes in a disc beside the halls. It goes down against the clock, to all floors. `core`, `divider` and `outside` are the radii of the inner wall, the line between the lanes and the outer wall. `top` is where one drives in, `landing` where one drives into each hall. The outline of each floor goes around the disc with an arc of the same radius. The halls need not have the same outline. When they lie on different sides of the ramp, write `"landings": [[140, 215], [-10, 60]]` in place of `landing`, with one for each floor. Optional: `street` (a line `{ "from", "to" }` from the side -x to the side +x; the ground stays closed to the left of it, and one drives in from there) and `rim` (a flat border around the hole, m).

**From floor to floor:** `"ramps": [{ "from": [12, 0], "to": [-11, 0], "width": 3.6, "floor": 1 }]` is a straight ramp from the floor above down to `floors[1]`. `from` is where it begins on the floor above, `to` where it ends. It lies inside both halls, not at their edge. The game makes the hole in the floor and a low wall of 0.2 m on each side of the ramp, on both floors. The room under the ramp is closed. A car drives down and up on it, so one ramp is enough; write two when the real garage has one for each direction.

**An example with both:** a car park of two floors behind the wall of a hill. One drives in level to the first floor, and down a ramp to the second.

```json
"garage": {
  "ground": 6,
  "floors": [
    {
      "depth": 0,
      "clear": 2.5,
      "outline": [[-30, -12], [30, -12], [30, 12], [-30, 12]],
      "lamps": [0],
      "rows": [{ "from": [-26, -7], "to": [22, -7], "count": 19, "length": 5, "pillarEvery": 3 }]
    },
    {
      "depth": 3,
      "clear": 2.5,
      "outline": [[-30, -12], [30, -12], [30, 12], [-30, 12]],
      "lamps": [0],
      "rows": [{ "from": [-26, -7], "to": [22, -7], "count": 19, "length": 5, "pillarEvery": 3 }]
    }
  ],
  "ways": [{ "shape": "level", "from": [38, 0], "to": [30, 0], "width": 6, "floor": 0 }],
  "ramps": [{ "from": [13, 6], "to": [-9, 6], "width": 4, "floor": 1 }],
  "parapet": 1
}
```

With a level way in, `ground` is the height of the hill over the hall, here 6 m above the road. For a hall below a building on flat ground, write at least the free height and 0.5 m more: then the building lies over it. Where the ground of the map is lower than the ceiling, the game shows a plain roof and plain walls of concrete around the hall; your model hides them when it stands around them.

The check refuses a shape or a field that it does not know, so no game opens a garage that it understands only in part.

**What the check asks for:**

- A ramp has at most 20 %, also between two floors. A straight one is flat over its first and last 1.5 m: for a drop of 3.2 m it is at least 19 m long.
- The free height is at least 2.1 m: the body of a car in the game reaches that high. At the foot of a straight ramp, a car still points down and needs more: 2.4 m for a slope of 15 %, 2.46 m for 20 %. A round ramp needs 2.2 m under the edge of the street.
- A lane is at least 2.5 m wide, in a round ramp 3 m. The middle of its inner lane is at least 5 m from the middle of the ramp.
- The ceiling of the first floor is at least 0.5 m below the ground (`ground`, which is 0 without it), and there are at least 0.3 m between a floor and the ceiling below it. So two floors are at least 2.4 m apart.
- A vehicle reaches each floor. Behind the foot of a straight ramp, 5 m are free, and at a ramp between two floors at both of its ends. From the way in to the beginning of each ramp there is a lane of 2.5 m, beside the low walls of the other ramps and the stairs.
- With a level way in, the outlines of the halls have at most 48 corners together; an arc counts one for each 5 degrees, and the same outline on more floors counts once.
- A hall has at least 50 m².
- All together is at most 200 m long, at most 20 m deep, and at most 100 m away from the origin of the model.
- **Nothing of `collision` stands in the garage:** not in the halls and the stairs, not up to 2.3 m over a ramp or a level way in, and not in the 5 m in front of a ramp or a way in or the 1.5 m in front of stairs. The reason: a race through the garage keeps working when a new version of the building has other solid parts. A pillar of the garage belongs into `rows`.

**What only a person sees:** if the ramp or the level way in begins at the real street and at its height, if the ground over the hall is higher than its ceiling, and if a house or a tree stands in the way. Measure what you can, and say in `sources` where the numbers come from. When you guess the inside, say that too.

## Light by night

A material of a landmark with an emissive colour (`shines` in `building.mjs`, with its picture when it has one) shines by night and not by day: lamps, lit windows, and what floodlights light. It gives no light to what stands around it. A material with `"extras": { "sheltered": true }` (`sheltered` in `building.mjs`) lies under a roof: no snow lies on it.

## Measure from open data

- **On the map:** open [map.geo.admin.ch](https://map.geo.admin.ch), choose the aerial image and use the tool "Measure". It gives lengths, and a click with the right mouse button gives the coordinates for `place`.
- **Heights of buildings:** swissBUILDINGS3D and swissSURFACE3D of swisstopo. Both are open data: name them as a source.
- **OpenStreetMap:** many objects have their height or their material as a tag.
- **Your own photos:** put something of known size beside the object, for example a sheet of A4 paper (0.21 × 0.297 m). How to take good photos: [Photos for the map](photos-for-the-map.md).
- **With a measuring tape:** the best for small things. Measure the width, the length, the height, and one detail.

### Sources that are not allowed

- Google Maps, Google Street View and Google Earth: do not measure there, do not trace, do not copy a picture.
- Models, pictures or maps from commercial games.
- Models without a licence, or with "no derivatives" (ND). You may look at them and make your own version, but do not start from their files.
- Photos of other people without their permission.

## For programmers

- The rules are in [`tools/object/standard.ts`](../tools/object/standard.ts), the check in [`tools/object/check.ts`](../tools/object/check.ts). `checkZip(bytes)` and `checkFiles(files)` run in a browser and on a server: package export `./tools/object-check` ([viewer/ENGINE.md](../viewer/ENGINE.md), "Objects made by others").
- `realityToShow(object)` of the same export gives what a game or a page has to say next to the name: `{ outside, inside?, note? }`, or `undefined` for nothing. Kinds that can have `reality` are in `REALITY_KINDS`.
- The kinds that the map has too (`bench`, `fountain`, `street-lamp`, `traffic-light`, `bus-stop`) have the same ids as in the layer `objects` of a map. `id` becomes the id of the type in the object catalogue. `place` has the fields of a placed object. `placeAt(latitude, longitude)` of the same export writes a point as the standard wants it (`map` and `at`), `mapFor(latitude, longitude)` says only the system; both give `undefined` for numbers that are no degrees. The limits are `LV95` and `WGS84`.
- The game loads [vehicles](make-a-vehicle.md), landmarks ([viewer/ENGINE.md](../viewer/ENGINE.md#landmarks)) and the objects that a host gives ([Extra objects](../viewer/ENGINE.md#extra-objects)). The object catalogue loads the other objects later ([#24](https://github.com/SwissDriveAuto/swiss-drive-auto/issues/24)). The vehicles of the game look to −z: whoever loads a model of this standard turns it by 180°.
