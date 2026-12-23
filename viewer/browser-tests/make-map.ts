/**
 * The map of the browser tests: a fictional place of 2 km × 2 km, made by code and built with the real map build. It is
 * the fixture of the map tools (tools/map/test-helpers.ts: a tilted plane with a lake, a forest, single trees, four
 * settlements with stations, a street across the centre) with a ring road, houses along the street, a bridge with a road
 * below it, a hill with a tunnel, a wall beside the east road, a roundabout at (400, -300) with a mound and a tree on its island, and a street with a
 * carriageway for each direction from (100, 300) to (700, 300), drawn 3.5 m beside the lines of the data.
 *
 * Positions here and in the tests are metres east and north of the centre, (0, 0):
 *
 *   (-600, 600) ──── tunnel under the hill (0, 600) ──── (700, 600)
 *        │                                                    │
 *   (-600, -5) ──── street with houses from x = 350 ───── (700, 20)
 *        │                                                    │
 *   (-600, -600) ──── bridge over the road at x = 50 ─── (700, -600)
 */
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { boxBuilding, FIXTURE_CENTRE, fixtureHeight, writeFixture, type RoadFeature } from '../../tools/map/test-helpers.ts';
import { fingerprint, readSwisstopoFiles } from '../../tools/map/sources.ts';
import type { Rect } from '../../tools/lib/geometry.ts';
import { LV95_SRS } from '../../tools/lib/geopackage-write.ts';
import { geometryBlob } from '../../tools/osm-import/package.ts';
import { writeCut } from '../../tools/survey/cut.ts';
import { CUT_VERSION, emptyCoverage, type CutFile } from '../../tools/survey/format.ts';
import { buildWorld } from '../../tools/map/world/build.ts';

const c = FIXTURE_CENTRE;
type Point = [number, number, number];

/** A round hill of 60 m around (0, 600), flat again 250 m from its middle. */
const hill = (e: number, n: number): number => dome(Math.hypot(e - c.e, n - c.n - 600) / 250, 60);
/** The mound on the island of the roundabout, and its tree in the middle. */
const ISLAND = { x: 400, y: -300, r: 10, height: 1.5 } as const;
const mound = (e: number, n: number): number => dome(Math.hypot(e - c.e - ISLAND.x, n - c.n - ISLAND.y) / ISLAND.r, ISLAND.height);
const dome = (r: number, height: number): number => (r < 1 ? height * (0.5 + 0.5 * Math.cos(Math.PI * r)) : 0);
const relief = (e: number, n: number): number => hill(e, n) + mound(e, n);
/** A point of a road, `up` m above the plane. */
const at = (x: number, y: number, up = 0): Point => [c.e + x, c.n + y, fixtureHeight(c.e + x, c.n + y) + up];
const road = (name: string, points: Point[], more: Partial<RoadFeature> = {}): RoadFeature => ({ objektart: '8m Strasse', name, points, ...more });
/** A piece of the ring of the roundabout, along the edge of its island as in swissTLM3D, from one angle to another (degrees, counter-clockwise from east). */
const ring = (from: number, to: number): RoadFeature => {
  const n = Math.round((to - from) / 15);
  const point = (deg: number) => at(ISLAND.x + ISLAND.r * Math.cos((deg * Math.PI) / 180), ISLAND.y + ISLAND.r * Math.sin((deg * Math.PI) / 180));
  return road('Round Road', Array.from({ length: n + 1 }, (_, i) => point(from + ((to - from) * i) / n)), { objektart: '6m Strasse', kreisel: 'Wahr' });
};
/** One carriageway of a street with separated directions: the line of swissTLM3D is its left edge. */
const divided = (points: Point[]): RoadFeature => road('Divided Road', points, { objektart: '6m Strasse', richtungsgetrennt: 'Wahr' });

const ROADS: RoadFeature[] = [
  road('Example Street', [at(300, 20), at(500, 20), at(700, 20)], { objektart: '6m Strasse' }),
  road('Example Street', [at(-600, -5), at(-300, -5)], { objektart: '6m Strasse' }),
  road('East Road', [at(700, -600), at(700, -300), at(700, 20)]),
  road('East Road', [at(700, 20), at(700, 300)]),
  road('East Road', [at(700, 300), at(700, 600)]),
  road('West Road', [at(-600, -600), at(-600, -300), at(-600, -5)]),
  road('West Road', [at(-600, -5), at(-600, 300), at(-600, 600)]),
  road('Bridge Road', [at(-600, -600), at(-300, -600), at(-150, -600, 1), at(0, -600, 8)]),
  road('Bridge Road', [at(0, -600, 8), at(100, -600, 8)], { kunstbaute: 'Bruecke' }),
  road('Bridge Road', [at(100, -600, 8), at(250, -600, 1), at(400, -600)]),
  road('Bridge Road', [at(400, -600), at(700, -600)]),
  ring(-90, 90),
  ring(90, 270),
  road('Round Road', [at(400, -290), at(400, -150)], { objektart: '6m Strasse' }),
  road('Round Road', [at(400, -310), at(400, -600)], { objektart: '6m Strasse' }),
  // its lines 6 m apart: a carriageway 3.5 m to the right of each
  road('Divided Road', [at(700, 300), at(600, 300)]),
  divided([at(600, 300), at(560, 303), at(140, 303), at(100, 300)]),
  divided([at(100, 300), at(140, 297), at(560, 297), at(600, 300)]),
  road('Under Road', [at(50, -900), at(50, -600), at(50, -300)], { objektart: '4m Strasse' }),
  road('Tunnel Road', [at(-600, 600), at(-400, 600), at(-230, 600)]),
  road('Tunnel Road', [at(-230, 600), at(0, 600), at(230, 600)], { kunstbaute: 'Tunnel' }),
  road('Tunnel Road', [at(230, 600), at(450, 600), at(700, 600)]),
];

/** Houses on both sides of the street, 12 m from its middle. */
const HOUSES = [350, 390, 430, 470, 510, 550, 590].flatMap((x, i) =>
  [32, -4].map((y, side) => {
    const h = fixtureHeight(c.e + x, c.n + y);
    return boxBuilding(`H${i}${side}`, c.e + x, c.n + y, c.e + x + 12, c.n + y + (side ? -10 : 10), h - 1, h + 7);
  }),
);

/** A wall of the cadastral survey: 80 m along the East Road, 6 m west of its middle. */
const WALL = [c.e + 694, c.n - 520, 0, c.e + 694, c.n - 440, 0];

/** A cut of a survey that has nothing but the wall. */
function writeSurvey(file: string, area: Rect, roads: string): CutFile {
  const wall = geometryBlob({ values: {}, line: WALL }, LV95_SRS)!;
  writeCut(file, { features: { cover: [], wall_area: [], wall_line: [{ values: ['XX'], ...wall }] }, coverage: emptyCoverage(area), cantons: ['XX'] }, { rows: [], roads, cantons: [] });
  return { file, cut: { version: CUT_VERSION, cantons: [{ canton: 'XX', date: '2020-01-02', sha256: 's', terms: 't' }], tables: { road_width: 'w', cover: 'c', coverage: 'g', wall_area: 'a', wall_line: 'l' }, widths: { roads, cantons: [] } } };
}

/** Builds the map into `out`. */
export async function makeMap(out: string): Promise<void> {
  const fx = await writeFixture({ places: true, roads: ROADS, buildings: HOUSES, relief, terrainGsd: 2, trees: [[ISLAND.x, ISLAND.y]] });
  try {
    const area = { minE: c.e - 1000, minN: c.n - 1000, maxE: c.e + 1000, maxN: c.n + 1000 };
    const files = await readSwisstopoFiles(fx.swisstopoDir, area);
    const { run } = await buildWorld({
      files,
      survey: writeSurvey(path.join(fx.dataDir, 'survey.gpkg'), area, fingerprint(files.roads[0]!)),
      origin: { e0: c.e, n0: c.n },
      area,
      out: path.resolve(out),
      shape: { leafSize: 250, levels: 4, posts: 60, texture: 64, rootTexture: 64, emptyTexture: 8, layerSize: 500, farSize: 1000, ground: 125 },
      now: new Date('2020-01-02T00:00:00Z'),
    });
    if (run.failed.length) throw new Error(`the test map was not built: ${JSON.stringify(run.failed)}`);
  } finally {
    await rm(fx.dataDir, { recursive: true, force: true });
  }
}
