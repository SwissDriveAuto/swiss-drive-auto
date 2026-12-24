# Cadastral survey data in the Swiss maps

Design for [issue #125](https://github.com/SwissDriveAuto/swiss-drive-auto/issues/125), December 2026. It says how data of the Swiss cadastral survey (amtliche Vermessung, model MOpublic) gets into the Swiss maps. The build tasks #126, #127 and #128 follow it. The numbers show the data of 2026-12-22.

## Questions for the owner

The owner answered on 2026-12-22: every recommended answer is accepted, except the ones of questions 6 and 11. The design below uses these answers.

| # | Question | Answer |
|---|---|---|
| 1 | May published blocks contain data made from the survey? | Yes, but only for cantons whose terms were read and allow it with a credit. Today that is GE, TI, UR, ZG and ZH. The publish stops for every other canton until its terms are read and added (`tools/lib/source-terms.ts`). A lawyer checks the mix of sources before the first public service, as `LICENSE-DATA.md` already says. |
| 2 | Is the survey on by default? | No. It is an option of the blocks tools (`--survey`) until you approve a test block. After that it is on by default for local builds. |
| 3 | Do we ask the cantons that need an approval (JU, LU, NE, NW, OW, VD)? | Not now. These cantons use the fallback. Ask later, if the border between a free canton and one of them looks bad in the game. |
| 4 | SG gives free downloads but no open data statement. Do we use it? | Build it on this computer, do not publish it. Read its terms (`sg.ch/bauen/geoinformation/datenbezug/agb.html`) in the download task (#144). |
| 5 | Paved yards become paved ground in towns. Parked cars and lamps can then stand on a private forecourt beside a street. Is that good? | Yes for the first version: the viewer needs no change. If a test block shows cars at wrong places, a later task adds a pavement channel so that only pavements get cars and lamps. |
| 6 | Are walls solid in an arcade race? | Yes by default (built: `walls` in `viewer/src/obstacles.ts`), decided by the owner (the recommended answer was no). A wall or a fence beside the road keeps the car on the road, as the guardrails of a bridge do, so it is drawn and solid in a race. The player can turn this off (question 11, #148). Two limits: a wall or a fence on a traffic island or in a roundabout is a part of the island, so an arcade race never has it. And the default is fixed only after a test with the saved races (#127). Later, the race editor can take single walls out of one race, for all its racers. |
| 7 | Traffic islands under a drawn road are not visible in the first version. Is that good? | Yes. The first version paints islands into the ground layer: they show in roundabouts, between divided carriageways and at wide junctions. A later task can draw the others as low kerbed objects on the road. |
| 8 | Measured widths change race times. #42 holds the step "record the map version with each race result". Do we split it out? | Yes. It is now #145. The width task (#146) needs it; the rest of #42 does not block the survey. |
| 9 | Do we change the issues as the section "Open tasks" proposes? | Yes: split #126 into three tasks, change the source of #128, add notes to #32, #42, #111 and #127, and change #63 after question 6. Done on 2026-12-22, see the section "Open tasks". |
| 10 | How often do we refresh the survey? | Only when you rebuild blocks on purpose, for example with the yearly swissTLM3D release. No automatic refresh: each refresh can change road widths, and with them race times. |
| 11 | Where does the player choose walls and fences for a race? | Decided by the owner: in a task of its own (#148). That task reviews the race classes of today (vehicle and trees), proposes class models and a display without emoji to the owner, and builds what the owner chooses. The recommended answer is one of its models: one race setting with three levels in place of "Realistic races" on or off. **Free road** has nothing but the guardrails of bridges. **Barriers**, the default, also has walls, fences and roadside guardrails. **Realistic** also has parked cars, lamps, islands and humps. |

## Short answer

- The survey has what swissTLM3D lacks beside the streets: pavements, traffic islands, the real area of each road, paved yards and walls. It is the same data, with the same class names, in every canton.
- The data is free in 20 cantons. The platform geodienste.ch gives one GeoPackage per canton, without a login. A tool downloads a canton at most once a day and cuts it into blocks on this computer.
- swissTLM3D stays the base: the road network, the heights, the bridges and the tunnels. The survey adds areas on the ground and a measured width per road line. OpenStreetMap adds what neither has (lanes, crossings, lights, signs), and pavements where there is no survey.
- No objects are matched between the sources. The place decides: where the survey has data, the survey decides for its kinds. Elsewhere the next source decides.
- Vineyards are already in swissTLM3D for the whole country. The survey only adds small ones.

## What was looked at

- **Service list and catalogue:** `https://www.geodienste.ch/info/services.json?base_topics=av&language=en` and the STAC catalogue `https://www.geodienste.ch/stac/collections/av`.
- **Downloads:** the GeoPackage of three cantons, one per language region: ZH (German), GE (French) and TI (Italian). Each file was downloaded once, as the rules of the platform ask. The WFS was not used.
- **Sample squares:** in each canton three squares of 2 km: a dense centre (A), a smaller town or suburb (B) and a village (C). One more square in TI lies in a part with provisional data (P). A throw-away script painted the survey into a grid of 0.25 m and walked along the paved roads of swissTLM3D 2026 (3 m and wider) with a station every 5 m. The script is not in the repository.
- **Terms:** the terms of the platform and of 15 cantons were read ("Terms and credits" below). For the other free cantons this document only lists where the terms are.

## What the survey holds

The GeoPackage of every canton has the same tables and the same German class names, also for GE and TI. (The platform has each file in German, French and Italian, by the language of the request. The download asks for German; `tools/survey/source.ts` reads French files too.) The geometry column is `wkb_geometry`, in LV95, without heights. Each table has an R-tree index, so `featuresInRect` in `tools/map/geopackage.ts` reads it as it is.

| Table | Contents | Classes (`Art`) used by this design |
|---|---|---|
| `lcsf` | Land cover: areas that fill the whole ground without overlap | `Strasse_Weg` (roads and paths), `Trottoir` (pavements), `Verkehrsinsel` (traffic islands), `uebrige_befestigte` (other paved land: yards, forecourts, private car parks), `Reben` (vineyards) |
| `sosf` | Single objects as areas | `Mauer` (walls), `Bruecke_Passerelle` (bridges) |
| `soli` | Single objects as lines | `Mauer` (walls) |

Other columns: `Qualitaet` (the quality level, for example `AV93` or the provisional `PN`), `Gueltigkeit` on single objects (`gueltig` or `projektiert`), `Kanton`, `BFSNr` and `GWR_EGID`. The design reads only valid objects. It does not read `lcsfproj` (planned land cover), parcels, addresses, building numbers or names.

Whole cantons:

| | GE | TI | ZH |
|---|---:|---:|---:|
| Road areas | 5,794 (15.3 km²) | 22,655 (34.1 km²) | 80,977 (90.4 km²) |
| Pavements | 4,172 (2.6 km²) | 4,148 (1.6 km²) | 25,331 (9.0 km²) |
| Traffic islands | 3,645 | 1,868 | 13,829 |
| Other paved land | 60,787 (18.7 km²) | 87,820 (24.5 km²) | 185,555 (67.6 km²) |
| Vineyards | 766 (12.5 km²) | 5,707 (13.1 km²) | 993 (6.3 km²) |
| Walls as areas | 118,926 | 112,977 | 222,152 |
| Walls as lines | 0 | 188,079 | 13,560 |
| Land cover, share of the canton | 100% | 98.7% | 100% |
| Provisional quality (`PN`) | none | 350 km² | none |

For comparison, swissTLM3D has 16,675 walls (`tlm_bauten_mauer`) and 7,817 vineyards (`tlm_areale_nutzungsareal`, `Reben`) in the whole country.

Differences between the cantons:

- GE has walls only as areas, TI mostly as lines. The wall build must read both. Most of these lines are the edges of a wall, not its middle (found while building #127).
- On a bridge, some cantons draw the carriageway as a road area and some do not (table below). The bridge object is the more reliable source there.
- TI is not complete: 1.3% of the canton has no land cover, and 350 km² have provisional quality. Square P shows that the provisional data also has road areas, pavements and walls.

## Measured in the sample squares

Share of the ground, and walls:

| Square | Road areas | Pavements | Other paved land | Islands | Walls, survey | Walls, swissTLM3D | Vineyards, survey | Vineyards, swissTLM3D |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ZH A | 19.3% | 10.3% | 14.3% | 353 | 54 km | 0 km | 0 ha | 0 ha |
| ZH B | 9.5% | 2.6% | 14.6% | 197 | 24 km | 0 km | 1.9 ha | 1.9 ha |
| ZH C | 7.8% | 0.6% | 7.8% | 50 | 14 km | 0 km | 2.5 ha | 2.2 ha |
| GE A | 22.5% | 9.9% | 10.4% | 299 | 86 km | 0.2 km | 0 ha | 0 ha |
| GE B | 10.3% | 2.7% | 23.3% | 105 | 37 km | 0 km | 0 ha | 0 ha |
| GE C | 4.4% | 0.4% | 4.9% | 32 | 25 km | 0.5 km | 183 ha | 183 ha |
| TI A | 9.0% | 3.1% | 16.0% | 69 | 209 km | 0 km | 0.5 ha | 0.2 ha |
| TI B | 8.8% | 2.1% | 14.4% | 76 | 141 km | 0.1 km | 19 ha | 9 ha |
| TI C | 2.9% | 0.1% | 1.1% | 7 | 65 km | 0.7 km | 0.6 ha | 0.4 ha |
| TI P | 5.8% | 0.6% | 9.3% | 22 | 35 km | 0 km | 9 ha | 10 ha |

The roads of swissTLM3D against the road areas of the survey:

| Square | Roads | Stations inside a road area | Measured less drawn width, median | The same, 90th percentile | Length that gets a width per line | Lines more than 1 m wider than drawn | Pavement beside the road | Other paved land beside the road | Wall within 4 m of the edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ZH A | 93 km | 85% | +1.0 m | +6.8 m | 74% | 37% | 72% | 5% | 9% |
| ZH B | 59 km | 84% | +0.8 m | +2.9 m | 80% | 23% | 36% | 19% | 5% |
| ZH C | 43 km | 87% | +0.4 m | +2.8 m | 83% | 17% | 15% | 16% | 5% |
| GE A | 106 km | 87% | +1.3 m | +10.8 m | 64% | 42% | 71% | 7% | 15% |
| GE B | 67 km | 68% | +0.8 m | +6.6 m | 59% | 29% | 47% | 11% | 9% |
| GE C | 24 km | 85% | +0.5 m | +3.3 m | 81% | 24% | 21% | 12% | 18% |
| TI A | 58 km | 84% | +0.6 m | +3.3 m | 79% | 27% | 55% | 15% | 41% |
| TI B | 57 km | 81% | +1.0 m | +4.3 m | 74% | 35% | 36% | 15% | 25% |
| TI C | 12 km | 97% | +1.3 m | +5.6 m | 93% | 48% | 9% | 11% | 41% |
| TI P | 33 km | 92% | +0.5 m | +3.3 m | 87% | 26% | 23% | 23% | 11% |

"Beside the road" is the ground 1 m beyond the measured edge, as a share of the road sides. "Length that gets a width per line" uses the rule of the section "Road widths".

What the numbers say:

- **Pavements.** Today 0.4% to 2.6% of the points beside a street are paved and clear (`docs/street-level-data.md`). In the survey, 2 m beyond the drawn edge, 3% to 47% of the points are a pavement and 14% to 54% are a pavement or other paved land. The two measurements are not the same (the old one also tests the room), but the step is large.
- **Widths.** The roads are drawn too narrow. In every class and every square the measured median is the drawn width or more, by up to 1.8 m: 3.8 to 5.0 m for a "3m Strasse" (drawn 3.4 m), 5.3 to 6.8 m for a "4m Strasse" (drawn 5 m), 7.0 to 8.0 m for a "6m Strasse" (drawn 7 m), 9.0 to 10.5 m for an "8m Strasse" (drawn 9 m). A road is almost never more than 1 m narrower than drawn (0% to 6% of the stations). The 90th percentile is high in the centres, because a road area also holds parking lanes, bus bays, squares and the wide mouth of a junction.
- **Where a road has no road area.** In the squares A and B, 10% to 31% of the "3m Strasse" stations lie on other paved land (private roads), and `Platz` lines lie on it almost always. On wide roads, up to 27% of the stations lie on a traffic island: the line runs along the middle of the road, through the islands.
- **The line is not always in the middle.** The swissTLM3D line is off the middle of the road area by 0.1 to 0.6 m (median) and by about 1 to 4 m at the 90th percentile.
- **Bridges.** Of the stations on bridges, 79% lie in a road area in ZH A, but only 7% in GE A, 27% in GE B, 33% in TI B and 16% in TI C. A bridge object covers 70% to 94% of them.
- **Walls.** The survey has 14 to 209 km of walls per square, swissTLM3D at most 0.7 km. 38% to 59% of the wall length lies within about 10 m of a paved road. In the squares A to C of TI a wall stands within 4 m of the edge on 25% to 41% of the road sides.
- **Vineyards.** swissTLM3D has the large vineyards (GE C: 183 ha in both, 176 ha at the same place). It lacks small ones (TI B: 9 ha against 19 ha).
- **Motorways.** Too few in the squares to decide (1.3 km and 3.5 km). The road area there also holds the hard shoulders, and 27% of the expressway stations lie on the island between the carriageways.

## Terms and credits

**The platform** (`https://www.geodienste.ch/terms-of-use`, read 2026-12-22): the use must fit the terms of each canton. Fair use is 10 requests a minute for the WFS, and one dataset per offer and day for the download service (AtomFeed, STAC). For use offline or in a database, the download service must be used. The platform's own copyright does not cover the geodata: they are under the terms of each canton.

**The three sample cantons:**

| Canton | What the terms say | Credit |
|---|---|---|
| GE | Data of level A (open data): private and commercial use, copying, publishing, changing and combining are allowed. The source must be named, with the date of the extract and, where it applies, how the data was processed. | "Source : Portail des données SITG (État de Genève), extrait en date du …" (the form of the general conditions, 5.3.1), the full date of the extract (the date of the asset in the catalogue, not the day of the download), "données modifiées" |
| TI | Public geodata (access level A) may be used and distributed, enriched, processed and used commercially. The source must be named, also when the data is passed on. | "Fonte: Amministrazione cantonale - Canton Ticino" |
| ZH | Open geodata have no limits of use, also for commercial use. A source credit is recommended. | "Amtliche Vermessung, Kanton Zürich" |

**Published blocks.** For these three cantons the terms allow a published block that contains data made from the survey, with the credit. The block index names each canton in `credits` (`attribution`, `datasets`, `terms`), next to "© swisstopo". The survey keeps the full date of each extract from the download to the published credit; the other sources keep their year.

**Not clear:**

- GE has a second level, A* (private use only). The platform says "free use, source required" for the survey, which fits level A. The survey's own page in the Geneva catalogue was not found.
- A published block mixes swisstopo data, survey data and, later, OpenStreetMap and community data under the ODbL. The cantons ask for a credit only, which the ODbL also passes on. No lawyer has checked this mix.
- The terms of some free cantons were not read yet (see below). The publish stops for them until they are.

**Read later (#144, 2026-12-23):** the general conditions of GE and TI (both PDFs) confirm the table. **SG** allows the display of its data in one's own application, when that is internal or free for the public (general conditions, 18b), but the data may be passed on only with the permission of the canton. A published block passes it on, so SG stays local only.

**Read later (#324, 2026-12-24):** UR and ZG allow it with a credit. AG, BE, GL, GR, SZ and VS are not clear, and LU, NW and OW ask for a permission, so their data stays local only. The terms, the credits and the reasons are in [tools/blocks/README.md](../tools/blocks/README.md#data-sources-and-credits). Two questions come back: AG and BE do not name changes, and GL and SZ let the data be passed on only under the same conditions, while some layers of a block are under the ODbL.

**Where the terms of the 20 free cantons are** (from the service list of 2026-12-22):

| Canton | Statement on the platform | Terms |
|---|---|---|
| AG | Free use, source required | `https://www.ag.ch/geoportal/geodatenshop/Nutzungsbedingungen.aspx?Typ=NutzungsbedingungenAGIS1` |
| AI | Free use, source required | `https://www.geodienste.ch/pdfs/AI/av/data/Nutzungsbedingungen_AI_annex-123-2.pdf` |
| AR | Free use | `https://ar.ch/fileadmin/user_upload/Departement_Bau_Volkswirtschaft/Amt_fuer_Raum_Wald/Geoinformation_und_Vermessung/AR_Nutzungsbedingungen_Geodaten.pdf` |
| BE | Free use, source required | `https://geofiles.be.ch/internet/geo/geodaten/agi-dv-nutzungsbedingungen-de.pdf` |
| BL | Free use, source required | `https://www.baselland.ch/politik-und-behorden/direktionen/volkswirtschafts-und-gesundheitsdirektion/amt-fur-geoinformation/geoportal/geodaten/nutzung-von-geodaten` |
| BS | Free use, source required | `https://www.bs.ch/bvd/grundbuch-und-vermessungsamt/geo/anwendungen/agb#oeffentliche-geodaten` |
| FR | Free use, source required | No page named |
| GE | Free use, source required | `https://sitg.ge.ch/ressources/conditions-utilisation-donnees` (read) |
| GL | Free use | `https://www.geodienste.ch/pdfs/GL/av/data/ktgl-ogd-geo-20180601.pdf` |
| GR | Free use, source required | `https://geo.gr.ch/geodaten/nutzungsbedingungen` |
| SG | No statement | `https://www.sg.ch/bauen/geoinformation/datenbezug/agb.html` |
| SH | Free use | No page named |
| SO | Free use | No page named |
| SZ | Free use, source required | `https://www.geodienste.ch/pdfs/SZ/av/data/Nutzungsbestimmungen_Geodaten_Kanton%20SZ%20AV.pdf` |
| TG | Free use, source required | No page named |
| TI | Free use, source required | `https://www4.ti.ch/dt/sg/sai/ugeo/temi/geoportale-ticino/geoportale/condizioni-utilizzo/` (read) |
| UR | Free use, source required | `https://www.lisag.ch/nutzungsbestimmungen-gis-uri` |
| VS | Free use, source required | No page named |
| ZG | Free use, source required | `https://zg.ch/de/planen-bauen/geoinformation/geoinformationen-nutzen/nutzungsbedingungen` |
| ZH | Free use | `https://geo.zh.ch/terms-of-use` (read) |

JU, LU, NE, NW, OW and VD need an approval, and most of them a contract. The platform marks NE, TI and VS as not complete.

## Decisions per kind

The order of the sources is the same for every kind:

1. **swissTLM3D** gives the road network, the classes, the heights, the bridges and the tunnels. Nothing replaces it.
2. **The survey** gives the areas on the ground and what is measured from them.
3. **OpenStreetMap** gives the attributes and the point objects that the two others do not have (#32, #42), and the pavements where the survey has no data.
4. **A rule** fills what is left (#111).

**Matching rule: the place decides.** The cut of the survey (below) has a coverage grid of 10 m cells. A cell is covered when its centre lies in a land cover area of the survey, whatever the class. So the grid follows a canton border and a hole in the data to 10 m. In a covered cell the survey decides for its kinds, also when it says "nothing here". In a cell that is not covered, the next source decides. So no object of one source is compared with an object of another, and nothing is added twice. The one exception is the road width: there the line decides, not the cell. A width belongs to a swissTLM3D line by the line's `uuid`, and a line that the survey could not measure takes the next source.

| Kind | Take it? | Covered by the survey | Not covered | Where it goes |
|---|---|---|---|---|
| Pavements | Yes | `Trottoir` areas. No rule and no OpenStreetMap pavement there. | OpenStreetMap where it says something, also "no" (#42). Else the rule of #111. | Ground layer, as asphalt. The viewer then places kerbs, parked cars, lamps and crossings as it does now. |
| Traffic islands | Yes | `Verkehrsinsel` areas | None | Ground layer: stone up to 100 m², grass above. Never asphalt, so no car parks on an island. |
| Road widths | Yes | Measured per swissTLM3D line in the road areas (rule below) | For a line that is not measured, with or without survey data around it: OpenStreetMap `width`, else lanes × 3.5 m (#42), else the class width of today | Road layer: the width of the line. Everything that reads the width follows: the mesh, the ground, the clearance, the tunnel tube. |
| Road areas | Yes | `Strasse_Weg` areas within 15 m of a paved road line become asphalt. Other road areas (farm and forest tracks) stay as the line draws them. | The drawn line only, as today | Ground layer. Shows squares, bays and wide junctions beyond the drawn road. The clearance plane counts these areas as road, so the viewer puts no parked car, lamp or tree into a bus bay or the mouth of a junction. |
| Paved yards | Yes | `uebrige_befestigte` areas: asphalt where the land is built over (the 7% test of the pavement rule), gravel elsewhere. The 3 m gravel ring around buildings is left out. | The 3 m gravel ring, as today | Ground layer |
| Walls | Yes, first only beside roads (built, see [tools/map/README.md](../tools/map/README.md#walls)) | `Mauer` areas and lines within 10 m of a drawn road or track of 2 m or wider | `tlm_bauten_mauer` of swissTLM3D (few) | A new optional layer of wall meshes (#127). Heights come from the terrain. |
| Vineyards | Yes | `Reben` of swissTLM3D, plus `Reben` of the survey | `Reben` of swissTLM3D | Ground layer, a plane of its own (#128) |

Reasons:

- **Pavements from the survey first.** It is measured and official, it has the shape of each pavement, and it covers villages where OpenStreetMap knows the pavement of only half the streets (`docs/street-level-data.md`).
- **Widths from the survey before OpenStreetMap.** The survey measures the paved area to centimetres. OpenStreetMap has few `width` tags, and lanes × 3.5 m is an estimate. The lane count still comes from OpenStreetMap (#42); the survey has none. Where both exist, the build draws no more lanes than fit at 2.5 m each.
- **Pavements stay flat.** A pavement is paint in the ground layer. It has no height, the kerb stones of the viewer do not collide, and the grip of the car comes from the road lines. So a pavement does not change how a race drives. If a later task gives pavements a raised kerb, the kerb is an obstacle as islands and humps are: an arcade race has a flat road.
- **Vineyards from swissTLM3D first.** It covers the whole country under terms that we already meet, so #128 works in every canton. The survey only adds small vineyards.
- **Islands in the ground layer first.** It needs no change of the viewer. The drawn road hides an island that lies under it; see question 7.
- **Walls only beside roads first.** A block can hold thousands of kilometres of walls. Half of them lie near a road, where the player sees them.
- **Yards as asphalt only in built-over land.** The class also holds gravel yards of farms. In a town a forecourt is mostly asphalt or paving.

Not taken now: buildings (swissBUILDINGS3D stays), parcels, addresses and building numbers (never), stairs, shelters and car ports, pools, fountains, single trees, masts and rail areas. Some of them are good ideas for later tasks.

> Pavements, islands, road areas and yards are built in #126: see [tools/map/README.md](../tools/map/README.md#pavements-islands-and-yards). One change from the table: a road area farther than 15 m from a paved line is also asphalt when it lies in a town. Without this, the middle of a square was grass. And where an unpaved road on the ground is nearer than every paved one, the area is not asphalt: else a gravel road in a town had strips of asphalt beside it.

## Where there is no free data

The fallback is decided per 10 m cell of the coverage grid, not per canton. So it also works in the parts of NE, TI and VS that have no data, in a block that lies across a canton border, and in a canton that was not downloaded.

| Kind | Fallback |
|---|---|
| Pavements | OpenStreetMap where it says something (#42), else the rule of #111: both sides of paved streets where 7% or more of the land is built over |
| Road widths | OpenStreetMap (#42), else the class width |
| Traffic islands | None |
| Paved yards | The 3 m gravel ring around buildings |
| Walls | The few walls of swissTLM3D |
| Vineyards | swissTLM3D |

The cantons without free data are JU, LU, NE, NW, OW and VD. SG is built but not published until its terms are read (question 4).

## Road widths

> Roundabouts got a rule of their own later, see the final rule.
>
> Built in #146. The final rule is in [tools/map/README.md](../tools/map/README.md#road-widths). It differs from the design below: a line is measured together with the road it goes on in (100 m to both sides), which removed nine of ten jumps of 1 m or more between two lines of one road; roundabouts and the single carriageways of divided roads kept their class width at first, because their line is not in the middle (that of a carriageway runs along its inner edge), and have rules of their own now; a bridge takes the narrower road at its ends and does not use the bridge objects, because these include the pavements (median 1 m too wide, 4 m for one in ten); no road is narrower than 3 m; the job versions did not go up, because a build without the survey gives the same files.

The width is measured once per swissTLM3D line, in the cut step, over the whole line. So two blocks that share a line get the same width, and no road changes its width at a block edge. The cut uses every canton file on disk that the line touches. When a neighbour canton is downloaded later, the blocks at that border are cut again (the manifest entry of a cut shows which canton files it used).

1. **Which lines:** paved lines of the classes "3m Strasse" to "10m Strasse". Motorways, expressways, ramps, access roads, squares and rest areas are never measured.
2. **Road mask:** the `Strasse_Weg` areas. For a line that is not one carriageway of a divided road (`richtungsgetrennt`) and not a roundabout (`kreisel`), the `Verkehrsinsel` areas count as road too, so an island in the middle does not cut the width in half.
3. **Stations:** one every 5 m, counted from the start of the line. The first and the last 10 m are not used, because a road gets wider at a junction. A line shorter than 30 m uses its middle third.
4. **Rays:** from each station one ray to the left and one to the right, square to the line, until it leaves the mask. A ray stops after 1.5 times the class width.
5. **Station width:** with the two distances `l` and `r`: `2 × min(l, r) + min(|l − r|, 1 m)`. So a line that is off the middle does not push the drawn road more than 0.5 m over the real edge. A station is valid when both rays found an edge and `l + r` is between 0.6 and 2.2 times the class width.
6. **Line width:** a line is measured when it has 4 or more valid stations, and they are half or more of its stations. Its width is the median of the station widths, rounded to 0.1 m, not less than 0.8 times the class width and not more than the class width plus 3 m. Where the lower limit and the 0.5 m of point 5 disagree, the limit wins: a road is never drawn narrower than 0.8 times its class width, also when it then lies over the real edge. The road report lists these lines. In the samples 59% to 93% of the road length is measured this way; the widths inside one line differ by about 1 m (median).
7. **Gaps:** a line that is not measured takes the next source: OpenStreetMap (#42), then the class width. This is one rule for every such line: the classes of point 1 that are never measured, private roads on other paved land, and places without data.
8. **Bridges:** a station on a bridge also uses the bridge objects (`Bruecke_Passerelle`) as mask, less 0.3 m on each side for the parapets. A bridge measured this way is not wider than the narrower road at its two ends plus 1 m, and not narrower than that road. A bridge that is not measured takes the width of the narrower road at its two ends. Lines on a bridge that follow each other are one structure: all of them get one width, from the roads at the two ends of the chain. A structure with no measured road at either end takes the next source, as in point 7. Tunnels, galleries and underpasses do the same.
9. **No short neck:** a line shorter than 30 m between two wider lines takes the width of the narrower of the two.
10. **Junctions:** the junction patch is made from the widths of its arms, as today.
11. **Markings:** the marking style still comes from the class width. Lane lines come with #42.

One width per line is the simple first version. A later task can cut a long line where its width changes.

The numbers in this rule (10 m, 1.5 times, 0.6 to 2.2 times, plus 3 m) are start values. The width task (#146) tunes them on a test block and writes the final ones into `tools/map/README.md`.

## Where the data enters the build

The survey is **an input next to swissTLM3D**. It adds no rows to the swissTLM3D tables, because several jobs need it in different ways. Walls are a new layer.

**Download.** A new command of the blocks tools (`npm run blocks -- download --survey`, code in a new folder `tools/survey/`):

- It reads the service list and the STAC item of each canton of the selection (`https://www.geodienste.ch/stac/collections/av/items/av-<canton>`) and takes the asset `geopackage_zip`.
- It refuses a canton whose `publication_data` is not "Frei erhältlich".
- It downloads a canton only when the asset's `md5` differs from the file on disk, and never twice on one day. It checks the file against the `md5`.
- It never uses the WFS.
- The file goes to `data/swisstopo/ch.geodienste.av/<canton>/` and into `swisstopo/manifest.json`, with its SHA-256, the date of the asset and the canton's terms page.
- Size: 30 to 760 MB zipped per canton, 5.5 GB for the 20 free cantons, about three times that unzipped.

**Cut.** `npm run blocks -- survey-cut` writes one file per block from the canton files and swissTLM3D. The file is named after its contents, `data/swisstopo/ch.geodienste.av.cut/<block>-<first 12 characters of its SHA-256>.gpkg`, as the OpenStreetMap cut of `tools/osm-import` is. A new cut never replaces the file of an older one; the manifest entry of the block changes only after the new file is complete, so a build that runs at the same time reads the bytes that its job keys name.

| Table | Contents |
|---|---|
| `cover` | Areas of the block plus 100 m, with `kind` (`road`, `pavement`, `island`, `paved`, `vineyard`) and `canton` |
| `wall_area`, `wall_line` | The valid walls of the block plus 100 m |
| `road_width` | `uuid` of the swissTLM3D line, `width`, and the share of its stations that were valid. One row per measured line that meets the block plus the margin that the `roads` job reads around it (the same constant), so a junction at the block edge has the same arm widths in both blocks. |
| `coverage` | The coverage grid of the block plus 100 m: one bit per 10 m cell (about 320 kB) |
| `meta` | The fingerprint of the swissTLM3D file that the widths were measured on, and the version of the cut tool. No dates and no checksums of the canton files. |

The file is a GeoPackage, written with `node:sqlite` as the tests already do, in LV95. It has no building numbers, no municipality numbers and no parcels. The rows are written in a fixed order and without a time stamp, so the same data gives the same bytes. The manifest entry of the cut (`swisstopo/manifest.json`) holds what the file leaves out: per canton the date of the extract and the checksum of the canton file, the terms page, and one checksum per table.

The build checks the cut before it uses it: when the swissTLM3D fingerprint in `meta` is not the one of the swissTLM3D file that the build reads, the build stops and asks for a new cut. A width measured on an older line is never put on a new one.

Why a cut and not the canton file: a canton file changes every day or week. A job that names the canton file in its key would build every tile of the canton again after each download. With the cut, only the blocks whose data changed are built again, and of them only the layers that read the changed table.

**Build jobs:**

| Job | Change | Version in `JOB_VERSIONS` |
|---|---|---|
| `roads` | Reads `road_width` and gives each line its width (`classifyRoad` gets the measured width) | Raise |
| `roads-tile` | No code change; built again through the `roads` job | - |
| `terrain` | No code change; the tiles fitted under changed roads are built again | - |
| `ground` | Paints `cover` (road areas, pavements, islands, yards), uses the measured widths for the road strips and the clearance, uses `coverage` for the fallback, and counts the painted road areas as road in the clearance plane | Raise |
| `walls` (new) | One wall mesh file per 1 km tile, `walls/<x>_<y>.glb`; the manifest gets a `walls` key | New |
| `roads-national` | No change: the roads of the national base keep the class width | - |

Only the jobs that read the cut get it in their key, and only the checksum of the tables they read, or `none`: `roads` the one of `road_width`; `ground` the ones of `cover`, `coverage` and `road_width`; `walls` the ones of the wall tables. So a changed pavement builds the ground tiles of its block again and nothing else, and a new download whose data did not change for a block builds nothing. The jobs after them (`roads-tile`, the fitted terrain) follow through the hashes of what they depend on, as today. A block without a cut gives the same files as before, byte for byte.

**Formats:**

- Road files: no change. `width` is already a number per line.
- Ground files: no change for pavements, islands and yards. Vineyards (#128) add an optional plane with the share of the vines and the direction of the rows, behind a new header flag (4; the lawn of the parks took flag 2). The plane is a trailer: it comes last, after the trees, the clearance plane and the lawn, where there are any. The channel count in the header stays 8 and no existing byte moves, because the reader of today refuses another count and reads what follows the two planes as trees. Older readers then ignore the extra bytes, as they do for the clearance plane.
- Walls: a new optional layer. A package without the `walls` key has no walls.
- Publishing: `walls` becomes a layer in `MANIFEST_FIELDS`, in the default layers and in the file list of `publish` (`manifestFiles`), and in the stitched world of several blocks. `tools/lib/source-terms.ts` gets one entry per canton whose terms were read (`ch.geodienste.av.<canton>`). A block with survey data of another canton stops the publish, as an unknown source does today.
- What a package really holds: the world manifest gets a `survey` key that names, per layer made with the survey (`roads`, `ground`, `walls`), the cantons and the dates of their extracts. A build keeps the layers of an earlier build that it does not make again, so a build that makes no walls removes the `walls` key, and `publish` checks `TERMS` against the `survey` record of the layers it uploads, not only against the source list of the last build. Without this, walls from a canton that must not be published could stay in a block after a build without the survey.

**What a host must change:**

- Nothing to keep playing. Every addition is optional, and an old viewer ignores it.
- To show walls and vineyard rows, a host takes the engine version that draws them (`viewer/ENGINE.md` and `CHANGELOG.md` in those tasks).
- A host must show the credit text of every block on screen (`credits.attribution`), not a fixed "© swisstopo" and not only the text of the first block. Today `PublishedWorld` keeps the credits of the block it started in. The download task (#144) changes the engine so that the credits and the terms links grow as blocks join.
- A host that publishes blocks must accept the terms of each canton in them.
- A host that stores race results must store the map version (question 8): a rebuilt block has other road widths.

## Open tasks

The owner agreed to these changes (question 9). The issues were changed and the new tasks were created on 2026-12-22. This section says what changed and why.

**#32, design of the OpenStreetMap additions:**

The issue already holds these four points: it was changed while this design was in review.

- Use the order of the sources of this design: swissTLM3D, then the survey, then OpenStreetMap, then a rule.
- Use the same pattern: a cut per block next to swissTLM3D, and the coverage grid of 10 m cells to decide the place.
- In covered cells, do not take pavements, squares and paved areas from OpenStreetMap (also #112).
- State how the credit and the share-alike terms of the ODbL work in a block that also holds survey data.

**#42, lanes, widths and sidewalks from OpenStreetMap:**

- Width: the measured width of the survey first, then `width`, then lanes × 3.5 m, then the class width.
- Lanes stay from OpenStreetMap everywhere. Draw no more lanes than fit at 2.5 m each.
- `sidewalk*`: only in cells that the survey does not cover.
- Split "record the map version with each race result" into its own task (question 8).

**#111, the pavement rule** (built, see [tools/map/README.md](../tools/map/README.md#pavements)):

- The rule becomes the last fallback. Give it a test "is this place decided by another source?", so that the survey (#126) and OpenStreetMap (#42) can switch it off per place.
- Share the 7% built-over test with the yards of this design.

**#63, the settings for obstacles and races:**

- Decided by the owner (question 6): what stands along the edge of a road and keeps the car on it is drawn and solid in a race by default. This covers walls, fences and roadside guardrails. The guardrails of bridges stay solid in every race, as today.
- The player can turn these barriers off for a race. This is a task of its own (#148, question 11): it reviews the race classes and how a race shows its class.
- What stands on the road or beside it as an obstacle stays hidden unless the race is realistic: parked cars, lamps, islands, humps, bollards and signs. A wall or a fence on an island or in a roundabout counts as a part of the island.
- The free drive setting "Guardrails: solid or not solid" also covers walls and fences.
- Later, in its own task: the race editor takes single walls or fences out of one race, where the build put one at a wrong place. The list belongs to the race, so every racer has the same road.

**Roadside guardrails and fences from OpenStreetMap (#147, built: [tools/map/README.md](../tools/map/README.md#guardrails-fences-and-noise-barriers)):**

- Neither the survey nor swissTLM3D has guardrails. OpenStreetMap has guardrails, fences, walls and noise barriers as lines (`barrier=*`).
- The task takes the ones beside a drawn road and writes them into the same layer as the walls, each with its kind. It uses the collision of the walls task.
- If the data is too thin or too wrong on motorways, the task adds a rule: a motorway has a barrier on both outer edges and between the two directions.

**The build tasks.** #126 is too large for one task: it holds a download tool, the ground layer and the road network, and its parts have different risks and different needs. Proposed split:

| Task | Contents | Needs | Model, effort | Estimate |
|---|---|---|---|---|
| #144 (new, from #126) | Download and cut of the survey, the credits and the terms in the manifest, in `publish` and in the engine (the credits of every block on screen). Nothing else visible changes. | #125 | Claude Opus, high | 300k to 500k tokens |
| #126 (smaller) | Ground layer: pavements, islands, road areas, yards, and the fallback by coverage | #144, #63, #111 (the shared pavement rule and the built-over test) | Claude Opus, high | 300k to 500k tokens |
| #145 (new, from #42) | The road build with each race result | - | Claude Opus, medium | 150k to 250k tokens |
| #146 (new, from #126) | Road widths: the measurement in the cut, the `roads` and `ground` jobs, the road report | #144, #145 | Claude Opus, high | 400k to 700k tokens |
| #127 | Walls. Add: only within 10 m of a drawn road; the walls of swissTLM3D where there is no survey; the layer `walls`, with a kind per piece so that fences and guardrails can join it later. Walls are solid in a race by default (question 6): the car slides along a wall, as `railPush` does for the rails of a bridge, and the end of a wall is round. A wall on a traffic island or in a roundabout gets the kind of the island. Before the default is fixed, the task lists where the routes and the ghosts of the saved races meet a wall, and the owner drives a few of them. | #144 (not all of #126), #145, #63 | as in the issue | as in the issue |
| #128 | Vineyard rows. Change: the areas come from swissTLM3D first, so the task works in every canton and can start without the survey. New title: "Vineyard rows from swissTLM3D and the cadastral survey". Add: a plane in the ground file. | #125; #144 only for the survey part | as in the issue | as in the issue |
| #147 (new) | Roadside guardrails, fences and noise barriers from OpenStreetMap, in the layer of the walls. A rule for motorways if the data is not good enough. | #127, #63 | Claude Opus, medium | 300k to 500k tokens |
| #148 (new) | Race classes: the levels of obstacles and barriers, and a display without emoji. The agent proposes models and mock-ups, the owner chooses. | #63 | Claude Opus, medium | 300k to 500k tokens |

Order: #144 and #111, then #126 and #145, then #146 and #127, then #147. #128 and #148 can start when what they need is done; #128 needs only this design.

## Risks

| Risk | What limits it |
|---|---|
| A canton's terms do not allow what we do | Only cantons with read terms are published (`tools/lib/source-terms.ts`). A lawyer checks before the first public service. |
| A visible step at the border of a canton without free data | The fallback rules give pavements there too. Question 3 stays open. |
| A measured width is wrong: a parking lane makes the road too wide, or the line is off the middle | The limits of the rule (0.8 times to plus 3 m, the 0.5 m overhang), the road report, and a test block before the default changes |
| Race times change with each rebuild | The road build in race results (#145), and no automatic refresh (question 10) |
| More parked cars and lamps cost frame time and stop the car in races | #63 comes first. #126 measures the frame time before and after. |
| Cars and lamps on private forecourts | Question 5 |
| Walls get wrong heights: the terrain model smears a wall into a slope, and a garden wall has no height in any data | #127 samples the terrain on both sides and smooths the top. A wall without a terrain step gets a low default height. |
| Solid walls change saved races: a line that cut a corner now meets a wall | The walls task tests the saved races before the default is fixed. The player can choose a race without barriers (#148), and a race result names its road build (#145). A wall never stands on a drawn road, and none stands in a roundabout in an arcade race. The car slides along a wall. Later the race editor can take single walls out of a race. |
| The survey and swissTLM3D do not agree: a wall or an island on a drawn road | No wall on a drawn road (#127). Islands are never solid in the first version. |
| The platform changes its files, or the survey moves to its new data model (DMAV) with other class names | Only the cut step knows the tables and the class names. The download checks the tables and stops with a clear message. |
| Disk space: 5.5 GB zipped for 20 cantons, about 16 GB unzipped | Download only the cantons of the selection. The canton files can go after the cut; the owner decides. |

## Limits

- Three cantons and ten squares. Other cantons can draw bridges, pavements and walls in another way.
- The width rule was not built. The numbers come from a script that measured stations, not from drawn roads.
- No terms were read for 17 of the 20 free cantons.
- OpenStreetMap was not compared again; its numbers are in `docs/street-level-data.md`.
