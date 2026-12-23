# Trains in the game

Design for [issue #234](https://github.com/firepol-ai/your-map-your-rules/issues/234), December 2026. It says where the tracks, the stations and the timetable come from, how the trains look and move, and what they may cost. A first version was built before this document (pull requests #245, #246 and #250). So each section says what is built, what should change, and what is missing. All pages and data were read on 2026-12-23.

## Questions for the owner

| # | Question | Recommended answer | Why |
|---|---|---|---|
| 1 | May a published map hold the timetable? | Yes, but only as a file of its own that a job makes again twice a week. Without such a job: only in maps built on your own computer. | The terms ask for updates "at the same frequency as the underlying raw data". |
| 2 | Which trains does a new player see? | The timetable, at most two trains near the player. On a map without a timetable: the waiting trains of today. | The world is alive at once, and the cost stays small. |
| 3 | Do we show names or logos of real companies on trains? | No. Colours, stripes and shape, the line number and the end station. | The brand rules could not be read, and the trains are known without a logo. |
| 4 | What does the camera do in a long tunnel? | It flies on over the hill, as today. V brings the player to the exit. In tunnels up to 500 m it goes through the tube. | A tunnel part of 9.4 km takes more than 3 minutes, and nothing is to be seen inside. |
| 5 | What happens when the data has no way from a platform to the line? | The train is not shown, and the build log says so. No slide to the side. | A train that slides through other tracks looks worse than a missing one. |
| 6 | Do we want freight trains at invented times? | Yes, later, in a task of its own. The settings say that the times are invented. | There are about 27 to 30 a day in each direction on the main line, but no open times. |
| 7 | Which kind of train comes next? | First the EuroCity colours, then the narrow-gauge train, then freight. | The colours cost little, and narrow-gauge lines have no train at all today. |
| 8 | May we take speed, usual direction and track numbers from OpenStreetMap and data.sbb.ch? | Yes, as additions with their credit. The shape stays from swisstopo. | swissTLM3D has none of the three. |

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

- About a quarter of the main standard-gauge track of these blocks is in tunnels: 16.7 km of 60.1 km, and 25.0 km of 104.1 km. A train there needs no 3D object.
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
- Height: 0.55 m above the rail for all platforms in the first version. This is the class `P 55` that the platform edges in the data of the railway (`21197_behig-haltekantesegment`) use, and it suits low-floor trains. That dataset could give the real class of its own stations later; it was not counted for the two blocks.
- Roof: only where OpenStreetMap says `covered=yes` on the platform or has a roof area. Else no roof. A guessed roof would look wrong to people who know the station.
- A platform on a curve or with a slope follows the path of its track, not one flat height.
- Without a platform in the data, the train stops at the middle of the stop, as today. The build does not invent a platform.

**A large station** is one with at least three main tracks with a platform. The rule needs only the rail layer, so it works on every map.

## Timetable

**Source.** [Timetable 2027 in the GTFS format](https://data.opentransportdata.swiss/en/dataset/timetable-2027-gtfs2020) of opentransportdata.swiss. It is free, needs no login, and is made again twice a week. The file of 2026-12-19 was downloaded once for this design: 140 MB as a ZIP, 2.1 GB unpacked.

**Terms**, read on [their own page](https://opentransportdata.swiss/en/terms-of-use/):

- The data can be processed, combined with other data and published, also inside an application.
- The source must be named: `opentransportdata.swiss` (5.1).
- "ODMCH data must be updated regularly and at the same frequency as the underlying raw data" (5.2). For a published map this means twice a week. A timetable inside a block that is built once a year breaks this rule.
- Processed data is published under the name of the one who processed it (5.3).
- The German text is the binding one. This design read the English one.

**Measured for the two blocks.** All rail trips with a stop at a station of the block, with one more stop on each side. The weekday is a Wednesday in March 2027.

| | 2704-1088 | 2704-1104 | Both | Whole country |
|---|---:|---:|---:|---:|
| Stations of the rail layer found in the timetable | 17 of 17 | 15 of 15 | 32 of 32 | not checked |
| Trips in the file, all days | 6,310 | 4,319 | 8,839 | 122,241 |
| Trains on the weekday | 435 | 333 | 607 | 16,266 |
| Different stop patterns | 340 | 199 | 498 | 31,444 |
| Different sets of days | 1,345 | 1,201 | 1,765 | 18,973 |
| Size as JSON, patterns shared | 192 KB | 139 KB | 297 KB | 12.2 MB |
| The same, compressed | 32 KB | 23 KB | 44 KB | 1.1 MB |
| Most trains under way in the area at once | 10 | 7 | 15 | 790 |
| Most trains within 4 minutes of one station | 7 | 4 | 7 | 29 |
| Stop times with a track number | 63% | 93% | 71% | 81% |

What follows from this:

- The match by station number works without any list by hand.
- The timetable of a block is smaller than its rail file (186 KB, or 77 KB compressed). Size is no problem.
- All times are whole minutes. At 65% of the stops on the way, the arrival and the departure are the same minute. So the game must invent the wait at the platform.
- On that weekday up to 136 trains stop in the first block and north of the second, but not in the second. Many of them pass it without a stop. So "keep the trips that stop in the block" loses trains.
- The file has passenger trains only. The [GTFS page](https://opentransportdata.swiss/en/cookbook/timetable-cookbook/gtfs/) names no kind of route for freight.
- The file has no shapes: it does not say on which line a train goes between two stops.
- `trip_id` and `service_id` can change with each file (same page). Nothing may be saved by these ids.

**The build step** (`npm run blocks -- timetable`, a new command):

1. Download the ZIP into `data/`, at most once for each release.
2. Read only the rail routes (`route_type` 100 to 117).
3. Keep each trip that stops at a station of the map, or that passes it: two stops that follow each other lie outside a block, and the way between them on the rail paths goes through it. For this the step reads the rail files of all blocks of the map together.
4. Find the way once for each pair of stops, not for each trip.
5. Write one small file for each block, with the stops just outside it.

**The file** `timetable/timetable.json`:

| Key | Contents |
|---|---|
| `source`, `release`, `from`, `to` | The credit, the date of the data, the first and the last day |
| `days[]` | Sets of days, one bit for each day of the timetable year |
| `patterns[]` | The line, the kind of train, and the stops: station number, track number, arrival and departure in minutes after the start |
| `trips[]` | The pattern, the set of days, the start in minutes after midnight, and the end station |

- It is a file of its own, not a part of the `rails` layer, because it changes twice a week and the tracks once a year.
- The build warns when the release is older than 30 days, and the game stops using a file after its last day: then it is as with no timetable.
- A map without the file plays as today.

**The clock.** Trains use the time in Switzerland (`Europe/Zurich`), whatever the computer says. A trip belongs to its operating day, and times go on after 24:00. So the game looks at today and at yesterday. When the clock changes, times count from noon minus 12 hours, as the GTFS format says. Tests cover both changes.

**From the timetable to a place.** A train leaves at its minute. Where arrival and departure are the same, it arrives 30 s before (a long train 45 s). `train-motion.ts` then needs one new function: the even speed for a given distance and a given time. When the given time is too short for the rules, the train goes as fast as the rules allow and is late; it never jumps. At the edge of the map it comes in at the time worked out from the stop outside.

## The way over the switches

**Built.** A train goes straight on where its track ends at a switch. It passes a switch to another track without a choice. This works at small stations. At a large one the train can end on a siding or on the wrong track.

**Design.**

- The tracks are a graph: the nodes are the joints, the edges are the parts of the paths between them. A train cannot turn sharply at a joint (today at most 0.35 rad; keep it).
- The search for a way finds the cheapest one from a stop to the next stop. The cost is the length. A siding costs five times as much, a track against its usual direction three times, and each change of track 200 m more.
- The start is the track of the platform, when the timetable gives a track number that the station knows. Else it is the track with the cheapest way, and among equal ones the one with no other train at that time.
- A player who starts a train by hand chooses the end of the train, as today. When more than one line leaves the station on that side, the box of the train lists the next stations, and a click chooses one. Without a choice the train takes the main line that goes most straight.
- Through the switches of a station a train goes at most 40 km/h, and faster when its last car has left them.
- **When there is no way** (the data has a gap), the train does not come into the game, and the build log names the pair of stations by number. Proposed change to #238: drop the slide to the side over 200 m. A train that slides through other tracks looks worse than a missing train, and the graph makes it rare. Count the gaps in the build first.
- Two trains of the timetable do not look out for each other: the real timetable already keeps them apart. When two would touch because the way was guessed, the one farther from the player is not drawn.

## Kinds of trains

The timetable names the category of each line. Kinds on the lines of Ticino:

| Kind | Category | Trains on the weekday in block 2704-1088 | Length, cars | Decision |
|---|---|---:|---|---|
| Regional | `S`, `RE`, `R` | 371, with the narrow-gauge line | 74 m with 4 cars, or 6 cars; two units together at busy hours | Built in code. Keep |
| Long distance | `IC`, `IR` | 36 | 202 m, 11 cars; sometimes two units | Built in code. Keep |
| To Italy | `EC` | 28 | As long distance | Build: the same shapes, a second colour set |
| Narrow gauge | `S` on a narrow track | part of the 371 | To measure from public drawings | Build in code, short and narrow. Until then these lines have no train |
| Freight | not in the timetable | see below | One or two engines and 15 to 25 wagons | Build in code: one engine and three wagons (container, tank, covered) |

**Which train really runs?** The dataset `jahresformation` on data.sbb.ch lists the units of each train. But its newest period is the timetable of 2025, and it covers one company. So the category decides, not this list.

**Freight.** The dataset `zugzahlen` on data.sbb.ch counts the trains of each section for a year. On the sections of the main line near the first block it has about 27 to 30 freight trains a day in each direction in 2025. It gives no times. Proposal for a later task: one freight train about every 50 minutes in each direction, in a gap of the timetable, always the same for the same day. The settings say that these times are invented.

**Free models.** The search followed `AGENTS.md`:

| Source | Found | Result |
|---|---|---|
| [Poly Haven](https://api.polyhaven.com/assets?type=models) | No train in the names and tags of 522 models | Nothing |
| [Poly Pizza](https://poly.pizza/search/train) | About ten trains and rail cars; the four opened are CC BY 3.0, for example [Bullet train](https://poly.pizza/m/b9NCKiXV0IZ) and [Railway car](https://poly.pizza/m/4OGoVJSG-zr) | Allowed. No Swiss train by name. The models were not opened in a viewer |
| [3D Model Repository](https://3dmr.eu/search?query=train) | One station, no train | Nothing |
| [Sketchfab, "LowPoly Train"](https://sketchfab.com/3d-models/lowpoly-train-7242b3c0deb044db97639f7a6b125223) | CC BY 4.0, 19.9k triangles | Too heavy, and no known train |
| [Kenney, Train Kit](https://kenney.nl/assets/train-kit) | The page could not be read (error 403) | Look again for the freight wagons |
| [OpenGameArt](https://opengameart.org/content/railway-locomotive-and-wagons) | The pages could not be read (error 403) | Look again for the freight wagons |
| [Low Poly Railway Pack](https://siris-pendrake.itch.io/low-poly-railway-pack) | 48 models, 12 dollars, the files may not be passed on | Not for a public repository |

So all kinds are built in code. This also keeps one material, one look and few triangles.

**Names and logos.** Show the colours, the stripes and the shape. Show no logo, no company name and no product name on a train, in the code or in a menu. The number of a line (for example `S1`) and the end station are timetable data and may stand on the train and in its box. The brand page of the railway could not be read (error 403), so this design takes the careful way. The rule is already followed by the built models.

## How a train moves

**Built.** Each car stands with both ends on the path, so a long train bends. The speed has a smooth start and a smooth end. The tightest curve of a leg sets the even speed for the whole leg.

**Proposed changes.**

- **Speed by section.** Split a leg where the limit changes. Reason: today one tight curve slows a train for 10 km, and then it cannot keep the timetable.
- **Top speed of the long train:** 200 km/h where the track allows it, not 160. Reason: in long new tunnels real trains are faster than 160. Take the limit from OpenStreetMap when the build has it.
- **A hidden train costs nothing.** Its place is worked out when somebody asks: once a second for the map and for the range check, each frame only for a train that is drawn.

**Tunnels.**

- A car in a tunnel is not drawn, as today. Its position goes on.
- **Portals are missing.** Today a train goes into the hill at a bare slope. The road tunnels have portals (`tools/map/tunnel-portals.ts`). Build the same for the rails, first for the standard-gauge main tracks: in block 2704-1088 these have 10 tunnel parts, in 2704-1104 14. Two tracks side by side share one portal. This belongs to #88.
- With a portal, the first 60 m of the tube are open and dark. So the train goes into the dark and does not vanish at the slope.

**The camera in a tunnel.** Today it flies on over the hill. A tunnel part of 9.4 km takes more than 3 minutes at 160 km/h, and the longest Swiss tunnels take much longer.

- Tunnel up to 500 m: the camera stays at the height of the train and passes through the dark tube.
- Longer: it flies over the hill, as today. A note at the top says how long it is to the exit.
- V in a tunnel does nothing today while the train goes. New: V then brings the player to the exit. A train started by hand comes with the player. A train of the timetable keeps its time, so the player waits at the portal and sees it come out.

## Far trains and budget

**Built.** The full shape is drawn within 220 m, the simple shape up to 4.5 km, nothing beyond. All cars of one shape are one draw call for each level of detail. Pull request #250 measured with 10 trains: 24 draw calls more, 0.4 million triangles more, and under 0.02 ms per frame to place them. The frame time was not measured, because other jobs ran.

**Limits.** The most trains under way in one block at once are 10, and at most 7 are near one station. So a limit of 10 trains loses almost nothing.

| Quality | Trains in 3D at most | Range |
|---|---:|---:|
| Lowest | 2 | 1.5 km |
| Low | 4 | 2.5 km |
| Medium | 6 | 3.5 km |
| High | 10 | 4.5 km |

- **Triangles for a car:** at most 4,000 near and 100 far, as built. One long train is then about 18,000 near and under 1,000 far.
- **Time:** all trains together at most 0.5 ms per frame on the main thread, and at most 0.2 ms when none is near.
- **Far trains** (beyond the range): no object, no update per frame. They are a dot on the map.
- **No popping.** A train comes and goes only at the edge of the range, in a tunnel, or at the edge of the map. At 4.5 km a train is about 1 pixel high on a normal screen, at 1.5 km about 3 pixels. There it fades in over a second. When the limit is reached, the farthest train goes first, and only while it is out of view.
- **First measure the frame time** on a quiet computer, with 0, 2 and 10 trains (`vt.trains.test`). One shape took 83 ms to build in one frame: split this work before more kinds come.

## The player

**Built.** V starts, Space stops and goes on, V gets off. The first plan had a box with buttons. The keys are better: they follow the rule "no button for what a key already does".

**Missing.**

- **Setting.** The switch "Trains" becomes a choice with four values: off; only the ones I start; timetable, at most two near me; timetable, all in range. "All in range" follows the limits of the quality.
- **A click on a train** opens a small box with a title row and ×: the line, the end station, the next stop with its time, the speed. One icon button: follow. For a train started by hand also: stop at the next station. No "stop now": Space does it.
- **Following a timetable train.** V at a door or an end of a standing train gets on. The player cannot start or stop it. When nobody gets off, the ride goes on to the edge of the map, and the camera stops there.
- **Trains started by hand** do not disturb the timetable. When one stands in the way, the timetable train is not drawn until its way is free.
- **The map** shows trains as moving dots, with the line as a label when the map is near.
- **The clock.** The time in Switzerland stands in the box of a train and on the platform clock, not always on the screen.
- **Races** have no trains, as today.
- **Night, snow and season** settings do not change the timetable. The game may show night at noon; the trains still follow the real time.

## Real-time data

Not in the first version. The game must not ask the service directly: the key would be public.

- The [real-time feed](https://opentransportdata.swiss/en/cookbook/realtime-prediction-cookbook/gtfs-rt/) (GTFS-RT) needs a key. It gives delays of trips, no positions of vehicles, and looks three hours ahead. The terms are the same page as for the timetable.
- The limit is not clear. The page of the feed says 2 requests per minute for a key, the page [Limits and costs](https://opentransportdata.swiss/en/limits-and-costs/) says 5. Plan with 2.
- The feed fits only the timetable file of the same release, because the ids change.

**The hook for hosts.** An option of the engine, for example `trainDelays`. The engine calls it at most twice a minute with the day and the trips near the player. The host answers with the delay of each trip in seconds, or that it does not run. The host asks the service on its own server, with its own key.

- A trip is named by what stays the same: the day, the train number, the first station and the start time. So the timetable file needs one more field, the train number (`trip_short_name`).
- A new delay moves a train smoothly: it goes at most 10% faster or slower until it is right. A train out of view jumps at once.
- Without the hook, all trains are on time.

## Credits

| Data | Credit | When |
|---|---|---|
| swissTLM3D | © swisstopo, as today | Always |
| Timetable | `opentransportdata.swiss`, with the date of the release | When the map has a timetable file |
| Sector boards, platforms, train counts | `data.sbb.ch` | When the build used them |
| OpenStreetMap | © OpenStreetMap contributors, as for the other additions | When the build used it |

The [terms of data.sbb.ch](https://data.sbb.ch/page/licence) allow processing and publishing. They ask for the source, and for updates "in a manner appropriate to its intended use". For platforms, once a year with the map is enough.

## Order of work

1. Frame time of the trains of today, on a quiet computer (#236).
2. Rail format version 2: the graph, stable ids, track numbers (#238).
3. The search for a way, and a choice of the next station (#238).
4. The timetable build step, then the viewer (#239), in two pull requests.
5. Tunnel portals (#88) and platforms (#240). These do not wait for the timetable.
6. EuroCity colours and narrow gauge (#237), then freight (a new task).
7. The hook for delays, when a host asks for it.

## What was not checked

- The timetable of trains that cross the border was not compared with the Italian one.
- Real lengths of trains were not checked again on a page of the builder: its pages gave no text. The lengths are those of the built models.
- The search for a way was not tried on the real tracks, so the number of gaps is not known.
- The share of track numbers that match a sector board was not measured. The boards cover 5 stations with 12 tracks in the first block, and 9 stations with 20 tracks in the second.
