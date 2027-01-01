# Make a car or a motorbike

You can make a car or a motorbike for the game as a model file. Read [Make a 3D object](make-an-object.md) first: a vehicle is an object of the kind `vehicle`, with the same two files (`object.json` and `model.glb`), the same licences and the same check. This page has the rules that only a vehicle has.

**A vehicle is a look only.** Every car drives in the same way, and so does every motorbike (the go-kart of the game has one look, and you cannot make another one): speed, grip, weight, collisions and race times do not change. The game reads no such values from the files.

## Names and brands

- Give the vehicle an invented name. Do not use the name of a real maker or model, also not a changed one that people recognise.
- No logo, no badge, no emblem and no readable text of a brand.
- No number plate that one can read. A blank plate is good.
- A look "like a small car of the 1980s" is good. A copy of one real model is not.

The check cannot see this. You must look, and the person who accepts the vehicle looks again.

## Try it

1. Put the two files in a folder. Its name is the `id` of the vehicle.
2. Check it: `npm run object -- check <folder>`
3. Look at it: `npm run object -- show <folder>`. The wheels turn, the ones in front steer, and the rear light brakes now and then.
4. Drive it: copy the folder to `vehicles/` in your user folder (`data/user/vehicles/<id>/`, or `<USER_DIR>/vehicles/<id>/`), load the game again, and choose the vehicle in the settings, tab "Driving and sound".

When the game cannot show a vehicle, it says so one time and shows the built-in one. The reason is in the console of the browser.

## `object.json`

As for every object, with these values:

```json
{
  "format": "yourmap-object",
  "version": 1,
  "id": "marmotta",
  "kind": "vehicle",
  "vehicle": "car",
  "name": "Marmotta",
  "size": { "width": 1.95, "length": 4.07, "height": 1.52 },
  "author": "Your Map, Your Rules",
  "licence": "CC0-1.0",
  "sources": [],
  "real": false,
  "collision": "none"
}
```

`vehicle` is `car` or `bike` (a motorbike). `collision` is always `none`: the game has its own shape. There is no `place`.

## Size

The size must fit the shape that the game uses for collisions. The size counts everything, also mirrors and an aerial.

| | Car | Motorbike |
|---|---|---|
| Width | 1.5 to 2.1 m | 0.4 to 1.1 m |
| Length | 3.4 to 4.7 m | 1.7 to 2.5 m |
| Height | 1 to 1.9 m | 0.8 to 1.5 m |
| Radius of the wheels | 0.27 to 0.42 m | 0.24 to 0.4 m |
| Between the axles | 2.1 to 2.9 m | 1.2 to 1.65 m |

The best values are those of the built-in vehicles: axles 2.6 m apart and wheels of 0.33 m for a car, 1.48 m and 0.36 m for a motorbike.

## Parts

The game finds the parts by the names of the nodes (in Blender: the names of the objects). Write the names exactly like this. The front looks to +z, and the left side of the driver is +x. Everything without one of these names is the body.

**Car**

| Name | What it is |
|---|---|
| `wheel-front-left`, `wheel-front-right`, `wheel-rear-left`, `wheel-rear-right` | The wheels, each a part of its own. The origin is in the middle of the wheel, on its axle. Only what turns belongs to it. |
| `seat` | An empty node where the driver sits. |

**Motorbike**

| Name | What it is |
|---|---|
| `wheel-front`, `wheel-rear` | The wheels, as for a car. |
| `steering` | What turns with the bars: the bars, the lamp, the upper tubes. The origin is in the steering head, 0.35 to 0.9 m over the front axle. The bars turn about the line from the front axle to this point, so this line is the line of the fork: it leans back by 10 to 40°. |
| `fork` | Not necessary. What also goes up and down with the front wheel: the lower tubes, the front mudguard. |
| `swingarm` | Not necessary. What holds the rear wheel. The origin is where it is fixed to the frame. |
| `seat` | An empty node on the seat, where the rider sits. |
| `grip` | An empty node in the middle of one handle. The game uses the same place on the other side. |
| `peg` | An empty node on one footrest, for the other side too. |

The game adds the rider. Do not put a person in the file.

## Materials

| Name | What it is |
|---|---|
| `paint` | Necessary. The painted parts: the player chooses the colour in the settings. A plain colour without an image. Your colour is the one that the player sees first. |
| `headlight` | Necessary. The lamps in front. |
| `taillight` | Necessary. The lamps behind. They shine at night and when the vehicle brakes. |
| `glass` | Not necessary. Windows: the sky shows in them. Dark glass that one cannot look through hides the empty inside. With an inside, make the glass see-through (Blender: Alpha, 0.4 to 0.7). |

All other materials may have any name. The game looks at two of their values:

- **Roughness.** Up to 0.3 the surface shines like varnish (black trim, plastic lamps), from 0.6 it is dull (rubber, cloth).
- **Metallic.** With a roughness of at most 0.3 it is bare metal, which mirrors the sky (rims, exhausts). Everything else gets 0.

**Shade in the gaps.** A vehicle looks more real when little light reaches its gaps and corners. Bake that light into the colours of the points (Blender: a colour attribute). On dull surfaces multiply the colour with it. On `paint` and on what shines put it into the alpha of the colour, 1 for all of the light: the game then darkens only the light from the sky there, not that of the sun. Below 0.6 m the game adds the shade of the vehicle itself. [ghepardo.mjs](../tools/object/vehicles/ghepardo.mjs) does all of this.

**A driver.** You may put a simple driver behind the glass of a car. Do not make the face of a real person.

## Vehicles that come with the game

They are in `viewer/public/models/vehicles/<id>/`, with a line in `index.json` there and a line in [CREDITS.md](../CREDITS.md). Scripts make them, which you can use as an example: `tools/object/vehicles/marmotta.mjs` (a car), `tools/object/vehicles/lucertola.mjs` (a motorbike) and `tools/object/vehicles/ghepardo.mjs` (a car made from a free model of somebody else: fewer triangles, no logo, our own size). A host chooses which one a new player drives: the option `defaults` of the game ([viewer/ENGINE.md](../viewer/ENGINE.md)).

## A new kind of vehicle

For the engine itself, not for a model file. The go-kart is the example:

- **How it drives** is a table of values, not new physics: `KART` in `viewer/src/car-specs.ts`, for the class of the car in `viewer/src/vehicle.ts`. The car and the motorbikes must stay the same to the last bit, or all race times lose their meaning: `viewer/src/recorded-drive.test.ts`.
- **How it looks:** `viewer/src/kart-model.ts`. The driver is the one of the motorbikes (`viewer/src/rider.ts`).
- **What it needs besides:** a place in `VehicleKind` and `RACE_LIMITS` (`viewer/src/car-specs.ts`), a camera (`viewer/src/drive.ts`), a sound (`viewer/src/engine-sound.ts`), lamps (`viewer/src/headlights.ts`), a colour (`viewer/src/vehicle-paint.ts`), and its name in every language.
- **Races:** it gets race classes of its own (`RACE_CLASSES` in `viewer/src/race-rows.ts`, `classKey` in `viewer/src/race-model.ts`), a ghost (`viewer/src/race-scene.ts`) and an estimate of the time (`viewer/src/race-time.ts`). Its times are not compared with those of the others.
