# Free 3D models: what we reuse and what we build

Decisions for the object tasks [#24](https://github.com/firepol-ai/your-map-your-rules/issues/24) and [#47](https://github.com/firepol-ai/your-map-your-rules/issues/47) to [#56](https://github.com/firepol-ai/your-map-your-rules/issues/56), for house furniture and for landmarks ([#85](https://github.com/firepol-ai/your-map-your-rules/issues/85)). Research for [#131](https://github.com/firepol-ai/your-map-your-rules/issues/131), December 2026. No model of this list is in the repository yet.

**In short:** build in code what the player can resize or bend (pitches, pools, fences, paths). Load a small glTF file for what has a fixed, complicated shape (vehicles, animals, a slide). The object catalogue therefore supports **both**.

## Choices for the owner

The work can start with the recommended answers. Say so if you want something else.

1. **One look or a mix?** Recommended: one look, simple shapes in plain colours, like our own cars and benches. The realistic models of Poly Haven stay out of the map: they need 10 to 100 times more data.
2. **Models made by an AI generator?** Recommended: yes, but only where nothing else exists. The site Mint offers its models as CC0, and says that an AI made them. This list uses it for seven things (for example the excavator and the spring horse).
3. **Vehicles that look like a real type?** Recommended: use only models without a badge or a name. Remove what is left in the texture. This is why the well-made van of Sweet Home 3D, which shows the star of its maker, is not in the list.

## How the catalogue loads objects (for #24)

Each object type has one builder of one of two sorts:

| Sort | Use it for | How |
|---|---|---|
| **Code** | A size, length, height or number that the player sets; simple shapes | A function that takes the size and the options and returns the geometry, with the colours in the corners, like `benchGeometry` in `viewer/src/street-furniture.ts` |
| **File** | A fixed shape that is hard to write in code | A `.glb` file, loaded with the `GLTFLoader` that the game has, only when the first object of this type comes near |

Rules for the catalogue:

- Both sorts give the same result: a list of parts, each with a geometry and a material. The rest of the game (placing, drawing, saving) must not know the sort. Draw many equal objects as one instanced mesh for each part, as the street furniture does.
- Saved objects store the type id, the place, the size and the options, never a file name. A file can then be replaced, or a code shape can become a file, without a change to saved maps.
- While a file loads, or when it is missing, show a plain box of the object's size and write a warning to the console. The picker and the placing must work without the file.
- A file object is scaled evenly, or has a few preset sizes. Free width and length are for code objects only.
- Colour variants: the material named `paint` takes the colour of the object; other materials keep theirs. `parkedCarGeometry` (`paint` and `trim`) works like this.
- Pull request 1 of #24 (catalogue and one pitch) needs the code sort only, but write the interface for both. Add the file loader in pull request 2, with the frame pool and the table tennis.

## Rules for the files

- **Place:** `viewer/public/models/<name>.glb`. The game loads them from `./models/` beside the page, as it does with `./sounds/`. A host must serve this folder: write this in `viewer/ENGINE.md` and `CHANGELOG.md` with the first file. The player downloads only the files of objects that are near.
- **Credit:** one row in [CREDITS.md](../CREDITS.md) for each file, CC0 too. `works-credits.test.ts` fails without it.
- **Share-alike:** a Free Art License or CC BY-SA model stays its own file. Do not merge it with others.
- **Shape:** metres, y up, the front towards −z, the origin on the ground in the middle. Most sources use other units or look towards +z.
- **Content:** no skeleton, animation, camera or light, and no hidden parts. One mesh, at most three materials. Prefer colours in the corners to a texture. Only a colour texture: no normal, roughness or metal maps.
- **Compression:** no meshopt, Draco or KTX2, so **we need no decoder**. With the city bus, plain is 166 kB, plain sent with gzip 54 kB and meshopt 41 kB. This gain is too small for one more library. WebP textures are fine: three.js reads them without an extra.

### Limits

Proposed from the shapes we have (bench 108 triangles, parked car 1,220, street furniture at most 200) and from the tests below. The shadows draw each object up to two more times.

| Kind | Triangles | Texture (longest side) | File |
|---|---|---|---|
| Small things placed in numbers: bench, bin, cone, fence panel, bale | 600 | none, or 64 px | 40 kB |
| Playground, pool, table tennis, garden, clock, fountain | 1,500 | 256 px | 120 kB |
| Animals, bicycles, motorcycles, charging stations | 2,500 (motorcycle 3,500) | 256 px | 200 kB |
| Vehicles, trailers | 3,500 | 256 px | 200 kB |
| Single large things: crane, excavator, pylon, tower, chapel, cable car cabin | 5,000 | 256 px | 300 kB |
| House furniture, each piece | 1,000 | 256 px | 80 kB |
| Landmark (one building) | 20,000 | 2 × 1024 px | 2 MB |

An object of more than 1,500 triangles that can stand in numbers (vehicles, animals) also needs a simple far shape of at most 200 triangles. Thin lattices (pylon, crane, antenna) need thicker, simpler bars in the distance, or they shimmer. Measure the frame time in the replay of each task; the limits may change then.

### Make a file smaller

[glTF Transform](https://gltf-transform.dev) does it in one command. Run it outside the repository; it is no dependency of the project:

```sh
npx @gltf-transform/cli optimize in.glb out.glb --compress false --simplify true --simplify-ratio 0 --simplify-error 0.004 --texture-size 256 --texture-compress webp
npx @gltf-transform/cli inspect out.glb
```

`simplify-error` is the largest change of the shape, as a part of its size. Raise it for a smaller result (0.03 for the Mint models), then look at the model from near. Sweet Home 3D models are OBJ files: convert them first with `npx obj2gltf -i in.obj -o in.glb`. The tool does not turn, scale or remove parts: do that in Blender or in a short script. It also gives each file one texture per kind of map: remove the roughness and metal maps of the Mint models before.

Measured with these commands (glTF Transform 4.5.1). In pictures with the whole object in view, the shape stays the same; the lines on the table tennis get soft:

| Model | Before: triangles, GLB file | After: triangles, file | With gzip |
|---|---|---|---|
| Trampoline | 4,348, 58 kB | 533, 9 kB | 5 kB |
| Table tennis (Sweet Home 3D) | 12,726, 301 kB | 627, 21 kB | 12 kB |
| Frame pool | 11,482, 150 kB | 1,212, 24 kB | 12 kB |
| Garden hut | 1,364, 149 kB | 498, 33 kB | 13 kB |
| Caravan | 7,074, 306 kB | 2,111, 95 kB | 41 kB |
| City bus | 11,103, 379 kB | 3,360, 166 kB | 54 kB |
| Slide | 695, 887 kB | 690, 51 kB | not measured |
| Motorcycle | 3,294, 1,201 kB | 3,272, 231 kB | not measured |

Not every model gets small: the Mint models stop near 6,000 triangles (excavator, mobile crane) because their texture is cut into many pieces.

## Decisions

- **Reuse:** take the file, give it the right size and direction, and reduce it with the command above.
- **Change:** as reuse, and also the work that is named.
- **Build in code:** our own shape. A model named there is only to look at.

"Triangles" shows the source, and after → the result of a test. One number means that no reduction is needed or tested. Every licence was read on 23 December 2026 at the place given under "Sources". All models marked "reuse" or "change" were opened in three.js and looked at.

### Sports fields, pools and playgrounds (#24)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Football pitches, multi-use court, tennis, beach volleyball | **Build in code** | Flat areas and lines in any size. The ground materials exist. | | |
| Goals, nets, basketball boards | **Build in code** | Posts and a net texture; the size follows the pitch. For the look: [goal of 7.32 × 2.44 m](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/big-football-goal.zip) (CC BY 3.0). | | |
| Table tennis | **Reuse** | [Ping pong table](https://poly.pizza/m/3OK0PHaS9Wi) | Poly by Google, CC BY 3.0 | 784 → 586 |
| Public and private pools | **Build in code** | The outline changes with the size. Ladders are separate parts, so that they can be removed. | | |
| Frame pool, long | **Reuse** | [Rectangle swimming pool](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/rectangle-swimming-pool.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 11,482 → 1,212 |
| Frame pool, round | **Reuse** | [Above ground swimming pool](https://poly.pizza/m/2R5gjVusWRN) | Poly by Google, CC BY 3.0 | 1,424 |
| Slide | **Reuse** | [Slide](https://poly.pizza/m/dDe3njWPbg0) | Poly by Google, CC BY 3.0 | 695 → 690 |
| Swings, one to four seats | **Build in code** | The number of seats is an option. For the look: [Swing set](https://poly.pizza/m/e-IJdcqZH4p) (CC BY 3.0). | | |
| Spring horse | **Change** | [Spring rider horse](https://mint.gg/free-3d-models/spring-rider-horse). Keep only the colour texture, remove the base plate, reduce it more | Mint, CC0 | 19,370 → 2,862 |
| Roundabout | **Reuse** | [Merry go 'round](https://poly.pizza/m/8BliGG-e55g) | sirkitree, CC BY 3.0 | 806 |
| Rope pyramid | **Build in code** | A mast and rings of lines. No good free model found. | | |
| Seesaw | **Reuse** | [Seesaw](https://poly.pizza/m/fUdp1FVq6QE) | Poly by Google, CC BY 3.0 | 3,212 → 698 |
| Balance beam | **Build in code** | One beam on two feet. | | |

### Construction sites and cranes (#47)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Tower crane | **Build in code** | Mast height, jib length and rotation are options. For the look: [Crane](https://poly.pizza/m/gCcpjaxFdv) (CC BY 3.0, 9,918 triangles, too heavy). | | |
| Mobile crane | **Change** | [Mobile crane](https://mint.gg/free-3d-models/mobile-crane). Keep only the colour texture; reduce it more or simplify the outriggers by hand | Mint, CC0 | 18,828 → 6,468 |
| Excavator | **Change** | [Yellow excavator](https://mint.gg/free-3d-models/yellow-excavator). As the mobile crane | Mint, CC0 | 18,666 → 6,266 |
| Bulldozer | **Reuse** | [Bulldozer](https://poly.pizza/m/ddxtaegI3HQ) | Poly by Google, CC BY 3.0 | 2,887 → 2,247 |
| Site container | **Reuse** | [Shipping container](https://poly.pizza/m/dQXRtm5GbO). Door and window in code | Quaternius, CC0 | 1,336 → 886 |
| Site fence | **Reuse** | [Construction fence panel](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/construction_fence_panel.glb) | kayquer, CC0 | 316 |
| Barrier | **Reuse** | [Plastic barrier](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/plastic_barrier_red.glb) | kayquer, CC0 | 188 |
| Concrete frame, scaffolding | **Build in code** | Boxes and bars in rows; the size follows the building. | | |
| Gravel and earth piles | **Build in code** | A heap in any size, with a ground texture (sources below). | | |
| Portable toilet | **Build in code** | A box with a door and a roof. The free one found needs 5,970 triangles. | | |

### Trees, hedges and gardens (#48)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Deciduous trees, conifers, orchards | **Build in code** | Our own trees (138 to 148 triangles) are lighter than every candidate, have winter and snow looks, and match the forest. | | |
| Fruit trees | **Build in code** | Our broadleaf tree, smaller, with fruit. For the look: [Apple tree](https://poly.pizza/m/cpg6wP8JCyQ) (CC BY 3.0). | | |
| Hedges, shrubs | **Build in code** | Height and length are options; shrubs use the masses of leaves of our trees. | | |
| Flower beds | **Change** | [Flower group](https://poly.pizza/m/hfPzQAedOe). Textures from 1024 to 256 px; the bed itself in code | Quaternius, CC0 | 755 |
| Rock | **Reuse** | [Large rock](https://github.com/kayquer/nature-countryside-low-poly-3d-models/blob/main/models/rock_large.glb) | kayquer, CC0 | 40 |
| Rock pile | **Reuse** | [Rock pile](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/rock_pile.glb) | kayquer, CC0 | 80 |

### Street furniture (#49)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Wood bench (exists) | **Build in code** | `benchGeometry`, 108 triangles. A second type to reuse: [Park bench](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/park_bench.glb) (kayquer, CC0, 328). | | |
| Modern bench | **Build in code** | A few boxes. | | |
| Public fountain (exists) | **Build in code** | `fountainGeometry`. A second type to reuse: [Water fountain](https://poly.pizza/m/2guUSHGDPZ) (Zsky, CC BY 3.0, 620). | | |
| Bin | **Reuse** | [Street trash bin](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/street_trash_bin.glb) | kayquer, CC0 | 222 |
| Street lamps, bus shelters (exist) | **Build in code** | `lampGeometry`, `shelterGeometry`. | | |
| Bollards, advertising boards | **Build in code** | A cylinder; a board with our own artwork. | | |
| Bicycle rack | **Reuse** | [Bike rack](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/bike_rack.glb) | kayquer, CC0 | 252 |
| Public clock | **Reuse** | [Post street clock](https://mint.gg/free-3d-models/post-street-clock) | Mint, CC0 | 19,722 → 1,020 |

### Car parks and vehicles (#50)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Cars (exist) | **Build in code** | `parkedCarGeometry`, 1,220 triangles, has no brand. More body types with the same `loft`. | | |
| Delivery van | **Reuse** | [Generic van](https://poly.pizza/m/BbRojf2v3H) | PuKkBuMXDD, CC BY 3.0 | 3,225 |
| Minibus | **Reuse** | [Van](https://poly.pizza/m/aT_24cDaW1a) | Poly by Google, CC BY 3.0 | 1,946 → 1,092 |
| Motorcycle | **Reuse** | [Motorcycle](https://poly.pizza/m/5_MTCnqfUTr) | Poly by Google, CC BY 3.0 | 3,294 → 3,272 |
| Scooter | **Reuse** | [Scooter](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/scooter2.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 2,413 → 1,719 |
| Bicycle | **Reuse** | [Bicycle](https://poly.pizza/m/19VoUuA2pcN) | Poly by Google, CC BY 3.0 | 1,714 → 1,711 |
| Truck | **Reuse** | [Truck](https://poly.pizza/m/41Rsh7ds1om). Do not reduce the shape: the test lost its mirrors | Poly by Google, CC BY 3.0 | 2,656 |
| Coach | **Reuse** | [Bus](https://poly.pizza/m/4CPpvEmrMoF) | Poly by Google, CC BY 3.0 | 2,226 → 1,028 |
| City bus | **Reuse** | [City bus](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/cityBus.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 11,103 → 3,360 |
| Caravan | **Reuse** | [Caravan](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/caravane.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 7,074 → 2,111 |
| Camper van | **Reuse** | [RV](https://poly.pizza/m/zrqfTP5xNh) | madtrollstudio, CC BY 3.0 | 2,754 → 2,642 |
| Charging station | **Reuse** | [EV charging station](https://mint.gg/free-3d-models/ev-charging-station) | Mint, CC0 | 19,916 → 2,224 |

### Roadside structures and roadworks (#51)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Guardrails, retaining walls, parking markings | **Build in code** | They follow the curve and the grade of the road. | | |
| Traffic lights (exist) | **Build in code** | `signalGeometry`, 102 triangles. | | |
| Road signs | **Build in code** | A post and a plate. Free packs have foreign signs; draw the Swiss signs ourselves. | | |
| Traffic cone | **Reuse** | [Traffic cone](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/traffic_cone.glb) | kayquer, CC0 | 184 |
| Roadworks barrier | **Change** | [Roadworks sawhorse](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/roadworks_sawhorse.glb). Orange to red | kayquer, CC0 | 192 |
| Roundabout decorations | **Build in code** | A prefab of rocks, shrubs and flowers of this list. | | |

### Farms, vineyards and animals (#52)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Round hay bale, plain and wrapped | **Reuse** | [Round hay bale](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/round_hay_bale.glb). Wrapped = a light colour, without the texture | kayquer, CC0 | 96 |
| Square hay bale | **Reuse** | [Small hay bale](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/hay_bale_small.glb) | kayquer, CC0 | 68 |
| Vineyards, pasture fences | **Build in code** | Rows and lines that follow the ground. | | |
| Farm greenhouse | **Build in code** | A tunnel in any length. The free one found ([greenhouse](https://github.com/kayquer/agribusiness-agriculture-3d-props/blob/main/models/greenhouse.glb), CC0) has 3,548 triangles. | | |
| Garden greenhouse | **Reuse** | [Greenhouse](https://poly.pizza/m/exys3emjr1) | J-Toastie, CC BY 3.0 | 560 |
| Silo | **Reuse** | [Grain silo](https://github.com/kayquer/nature-countryside-low-poly-3d-models/blob/main/models/grain_silo.glb) | kayquer, CC0 | 1,200 |
| Wood pile | **Reuse** | [Log pile](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/log_pile.glb) | kayquer, CC0 | 528 |
| Cow | **Reuse** | [Cow](https://poly.pizza/m/0OToIgkcVM7) | Poly by Google, CC BY 3.0 | 1,242 |
| Sheep | **Reuse** | [Sheep](https://poly.pizza/m/C39AUXUUes). Remove the skeleton | Quaternius, CC0 | 610 → 608 |
| Horse | **Reuse** | [Horse](https://poly.pizza/m/qvTrSG9pZF). Remove the skeleton | Quaternius, CC0 | 2,182 → 2,177 |
| Tractor, trailer | **Change** | [Tractor with grain cart](https://github.com/kayquer/agribusiness-agriculture-3d-props/blob/main/models/tractor_with_grain_cart.glb). Cut it into two objects | kayquer, CC0 | 2,406 (both) |

### Garden and patio (#53)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Shed | **Reuse** | [Garden hut](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/garden-hut.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 1,364 → 498 |
| Pergola | **Reuse** | [Pergola](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/contributions/pergola.zip) | Sweet Home 3D contributors, Free Art License | 720 → 384 |
| Gazebo | **Reuse** | [Gazebo](https://poly.pizza/m/0cRW-BhHD16) | Poly by Google, CC BY 3.0 | 1,736 → 1,728 |
| Garden lounge seat | **Reuse** | [Exterior chair](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/ext_chair.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 4,976 → 658 |
| Garden table and chairs, garden fence | **Build in code** | Boxes; the fence follows a line. For the look: [White picket fence](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/white_picket_fence.glb) (CC0). | | |
| Barbecue | **Reuse** | [Barbecue](https://poly.pizza/m/ZZyQvAYY5L) | CreativeTrio, CC0 | 655 |
| Trampoline | **Reuse** | [Trampoline](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/trampoline.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 4,348 → 533 |
| Parasol | **Reuse** | [Parasol](https://poly.pizza/m/FLEbO2jluO) | Zsky, CC BY 3.0 | 88 |

### Trails, summit crosses and lifts (#54)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Signposts, flagpoles, Swiss flag, summit cross | **Build in code** | Simple shapes with a Swiss look. No free Swiss signpost found. | | |
| Pylon of a cable car or ski lift | **Change** | [Ski lift pole](https://poly.pizza/m/1nMSE0mYj_C). Height as an option: stretch only the mast | Poly by Google, CC BY 3.0 | 774 |
| Cabin | **Reuse** | [Red cable car gondola](https://mint.gg/free-3d-models/red-cable-car-gondola). Reduce it more when many hang on one line | Mint, CC0 | 19,660 → 4,726 |
| Picnic table | **Reuse** | [Picnic table](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/contributions/picnic_table.zip) | Sweet Home 3D contributors, Free Art License | 120 |
| Fireplace | **Reuse** | [Fire pit](https://poly.pizza/m/DsQslCOoz0) | CircuitZ, CC0 | 732 |
| Wooden bridge | **Build in code** | The length is an option. For the look: [Wooden bridge](https://github.com/kayquer/nature-countryside-low-poly-3d-models/blob/main/models/wooden_bridge.glb) (CC0). | | |
| Small chapel | **Change** | [Rural chapel](https://github.com/kayquer/agribusiness-agriculture-3d-props/blob/main/models/rural_chapel.glb). White walls, grey roof and base, no blue | kayquer, CC0 | 1,068 |

### Pylons, antennas and industry (#55)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Electricity pylon | **Change** | [Transmission tower](https://github.com/kayquer/kit-cidade-lowpoly/blob/main/models/energia/torre_transmissao.glb). Toy scale: scale it to metres and remove the pieces of wire | kayquer, CC0 | 948 |
| Telecom antenna | **Reuse** | [Radio tower](https://poly.pizza/m/eWEYV9ppUjv) | Poly by Google, CC BY 3.0 | 1,326 |
| Solar arrays, industrial chimneys | **Build in code** | Repeated panels; a cylinder with a height. | | |
| Water tower | **Change** | [Rural water tower](https://github.com/kayquer/agribusiness-agriculture-3d-props/blob/main/models/rural_water_tower.glb). Remove the pump and the small roof beside it | kayquer, CC0 | 2,254 |
| Recycling containers | **Reuse** | [Public recycling bin station](https://mint.gg/free-3d-models/public-recycling-bin-station) | Mint, CC0 | 18,768 → 1,426 |
| Shipping container | **Reuse** | [Shipping container](https://poly.pizza/m/dQXRtm5GbO) | Quaternius, CC0 | 1,336 → 886 |
| Railway platforms, overhead line supports | **Build in code** | They follow the track, with its length and height. | | |

### Park objects (#56)

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Park paths, shade sails | **Build in code** | Paths follow the ground; a sail is one curved surface. | | |
| Planter | **Reuse** | [Concrete planter](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/concrete_planter.glb) | kayquer, CC0 | 116 |
| Drinking fountain | **Reuse** | [Drinking fountain](https://github.com/kayquer/kit-cidade-lowpoly/blob/main/models/mobiliario/bebedouro.glb). Toy scale: scale it to metres | kayquer, CC0 | 472 |
| Climbing frame | **Build in code** | A grid of bars. The free one found ([Jungle gym](https://poly.pizza/m/0-7U_RTHzKT), CC BY 3.0) has 5,376 triangles. | | |
| Picnic seating, benches, bins, playground | **Reuse** | The objects of #24, #49 and #54 | | |

### House furniture

| Kind | Decision | Model, or why not | Author, licence | Triangles |
|---|---|---|---|---|
| Bed | **Reuse** | [Bed](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/contributions/lit.zip) | Sweet Home 3D contributors, Free Art License | 756 → 252 |
| Sofa | **Reuse** | [Sofa](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/blendswap-cc-by/sofa2.zip) | Derte21 (Blend Swap), CC BY 3.0 | 15,296 → 585 |
| Armchair, office chair, floor lamp | **Reuse** | [armchair](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/armchair.glb), [office chair](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/office_chair.glb), [floor lamp](https://github.com/kayquer/race-track-street-props-low-poly-3d/blob/main/models/floor_lamp.glb) | kayquer, CC0 | 220, 292, 140 |
| Wardrobe | **Reuse** | [Wardrobe](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/blendswap-cc-by/wardrobe.zip) | SirOccor (Blend Swap), CC BY 3.0 | 1,564 → 380 |
| Toilet | **Reuse** | [Wall toilet](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/contributions/toilet_hang_round.zip) | Sweet Home 3D contributors, Free Art License | 916 → 730 |
| Washing machine | **Reuse** | [Washing machine](https://www.sweethome3d.com/wp-content/themes/sweet-home-3d/theme/assets/models/scopia/clothes_washing_machine.zip) | Scopia (Sweet Home 3D), CC BY 3.0 | 1,624 → 723 |
| Tables, shelves, kitchen cabinets | **Build in code** | Boxes in any size, with a wood texture. | | |
| Everything else | **Reuse** | Search the [Sweet Home 3D models](https://www.sweethome3d.com/freeModels.jsp) first: 1,602 files, many of them furniture | By group: Free Art License, CC BY 3.0 or CC0 | |

### Landmarks

Decision: **reuse** when the 3D Model Repository has the building, else a contributor makes a model from open data ([#85](https://github.com/firepol-ai/your-map-your-rules/issues/85)). A generic church or castle does not replace a real one.

The repository has about 140 models. A search around Switzerland (200 km) gives four, and two of them are Swiss:

| Model | Licence | Triangles | What to do |
|---|---|---|---|
| [3dmr 41](https://3dmr.eu/model/41), a monument | CC0 | 23,998 (283 kB) | Reuse; reduce it a little |
| [3dmr 8](https://3dmr.eu/model/8), a castle | CC BY 4.0 | 1,137,789 (20 MB), a 3D scan | Change: far too heavy, rebuild it with the scan as the pattern |

So nearly every Swiss landmark must be made. The repository also takes models back: give ours to it when the author agrees.

## Sources

| Source | Where the licence was read | Good for | Note |
|---|---|---|---|
| [Poly Pizza](https://poly.pizza) | On the page of each model named here | Vehicles, animals, playground | GLB. CC0 or CC BY 3.0, different for each model. Sizes are not in metres. Its `robots.txt` asks for 10 seconds between requests and closes the API, so a script must be slow. |
| kayquer on GitHub: [props](https://github.com/kayquer/race-track-street-props-low-poly-3d), [farm](https://github.com/kayquer/agribusiness-agriculture-3d-props), [nature](https://github.com/kayquer/nature-countryside-low-poly-3d-models), [city](https://github.com/kayquer/kit-cidade-lowpoly) | `LICENSE` file of each repository: CC0 | Street and farm things. The best fit for our look. | GLB, in metres (city: toy scale), front towards +z. The props files also hold broken pieces named `Piece_…`: keep only the node `Whole`. The counts here are for `Whole`. |
| [Sweet Home 3D](https://www.sweethome3d.com/freeModels.jsp) | The page names the licence of each group. The files of Scopia and Blend Swap also hold a licence text, which was read. | Furniture, garden, some vehicles | OBJ, mostly in centimetres. The group "contributors" is Free Art License (share-alike) and names no single author. |
| [Mint](https://mint.gg/free-3d-models) | On the page of each model named here: CC0 | Gaps that nobody else fills | Made by AI. 18,000 to 20,000 triangles and three textures each. All are about 1.9 long: scale them to the real size. |
| [Quaternius](https://quaternius.com) | On the page of each kit | Vehicles, nature, furniture | The city, farm, animal, nature and furniture kits say CC0. Newer kits can have the [QAL](https://quaternius.com/license.html), which forbids to pass on the models as files: do not commit those. The models used here come from Poly Pizza. |
| [Kenney](https://kenney.nl/assets) | On the page of the Car Kit: CC0 | Toy-like kits | The proportions are those of toys, so no model was chosen. The download is behind a dialog, so a person must click it. |
| [Poly Haven](https://polyhaven.com/license) | Licence page: CC0 for all | Textures | The models are too heavy for the map: a wood bench has 630 triangles but 1.9 MB of textures at the smallest size, a fir tree 7.8 million triangles. |
| [ambientCG](https://docs.ambientcg.com/license/) | Licence page: CC0 for all | Textures: gravel, earth, wood, stone | |
| [3D Model Repository](https://3dmr.eu) | On the page of each model named here | Landmarks | CC0 or CC BY 4.0, different for each model |
| [KayKit](https://github.com/KayKit-Game-Assets) | `LICENSE.txt` of the City Builder Bits: CC0 | Toy-like kits | Same look as Kenney |

**Not read:** Sketchfab gives scripts an empty answer, so nothing from there is in the list. OpenGameArt and itch.io were not searched, because each kind has an answer already.

**Not found as a good free model:** tower crane (light enough), rope pyramid, Swiss hiking signpost, Swiss road signs, summit cross, wrapped bale, vineyard row, overhead line support. We build all of these in code.

## Proposed changes to the tasks

For a comment on #131. The tasks change only after the owner says yes.

- **#24:** the catalogue has the two sorts of builders above. Files for table tennis, frame pools, slide, spring horse, roundabout and seesaw; all else in code.
- **#36:** colour variants through the material `paint`; the preview uses the box while a file loads.
- **#47 to #56:** each task takes its table above, adds its files with their credits, and keeps the limits.
- **#50:** the far shape for vehicles is part of the task.
- **#51:** draw the Swiss signs ourselves.
- **#85:** the limit of 20,000 triangles and 2 MB for a landmark.
- **House furniture has no task yet.** The import of a Sweet Home 3D house ignores furniture today ([house-schema.md](house-schema.md)). Many pieces in such houses come from the same free library, so a task could keep them.
