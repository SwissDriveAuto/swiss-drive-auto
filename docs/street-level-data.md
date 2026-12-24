# What Swiss maps lack at street level

Report for [issue #17](https://github.com/SwissDriveAuto/swiss-drive-auto/issues/17), December 2026. The numbers show the packages and the data of that date.

**Short answer:** a Swiss package has almost no paved land beside its streets, and swissTLM3D has no data that could fill the gap. That is why there are almost no parked cars, lamps, kerbs or crossings. OpenStreetMap (OSM) has good data for pavements, crossings and traffic lights, but not for street lamps.

**Method.** Seven sample areas in the canton of Zürich: one in a city (A), three in towns of 10,000 to 49,999 people (B to D), three in places of 2,000 to 9,999 people (E to G). For question 1, the viewer's own placement code (`furnish` in `viewer/src/street-life.ts`) ran on the built packages, in a circle of 1 km radius. This was a script, not a look at the screen. For questions 2 and 3, the area is a square of 2 km. Sources: swissTLM3D 2026, and an OSM extract of 2026-12-19.

## 1. Does the ground layer have paved land beside the streets?

**No.** `tools/map/world/ground.ts` paints asphalt only for the roads, car parks, a few traffic areas, runways and platforms. It paints no pavements.

> Since #111 it does, by the rule of the OpenStreetMap import: see [tools/map/README.md](../tools/map/README.md#pavements). The numbers below are from before.

A parked car needs a spot 2 m beyond the street's edge that is paved (40% or more) and clear (0.9 m or more from a building or another road). Share of the points beside the streets that pass:

| Area | Streets, km | Paved and clear | Cars | Lamps | Cars if all was paved | Lamps if all was paved |
|---|---:|---:|---:|---:|---:|---:|
| A | 46.4 | 0.4% | 18 | 5 | 2,347 | 1,081 |
| B | 39.1 | 1.2% | 38 | 11 | 2,431 | 996 |
| C | 36.7 | 2.6% | 69 | 25 | 2,247 | 968 |
| D | 21.4 | 1.9% | 21 | 14 | 1,285 | 518 |
| E | 24.3 | 2.2% | 22 | 16 | 1,487 | 609 |
| F | 18.0 | 1.6% | 13 | 9 | 1,155 | 444 |
| G | 26.0 | 0.7% | 6 | 4 | 1,498 | 656 |
| **All** | **211.9** | | **187** | **84** | **12,450** | **5,272** |

The room is there: 74% to 87% of the points are clear. Only the paved land is missing.

Areas A to E are also in a world made with `tools/osm-import`, which adds pavements beside town streets by a rule (`pavements` in `roads.ts`):

| Per km of street, areas A to E | Swiss package | OSM import |
|---|---:|---:|
| Parked cars | 1.0 | 19.6 |
| Lamps | 0.4 | 16.8 |
| Kerbs, m | 32 | 961 |

## 2. What does swissTLM3D hold?

Object types (`objektart`) of all its tables, whole country:

| Object | In swissTLM3D |
|---|---|
| Pavements | None |
| Crossings | None |
| Traffic lights | None |
| Street lamps | None |
| Squares | Few: 437 `Verkehrsflaeche` areas (`tlm_areale_verkehrsareal`), already painted as asphalt; 3,997 `Platz` lines (`tlm_strassen_strasse`), already drawn as roads |
| Car parks | 10,107 public and 4,270 private areas (`tlm_areale_verkehrsareal`), already painted as asphalt |

## 3. What does OpenStreetMap hold, and how complete is it?

"Pavement known" is the share of the street length with a `sidewalk` tag (also "no"), or with a `footway=sidewalk` way within 15 m.

| Area | Streets, km | Pavement known | `footway=sidewalk`, km | Crossings (marked) | Traffic lights | Street lamps | Street-side parking areas |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 69.3 | 96% | 74.1 | 719 (322) | 157 | 31 | 941 |
| B | 44.8 | 75% | 25.8 | 231 (158) | 37 | 255 | 58 |
| C | 39.3 | 63% | 24.0 | 167 (102) | 27 | 41 | 54 |
| D | 26.0 | 71% | 15.5 | 79 (55) | 16 | 1 | 48 |
| E | 27.4 | 52% | 13.6 | 79 (45) | 7 | 43 | 17 |
| F | 24.6 | 43% | 1.4 | 38 (22) | 3 | 116 | 2 |
| G | 28.5 | 49% | 9.8 | 79 (46) | 7 | 34 | 30 |

- **Pavements:** good in the city, about half known in small places. Many are separate ways, so the `sidewalk` tag alone is not enough.
- **Crossings and traffic lights:** mapped in every area. I had no second source to measure what is missing.
- **Street lamps:** about 2 per km of street. The game puts one every 32 m (31 per km), so OSM has roughly 6% of that, very uneven between areas.
- **`area:highway`:** rare, 486 objects in the whole extract. `place=square`: 218.

Whole extract: 20,303 `footway=sidewalk`, 18,321 `highway=crossing`, 17,522 `highway=street_lamp`, 2,538 `highway=traffic_signals`.

## What to take from OpenStreetMap, in order

1. **Pavements** (`sidewalk=*`, `sidewalk:left/right/both=*`, `footway=sidewalk`). This alone brings back cars, lamps, kerbs and crossings. Where OSM says nothing, use the rule of the importer (a pavement on town streets); where it says "no", add none.
2. **Marked crossings** (`highway=crossing` with its `crossing` and `crossing:markings` tags). Real places instead of the invented ones before junctions.
3. **Traffic lights** (`highway=traffic_signals`, and crossings with signals). (Done: the game draws them, see [tools/map/README.md](../tools/map/README.md#street-objects-layer-objects).)
4. **Street-side parking** (`amenity=parking` with `parking=street_side` or `lane`). Real places for parked cars; mostly useful in cities.
5. **Squares** (`place=square`, `highway=pedestrian` areas, `area:highway`). Few, but they fill visible holes in town centres.

**Street lamps:** the data is too thin to replace the generated ones. The design of #32 decided later to take the mapped lamps too, where there are any ([tools/osm-import/README.md](../tools/osm-import/README.md), "Decisions per kind").

**A quick first step needs no OSM data:** use the importer's `pavements` rule in the Swiss build too (done in #111). The importer itself skips `footway=sidewalk` and does not read crossings, traffic lights or lamps, so points 1 to 3 would improve the OSM worlds as well.

**To decide first:** OSM data is under the ODbL. A Swiss package that contains it needs the OpenStreetMap attribution, and the share-alike terms must be checked before such packages are published.

## Limits
- One canton only; OSM is likely better or worse in others.
- The street lengths of the tables differ, because the areas (circle, square) and the street classes differ.
