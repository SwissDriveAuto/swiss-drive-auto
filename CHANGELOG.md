# Changelog of the engine API

The engine's public API is what `viewer/src/engine.ts` exports (the package's `./engine` entry) plus the stylesheets exported next to it; see [viewer/ENGINE.md](viewer/ENGINE.md). Versions follow the `version` in `package.json`. While it is 0.x, a minor version (0.1 → 0.2) may break hosts and a patch version (0.1.0 → 0.1.1) does not. Every breaking change is listed here with what a host has to change.

## 0.6.0 — 2027-01-02

Towns, streets, water and woods that look real, underground garages, vehicles on roofs, and a place or a link that one pastes to be there. Everything here is compared with 0.5.0.

### What a host must do

Copy the new folder `viewer/public/textures/` next to the sounds and models, and, only if it builds a whole `Options` object itself, add the new fields (the point "`Options` has the new fields" below). Maps that are built already, objects, races and times stay as they are; a map from OpenStreetMap shows its new roofs, looks, yards and tracks after a new import and build. `RACE_RULES_VERSION` stays 1, and old times and ghosts stay as they are. In realistic races no car is parked and no lamp stands on rail ballast any more; the race build of a map has a new id for that, `rails`. The next build of a map writes it by itself; until then nothing is missing and no time is marked. A race can now have a shorter way over the roofs; all its gates must be passed as before.

- **A host with its own `paste` listener** claims its texts before the engine does: with `preventDefault()` in a listener that runs earlier (for example in the capture phase), or, better, through the new slot `paste` ([viewer/ENGINE.md](viewer/ENGINE.md#a-pasted-text)).
- **A new map from OpenStreetMap needs the new viewer.** Put the page with 0.6.0 online before a map that is imported and built with it: an older viewer draws the walls of its palaces and town halls wrongly.
- **Only for TypeScript hosts that list every case, or build these objects themselves:** `GameHandle` has the new method `openGarages()`, `SlotName` the new `paste`, `RaceGroup` the new `rails`, and `Garage.ramps` can hold the new shape `LevelWay` (`kind: 'level'`).

### New for players

- **Paste a place or coordinates, and you are there.** Ctrl+V (Cmd+V) while you play, with the map closed, teleports at once to the coordinates, the link or the exact name of a place that you copied. A part of a name opens the map with it in the search.
- **Latitude and longitude** (`46.8000, 8.2000`) work in the map's search too, also on maps outside Switzerland.
- **Vehicles land on roofs.** A car, a motorbike or a go-kart that comes from above lands on a roof, drives on it, and falls over the edge, in free driving and in races. A roof grips like a road. It throws a vehicle only as a hill does: after a few metres up on a slope, at the top. From the street, buildings stop vehicles as before.
- Who gets out on a roof stands on the roof. After a crash on a roof the motorbike stands up there again. The reset key (U) goes to the nearest road, as everywhere.
- **The little hill to jump from (G) also stands on roofs**, flat or sloping up to 40 degrees, for who drives up there. It lies nearer to the vehicle than on the ground (from 6 m), and only where the roof has room for all of it.
- **A vehicle starts on the roof where the player is.** Who stands on a roof and presses V gets into the vehicle that stands up there, or has it right there. Who flies less than 30 m over a roof, or looks down at the roof below, starts on that roof. Without room on it, and from everywhere else, it is the street as before.
- A vehicle between two walls that stand closer together than it is wide is no longer pushed through one of them.
- **In a race nobody stays stuck at a wall, a bridge or a tree.** The vehicle slides along what it hits and goes on slowly; before a wall it turns to the side where you steer. Each hit costs about as much time as braking, or more. Free driving is as before.
- **Old public buildings look like it, outside Switzerland.** The OpenStreetMap import recognises palaces, town halls, theatres and clock towers, and the viewer draws them with tall windows, pilasters and a cornice. Blocks of flats without mapped storeys take those of the most similar block nearby, not always four. A file of facts (`--looks`) gives single buildings their real colours, storeys and roofs ([tools/osm-import/README.md](tools/osm-import/README.md#looks-of-single-buildings)). Only new imports have it. In every map, church and clock towers with walls higher than 30 m now have ledges and narrow windows; nothing else changes in other maps. Use a viewer of this version for such a map: an older one draws their walls wrongly, like those of church towers.
- **Real roofs on houses with wings and courtyards**, in maps made from OpenStreetMap: the slopes meet in ridges, hips and valleys. Before, such a roof was flat on top, and parts of it stuck out where a wing was narrow. A map that you built before shows that after you import and build it again. Clay tiles without a mapped colour are then faded, brown or nearly grey, not all new and red.
- **Paved forecourts and courtyards in towns**, in maps made from OpenStreetMap: there every building had a strip of gravel around it, and for a large one with wings that was its whole forecourt. In a town it is paved now. A map that you built before shows that after you build its ground again.
- `Options` has the new fields `evening`, `autoResolution`, `surfaces`, `pavements`, `streetDetails`, `softShade`, `photoSky`, `waterMirror` and `photoLeaves`. A host that builds a whole `Options` object itself spreads `DEFAULT_OPTIONS`, or adds `evening: false, autoResolution: false, surfaces: true, pavements: true, streetDetails: true, softShade: true, photoSky: true, waterMirror: true, photoLeaves: true`.
- **A sunnier picture, and an evening.** Medium and high quality have a stronger sun, a deeper blue sky and a film curve that keeps grey things grey in the shade. The new setting "Evening sun" (page "World", off by default) shows the hour before the sun sets.
- **A new car, and paint that shines like paint.** The new car "Ghepardo" has a cabin that one can see into, with a driver. In our own viewer it is the car of everyone who has not chosen another one. The paint, the glass and the metal of all vehicles now mirror the sky, and gaps and wheel arches are dark. The rear lights are brighter, and the wheels stand on the road, not 3 cm in it.
- The new option `defaults` of `startGame`: your own defaults of the player's options, for example the car of a new player ([viewer/ENGINE.md](viewer/ENGINE.md)). Without it, the engine's defaults stay: also the built-in car.
- A vehicle from a file may have 40,000 triangles (before: 20,000), see-through glass, bare metal and light at its points ([docs/make-a-vehicle.md](docs/make-a-vehicle.md#materials)). A checker of an older version refuses one with more than 20,000.
- **Streets with many buildings draw much faster:** the shader of the walls copied its colour tables for every pixel, which took longer than all the rest of a building, and no longer does (Windows; Intel Iris Xe: 14 → 2 ms for a street full of walls). At medium and high quality walls behind other walls cost nothing either. The picture is the same.
- **Streets, lawns, walls and roofs look like real ones close up** at medium and high quality: photographs of real asphalt with cracks, patches, tyre marks, manhole covers and drains, of paving, grass, plaster, bricks and roof tiles, with their relief in the sun. Old houses have stains, and a few of them show bricks where the plaster is gone. The page fetches the pictures (3.5 MB) from `./textures/` when they are first shown; without them everything looks as before.
- **Rooms behind the windows** at medium and high quality: close to a house one looks into its rooms, with a lamp, a door and a picture, and into shops with shelves and counters or cafés with tables, by day and at night. "Real surfaces" switches them off.
- **Houses keep their windows about three times as far away**, so the other side of a river and the view over a town show windows, not plain boxes. Flat roofs show their lanes of roofing felt from the air. Neither costs time.
- **Pavements stand a step above the street**, with a kerb of stones and a gutter of setts, along the streets of towns and around junctions. They reach up to the walls of the houses, also in narrow old streets. They are drawn only: a vehicle rolls over them, and nothing changes in races. Asphalt ends in a cleaner line than before.
- **The parked cars look like cars:** five kinds instead of three, with real windows, doors, lamps, grilles and rims, and paint and glass that mirror the sky. They stand in the same places and stop a vehicle as before.
- **More to see in the streets of towns** at medium and high quality: signs before crossings and at junctions, drain covers and grates, patches of newer asphalt, and litter bins. Signs and bins fall over when a vehicle runs into them; they stop nobody and change nothing in races. "Street details" (page "Graphics", on by default) switches them off, and the fine shapes of the parked cars.
- No guessed street lamp and no parked car stands on the tracks beside a street any more, also in realistic races.
- **Railway tracks look real:** steel rails with a bright top and rusty sides, sleepers with their plates, and a bed of crushed stone. In a map made from OpenStreetMap the rails of trams lie flush in the paving of the street, not on a bank of stones. A map that you built before shows that after you import and build it again.
- **Trams have overhead lines** at medium and high quality: wires over the tracks in the streets, on poles beside them. They are drawn only: a vehicle drives through the poles. "Street details" switches them off.
- **The ground is softly shaded at the foot of buildings** at medium and high quality, so that houses stand on it. "Soft shade at walls" (page "Graphics", on by default) switches it off.
- **Real clouds in the sky** on a sunny day and in the evening, at medium and high quality: photographs, also mirrored in windows, car paint and water. The page fetches them (0.3 MB each) from `./textures/`; "Real sky" (page "Graphics", on by default) switches back to the drawn clouds.
- **Rivers and lakes look like water** at medium and high quality: small waves, glints of the sun, and the houses, trees and bridges at the shore mirrored in them, at night with their lit windows. "Reflections in water" (page "Graphics", on by default) leaves only the sky in them. It costs time only beside water.
- **Trees with real leaves, needles and bark** at medium and high quality: photographs, with the sun shining through the leaves. The trees further away look like those close by, down to the woods on the hills, and take a fifth of the triangles away that a frame had. The page fetches them (1.0 MB) from `./textures/`; "Real leaves" (page "Graphics", on by default) switches back to the painted trees.
- **Grass that looks like grass.** Dense blades instead of single tufts, short on the lawns of parks and long on meadows, with flowers and ears here and there, and the evening sun shining through them. In winter it goes under the snow, and with bare trees it is duller and without flowers. Lawns, meadows and leaves have calmer, more natural greens. In a map that is built again, the trees of a park stand on its lawn instead of a forest floor.
- **Shadows have a smooth edge** without dots, and the shade of a house begins right at its wall: before, a bright line ran along the foot of shady walls.
- **The shade is brighter** on a sunny day and in the evening, at medium and high quality, so one sees more under trees and between houses.
- **New switches for slower computers** (page "Graphics"): "Automatic resolution" (off by default) draws fewer pixels while the game runs slowly and all of them when there is time; "Real surfaces" (on by default) switches off the photographs of streets, walls and roofs and the rooms behind the windows, "Raised pavements" (on by default) the kerbs. The benchmark's sweep measures the last two (`SWEEP_ITEMS`).
- **Saved pictures have no see-through specks** at the edges of leaves and grass any more. They showed on a page with a light background.
- **The minimap no longer slows the game down in towns.** Its roads are drawn once and then only turned: in the middle of a dense town the game runs four times as fast while one flies (Intel Iris Xe: 5 → 19 frames per second).
- **Shadows cost far less time.** Those of houses, trees and all else that stands are kept from frame to frame, near the camera too, and only those of what moves are drawn in every frame: 4 ms less per frame at a crossing in a town, 8 to 9 ms less in a park (Intel Iris Xe, high).
- **Getting into the car for the first time no longer stops the picture** for 2 to 3 seconds: the browser prepares the shaders together, while the loading screen is up, and those of your vehicles right after it.
- **Less work while you drive past grass and trees:** 4.5 ms less per frame at the edge of a park (Intel Core i7-1165G7).
- **The ground draws faster.** Close to the camera it is made of far fewer triangles, and never off by more than a centimetre there.
- **Less work in every frame.** What stands still is not placed again, the tiles of the map are chosen about ten times a second instead of in every frame (at once after a fast move, a turn or a load), and the displays write to the page only what changed.
- **Trees have the detail of their own distance.** Until now the detail was chosen for squares of 500 m, so a wood beside the road was drawn to its far end with every twig. The picture is the same.
- **Driving through a town no longer stops for a moment every few metres:** what stands along the streets is looked up in small steps, new parts of the ground and bridges are prepared over several frames, and the obstacles around the car stay at hand.

### New for hosts and people who make objects

- The engine listens to the `paste` event of the document while the player plays. A paste into a field, one while a host holds the input, and one that a host has already taken with `preventDefault()` are not for it. A host with its own handling of pastes: see "What a host must do".
- **A plugin can take a pasted text first**, for example a link of the host's own: the new slot `paste` ([viewer/ENGINE.md](viewer/ENGINE.md#a-pasted-text)), while the player plays and in the search of the map. New type `PastedText`.
- **The menu has an icon before each entry.** `PluginPage` and `PluginAction` have the optional `icon` (a name of the engine's icons, or an `<svg>` string), and an action with `last: true` stays the last entry and is set apart, for example "Sign out". A host needs to change nothing: an entry without an icon keeps its place empty.
- **An object can bring an underground garage, as numbers.** `object.json` has the new optional field `garage` ([how to write it](docs/make-an-object.md#an-underground-garage)). The check explains each mistake (rule `garage`), a release keeps the field, and `garageKey(object)` gives a key that is the same as long as the garage is the same. New in `./tools/object-check`: `garageKey`, `GARAGE_LIMITS` and the type `ObjectGarage`. The game opens the garage with its object and closes it again, but never around somebody ([viewer/ENGINE.md](viewer/ENGINE.md#garages-of-objects)). `handle.openGarages()` says which garages are open and which may be, and plugins have `objects.heightAt`. `ExtraObject` has the optional `garage` too, and it is checked. An engine from before shows the object without its garage.
- **A garage can have ramps from floor to floor.** The new optional list `ramps` of the field `garage` ([how to write it](docs/make-an-object.md#an-underground-garage)) puts a straight ramp inside the halls, with its hole and low walls. The key of a garage without it stays the same. The check of 0.5.0 knows no garages: it lets the object through and does not look at this field.
- **A garage can have a level way in.** The new shape `level` in `ways` is a road at the height of a hall: at the side of a hill, or below a building. Where the ground of the map is lower than the ceiling, the hall has a plain roof and walls.
- **The halls at a round ramp can lie on different sides of it.** A round way in can have `landings`, one for each floor, in place of `landing`.
- A vehicle waits for the buildings within 40 m of it, as it waits for the terrain and the roads: it never stands inside a building that loads a moment later, and nobody falls through a roof that is not there yet. A teleport into a dense town can take a little longer.

### Better and corrected

- **Trees do not appear any more while you drive or fly.** At medium and high quality, with "Real leaves", all trees of a wood stand out to about a kilometre, so the woods on the slopes are closed, without dark gaps. What comes further away is tiny and grows slowly, at every quality. And about 100 m ahead one no longer sees through the trees beside the road: a tree changes from its picture to its model only once, slowly, at the same height and in the same light, and without a moment in which both are half there. Every tree stands where it stood, and stops a vehicle as before.
- **A preview of a building is no longer drawn through the building object that stands there.** An object of a plugin with `hidesBuildings` now also takes the place of an extra object of the kind `landmark` or `structure` that is mostly under it, as with `insteadOf`: that one is neither drawn nor solid while the preview is drawn, and its garage goes when the preview has one. In a race, and when the preview moves away or goes, it is back. Benches, fountains, gardens and buildings beside it stay ([viewer/ENGINE.md](viewer/ENGINE.md#objects-of-a-plugin)).
- **A building that you drop on the game is no longer drawn through the one that stands there:** "Try an object" hides the buildings under an object of the kind `landmark` or `structure` while it is there. The plain buildings of the map stay solid, and all are back during a race. A bench or a garden hides nothing, because it can stand on a roof.
- **A race starts at the same places with and without a preview that has an underground garage**, alone and on the split screen, also when somebody is in that garage as the race begins. Before, its ramp was still there then: a vehicle could start on it, below the street, or in a second row.
- **A race that starts on the ramp of an underground garage waits until the garage is built**, for at most 10 seconds. Before, the vehicle could stand on flat ground there and drop onto the ramp a moment later.
- **Nobody starts under the map any more** when the page loads in a tab behind another one. Such a tab draws nothing, so the start waits until somebody looks at it. Above an underground garage they then rose only slowly out of the rock.
- **Small bridges of paths look like bridges:** a closed deck of planks on two beams, a railing on both sides and clean ends. Before, they were a thin strip with faded edges. No road comes through the planks, and the posts stand evenly. No height changes. The railing holds a vehicle on the bridge, as the guardrail of a road bridge does, in a free drive when the setting for guardrails is on. In every race the railings of long or high bridges hold; a bridge that is shorter than 25 m and nowhere more than 3 m over the ground or water can be left at its side, as before. Where a railing holds on a bridge that is too narrow for the vehicle, the vehicle is held at the middle and drives on or back.
- **Underground garages look like real ones:** ramps, ways in and halls have a floor of dark asphalt, and the walls are concrete with the seams of its formwork, stains and a darker foot. At the two low qualities, and without "Real surfaces", they have plain colours, dark ones too.
- **No sky shows at the edges of an underground garage any more,** also where the ground is uneven: at the top of a ramp, beside it, over the door and around the stairs. The low walls around the stairs no longer come through the ceiling below them.
- **The edges of a level way into an underground garage do not flicker any more**, nor do the low walls around the ramps.
- **The car stays in sight when it drives out of a garage by a level way:** the camera follows it through the door, under the ceiling. Before, it jumped over the roof or into the hill, which hid the car for a moment.
- **Who flies close to a wall, a pillar or the ceiling of an underground garage sees it**, and no longer a strip of the street and the sky through it.
- **The walls of a building's model do not hang from the ceiling of the garage below it any more, nor do they cover the walls of its ramp.** They reach a little below the ground, and that part is not drawn there.
- **The round ramp of a garage stays whole where the ground at its mouth dips:** the ceiling below it no longer comes out of its floor, and the wall at its edge does not flicker.
- **Underground garages:** buildings, walls and solid objects that stand over a hall stop nobody in it any more. At the door between a round ramp and a hall, a wheel no longer falls through a hairline gap, and at a ramp that is open all around it no longer jumps to the height of the street.
- **The note after a teleport while flying does not name the safe height of an area that still loads.** It says how many metres higher you are only when you arrive at the right height at once; a tree that appears later can still lift you.

## 0.5.0 — 2026-12-31

A little hill to jump from, trains that one can get on from everywhere, objects from the whole world, and made-up or former buildings. Everything here is compared with 0.4.0.

### What a host must do

- **Only for a host that builds a whole `Options` object itself:** it has the new fields `trainSpeed`, `hillStrength` and `shortNotes`. Spread `DEFAULT_OPTIONS`, or add `trainSpeed: true, hillStrength: 4, shortNotes: true` (`hillStrength` counts from 0, so 4 is the strongest).
- **Only for a host that checks objects:** the check refuses some places that it let through before, and no game showed them. See "Objects from the whole world" and "Made-up and former buildings" below.
- **Only for a host that shows objects of others (`extraObjects`):** update the page and the server together. An older page shows a made-up or former building as if it were real.

Nothing else: maps need no new build, and saved objects, races, times and settings stay as they are.

### New for players

- **A little hill to jump from.** In a vehicle, G (right on the D-pad; G and K on the halves of the keyboard) puts a glowing hill in front of the player, and takes away one that they have in view. It gives a slow vehicle speed, so nobody needs a run-up. The player chooses its strength, from 1 to 5 (at the start 5, the strongest): I (left on the D-pad; T and I on the halves of the keyboard) goes to the next one, and the settings have a list (option `hillStrength`). Not in a race, and the hills are not saved.
- **Short notes.** The strength of the hill stands at the top right for about 4 seconds, and the note before comes back. They have their own setting (option `shortNotes`, page "World" as the other notes, on by default), so they also show when the other notes are off.
- **Trains start from anywhere beside them, also from the air.** One looks at any part of a train and presses the key of the vehicle (V, or Y on a gamepad): a label at the train says it, with the next station or the direction. During the ride the next station and the speed are on the screen. The same key gets on a train that goes, F (X) flies away from it while it goes on, and two people on the split screen can do it too. Before, one had to stand at an end of the train.
- Near a waiting train and on a train, a line on the screen says what each key does, as in the car. It names the buttons of a gamepad when that was used last. With the help on "none" there are only the label and the short notes, and they name the buttons too.
- The new setting "Speed while you ride a train" (page "World", on by default) hides the speed of the train, also on the split screen. A vehicle always shows its speed.

### New for hosts and people who make objects

- **Objects from the whole world.** `place` of an object has one way to be written for each point: `"map": "lv95"` inside the rectangle of the Swiss coordinates, also just outside the border, and `"map": "wgs84"` with `at` as `[longitude, latitude]` everywhere else. The check refuses `wgs84` inside the rectangle and any other `map`, and says what to write; before, it let them through without a rule, and no game showed them. New in `./tools/object-check`: `placeAt`, `mapFor`, `metresBetween`, `PLACE_MAPS`, `WGS84` and the type `PlaceMap`. The game shows only what stands on its map and leaves the others out, as before.
- **A landmark or an extra object can take the place of plain buildings without a height.** `place.height` is optional with `place.replaces`: the object then stands on the finest ground of the map at its middle, taken once, so it does not move when the ground gets coarser with the distance. Until that ground is loaded, the plain buildings stay. What is solid does not change. Objects with a height stand exactly where they stood. An engine from before leaves out such an object with a note, and shows the others.
- **Made-up and former buildings.** `object.json` has the new optional field `reality`: `outside` and `inside` are `real`, `made-up` or `former`, and `note` says when a former building stood there and what is a guess. Made up or gone outside means `"real": false` together with a `place`; without `reality` the check refuses that as before ([docs/make-an-object.md](docs/make-an-object.md#a-made-up-or-a-former-building)). Objects without the field stay as they are, also in releases. The credits of the game and of a release name such a building, and a real model of the same building is drawn before it. `ExtraObject` and `WorkCredit` have the optional `reality`: a host that builds its own list of extra objects passes it on, or the building looks like a real one. New in `./tools/object-check`: `realityToShow`, `REALITY_WORDS`, `REALITY_KINDS`, `isMapData`, `MAX_TEXT.note`, the types `ObjectReality` and `RealityWord`, and the rule `reality`. A program from before refuses an `object.json` that is made up or gone outside. It also refuses a workshop folder that a newer one filled with such an object (its `objects.json` has version 2 then, else 1 as before): remove these objects with the newer version before a step back to an older one, or use another folder then. A landmark of a host (`landmarks`) must be real outside; give the others as extra objects. But an older page that gets such an entry in `extraObjects` ignores the field, so update the page and the server together.
- **OpenStreetMap as a source.** A source with `"use": "measure"` can have the licence `ODbL-1.0`. A release keeps its author and licence, and the credits name it. `LICENCES['ODbL-1.0']` has `data` and the new `measured`: leave out those with `measured` where you list licences for a part of a model. `isNamedMeasure` says whether the credits must name a measured source.
- **A teleport to one object arrives beside it** when the player walks or flies, on the ground and looking at it, where there is room (else above it): `PluginContext.teleport` has the new optional field `object`, with the size of the object ([viewer/ENGINE.md](viewer/ENGINE.md#teleport)). Without it a player who flies keeps the altitude, as before, and does not see a small object. The page "Credits" uses it for extra objects. Landmarks are still seen from above.

### Better and corrected

- **A teleport with the car to a bridge over a building arrives on the bridge**, with the car. Before, it ended in the air above the building, and the car stayed behind. A building that is higher than the road, for example over a passage, is still seen from above.

## 0.4.0 — 2026-12-29

Turning placed objects exactly, own buildings in the place of plain ones, more for plugins to know about races and the player, objects with non-commercial licences, and underground garages as an experiment. Everything here is compared with 0.3.0. One change is breaking, and only for hosts that earn money and take objects from people.

### What a host must do

- **Breaking for hosts that earn money and take 3D objects from people:** the check of an object now also accepts non-commercial licences (`CC-BY-NC-4.0`, `CC-BY-NC-3.0`, `CC-BY-NC-SA-4.0`, `CC-BY-NC-SA-3.0`); before, it refused them. To migrate, leave these objects out wherever you take or show objects: an upload that you check, the list `extraObjects`, and what `updateObjects` downloads from a workshop. `LICENCES[licence]?.nonCommercial` (`LICENCES` from `./tools/object-check`) is true for them; the lines to copy are in [viewer/ENGINE.md](viewer/ENGINE.md#objects-made-by-others). A host that earns no money has nothing to do.
- **A page and a server with different versions:** an engine from before leaves out an extra object with one of these licences, with a note, and its check refuses it. Update both when you want such objects.
- **Tests that click through the game:** the entry "Objects" of the menu "Edit map" is now "Place objects", in every language. The title of its panel and the name of its close button ("Close the “Place objects” tool") changed with it.

Nothing else: maps need no new build, and saved objects, races, times and settings stay as they are. The format of the placed objects (`checkObjects`) did not change, so a server with an older engine accepts what this one saves.

### New for players

- **Placed objects turn by the street or the building beside them.** A new object within 4 m of a street, a path or the wall of a building stands parallel to it. The yellow handle stops every 45° from there (from north when nothing is near), and three buttons turn an object or a selection by 45° to the left or right, or around. Without the tick at "Align with the street" or "Align with the building" the steps count from north for that object. The handle is now there for small objects too, for example a bench.
- **Shift does the opposite of before** while you turn an object: it turns freely. Before, it switched on steps of 15° from north.
- **Underground garages, an experiment.** You drive or walk down a ramp or stairs, park and come out again, alone or on a split screen. In the viewer on your computer, add `?garages=lugano-piazza-castello` (a real place, measured roughly) or `?garages=straight` (invented) to the address. Traffic, parked cars, ghosts and the small map do not know garages yet.

### New for hosts and plugins

Without the option or the call, nothing changes.

- `garages`: the option for the underground garages, a list of garages as numbers (types `Garage`, `GarageFloor`, `OutlinePart`, `PlaceRow`, `RoundRamp`, `Stair` and `StraightRamp`). Walls of the map that stand in the way in are gone, for the eye and as obstacles. The format can still change in every version. A garage can open a shorter way in a race, so leave the option out where times are compared ([viewer/ENGINE.md](viewer/ENGINE.md#underground-garages)).
- `hidesBuildings` of a `PluginObject`: while the object is drawn, the plain buildings of the map under it are not. They stay solid and are back during a race. `ctx.objects.buildingsUnder?.(id)` says which buildings these are, how large they are and how much of each is under the object (type `BuildingUnder`; [viewer/ENGINE.md](viewer/ENGINE.md#objects-of-a-plugin)).
- The event `raceGatePassed` (type `RaceGatePassedEvent`), each time the vehicle passes a gate of a race before the finish: with `raceAborted`, a host knows how far a run came. As with the other race events, none comes from a race of two people on the split screen.
- `ctx.playing?.()` tells a plugin what the player does now: race, design a race, place objects, drive, ride a train, fly or walk (type `PlayingMode`).
- **Non-commercial models:** you may now make an object from a model with one of the four licences above. Your object must then be non-commercial too. "No derivatives" and no licence are still refused ([docs/make-an-object.md](docs/make-an-object.md)).

### Better and corrected

- Changes to placed objects happen in the order in which the player made them, also while the roads are still being read: a tree or a hedge that waits for them is placed even when Escape follows at once, and Undo takes back the last change, also one that waits. Until then nothing else that is there can be changed, and the panel says that the map is loading; new things can still be placed.
- A player who flies keeps the right height when they are moved several times before the map there is loaded, for example with "See in the game" twice. Before, they stayed about 80 m too high.
- Several things that are turned together keep their place when a line among them would become longer than its limit; before, that line disappeared.
- An object that a plugin shows again with the same `id` and model follows a changed `place.replaces` and `place.height`; before, the first ones stayed.

## 0.3.0 — 2026-12-27

Maps outside Switzerland and across the border, street objects from OpenStreetMap, a livelier picture, touch controls, a split screen for two, a pause with pictures, race leaderboards and several players on one computer. This version breaks some hosts. Everything here is compared with 0.2.10.

### What a host must do

Every breaking change is here, and every other point where a host, its server or a publisher of maps has to do or decide something. The parts after this one repeat nothing of it.

**Breaking**

- **Breaking:** result files (`ResultDoc`, collection `results`) are version 2. The best runs and the last runs are kept for each local player under `players.<player id>`, each in the shape that a version 1 file had at its top level (`PlayerResults`). `checkResult` reads a version 1 file as the results of `FIRST_PLAYER` (`player-1`), and the game writes version 2 at the next finish, so saved times stay. To migrate:
  1. Where you read `doc.best`, `doc.recent`, `doc.bike` or `doc.classes`, read `playerResults(doc, FIRST_PLAYER)` first (or the player that you show).
  2. Give these `PlayerResults` to `raceRow({ results })` and `boardRow`. They no longer take a `ResultDoc`.
  3. When your own store hands out stored files unchanged, pass them through `checkResult` first.
  4. A server that stores results validates with the `checkResult` of this version (an older one rejects version 2) and accepts up to 8 MB for each result file (`COLLECTIONS.results.maxBytes`, before: 512 kB).
- **Breaking:** the class of a race has a third part. `RaceClass` has the optional `realistic` (absent: an arcade run, as all runs from before), `RACE_CLASSES` has twelve classes instead of four (with those of the go-kart, next point), and `classMarker` shows a 🚧. The keys of realistic classes end in `-obs` (`car-obs`, `bike-notrees-obs`) in result files and ghost ids, and a `GhostDoc` has `realistic: true`. `raceReady`, `raceStarted` and `raceFinished` give `realistic`, and `physicsModified` is also true for a realistic run. To migrate: a leaderboard stores and ranks `realistic` as a part of the class and gives it back in its `class`es, or it counts only runs without it. A server that validates results and ghosts needs the checks of this version.
- **Breaking for hosts that keep race times:** the go-kart drives races, in classes of its own. `VehicleKind` is `'car' | 'bike' | 'kart'`, and the race events, results, ghosts, leaderboard queries and race rows can have `vehicle: 'kart'`. To migrate ([viewer/ENGINE.md](viewer/ENGINE.md#the-go-kart-in-races)):
  1. Search for every place that tells `car` from `bike`. Code such as `vehicle === 'bike' ? … : …` would save a time of the go-kart as one of the car.
  2. Accept `kart` in the check of runs, results and ghosts, in the database and in the leaderboard, or refuse it: return `false` from `beforeRun`, and ignore the race events with `vehicle: 'kart'`.
  3. In a check for impossible times, take the limits from `RACE_LIMITS[vehicle]`, with room for slopes and ramps.
  4. Update the server before the page or together with it: `checkGhost` of an older engine refuses a ghost of the go-kart, and an older page shows rows of the go-kart as the car's.
- **Breaking:** `Options` has 20 new fields. A host that builds a whole `Options` object itself spreads `DEFAULT_OPTIONS`, or adds `xmasEdition: false, snowing: false, night: false, treeSeason: 0, showRemoved: false, parkedCars: 1, guardrails: true, roadHumps: false, trains: true, realisticRaces: false, showRaceStarts: true, carModel: 'coupe', bikeModel: 'motocross', carPaint: -1, bikePaint: -1, kartPaint: -1, kartSound: 0, treeDetail: 0, grassDetail: 0, sky: true`.
- **Breaking:** types that got wider. `GameOptions['house']` is `HouseOptions | HouseSource`, and `interior` of a house is `boolean | string`: check this where you read them. `Collection`, `Layer` and `SlotName` have new members: complete your own lists of them. A test double of `GameHandle` needs `holdInput`, `openPicture`, `shownExtraObjects` and `benchmark`, one of `PublishedStats` needs `busy`. Only a host that builds an `S3Store` or a `LocalStore` of `./tools/storage` by hand must add `presignPut`; `ObjectStore` is as before.
- **Breaking:** `./tools/publish` no longer exports `checkPackagePath`. There is no replacement in the package; a host that used it keeps its own copy.

**The page of a host**

- **Copy these files** from `viewer/public/models/` to `./models/` of your page, next to the sounds. `aircraft.glb` shows the parked aircraft of airports; without it the stands are empty. The folders `vehicles` and `landmarks` are only needed with the options `vehicles` and `landmarks`. A copy of the `sounds/` folder needs its new files too; without them the go-kart has only the two engines made in code.
- **Content Security Policy:** models with textures (landmarks, extra objects, a house, `tryObjectPlugin`) need `blob:` in `connect-src` and `img-src`. The origins of your own files, for example the URLs of a house, must be in `connect-src`.
- **Licences:** the menu at the top right has the page "Credits", with the sources of the map and the works by others that the engine ships. Keep it reachable for your players, or show the same content on a page of your own with `creditsPage` (`./credits`): licences such as CC BY ask for the credit. Add your own works with the option `credits`. The engine reads `CREDITS.md` with an import that ends in `?raw`, so the bundler must know it, as Vite does.
- **Credits of the map:** on the map there is one short line now, "© swisstopo · © OpenStreetMap contributors · Credits", in place of the list; the page "Credits" has every notice word for word. They are those of every block of a world, and change when a block joins. When you have data under the ODbL to offer, say where with `creditsSections`. A host that shows them itself reads `PublishedWorld.credits` again in a `watch` listener. Show the whole text of `attribution`: it can name cantons, OpenStreetMap, Copernicus and ESA.
- **Phones:** add `viewport-fit=cover` to the viewport meta tag to use the whole screen of a phone with a notch. Put nothing of your own in the lower corners of a touch screen while the player plays ([viewer/ENGINE.md](viewer/ENGINE.md#phones-and-tablets)). A phone starts on the graphics quality `lowest`; a host that wants another one passes `visit.quality` (fixed for the visit), or writes `{"version":1,"options":{"quality":3}}` under the key `yourmap.settings.v1` of the settings storage (the player can change it).
- **The name in the help** is "Swiss Drive Auto" now (before: "Your Map, Your Rules"). Set `gameName` when the help has to show your own name.
- **The menu:** the button at the top right is always a menu now (before: a gear that opened the settings): your pages, "Settings", "Credits", your actions. It is on the map too. Look once at your own entries of `menu.actions` when they are chosen on the open map: a screen of your own needs `holdInput`, so that its keys do not move the map, and must lie over the map. A `<dialog>` with `showModal()` does; any other needs a `z-index` above 2100.
- **The loading screen** (`loading`): `done` comes a little later than before, when the picture near the player is finished, at most 30 s after the player could start.
- **The pause:** the player can stop the world at any moment, also in a race. Decide if runs with `paused: true` in `raceFinished` count in your leaderboard, and hide your own boxes outside the container while it has the class `game-paused`, if they would be in the picture ([viewer/ENGINE.md](viewer/ENGINE.md), "The pause").
- **Saved pictures:** the sources of the map are not in the picture. Put the text `credits` of the slot `pause.picture` beside each one that you publish, as the terms of the map data ask for. The file holds the place where it was made: ask the player before you show it. A server that makes pictures smaller or converts them removes the recipe; write it again with `writeRecipe` if you want to keep it. A page that takes dropped images itself must handle the drop before the game does (`preventDefault` in the capture phase).
- **The split screen:** a host that puts its own boxes over the 3D view can hide them while the container has the class `split-screen`. A `beforeRun` that is only for one player looks at the new, optional field `together`.
- **Your own stylesheet:** check rules for `#help`, `#help-pad` and `#drive-keys` (they are in the new left column `#hud-left`, and `#drive-keys` is no longer inside `#drive`), for the × of the settings page (its classes are `panel-close settings-close`), for `#stats-copy` (now `.position-copy`, a small icon in both boxes), and for the engine's fields and buttons on small screens.
- **Tests that click through the game:** the race list opens from the button "Races" (before: "Show races"), the road styles from the menu "Edit map". The settings open with the button at the top right and then "Settings". A race's row has only start, teleport and route: your buttons of `races.raceActions` are in the race's box, so click the race's name first, then the button in `.race-picked` (of `PluginButton.place` only the new `'first'` has an effect: the button is in the row too). `#stats` is no text with line breaks any more; read its rows (`.stats-row`).

**User data and servers**

- **New collections:** `COLLECTIONS` has `roads`, `objects`, `players`, `benchmarks`, `routes` and `houses`. A server that lists the collections itself accepts those whose features you use: `roads` with `roadStyles: { store }`, `objects` with `placedObjects`, `houses` with both `house` and `userStore`, `players` with `features.localPlayers`, `benchmarks` and `routes` with the benchmark. `validateDoc` checks them all. Keep `houses` private: it holds the position of a real house.
- **Stored settings and the last place:** a server that checks them itself accepts the go-kart: the option `vehicle` can be 2, the options `kartPaint` and `kartSound` are new, and the last place can have the `mode` `kart`. An older engine reads `vehicle` 2 as the motorbike.
- **Two tabs:** for `roads` and `objects`, call `assertReplaces(stored, next)` (`./user-data`) in the transaction of the write and answer 409 when it throws. Without it two tabs can overwrite each other.
- **`list`:** the game reads `roads`, `objects` and `houses` only when `list` of the collection names the document, so your store must implement `list` as documented.
- **Road styles in a storage of the page** (`roadStyles: { mapId, storage }`): the document is now under the key `yourmap.roads.["<mapId>","<document id>"]`. A storage that accepts only certain keys has to accept it. Styles from before are copied into it once, and their entries stay.
- **`features.localPlayers`** is off for hosts. Turn it on only for a store that stays on the player's computer, because the names of the players are kept there.
- **Leaderboards:** store `build` of `raceFinished` with each time and give it back in the `BoardEntry`; then the game marks times from another build of the map. A server that rebuilds result files field by field keeps `build` and `buildBest`. `RACE_RULES_VERSION` stays 1, but on the same map some arcade times can be faster than the old ones: over the islands of roundabouts, through tunnels that meet, and over tracks, paths, squares and car parks, which are as fast as paved roads now (the go-kart reaches 130 km/h on a track). Decide about the old times and ghosts of races that lead over such ground, since they are slower than what can be driven now.
- **Names of races:** a host where players publish races checks the name on its server with `raceNameProblem` ([viewer/ENGINE.md](viewer/ENGINE.md#names-of-public-races)).
- **`GET /packages.json`** of the local servers gives the name of the furniture file, or `false`, in `interior` (before: `true` or `false`).
- **Storage on another origin:** send the CORS headers with error answers too, and `Access-Control-Expose-Headers: Retry-After`. Without them the player reads "Connection lost?" for a server that is only busy. Your own source or resolver throws `LoadError`s, so that the engine knows the reason.
- **Objects in the way of races:** the race build does not know landmarks on free ground and extra objects with a `collision`. All players of a race need the same list and the same version of the engine. Look at the races near an object when you add, move or remove it.
- **Objects of the workshop** (`./tools/workshop`): translate the notes by their `kind` (`unknown`, `nothing`, `file`, `standard`, `blocked`, `withdrawn`, `gone`). The server of the files must answer 404 for a file that does not exist. A host that uses `openRelease` and `verified` itself calls `listWithdrawn` before each release and leaves out these models. Update all programs that write to the same folder together: one without the list of withdrawn models drops it from `objects.json`.

**Publishers of maps**

- **Update the engine first,** then build or publish maps with these tools. An older engine opens new maps, but it draws low underpasses as arches with the ground inside, motorway tunnels too wide and roads with counted lanes dark and without lines, and it does not know the walls, so its players race without them.
- **Name the new layers:** `publish` takes `walls` by itself when a block has it, but `objects` and `rails` only when `--layers` names them.
- **Blocks with OpenStreetMap data** (built with `--osm`, or across the border) are new, and their layers are under the ODbL. `publish` uploads the source files behind these layers too and names them in the block index: `credits.licences[]` with `layers` and `data` (types `LayerLicence` and `SourceDataFile` of `./tools/publish-format`). It needs the data folder of the build: `--data-dir`, `swisstopoDir` in `publishBlocks`, or the fourth argument of `planBlock`. A host that serves such a block must:
  1. show the whole credit text;
  2. let people download the layers in `licences[].layers` and the files in `licences[].data` (`fileKey(sha256, name)`), free of charge, without further terms or a technical lock (a login is allowed), and link them, for example on its credits page;
  3. keep these objects while it serves a revision that names them, also when it cleans up its store or copies blocks into its own;
  4. offer its own version of the build tools when it changed them.
- **Blocks with the cadastral survey:** `publish` adds the credits and terms of GE, TI, UR, ZG and ZH and stops for every other canton ([the reasons](tools/blocks/README.md#data-sources-and-credits)). Build a block with another canton without `--survey` when you want to publish it. In a block built before, it replaces the plain credit of the survey, so the block need not be built again for that.
- Blocks of swisstopo data only are published as before.

**The repository**

- The new address is https://github.com/SwissDriveAuto/swiss-drive-auto (before: `firepol-ai/your-map-your-rules`). GitHub forwards the old one. In a fork or a clone: `git remote set-url <remote> https://github.com/SwissDriveAuto/swiss-drive-auto.git`. In a repository with the engine as a submodule: change `.gitmodules` and run `git submodule sync`. The package keeps the name `your-map-your-rules`, so no import changes.

### New options, plugins, handles and exports

Without the option, slot or call, nothing changes, if the entry says nothing else. What a host has to do for them is in the part above.

**Game options**

- `extraObjects`: 3D objects of the host that are not in the map, as a list or as a function that is asked for the area around the player. Each entry has the fields of `object.json`, the address of the model and its SHA-256. A preview is not solid, is marked on the screen and is gone during a race. `GameHandle.shownExtraObjects()` gives those that are drawn, for credits. Types `ExtraObject`, `ExtraObjects` and `ObjectArea` ([viewer/ENGINE.md](viewer/ENGINE.md#extra-objects)).
- `landmarks`: models that take the place of plain buildings on a Swiss map, or stand on free ground, with `landmarkFolder` and the types `LandmarkSource` and `LandmarkEntry` ([viewer/ENGINE.md](viewer/ENGINE.md#landmarks)). Nine come with the engine, among them castles, a covered bridge and the football stadium of Lugano, where people can walk up a ramp into the stands. For those in the place of buildings, collisions, routes and the race build do not change. Pass `landmarks: [landmarkFolder('./models/landmarks/')]` to show them.
- `vehicles`: cars and motorbikes from model files, with `vehicleFolder` and the types `VehicleSource` and `VehicleEntry` ([viewer/ENGINE.md](viewer/ENGINE.md#vehicles-from-files)). Two come with the engine. Pass `vehicles: [vehicleFolder('./models/vehicles/')]`; without it there are only the built-in ones.
- `placedObjects: { store }` (type `PlacedObjectsStore`): the player places objects on the map with **Edit map → Objects**. There are football pitches, courts, hockey rinks, skateparks, running tracks, a table for table tennis, three pools and twelve pieces of playground equipment; street furniture (benches, bins, lamps that light the ground at night, a bus stop, a clock, a fountain and more); trees, shrubs, flower beds and rocks; fences, hedges and posts; things for a patio (a terrace, a shed, a pergola, a gazebo, garden furniture, a parasol, a barbecue, a trampoline and more), with two ready groups. Many of them can stand along a line or fill an area, with a disorder that stays the same after each load. The tool puts no tree, shrub or hedge on a road, and a placed tree stops no vehicle. Several things can be moved, turned, aligned, copied and deleted together, made a group that can be made invisible, and kept to place them again. Things have colours, never stop anybody and are hidden in races. `new MemoryUserStore()` as the store lets players try it without saving ([viewer/ENGINE.md](viewer/ENGINE.md#placed-objects)).
- `roadStyles` also takes `{ store, copyFrom? }` (types `RoadStorage` and `RoadStore`), which saves the styles in a user store. The new format does not depend on the start block or on the edge numbers of a build: styles show from every start block, and after a rebuild that kept the road. The document also holds the zebra crossings that the player adds, moves or hides ([viewer/ENGINE.md](viewer/ENGINE.md#road-styles)).
- `house: { resolve, interior, manifestSha256? }` (type `HouseSource`): the host gives the URL of each file of the house, for example a signed one. The files are checked, and the game starts without the house when one fails ([viewer/ENGINE.md](viewer/ENGINE.md#a-house-from-your-own-storage)). `interior` can also be the name of the file; `true` means `interior.glb`, or `furniture.glb` when the manifest lists only that one. `npm run house -- checksums <dir>` writes the sizes and hashes into the manifest of the house.
- `features.localPlayers`: several players on one computer. The start panel names the driver, a click on the name opens the dialog "Players" (choose, add, rename, merge), and P picks the next player. Each player has their own best times. The ghost of a race is the fastest run of all of them. It needs a user store.
- `credits`: the host's own works on the page "Credits" (type `WorkCredit` with `note`, `kind` and `object`, the id of a landmark or extra object, which gives it a button that takes the player there; type `WorkKind`, export `worksCredits()`). `creditsSections` adds sections of the host, and `creditsTop` something of its own at the top, such as a logo ([viewer/ENGINE.md](viewer/ENGINE.md), "The credits").
- `lastPlace`: saves where the player is, in a storage of the host. `readLastPlace` reads it, and `start` accepts it, so that a reload brings the player back: in the same vehicle, on foot or flying, also on a bridge or in a tunnel. `mode` is `car`, `bike`, `kart`, `walk` or `fly`. Types `LastPlace`, `LastPlaceStore` and `PlaceMode` ([viewer/ENGINE.md](viewer/ENGINE.md#the-last-place)).
- `pictureLogo`: the address of a logo for the corner at the bottom left of saved pictures. Without it a picture is the scene alone. A logo that is not there after three seconds is left out. `gameName` is also the start of the file names.
- `loading`: the optional method `jump(label)` of `LoadingScreen` (type `JumpScreen`) shows the host's screen while a jump waits for a place that is not loaded, until the picture near the player is finished. On the split screen it gets a second argument `text`, a whole sentence to show in place of the name of a place; a screen that ignores it still works. Without `jump` the player sees the world while it loads, as before ([viewer/ENGINE.md](viewer/ENGINE.md#jumps)).
- `versionText`: a short text, for example a commit hash, in the title row of the frame-rate box.
- `features.settingsFile: false` leaves out the buttons "Export settings" and "Import settings".
- `features.helpNote: false` leaves out the note at the first start that says which key shows all keys, for a host that says it itself.
- `gameName`: the name at the top of the help (default "Swiss Drive Auto"). Without a house the help names no house keys.
- `dataMessage`: the host's own text for the messages while map data is on its way (types `DataMessage` and `DataMessageKind`).

**Plugins and slots**

- `tryObjectPlugin()`: players drop a GLB or the zip of an object on the game, place it, and find it again after a reload. It stays in their browser. Types `OwnObject` and `OwnObjectStore` ([viewer/ENGINE.md](viewer/ENGINE.md#try-an-object)).
- `PluginContext.objects` (type `PluginObjects`): a plugin shows 3D objects of its own, always as previews. An object of `show()` can have `insteadOf`, the id of an extra object of the host: while the new one is drawn, the old one is neither drawn nor solid; in a race the old one is there (type `PluginObject`). When a preview of `extraObjects` and an object of a plugin replace the same building, the plugin's one is drawn.
- `PluginContext.teleport({ e, n, heading, label })` takes the player to a place as the map does (type `TeleportTarget`).
- The event `raceAborted`, with a `reason`, when a run ends without a finish. After each `raceReady` comes either this or `raceFinished`. Types `RaceAbortedEvent` and `RaceAbortReason`.
- The event `splitScreenChanged` (`{ on, racing }`, type `SplitScreenChangedEvent`) says when two people play and when they race. No event tells of the race itself, and nothing is in the slots `race.startPanel` and `race.finished` then ([viewer/ENGINE.md](viewer/ENGINE.md#events)). `ctx.position()` is that of the first person.
- Slot `pause.picture`: content beside "Save" that gets the picture (a `Blob`), its format, the notices of the map's sources (`credits`) and its recipe. Types `PausePicture`, `PausePictureTools` and `PictureFormat` ([viewer/ENGINE.md](viewer/ENGINE.md), "Pictures of the pause").
- `handle.openPicture(picture)` and `PluginContext.openPicture` open a saved picture, from a file or a `PictureRecipe`, and say what is different or missing. Types `OpenPictureResult`, `OpenPictureProblem`, `PictureDifference` and `PictureDifferenceKind` ([viewer/ENGINE.md](viewer/ENGINE.md), "Opening a picture").
- `PluginContext.position?()`: where the player is. `PluginContext.showOnMap?(area)`: opens the map on an area.
- Slot `menu.pages`: pages of the host in a menu at the top right. They stand above "Settings". On the gamepad, Menu then goes from the settings to the menu. `PluginContext.openMenuPage?(id)` opens a page from code.
- Slot `menu.actions`: entries of the host in the same menu that run something instead of opening a page: `{ id, title, run() }` (type `PluginAction`).
- Slot `races.stats`: plays, the typical time of all players and the last play for the races of one drawn page (one call for each page). The races list then has the column Plays.
- Slot `races.leaderboard`: the host's `LeaderboardSource` and extra tabs for the dialog "All times" of a race. Without it the dialog shows the results of this computer.
- A button of `races.raceActions` can stand first in the race's row, before Start, and beside the race's name in the race editor: `place: 'first'` of `PluginButton`; `emphasis: true` gives it a yellow border that glows softly. `buttons` is also called for the rows of the list.
- `ownRace` of a `TabRace` names the race in the player's store that it is a copy of; then its box has the buttons of "My races" too, which act on the saved race. `isPublic(race)` beside `buttons` in `races.raceActions`, and `deletesForGood: true` of a `UserStore` that has no trash, make the question of "Delete" say what happens to the race ([viewer/ENGINE.md](viewer/ENGINE.md#plugins)).
- `places` of a `TabRace` says where a race is; then the search of the list finds its towns, and there is a filter "Canton". Types `RacePlaces`, `EndPlace` and `PlaceName`, also in `./user-data` ([viewer/ENGINE.md](viewer/ENGINE.md#plugins)).
- `handle.holdInput()`, and `holdInput?` in the plugin context: the keyboard, the mouse, the gamepad, touch and the VR controllers do nothing while the host's own screen is open. It returns the release ([viewer/ENGINE.md](viewer/ENGINE.md#a-screen-of-your-own-over-the-game)).
- `handle.benchmark(options)`, the event `benchmarkFinished` and `?benchmark=`: a fixed flight, town drive and fast drive with a frame report, a sweep that gives the cost of each kind of object, and recordings that can be run again. `?antialias=0` switches the antialiasing off. The key binding `record` has no default key. Exports `publicBenchmark` and `SWEEP_ITEMS`, types `BenchmarkOptions`, `BenchmarkReport`, `BenchmarkHeader`, `BenchmarkPart`, `BenchmarkRow`, `SweepRow`, `SweepItem` and `BenchmarkFinishedEvent`. `npm run benchmark` runs it headless and compares reports ([viewer/ENGINE.md](viewer/ENGINE.md#benchmark)).
- New icons for `PluginButton.icon`: `copy`, `done`, `restore`, `resetSize`, `board`, `group`, `ungroup`, `inLine`, `evenly`, `keep`, `merge`, `crossing`, `hide`, `menu`, `restart`, `map`, `walk`, `car`, `bike`, `exit`, `open`, `road`, `gas`, `brake`, `handbrake`, `history` and `splitScreen`.

**Races**

- `raceTable` builds the races table for a host's own tab (types `RaceTableItem` and `RaceTableOptions`). `memoryLeaderboard`, `rankBoard`, `openingClass`, `BOARD_PAGE_SIZE` and `BOARD_MANY_PLAYS`, with the types `RaceStats`, `RaceStatsLoader`, `LeaderboardSource`, `BoardCategory`, `BoardEntry`, `BoardQuery` and `BoardPage`, help with leaderboards.
- `raceFinished` gives `build`, the build of the map for each block of the run. `raceRow` takes `build` and gives `otherBuild` and `buildBest`. `compareBuilds`, `mapBuild` and `RACE_GROUPS` with the types `RunBuild`, `RaceBuild` and `RaceGroup` compare them (`./engine` and `./user-data`; `isRunBuild` in `./user-data` only). Results and maps without ids are read as before and mark nothing.
- The optional method `UserStore.raceSummaries(query?)`, or `GET <base>races?summaries=1[&box=…]` on a server: the game then reads summaries at the start instead of every race. A store without it works as before, and saved races need no migration. `MemoryUserStore`, `HttpUserStore` and the local server have it. In `./user-data`: `raceDigest`, `checkDigest`, `digestLv95`, `inQuery`, `boxText`, `parseBox` and the types `RaceDigest`, `RaceBox` and `RaceQuery` ([viewer/ENGINE.md](viewer/ENGINE.md#summaries-of-races)).
- `raceReady` and `raceStarted` give a `fromGate` equal to the number of run gates (`runGates(race).length`) for a test drive from a ramp after the finish.
- `RACE_LIMITS`: top speed and acceleration of each vehicle in a race (`./engine` and `./user-data`). `isVehicleKind` in `./user-data`, `vehicle` in the event of `beforeRun`, and `kartTopSpeed` in `physics` of the race events.
- `raceNameProblem(race)` says why a name should not be shown to other players (letters that the countries of the race do not use, emoji, web addresses and more), `tidyRaceName(name)` makes accents, spaces and dashes normal, and `raceNameProblemText(problem)` is the sentence in the player's language. The race editor shows it as a hint; any name can still be saved.
- `./race-places` with `racePlaces`, `settlementsOf` and `PLACES_VERSION` computes the places of races ([viewer/ENGINE.md](viewer/ENGINE.md#the-places-of-a-race)). `RaceDigest` has the optional field `way`: a store that keeps summaries makes them again with `raceDigest`, or a race of the player has its places only after it was read.
- `BoardEntry` has the optional field `splitScreen`, which the engine sets for times of the split screen.

**Loading**

- `LoadError` with the types `LoadFailure` and `LoadFailureReason`. `PublishedError` is now a `LoadError`, and its `failure` has the reason. A `TileSource` can have `joining` (the block that is being opened near the player) and `retry` ([viewer/ENGINE.md](viewer/ENGINE.md#messages-while-the-map-loads)).
- A `TileSource` that opens blocks can have `openShare(e, n)`, for the progress while a block opens, and gets an optional third argument in `near(e, n, within)`. `PublishedWorld` has both.
- After a 429 or 503 the engine's sources pause all requests as long as `Retry-After` says, at most 60 s, then try one first. `PublishedStats.busy` counts these answers.

**Other exports**

- `blockName(id)`, `blockFullName(id)` (with "Ticino" in place of "TI") and `blockPlaces(id)`: the name of a block of the Swiss map, for example "Como, Mendrisio, Chiasso · TI, Italy". Where you show ids of blocks yourself, use them ([viewer/ENGINE.md](viewer/ENGINE.md), "Names of blocks").
- `controlText(action, { storage, gamepad, layout })`, `CONTROL_ACTIONS`, `readKeyboardLayout`, `useLocale` and the types `ControlAction` and `ControlTextOptions`: the player's own keys and gamepad buttons as text, also before `startGame` ([viewer/ENGINE.md](viewer/ENGINE.md#the-players-keys-as-text)).
- `playerResults`, `FIRST_PLAYER` and `PlayerResults` in `./engine` and `./user-data`.
- `./credits` with `./credits/style.css`: the short line and the page of the credits for pages without the game, such as a sign-in or a public page (`creditLine`, `creditsPage`, `worksCredits`, `gameLocale`, `useLocale` and the types `CreditDataset`, `CreditLineOptions`, `MapCredits`, `CreditsPageOptions`, `CreditsSection`). `./engine` has the first two as well.
- `./settings`: the format of the player's settings without browser code, so that a server can check and keep them (`fromStored`, `toStored`, `DEFAULT_OPTIONS`, `SETTINGS_VERSION` and the types `Options`, `Settings` and `StoredSettings`).
- `./municipalities`: `municipalityAt({ e, n })` gives the name, the canton and the country of a place, for servers and pages, `countryAt({ e, n })` the country alone, abroad too, and `readBorders` the borders ([viewer/ENGINE.md](viewer/ENGINE.md#the-municipality-of-a-place)). `npm run blocks -- municipalities` makes its data.
- `knownFields(collection, checked)` of `./user-data` removes the fields that a race, a draft, a result or a ghost does not have, and writes each date again as `toISOString` does, for servers that store documents of strangers. The validators keep unknown fields, as before.
- `readRecipe`, `writeRecipe` and `checkRecipe`, the class `RecipeError` and the types `PictureRecipe` and `RecipeProblem`, also in `./user-data`: the text inside a saved picture with all that is needed to make it again. A `TileSource` can give its `revisions` for it ([viewer/ENGINE.md](viewer/ENGINE.md), "The recipe of a picture").
- `./tools/storage`: `presignPut` signs an address for the upload of one file (types `ObjectUploads`, `UploadFile` and `UploadRequest`), `receiveLocalObject` takes it for a folder as storage, and `getBytes(key, maxBytes)` stops at a size ([tools/storage/README.md](tools/storage/README.md#uploads-by-somebody-else)).
- New in `./user-data`: `RESULT_VERSION` and `ResultDoc`; `checkPlayers`, `PLAYERS_FORMAT`, `PLAYERS_ID`, `PlayersDoc` and `Player`; `checkObjects`, `OBJECTS_FORMAT`, `ObjectsDoc`, `ObjectItem`, `PlacedObject`, `PlacedLine`, `PlacedArea`, `ObjectGroup` and `SavedGroup`; `checkRoads`, `ROADS_FORMAT`, `RoadsDoc`, `RoadChange`, `StyleChange`, `StylePart` and `Stretch`; `assertReplaces`.
- `./tools/object-check`: the check of 3D objects that people make for the map, for a page and for a server, without Node imports. `./tools/object-check-folder` (`checkPath`) checks a folder or a zip on the disk and uses `node:fs`. On the command line: `npm run object -- check` and `npm run object -- show` ([docs/make-an-object.md](docs/make-an-object.md)).
- `./tools/workshop` and `./tools/workshop-format`: a server downloads 3D objects of the workshop into a folder, all of them or those of a list file, checks each, and reads them there without a connection. `updateObjects` also deletes what the workshop has withdrawn; when the list of the withdrawn models cannot be read, it ends with an error and changes nothing. `listWithdrawn`, `parseWithdrawn`, `WITHDRAWN_FORMAT`, `WITHDRAWN_KEY` and the type `WithdrawnFile` are for hosts that read releases themselves. The host sets the address, there is no default. On the command line: `npm run workshop` ([tools/workshop/README.md](tools/workshop/README.md)).

### The map format and newly built maps

**To get everything of this part,** build your maps again. For blocks, in this order:

```sh
npm run blocks -- download --blocks <ids> --yes                              # the swisstopo data, when it is not on the disk
npm run blocks -- download --survey --blocks <ids> --yes                     # the cadastral survey, where a canton gives it freely
npm run blocks -- survey-cut --blocks <ids> --yes                            # cut version 8
npm run osm:import -- cut --osm <country>.osm.pbf --blocks <ids> --out data  # the extract of OpenStreetMap, needs osmium-tool
npm run blocks -- osm-cut --blocks <ids> --yes                               # additions version 19
npm run blocks -- build --blocks <ids> --survey --osm --yes                  # all layers
```

- Without `--layers`, `build` makes all layers: `terrain`, `imagery`, `buildings`, `roads`, `far`, `map`, `ground`, `address`, `objects`, `rails` and `walls`. It builds only what changed; `imagery` stays out unless you give `--aerial`. Build neighbouring blocks together, with the same options and the same extract.
- Give `--survey` and `--osm` at every build of a block, or it loses what came from them. A build with `--osm` refuses additions of another version than 19, a build with `--survey` cuts of another version than 8.
- A block without a cut of the survey, or with a canton that does not give it freely, is built without its data. The log says so.
- To keep the map that you use, copy the blocks to another folder and build there with `--map-dir` ([tools/blocks/README.md](tools/blocks/README.md#rebuild-some-layers)).
- A world of one canton or square: `npm run setup -- --canton <code> --yes` again makes everything that needs only swisstopo data. `npm run map:world -- --canton <code> --osm` adds OpenStreetMap, after `osm-cut` for its blocks. The survey needs blocks.
- To publish: `npm run blocks -- publish --blocks <ids> --to <where> --layers terrain,ground,buildings,buildingsFar,roads,roadLines,map,tunnels,walls,objects,rails --data-dir <folder> --yes`.
- For blocks that you do not build again: `npm run blocks -- race-build --yes` writes only the ids of the race build into them. Publish them again; only the manifest and the index are new.

**What is true for all entries:** maps that are built already load and drive with this version, and look as before in the points below until they are built again (only the lines of motorways and lanes are a little wider). An older engine skips the layers, kinds and fields that it does not know; update it first all the same, for the reasons above. Where the roads, the terrain, the ground, the walls or the objects of a block change, its race build changes too, so times from before are marked. Each entry names its layers, and "OSM" or "survey" when it needs `--osm` or `--survey`.

**Where maps can be**

- Maps outside Switzerland: `npm run osm:import` makes the source files of a square anywhere from OpenStreetMap, Copernicus and ESA data ([tools/osm-import/README.md](tools/osm-import/README.md)). A world manifest's `crs` can be a local frame with its `projection` (a transverse Mercator: `lat0`, `lon0`, `e0`, `n0`). The location line and links then show the right latitude and longitude, and the Swiss outline and national places are left out. A package from open data can also be in LV95. The credits name the data that was really used.
- Maps across the Swiss border: `osm:import strip` joins open data to the Swiss data without a step, and the roads go on. The map and the minimap show the national border (line class `border` in the map tiles, optional `map.border` in the manifest). `publish` accepts these blocks.
- Facade materials `block` (code 6) and `town` (code 7) in `_FACADE_SHAPE` for maps with open data. An older engine does not know them.

**New in the manifest**

- `raceBuild`: short ids of the roads, the tunnel portals, the terrain, the buildings, the ground, the walls and the objects of each block. Race results name them. The group `objects` counts in realistic races only, `ground` in every race.
- `survey` (per layer the cantons and dates of the cadastral survey) and `osm` (per layer the days of the extracts). Neither is part of the race stamp. `osmFiles` is for the publisher only and is not published.
- `objects`, `rails` and `walls`, the new layers.
- A package without roads and ground, but with a map, an address line or fitted terrain, names swissTLM3D in its `sources`. Races made before stay valid.
- The place overview of a store has the optional `attribution` and `licences`, and the result of a published block its `credits`.

**Roads** (layers `roads`, `terrain`, `ground`, `map`, `address`)

- Lanes (OSM): motorways and streets have the lanes that OpenStreetMap counts, with their lines and even changes where a lane begins or ends. Motorways have slip lanes at exits and entries, arrows, and barred areas (gores) at exits on both sides and where one parts into two or two become one ([tools/map/README.md](tools/map/README.md#lanes)). The hard shoulder is as wide as the survey has it, or missing, and the ground beside a motorway is asphalt (survey).
- Newer roads (OSM): junctions that were rebuilt after the last revision of swissTLM3D have the roads of OpenStreetMap ([tools/map/README.md](tools/map/README.md#newer-roads)).
- Measured widths (survey): roads and the halves of divided streets have the width that the survey measured, and change it without a step (`width` of the road lines, with the width of the class in `classWidth`).
- Divided streets, expressways and motorway ramps lie in the middle of their carriageway, as motorways did before. Two carriageways at different heights no longer cover each other. A start, a gate or a ramp of a saved race beside such a street can lie up to 5.5 m off its middle.
- Roundabouts have their real size and place, and one width all around. The ring was up to 5 m too far in. Check races with a gate or a start on a ring in the race editor. Build neighbouring blocks all with the survey, or all without it: else a roundabout at their common edge is twice in the route graph.
- Motorways and ramps keep their surveyed heights where the terrain model is not the road. A ramp has the height and the tilt of the road that it joins as long as the two overlap. Short ramps have no sudden rise, and a road is level across at a tunnel mouth. Routes no longer enter a roundabout through its exit.
- Bridges get narrower evenly before a narrower road (optional `taper` in the road lines), so no wheel falls at the edge. Short pieces of road at the edges of map tiles are no longer missing.
- Tunnels (with the layer `buildings`): room for two lanes, a tube of its own for each bore of a motorway (optional `walkway`), and low underpasses as concrete boxes with a flat roof (optional `roof`). A tunnel that splits into two bores has no sharp bend there, and roads that are not open yet are left out.
- The road lines say where their width and lanes come from (`widthSource`, `lanes`, `source`).

**The ground** (layer `ground`)

- Pavements beside the streets of towns, by a rule ([tools/map/README.md](tools/map/README.md#pavements)); with the survey the real pavements, traffic islands, squares and paved yards. With OSM also mapped squares, pedestrian areas and street-side parking.
- Vineyards, with rows of vines near the player and bands farther away. The areas are mapped, the rows are a guess (one more plane, header flag 4) ([tools/map/README.md](tools/map/README.md#vineyards)).
- The lawn of public parks (OSM; one more plane, header flag 2).

**Street objects** (layer `objects`, OSM, [tools/map/README.md](tools/map/README.md#street-objects-layer-objects))

- Pedestrian crossings, street lamps, traffic lights, benches, fountains and bus stops. They take the place of the guessed ones where they are mapped. All but the crossings stop a vehicle in a free drive and in realistic races.
- Speed tables, humps, bumps and cushions. The vehicles go up and down on them in realistic races, and in a free drive with the setting "Roundabouts and road humps".
- Parking beside the streets and in car parks, with white lines, lanes and a free way in (kinds `parking-space` and `parking-street`). Parked cars have three shapes. Places that a rule laid have `guessed: ["place"]`.
- Sports: football pitches, courts for basketball, several sports, handball, tennis, volleyball and beach volleyball with their fences, hockey rinks, skateparks with made-up ramps, and running tracks (kinds `pitch`, `pitch-fence` and `running-track`). They are only a picture.
- Parks and playgrounds: paths, flower beds and equipment (kinds `park-ground`, `flower-bed` and `play-item`), with the layer `ground`. They are only a picture.
- Airports, with the layers `ground`, `roads` and `buildings`: runways, taxiways, holding lines, aircraft on the stands, lights by night, windsocks and fences, terminals, hangars, control towers and boarding bridges ([tools/map/README.md](tools/map/README.md#airports)). A car drives on the paved ground as on a road. The fence stops a vehicle in every race, and in a free drive when the guardrails do.

**Other layers**

- `walls`: walls beside the roads with the slope behind them (survey), and guardrails, concrete barriers and noise barriers, also along every motorway where none is mapped (OSM; the layer is then under the ODbL). A vehicle slides along them. They are solid in every race, but an arcade race has no walls on traffic islands and in roundabouts. In a free drive the setting "Guardrails and walls" counts, and those on islands stand only with "Roundabouts and road humps". A block without a cut of the survey gets the large walls of swissTLM3D from a build with `--survey` ([tools/map/README.md](tools/map/README.md#walls)).
- `rails`: railway tracks in 3D with ballast, sleepers and bridge decks, and the way of the trains. Tracks stop no vehicle and are not in the race build ([tools/map/README.md](tools/map/README.md#rail-paths-layer-rails)).
- `buildings` and `far`: churches and chapels have tall windows and clocks on their towers. Their walls have a negative facade length, and an older engine draws them plain. Outside Switzerland the same look comes from OpenStreetMap, there also with bell towers.

**The tools**

- `build --layers <a,b>` builds only some layers of a block. The build makes missing files of the hidden folder `.cache` again, or stops and names the layers to build too, instead of losing buildings.
- `npm run blocks -- publish` (and `publishBlocks`) reads `catalog.json` again for up to 15 seconds when the storage still returns the version before, instead of stopping at once. The message says if the storage is behind or if somebody else wrote the catalog ([tools/blocks/README.md](tools/blocks/README.md)). The option `wait` is for tests.
- House packages: `import-sh3d` writes the furniture of the drawing to `furniture.glb`. `build` adds doors that open, windows and railings, joins walls at their corners with a mitre, and knows roofs of the new type `sloped`. Older plans stay valid; build the package again to get this. `"fillOpenings": false` in `plan.json` keeps the empty holes (a house whose `interior.glb` has doors keeps them unless the plan says `true`), and `"railing": false` on a stair leaves out its railings. Meshes with `solid: false` in their extras do not stop the player. Upload `furniture.glb` with the package after `house checksums` ([docs/house-schema.md](docs/house-schema.md)).
- The object standard has `place.height`, `place.replaces`, `place.clears`, the collisions `replaced` and `ramp` (up to 24 shapes), the kind `vehicle`, materials that shine by night and, for sources only, the licence `LicenseRef-swisstopo`.

### Small things and fixes

A host has nothing to do for these. They work with every map, if the entry says nothing else.

**Playing**

- Touch controls: on a device whose first pointer is a finger, a touch shows a stick, pedals and a few buttons to walk, drive and race, and the map moves and zooms with fingers. The panels fit a phone. A mouse and a desktop see no change.
- **Split screen for two people** ([viewer/README.md](viewer/README.md#split-screen)): both drive or fly on one computer, with gamepads or one keyboard. Each has a name, a vehicle, a colour, a minimap that shows the other one, and a map with a destination and a teleport of their own. Each can leave the vehicle to fly and get in again. The browser remembers names and vehicles in the `settingsStorage` of the host (`yourmap.split-people.v1`), nothing in the user store.
- **Races for two on the split screen** ([viewer/README.md](viewer/README.md#races-for-two)): both start together after a countdown, each with their own gates, time, place and gap, and at the end there is one result. The best times are kept by the names of the split screen (`yourmap.split-times.v1` in the `settingsStorage`). "All times" also shows them, with a small mark, when the host gives no leaderboard.
- **Pause with a free camera:** J, the Pause key, RB on the gamepad or "Pause" in the menu stops the world, hides all boxes and lets the player move the camera around the vehicle. Then the game goes on from exactly the same state.
- **Save a picture in the pause,** as PNG in four formats: the whole screen, 1.91:1, 1:1 and 9:16. The file carries its recipe, and the box tells the player that it holds the place. Dropped on the game, or chosen in the box for pictures, it shows the same view again, with the own graphics settings or in the best quality. It lies over the game: nothing of the player is changed, and a race waits under it.
- Arcade and realistic races. In an arcade race, the default, parked cars, street lamps and street furniture are gone from the start line to the finish (by night the lamps shine, but stop nobody). The setting "Realistic races" keeps them as obstacles.
- Settings for the picture: "Xmas Edition" (snow), "Snowing", "Night", "Season of the trees", "Tree detail", "Grass" and "Clouds and haze". They change neither the driving nor the times.
- Settings for the vehicle: the model and the colour of the car and of the motorbike. A click on the colour opens web colours, a colour picker and a field for a code or a name. The physics, the race classes and the leaderboards stay the same.
- A third vehicle: a go-kart, 130 km/h, very direct, with a soft slide in fast curves. It drives races in classes of its own. When much of a race leads over open ground, the driver of the go-kart is told before the start. It has four engine sounds to choose from (Settings → Driving and sound → Go-kart engine): two made in code and two recordings. The action `engine-sound`, without a default key, goes to the next one. A sound pack can be for the `kart` ([viewer/public/sounds/README.md](viewer/public/sounds/README.md)).
- The picture moves evenly at high speed, on the road and in the air: the vehicle, the cameras, the headlights and the ghost are drawn between two steps of the physics. The physics, the race times, the records and the ghosts are the same as before. The chase camera is as far behind the vehicle at every frame rate; with a screen faster or slower than 60 Hz it is up to about a metre nearer or farther than before at top speed. In a flight over a bridge it no longer jolts.
- The riders of the motorbikes wear a closed racing helmet. The rider of the red one also wears a Santa hat while "Xmas Edition" is on.
- Settings for free drives: parked cars (many, few, none; the default is few), guardrails and walls that stop the vehicle (on), roundabouts and road humps (off), and trains (on).
- Trains on maps with the layer `rails`: they wait at the stations near the player. On foot at one end of a train, V starts it and gets off, and Space stops it. They stop a vehicle and a walker, and are gone during a race.
- The player can place the house by hand (**Edit map → Your house**) with the mouse, the keys or the gamepad. On foot in a house the location line names the room.
- The gamepad opens the map in a vehicle: D-pad up, also in a race. Players can change it in Settings → Gamepad ("Map while driving", the action `drive-map`), which says where a button works: walking, flying or driving. Who had given D-pad up to something else in a vehicle keeps that.
- One golden mark is on the chosen button in the question box, the menu and the boxes of the split screen; the left stick, the D-pad and the keys move it.

**The map and the races list**

- The menu **Edit map** holds the tools that change the map. The road tool says what a clicked road is, selects a whole change to edit or reset it, and lists the changes. Players add, move and hide zebra crossings.
- **Races** opens the list, with the number of the player's races. The box "This area" lists only the races that start on the part of the map on screen; it is on for "My races" and starts off in the tab of a host. The search finds races by town and ignores accents, and there is a filter "Canton", for "My races" on maps in LV95. A picked race shows its whole course.
- The setting "Show race starts" (`showRaceStarts`, on) hides the starts in the world and on the minimap, and the start panel. A race that the player chooses still shows them.
- A race's row in the list has only start, teleport to the start and route to the start. A click on its name opens its box with all other actions, among them the dialog "All times". The box after a finish shows for every counted finish, with the race's name. A best time from another build of the map is marked.
- The search takes a position: a pasted link (`?at=E,N,height,heading`) or coordinates. Copied links hold the height above the terrain. A teleport into a gap between blocks waits for the block, or says that there is no map.
- A teleport to a building or a landmark arrives in the air, 30 m above its highest point; who walked or drove flies then. The start of a race and a name from the search stay on the ground.
- A teleport during a race ends the race and goes there; no time is saved. While a race is on, the map shows only the box of the race, and a click chooses a point (not in a test drive). `goToStart` of `ctx.races` ends a race too, instead of resolving false.
- The race editor moves through the points with First, Previous, Next and Last. "Test from here" works on a ramp after the finish of a sprint. Its texts no longer say that buildings can be removed.
- The race editor stays on the map during a test drive, with a line at its top that has the button "End test". Changes go into the edited race; the running test keeps the course that it started with.
- An automatic name of a race takes only the first of two names of a place ("Winterthur | Winterthour").
- The map does not mark removed trees and buildings by itself. The tool "Remove object" has a box for it, and so has the setting `showRemoved`.
- The settings page "Saved maps" and the messages show the names of the blocks. The block with the player is the first, and a click on a name shows it on the map.

**The picture**

- Clouds, a haze, moving water with glints and leaves that move, at medium and high quality. Trees with natural shapes at every quality; their places and trunks are as before.
- The generated trees beside the roads are lower outside races, so that one sees more of the mountains while driving. In a race, from the line to the finish, and in the race editor and its test drive, they have their full size; their places and trunks are the same everywhere, so all times, records and ghosts stay valid ([viewer/README.md](viewer/README.md#ground-game-look), "Lower beside a road"). Pictures that a host compares in its own tests can differ.
- At medium and high quality, roads above 1,900 m have clouds too, and the farthest mountains are blue and a little darker than the sky.
- Facades with depth, reflections and curtains, roofs with relief, calmer asphalt, and paving slabs. Grass, kerbs and zebra crossings, and car paint that mirrors the sky, at medium and high.
- Doors stand on the ground and the ground cuts no window, also on steep streets, in Swiss maps that are built already ([viewer/README.md](viewer/README.md#facades)). The fronts of the houses keep their windows farther down a street, and by night the lit windows light the ground before them.
- High halls have more bands of windows, a lower part in a second colour, or stripes and columns. Modern blocks have twelve quiet wall colours instead of four, and loggias on half of them. Walls with a step in their top edge have windows up to the real edge. No map has to be built again ([viewer/README.md](viewer/README.md#facades)).
- Parked cars and street lamps along the streets of towns, at every quality. They stop the walker and the car while tree collisions are on.
- Pedestrian crossings are yellow in Switzerland and Liechtenstein, white elsewhere.
- Road tunnels have light walls, walkways and lamps by day too, and from 150 m on emergency exits, phones and signs.
- The same picture takes less time to draw, also with thousands of placed objects. The curtain at the end of the map shows only from near.

**Driving**

- **The driving changes outside races:** a bump or a crest lifts the car and the motorbike uphill and on the flat too, as much as downhill. Small unevenness of a road does not. A race, from the line to the finish, and the test drive of the race editor keep the jumps from before ([viewer/README.md](viewer/README.md#driving), "Taking off").
- **Free driving stays fast on grass, dirt and gravel:** 90 to 100 % of the speed on a paved road, before about 40 to 60 % with the car. Very steep ground holds a vehicle back as before. In a race, open ground is slow, as before ([viewer/README.md](viewer/README.md#driving), "Grounds").
- **In a race, tracks, paths, squares and car parks are as fast as paved roads,** for every vehicle; only open ground beside them is slow. On paved roads and on open ground every step of the physics is as before. A track or a path counts 1.25 m beyond its edges. The vehicle of every race waits for the ground layer of the map, and a new build of it marks the times of every race (`compareBuilds`).
- **A race that counts has only its own ramps on the road.** Ramps of other races with "Always show its ramps in the world" are back after the run.
- A vehicle or a walker on a road over a low underpass stays on that road. Where two roads cross at different heights, the vehicle stays on the one at its wheels. Where tunnels meet, no wall stands in the way.
- Roundabouts are clear: no tree and level ground on the island. Arcade races are always so and realistic ones never; a free drive follows the setting.
- The line of a route, the points of the race editor and the start of a test drive are in the middle of the carriageway on motorways, divided streets and ramps. Race gates, start markers and ramps follow the ground while finer tiles load, and stand on the right one of two roads over each other. What counts as passing a gate is as before.

**Messages and panels**

- Calm messages while map data is on its way. "Connection lost?" shows only when the browser is offline or a file had 3 network errors in a row. After 3 tries, a published file that is missing or broken no longer holds the vehicle.
- The boxes on the screen no longer cover each other, and the help scrolls. Everything that can be closed has a title row with a × on its right.
- The box with all the keys is closed at the first start: the default of "Key help on screen" is "Driving keys only", also for players who never changed it. H opens it, and a short note says so.
- The frame-rate box is wide and low, with the title "Frame rate & position". A small icon after the coordinates copies the position.
- The buttons at the bottom of the settings page are "Export settings" and "Import settings".
- The settings page has the tab "Graphics", and writes numbers in the player's language with their unit. Up to 700 px wide each control is under its label.
- The page "Credits" names every source of the map with its notice word for word, the works by others and the software. It names the aerial imagery and the building addresses only when the game loads that layer. A landmark that is in the map has a button that takes the player above it; it is grey where the area is not in the map yet.

**Commands**

- `npm run benchmark -- run` has the option `--parked-cars many|few|none`. Compare reports made with many parked cars, the default until December 2026, with a run with `--parked-cars many`.
- `npm run play -- [name]` starts the game in a map built on this computer and opens the browser.

## 0.2.10 — 2026-12-19

Review fixes. Not breaking.

- A plugin tab's races (`races.tabs` `races()`) are moved into the map's frame before their flags, routes and estimates are drawn, as `addShared` stores them: a race made from another block of the map no longer shows its flag kilometres away.
- The start turns round by itself only when the start or the gate after it is placed or moved; a rename or a colour keeps a heading set by hand.
- Saving a race whose course changed ends a run of the old course, and says so when its old best times could not be removed instead of saying they restarted.
- A race's name in the races list is reachable with the keyboard (Tab, then Enter or Space opens its box).
- A world without a map layer keeps the data credits over the 3D view.
- `stampDiffers` accepts a dataset listed without years.

## 0.2.9 — 2026-12-19

Not breaking.

- Saving a race whose course no longer races like the saved one (`sameLayout`: another kind or number of laps, other ramps, the start or the finish moved or turned, the road length changed beyond the tolerance) moves the player's own best times and ghosts of that race into the store's trash: the edited race starts with no best time. A rename, new colours or a checkpoint moved a few metres keep them. New `timesRestart(before, after, measure)` in `race-course.ts` (not exported from the engine).

## 0.2.8 — 2026-12-19

Not breaking.

- The races list's row actions always stay on one line; the panel is up to 960 px wide with the table and never narrower than the table at its narrowest, the other columns wrap.
- The map's credits sit under the scale at the bottom right and wrap beside the keys help instead of running under it.
- Race designers: a pencil beside the race's title in the editing box renames it, like a click on the title.
- Race designers: a start that faces away from the gate after it turns round (180°, along its street) when the start or that gate is placed or moved.

## 0.2.7 — 2026-12-19

Not breaking.

- The `race.finished` box hides itself while it is empty, so an entry may remove its element after rendering (for example once it knows it has nothing to say) without leaving an empty box on screen.

## 0.2.6 — 2026-12-19

Races list polish. Not breaking.

- The data credits line shows on the map screen (M) only, with the source's terms links; over the 3D view only when there is no map.
- `stampDiffers` (the races list's "made on other data"): a world of map blocks lists the years of the blocks loaded, so only a new year of a dataset the race was made on counts, not years missing because fewer blocks are loaded.
- The races list's column and counts are "Checkpoints" (what they count), in every language.
- The races panel is wider with the table, never scrolls sideways (the actions wrap when it is narrow) and has thin dark scrollbars.

## 0.2.5 — 2026-12-19

Races list: tabs with the same table, leaderboard columns, filters, actions in the race's box. Not breaking for hosts that use the documented options; a host that switches over every `TimeCell.kind` meets one more kind (`median`).

- `PluginPage.races()` and `first` (`races.tabs`): a tab's races (`TabRace`: `{ doc, owner?, board?, start(), goToStart(), buttons? }`) are shown in the table of "My races", with its search, filters, pages, flags and box; a `first` tab stands before "My races", and the list opens on it while the player has no race of their own.
- `races.board` slot and `BoardClass`: the leaderboard of the player's own published races; the table then has a Best column (the board's best per class). The player's own column is now called "My best".
- The list's time filter (under 2 minutes, 2–4, …, more than 10; the time column: the player's typical time, all players' median or the estimate) and kind filter (a sprint or one lap, 2 laps, 3 laps, more than 3), on the tab line. `inTimeBand`, `inLapBand`, `TIME_BANDS`, `LAP_BANDS`, `boardRow`, `boardBests`.
- A race's row keeps the actions used most (Start, Teleport to start, Route to its start, the plugins' row buttons, Duplicate, Edit); Delete and the buttons with `PluginButton.place: 'box'` are in the race's box, which a click on the race's name opens (also for a race without a start). "Really delete?" has a × that keeps the race.
- `ctx.races.refreshList()`: draws the races list again.
- The map's Teleport, Clear and Centre are icon buttons (new icons `clear`, `centre`), with the same tooltips.

## 0.2.4 — 2026-12-19

Course and layout of a race, for leaderboards that survive small edits. Not breaking: new exports and a new `ctx.races` method.

- `courseOf`, `courseKey`, `withPresentation`, `courseLength`, `drawnLength`, `sameLayout`, `LAYOUT_MOVE_TOLERANCE`, `LAYOUT_LENGTH_TOLERANCE`, `LAYOUT_TURN_TOLERANCE` and their types (`./engine` and `./user-data`): what of a race changes a time (its course) and what does not (its name and colours), its road length, and whether a changed course still races like the old one (start and finish within 10 m, length within 10 m). See "Course, presentation and layouts" in `viewer/ENGINE.md`.
- `ctx.races.courseLength(race)`: a race's road length on the loaded map, once the road graph is there.

## 0.2.3 — 2026-12-19

The races list as a table. Not breaking: new exports.

- The races list on the map is a table: name, kind (with the length), gates and ramps, time, the player's own best per category, actions. The time column shows the player's typical time (the median of the last runs kept) of the category played most, and the estimate, in its own colour, only before the first run. On a narrow screen kind, gates and best fold into a second line.
- While the list shows, only the races of its current page have start flags, and the map fits them on "Show races", a page change and a search.
- `classMarker({ vehicle, trees })` and `RACE_CLASSES`: the category marker (🚗🌲, 🚗, 🏍️🌲, 🏍️) and its label in the game's language.
- `raceRow({ race, results?, estimate? })`, `TYPICAL_RUNS` and the types `RaceRow`, `RaceRowInput`, `ClassTimes`, `TimeCell`, `RaceClass`, `ResultDoc`: the list's row as data, for a host's own lists.

## 0.2.2 — 2026-12-19

The races list's actions as icons. Not breaking: a new optional field.

- `PluginButton.icon`: a plugin's race action may be a small icon button (an engine icon name, or an `<svg>` string), shown with the engine's own on the right of each race's row; without it the button stays a text button.
- The races list has no Rename button and no name field any more: a race is renamed by clicking its name in the editor, and names are unique per player (a taken name gets the next free number).

## 0.2.1 — 2026-12-19

Race designer fixes. Not breaking.

- A test drive can start from behind a ramp (the designer's "Test from here" with a ramp selected): `raceReady` and `raceStarted` then carry `fromGate`, the run gate after the ramp, as for a test drive from a gate.
- A test drive from a gate always faces the way the race goes there (within 45° of the gate's heading, behind its line); before, a route or line arriving from beyond the gate could turn the car round.

## 0.2.0 — 2026-12-19

The game in thirteen languages. Breaking: one export renamed (below).

- Every player-visible text comes from a catalog in English (`en`, the default and the fallback), Italian, French, German, Spanish, European Portuguese, Romanian, Romansh, Russian, Albanian, Serbian in Latin script (`sr-Latn`), Lithuanian and Turkish; `viewer/src/i18n/README.md` says how texts are written and a language is added, `GLOSSARY.md` holds the terms.
- `startGame({ locale })`: the language of the game's texts, fixed by the host (no picker then); undefined: the player's choice, else the browser's first supported language, else English. The settings page has a language picker (with a `settingsStorage` and no `locale`): an edited race's pending draft is written first, the choice is stored under `LANGUAGE_KEY` (`yourmap.language`) and the page reloads; when either cannot be saved nothing changes and the page says why. English is bundled; another language loads as one chunk when chosen.
- `PluginContext.locale`: the language a plugin shows its own texts in.
- `raceProblemText(race)`: why a race cannot be driven, in the game's language, for a host's screens (`playable` stays English, for servers).
- New exports from `./engine`: `LOCALES`, `LOCALE_NAMES`, `DEFAULT_LOCALE`, `isLocale`, `gameLocale`, `storedLanguage`, `saveLanguage`, `activeLocale`, `LANGUAGE_KEY`, and for a host's own catalogs `translator`, `format`, `formatList`, `matchLocale`, `acceptLanguages` with the types `Locale`, `Messages`, `Plural`, `Message`, `Catalog`, `Params`, `Translate`. The pure ones are also the package export `./i18n` (no DOM), for a server.
- **Breaking:** `SAVED_MAPS_NOTES` (a string array) is now `savedMapsNotes()`, returning the notes in the active language. Migration: call the function where the constant was read.
- `SavedMapsError.message` and `SaveProgress.error` are player texts in the active language (the English wording is unchanged).
- Distances use the language's decimal mark ("4,3 km"); units stay.

## 0.1.12 — 2026-12-19

The whole country's towns in the map's search and on the map. Not breaking: a new option and fields.

- `startGame({ countryPlaces })`: the URL of a places file with an LV95 `origin`; the engine's own `ch-places.json` (package export `./engine/ch-places.json`, written by `npm run blocks -- overview`) holds every municipality as a town ranked by its population, the settlements and localities of at least 20 inhabitants, stations, boat piers and cable cars of Switzerland (about 13,000 places, 172 KB gzip). The search finds the places neither the loaded area nor the place overview lists (by name, within 1.5 km): where the world can reach them (`TileSource.reaches`, or inside its extent) choosing one teleports there; elsewhere the hit is `noMap`, listed as "no map yet", and choosing it shows the place on the map's outline with a message, without a destination. Their names are drawn on the map like the loaded area's (the biggest towns from the farthest zoom). The local app passes its `ch-places.json`.
- A teleport more than `TELEPORT.noMapBeyond` (1 km) beyond the extent of a world that says what it reaches, to a point it cannot reach, is refused with "No map there yet" instead of being kept at the edge.
- `readStops` (tools): the public transport stops of a GeoPackage, split out of `readPlaces`.

## 0.1.11 — 2026-12-18

Search the whole published map, see the whole country on the map, and teleport to blocks not open yet. Not breaking: new optional fields, options and methods.

- Catalog `places` (`./tools/publish-format`): the place overview of the active blocks, an `IndexedFile` (`files/<aa>/<sha256>.json`) holding a places file with an LV95 `origin` (x east, z south of the block grid's north-west corner) and the revisions it was made from (`blocks`). It keeps settlements, localities, stations, boat piers and cable cars, not stops or streets. `publishBlocks` writes it after the blocks when the active revisions changed (`placeOverview: false` skips it), reading the blocks' published place indexes from the store; `publishPlaceOverview(store, active)` does the same for a host that decides the active revisions itself (and keeps its own catalog). `buildPlaceOverview` and `placesInFrame` are exported from `./tools/publish`. A block whose place index cannot be read is left out.
- `PlacesFile.origin` (optional): the LV95 point a places file's x and z count from; a package's own `nav/places.json` has none.
- `TileSource.reaches?(e, n)` and `TileSource.overviewPlaces?(signal)`: a world that grows says whether it can grow to a point, and gives places beyond the loaded area in the world frame. `PublishedWorld` implements both from the catalog (`reaches`: an open block, or an active block of the catalog or the pinned release that was not left out and is not waiting to be retried; the overview keeps only such places).
- The map's search lists the overview's places no joined block lists, marked "not loaded yet"; choosing one teleports there. A teleport to a point the world can reach beyond its extent is no longer kept inside it: the player (flying too) is held there up to `TELEPORT.farHoldMs` (60 s) while the block opens and loads, and put back where they were if it never does.
- `startGame({ outline })`: the URL of an overview map file (`yourmap-overview`; the engine's own `ch-overview.json` is exported as `./engine/ch-overview.json`). The full-screen map draws its canton outlines, lakes, motorways and main roads outside the loaded area, may be panned and zoomed over the whole country, and a point chosen there can be the destination and a teleport target. `TileSource.loadedAreas?()` gives the loaded areas as LV95 rectangles (`PublishedWorld`: its open blocks); without it the world's extent counts as loaded. The local app passes its `ch-overview.json`.
- The resolver is asked for the place overview without `block` and `revision` (it belongs to no block), never in the same call as a block's objects, so a resolver that refuses it fails only the overview. `PublishedWorld.open` starts reading it at once, in the background lane, so a URL handed out with the catalog (as the index URLs of a hosted catalog) is still fresh. A resolver that signs per block revision must resolve it another way; if it leaves it out or refuses it, the search covers the loaded area only, as before.

## 0.1.10 — 2026-12-18

The race rules version, for leaderboards. Not breaking: new exports.

- `RACE_RULES_VERSION` (1): exported from `./engine` and `./user-data`. A change that alters how fast a run can be (physics, the race top speed, tree collision, gate crossing, the race clock) raises it, so a host that keeps leaderboards ranks only times made under the same rules and old times stay on their own board. Version 1 is the rules since 0.1.5.
- `runGates(race)` is also exported from `./user-data`: a server counts the gate crossings a finished run must report (laps included) without browser code.

## 0.1.9 — 2026-12-18

Shared races, a hold before a counted run, and the course corridor. Not breaking: everything is new.

- `PluginContext.races` (`PluginRaces`): `addShared(race)` makes another player's race playable read-only (start flag, start panel and Start like an own race's; never saved, edited, renamed or deleted; not in "My races" and not flagged on the map; its best times and ghosts are the player's own, kept in the user store under the race's `id`, which the plugin sets as a slug that cannot be one of the player's own), `removeShared(id)`, `goToStart(id)` (teleport to a start and show its start panel) and `start(id)` (the Start button's flow). Until the game has a user store and its world, `addShared` answers why not. `RaceSummary.shared` marks them in `Races.list()`.
- `PluginContext.beforeRun(hook)` (`BeforeRunHook`, `BeforeRunEvent`): hooks asked before every counted run (not a test drive, not a restart) is put on the start line; the run waits, and a hook resolving `false` cancels it. For loading what the course needs first. A hook that throws is logged and the run goes on.
- `GameOptions.start` may be a function: called once, after the world's manifest has been read, it returns the start point (or undefined for the default). A host whose source opens on its first read, after a sign-in, decides the start from what it learned meanwhile (a link to a race starts next to it).
- `raceCorridor(race, margin = CORRIDOR_MARGIN)`: circles in LV95 covering the course (start, checkpoints, finish; a circuit back to its start) widened by a margin, for `PublishedWorld.preload`.

## 0.1.8 — 2026-12-18

User data formats for servers. Not breaking: a new package entry and a clearer error message.

- New package entry `your-map-your-rules/user-data` (`viewer/src/user-data.ts`): `COLLECTIONS`, `isCollection`, `validateDoc`, `checkRace`, `checkResult`, `playable`, `isSlug`, `LIMITS`, `RACE_FORMAT` and the types `Collection`, `StoredEntry`, `RaceDoc`, `PackageStamp`, without the browser code of `./engine`. A server that stores races for players imports it to accept exactly what the game writes.
- `HttpUserStore` errors carry the server's message also when it answers `{ error: { code, message } }`, not only `{ error: "text" }`.

## 0.1.7 — 2026-12-18

- Optional `GameOptions.roadStyles` loads a per-user road style layer. Hosts grant editing by supplying a storage writer. Existing hosts keep their current behaviour.

## 0.1.6 — 2026-12-18

Resolver objects name their block revision. Not breaking: two optional fields.

- `PublishedObject.block` and `PublishedObject.revision`: the block revision whose index lists the object the resolver is asked for. A hosted service that signs URLs per revision needs them, because a world of several blocks shares one resolver and a file's key does not say which block it belongs to. `baseUrlResolver` ignores them.

## 0.1.5 — 2026-12-17

Race classes. Not breaking: a new payload field, and the existing fields keep their types.

- `RaceStartedEvent.trees` and `RaceFinishedEvent.trees`: the trees stand (drawn, their trunks stop the vehicle). With `vehicle` they are the run's class: best times and ghosts are kept per class. In `raceFinished`, `trees` is true only when the trees stood from the clock's start to the finish.
- Races ignore the top speed and tree collision settings: `physics` in race events always has both top speeds at 300 km/h (`RACE_TOP_SPEED_KMH`, exported) and `treeCollisions` equal to `trees`; `physicsModified` is now `!trees`. A leaderboard that counted only `!physicsModified` runs keeps working and can now rank the class without trees too.
- In races every building stands: buildings removed from the map no longer hide there, and the race designers no longer remove buildings.

## 0.1.4 — 2026-12-17

Saved maps (Download Map / Manage Maps). Not breaking: everything is new or optional.

- `SavedMaps` over a `PublishedWorld`: `download(block, revision?)` saves a block revision completely (quota checked first, persistent storage asked for, every file checked against its hash, in the background lane), `pause`, `remove`, `clear`, `blocks({ check })` (area, size, saved revisions, progress, updates available, eviction found), `estimate()`, `onChange`. Records in IndexedDB (`indexedDbSaved`, `memorySaved`); `SavedMapsError` with a `reason`; helpers `revisionObjects`, `unreferenced`, `formatBytes`.
- `savedMapsPlugin(saved)`: the "Saved maps" settings page; `SAVED_MAPS_NOTES`, the notes it shows players.
- `ContentCache.delete` (optional): `openContentCache` and `memoryContentCache` have it; a cache without it keeps removed maps' files.
- `PublishedSource.fill(paths, onProgress?, { signal, verify })` (loads files into the cache in the background lane; `verify` reads back and checks cached copies) and `keepIndex()`; `preload` uses `fill`. `PublishedWorld.catalog`, `storeId`, `sourceFor(block, revision?, indexSha256?)` (a revision on the world's queue and cache without joining it), `opened(block)` and `remember(block, revision, indexSha256)` (the revision that plays offline). Offline, `PublishedSource.open` prefers the revision saved complete (`savedRecordKey`) to the one opened last.
- `idbStore` writes resolve once their transaction has committed.

## 0.1.3 — 2026-12-17

Neighbouring blocks in the browser. Not breaking: everything is new or optional.

- `PublishedWorld` (a `TileSource`): a published map of several blocks played as one world, in the frame of the start block. `PublishedWorld.open({ catalog, resolve, start?, release?, neighbours?, reach?, runner?, cache?, records?, … })`. A block joins when the player comes within `reach` (default 10 km) of its square: its index and manifest are read ahead in the background lane, and the engine adds its tiles without a restart. Files in a block's own frame are shifted, and the road graph and places merged, in a Web Worker (`defaultRunner`; `inlineRunner` runs them on the calling thread; `workerRunner(make)` takes your own worker). `release` pins the revisions of the blocks played (a shared race's), and only those blocks join. `revisions` gives the revisions played, `blocks` the state of each block tried, `preload` opens the blocks an area reaches into first, `stats` counts all blocks' reads.
- `TileSource.near(e, n)` and `TileSource.watch(listener)` (optional): a source whose world grows; a listener added after the world grew hears its manifest at once (the engine adds only what it does not have). The engine tells it where the player is every half second and adds the tiles of the grown manifest it hears (terrain, buildings, roads, road lines, tunnels; the map, routes and address lookup cover the larger area).
- The engine draws the edge of the world's data: a translucent curtain on each side of a block with no block next to it (not published, not reachable, or on another grid), with an invisible floor beyond it, also in a gap between blocks.
- `PublishedSource.open` takes `share` (another source of the same store: one download queue, cache and counters), `offline` (the caller could not reach the catalog) and `background` (the index in the background lane); `indexSha256` and `worldManifest()` are public.

## 0.1.2 — 2026-12-17

Streaming published maps. Not breaking: everything is new or optional.

- `PublishedSource` (a `TileSource`): plays a block published by `npm run blocks -- publish` from any storage. `PublishedSource.open({ catalog, block, resolve, revision?, indexSha256?, cache?, records?, batchWindowMs?, batchSize?, concurrency? })`; `resolve(objects, signal, { renew })` gives the URLs (`baseUrlResolver(base)` for a static server or a public bucket; a hosted service passes its signing API). `preload(areas, onProgress, { signal, kinds })` loads LV95 circles into the cache; `stats` counts cache hits, downloads, bytes, renewals and hash failures. Files are kept in Cache Storage by their SHA-256 (`openContentCache`, `CONTENT_CACHE_NAME`, `memoryContentCache`), the index seen in IndexedDB (`indexedDbRecords`, `memoryRecords`).
- `TileSource.credits` (optional, `SourceCredits`): a source that knows its data's credits; the engine shows the text and links to the terms pages.
- The engine retries tiles that failed to load (2 s, doubling up to 30 s); a vehicle whose terrain or roads are not loaded waits with a note, and Retry once a file failed.
- Performance marks `yourmap:first-frame` and `yourmap:drivable` (measurements).
- After review, the same day: `PublishedSource.open` plays the cache only when the catalog cannot be reached (no connection, 5xx); a refused (401, 403) or missing catalog and an active revision without `indexSha256` are errors. Cached files are checked against their hash, `preload` counts a file as done once it is kept in the cache, and hashing works without Web Crypto (plain http on a LAN).

## 0.1.1 — 2026-12-17

- `GameFeatures.addresses` (optional, default on): off, the engine ignores the package's address layer (location line, building addresses as map destinations, removal labels). Not breaking: hosts that pass no value keep the layer.

## 0.1.0 — 2026-12-17

First versioned API.

- `startGame(options)` with the options of the engine split (container, tile source, house, user store, settings storage, features, start point, visit options, loading screen) and `plugins`.
- Plugins: `GamePlugin` with `setup(ctx)` returning an optional dispose; the context gives events, slots, the user store, the settings and notes.
- Slots: `beforeStart`, `settings.sections`, `races.tabs`, `races.raceActions`, `race.startPanel`, `race.finished`, `hud.corner`.
- Events: `worldReady`, `raceReady` (on the start line), `raceStarted` (drove off, the clock started), `raceFinished`, `teleported`, `settingsChanged`.
- Package exports: `./engine`, `./engine/style.css`, `./engine/map.css`.
- Breaking against the unversioned engine split: `GameFeatures.blockPicker` is removed; the local app adds the block picker link with a plugin (`viewer/src/local-plugins.ts`).
