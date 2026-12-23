# Trains in the game

Design for [issue #234](https://github.com/firepol-ai/your-map-your-rules/issues/234), December 2026. It says where the tracks, the stations and the timetable come from, how the trains look and move, and what they may cost. A first version was built before this document (pull requests #245, #246 and #250). So each section says what is built, what should change, and what is missing. All pages and data were read on 2026-12-23.

## What is built

| Part | Where | What it does |
|---|---|---|
| Rail layer `rails` | `tools/map/rails.ts`, format in `tools/map/README.md` ("Rail paths") | One file per block: paths with heights, tunnels, bridges, level crossings, switches, stations and platforms |
| Tracks in 3D | `viewer/src/rail-tracks.ts` | Ballast, sleepers, rails and bridge decks near the camera. No portals, no overhead line |
| Models | `viewer/src/train-models.ts` | A regional train (74 m with 4 cars, or 6 cars) and a long-distance train (202 m, 11 cars), built in code, two levels of detail, no logo |
| Way of a train | `viewer/src/rail-routes.ts` | From a place on a track to both sides, up to 100 km, over switches and block borders |
| Movement | `viewer/src/train-motion.ts` | The place as a pure function of time: smooth start, even speed, smooth stop, wait |
| Trains near the player | `viewer/src/trains.ts` | One waiting regional train and one waiting long train within 3 km. A started train goes on beside them |
| Ride | `viewer/src/train-ride.ts` | V at an end of the train starts it, Space stops it and lets it go on, V gets off. The camera follows |
| Setting | "Trains", on or off | Races have no trains |

This base is good. The movement is already arithmetic, so a timetable can use it. The main gaps are: no timetable, no choice of the way at a switch, no raised platforms, no tunnel portals, and no measured frame time.

## Lines

**Built.** The rail layer reads `tlm_oev_eisenbahn` of swissTLM3D 2026. It has one line for each track, with the height of the track, cut at each switch, bridge and tunnel. This is the right source, and this design keeps it.

Two blocks with the main line, measured in the built `rails` files:

| | Block 2704-1088 | Block 2704-1104 |
|---|---:|---:|
| Paths | 101 | 101 |
| Main tracks, standard gauge | 60.1 km | 104.1 km |
| Main tracks, narrow gauge | 14.8 km | 2.7 km |
| Sidings | 19.6 km | 12.7 km |
| Tunnels, all tracks | 15 parts, 17.5 km | 22 parts, 27.7 km |
| Longest tunnel part in the block | 6.1 km | 9.4 km |
| Bridges | 46 parts, 1.9 km | 127 parts, 5.5 km |
| Places where a track joins or leaves | 264 | 272 |
| Stations | 17 | 15 |
| Stops (a station on a track), with a platform | 30 of 38 | 25 of 38 |

- More than a quarter of the main standard-gauge track of these blocks is in tunnels: 16.7 km of 60.1 km, and 25.0 km of 104.1 km. A train there needs no 3D object.
- The raw data of block 2704-1088 has 32 stops of the kind `Haltestelle Bahn` and 30 platform areas (`Perron`). The search reads a little beyond the edge. The build keeps the 17 stations that it can put on a track.

**Other sources.**

| | swissTLM3D | OpenStreetMap (file of 2026-12-13, about the same block) | Open data of the railway (data.sbb.ch) |
|---|---|---|---|
| Tracks | Each track, with heights | Each track, no heights. 75 km main and 24 km sidings of standard gauge | Lines, not tracks |
| Switches | Where the lines meet | 147 points | Not looked for |
| Speed | None | On all main standard-gauge tracks | Not looked for |
| Usual direction of a track | None | On 30 of 75 km | None |
| Number of the track at the platform | None | On 30 of 75 km of main tracks | On the sector boards and platforms, with a position |

**Decision.** Keep swissTLM3D for the shape. Add the speed and the usual direction from OpenStreetMap later, matched as the crossings and lamps are today (`tools/osm-additions/`). Until then the curves set the speed, as built, and Swiss trains keep to the left on a double track.

**Proposed changes to what is built.**

- Write the graph into the file. Today each viewer finds the joints again by place. A switch entry should name the other path and the place on it. Reason: the search for a way (below) needs it, and other clients need the same answer. This is version 2 of the format; version 1 must still load.
- Give a path a stable id: the block, and the `uuid` of its first line in swissTLM3D. Reason: a timetable file must name a path, and the index changes with each build.

## Stations and platforms

**Built.** A station has a name, the number of the timetable data, and its stops: the path, the place, and the part of the track beside a platform. That number is the key to the timetable.

- In block 2704-1088, all 5 standard-gauge stations have a platform for the long train (202 m), and one has room for two together (404 m). In block 2704-1104 it is 8 of 13, and none for 404 m.
- swissTLM3D gives the outline of a platform. It gives no height, no roof and no track number.

**The open data of the railway** has more, but only for its own stations: 5 of 17 stations in the first block and 13 of 15 in the second.

| Dataset on data.sbb.ch | What it gives |
|---|---|
| `perron` (1,570 rows) | Length, type and number of a platform, one point |
| `perronoberflache` (2,217 rows) | Surface and number of a platform, one point |
| `sektortafel` (5,435 rows) | Each sector board with its sector, its track number and its position |

**OpenStreetMap** has 42 platforms in the area of the first block. 21 have a track number, 9 say if they are covered, 31 say if they have a shelter, and none has a height.

**Decision.**

- Outline: swissTLM3D. Track number: the sector boards first, then OpenStreetMap, then no number. A sector board stands beside its track, so the nearest path on the side of the platform gets the number.
- Height: 0.55 m above the rail for all platforms in the first version. It fits the low floor of both models. No source looked at here gives a height for all stations.
- Roof: only where OpenStreetMap says `covered=yes` on the platform or has a roof area. Else no roof. A guessed roof would look wrong to people who know the station.
- A platform on a curve or with a slope follows the path of its track, not one flat height.
- Without a platform in the data, the train stops at the middle of the stop, as today. The build does not invent a platform.

**A large station** is one with at least three main tracks with a platform. The rule needs only the rail layer, so it works on every map.

