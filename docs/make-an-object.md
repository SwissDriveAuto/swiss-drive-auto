# Make a 3D object for the map

You can make a bench, a fountain or a famous tower for the game. Use Blender, a script or an AI. This page is the standard: when your object follows it, it works in the game. A check finds the mistakes and says how to correct them.

You need this project on your computer ([README](../README.md#run-it-locally), step 1). You need no map.

## In five steps

1. **Look for a free model first.** Often somebody made it already ([AGENTS.md](../AGENTS.md), "3D models and textures: reuse first"). You may change a model with an open licence.
2. **Copy the example:** the folder [`examples/objects/wooden-fountain/`](../examples/objects/wooden-fountain/). Give the copy the name of your object.
3. **Make the model** and write `object.json`.
4. **Check it:** `npm run object -- check <your folder>`. Correct what it says, and check again.
5. **Look at it:** `npm run object -- show <your folder>`. It stands beside a car and a person. Is the size right? The yellow arrow must point away from the front of your object. After a change, reload the page.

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
| `real` | `true` when it looks like one that really stands somewhere, `false` when you invented it |
| `place` | Optional, only for a real object that exists once: `{ "map": "lv95", "at": [east, north], "heading": 90 }`. Swiss coordinates (LV95) in metres, and the direction of the front in degrees from north, clockwise |
| `collision` | What stops a car: `"none"`, `"box"` (a box of the whole size), or a list of at most 16 shapes on the ground, with x and z of the model |

The shapes are `{ "shape": "box", "at": [x, z], "width": 2, "length": 1, "height": 1 }` and `{ "shape": "cylinder", "at": [x, z], "radius": 0.5, "height": 1 }`.

A model and its place are two things: the same bench can stand at many places. Without `place`, each player decides where it stands.

### Sources

Each source is `{ "use": …, "title": …, "author": …, "url": …, "licence": … }`:

- `"use": "model"` or `"texture"`: a part of that work is in your model. All fields are necessary. Allowed licences: `CC0-1.0`, `CC-BY-4.0`, `CC-BY-3.0`, `CC-BY-SA-4.0`, `CC-BY-SA-3.0`, `LAL-1.3` (Free Art License), `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`. When the source has a share-alike licence (`SA`, `LAL`), your model must have the same licence.
- `"use": "measure"`: you only measured there or looked at it. `title` is enough.

## Measure from open data

- **On the map:** open [map.geo.admin.ch](https://map.geo.admin.ch), choose the aerial image and use the tool "Measure". It gives lengths, and a click with the right mouse button gives the coordinates for `place`.
- **Heights of buildings:** swissBUILDINGS3D and swissSURFACE3D of swisstopo. Both are open data: name them as a source.
- **OpenStreetMap:** many objects have their height or their material as a tag.
- **Your own photos:** put something of known size beside the object, for example a sheet of A4 paper (0.21 × 0.297 m). How to take good photos: [Photos for the map](photos-for-the-map.md).
- **With a measuring tape:** the best for small things. Measure the width, the length, the height, and one detail.

### Sources that are not allowed

- Google Maps, Google Street View and Google Earth: do not measure there, do not trace, do not copy a picture.
- Models, pictures or maps from commercial games.
- Models without a licence, or with "non-commercial" (NC) or "no derivatives" (ND). You may look at them and make your own version, but do not start from their files.
- Photos of other people without their permission.

## For programmers

- The rules are in [`tools/object/standard.ts`](../tools/object/standard.ts), the check in [`tools/object/check.ts`](../tools/object/check.ts). `checkZip(bytes)` and `checkFiles(files)` run in a browser and on a server: package export `./tools/object-check` ([viewer/ENGINE.md](../viewer/ENGINE.md), "Objects made by others").
- The kinds that the map has too (`bench`, `fountain`, `street-lamp`, `traffic-light`, `bus-stop`) have the same ids as in the layer `objects` of a map. `id` becomes the id of the type in the object catalogue. `place` has the fields of a placed object.
- The game does not load these objects yet, except [vehicles](make-a-vehicle.md). The object catalogue does it later ([#24](https://github.com/firepol-ai/your-map-your-rules/issues/24)), and landmarks come with [#85](https://github.com/firepol-ai/your-map-your-rules/issues/85). The vehicles of the game look to −z: whoever loads a model of this standard turns it by 180°.
