/** Buildings of an airport in a fictional region: x east, y north, metres from the origin; the ground is at 400 m. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mesh } from '../../house/mesh.ts';
import { boundingRect, type Polygon } from '../../lib/geometry.ts';
import type { MappedAirport } from '../../osm-additions/format.ts';
import { BRIDGE_STEP, isAirportCode, lookCode, packAirport, TOWER_STEP, unpackAirport, type AirportStyle } from '../airport-style.ts';
import { addPolygon } from '../buildings.ts';
import type { CityBuilding } from '../citygml.ts';
import { unpackStyle } from '../facade-style.ts';
import { addFacades } from '../facades.ts';
import { AirportBuildings, buildingParts } from './airport-buildings.ts';

const [E, N, BASE] = [100_000, 50_000, 400];
type Box = readonly [x0: number, y0: number, x1: number, y1: number, low: number, high: number];
const ring = ([x0, y0, x1, y1]: readonly number[]): [number, number][] => [[x0!, y0!], [x1!, y0!], [x1!, y1!], [x0!, y1!], [x0!, y0!]].map(([x, y]) => [E + x!, N + y!]);
const outline = (kind: MappedAirport['kind'], ...at: number[]): MappedAirport => ({ kind, osm: 'w1', line: ring(at) });
const gate = (x: number, y: number): MappedAirport => ({ kind: 'gate', osm: 'n1', line: [[E + x, N + y], [E + x, N + y]], detail: 'upper' });

/** The looks of the walls of a building of boxes, by the middle of each wall and its foot: `x,y,low`. */
function looks(parts: MappedAirport[], boxes: Box[], paving: Polygon[] = []): Record<string, AirportStyle | undefined> {
  const walls = new Mesh();
  const roofs = new Mesh();
  const surfaces: CityBuilding['surfaces'] = [];
  const middles: string[] = [];
  for (const b of boxes) {
    const [low, high] = [BASE + b[4], BASE + b[5]];
    const pts = ring(b).map(([e, n]) => [e - E, n - N] as const);
    for (let i = 0; i < 4; i++) {
      const [[ax, ay], [bx, by]] = [pts[i]!, pts[i + 1]!];
      addPolygon(walls, [[[ax, low, -ay], [bx, low, -by], [bx, high, -by], [ax, high, -ay]]]);
      middles.push(`${(ax + bx) / 2},${(ay + by) / 2},${b[4]}`);
    }
    addPolygon(roofs, [pts.slice(0, 4).map(([x, y]) => [x, high, -y] as [number, number, number])]);
    surfaces.push({ type: 'roof', polygons: [[ring(b).flatMap(([e, n]) => [e, n, high])]] } as CityBuilding['surfaces'][number]);
  }
  const building: CityBuilding = { id: 'fictional', egids: [], surfaces };
  const look = new AirportBuildings(parts, paving).lookOf(building, boundingRect(boxes.map((b) => [ring(b)])));
  if (!look) return {};
  addFacades('fictional', walls, roofs, [230, 225, 214], undefined, undefined, undefined, undefined, { look, origin: { e0: E, n0: N } });
  const out: Record<string, AirportStyle | undefined> = {};
  const [p, s] = [walls.positions, walls.attributes._FACADE_SHAPE!.values];
  const perWall = p.length / 3 / middles.length;
  middles.forEach((key, i) => {
    const code = s[i * perWall * 4 + 3]!;
    if (!isAirportCode(code)) return void (out[key] = undefined);
    const { look: kind, more } = unpackAirport(code);
    out[key] = { look: kind, more };
  });
  return out;
}

test('the style code of an airport is negative, and an old viewer finds a wall material in it', () => {
  for (const look of ['terminal', 'hangar', 'tower', 'bridge'] as const)
    for (const more of [0, 7, 15]) {
      const code = packAirport({ look, more }, 200);
      assert.ok(code < 0 && code >= -32768);
      assert.deepEqual(unpackAirport(code), { look, more, seed: 200 });
      // (what the viewer reads from the lowest bits)
      assert.equal(unpackStyle(code + 32768).material, lookCode(look));
    }
  assert.equal(unpackAirport(packAirport({ look: 'tower', more: 99 }, 1)).more, 15);
});

test('a terminal: all walls of a building in its outline, only those beside it of a larger one, none elsewhere', () => {
  const terminal = [outline('terminal', 0, 0, 100, 30)];
  assert.deepEqual(new Set(Object.values(looks(terminal, [[1, 1, 99, 29, 0, 15]])).map((l) => l?.look)), new Set(['terminal']));
  const half = looks(terminal, [[0, 0, 100, 30, 0, 15], [0, 30, 100, 90, 0, 15]]);
  assert.deepEqual([half['50,0,0']?.look, half['50,90,0'], half['100,60,0']], ['terminal', undefined, undefined]);
  assert.deepEqual(looks(terminal, [[200, 0, 300, 30, 0, 15]]), {});
});

test('the doors of a hangar are in the long walls that look over the paved ground', () => {
  const found = looks([outline('hangar', 0, 0, 80, 60)], [[0, 0, 80, 60, 0, 15]], [[ring([-20, -100, 100, 0])]]);
  assert.deepEqual([found['40,0,0'], found['40,60,0'], found['0,30,0']], [{ look: 'hangar', more: 1 }, { look: 'hangar', more: 0 }, { look: 'hangar', more: 0 }]);
});

test('a control tower has glass in its cabin; one without a cabin of its own at its top, and a low part is no tower', () => {
  const parts = [outline('terminal', 0, 0, 100, 30), outline('tower', 40, 10, 50, 20)];
  const base: Box = [0, 0, 100, 30, 0, 15];
  const cabin = looks(parts, [base, [40, 10, 50, 20, 15, 40], [41, 11, 49, 19, 40, 44.5]]);
  assert.deepEqual([cabin['45,11,40'], cabin['45,10,15'], cabin['50,0,0']], [{ look: 'tower', more: 4.5 / TOWER_STEP }, { look: 'tower', more: 0 }, { look: 'terminal', more: 0 }]);
  assert.deepEqual(looks(parts, [base, [40, 10, 50, 20, 15, 40]])['45,10,15'], { look: 'tower', more: 4 / TOWER_STEP });
  assert.deepEqual(looks([outline('tower', 40, 10, 50, 20)], [[40, 10, 50, 20, 0, 9]])['45,10,0'], { look: 'terminal', more: 0 });
});

test('a small building between a terminal and a gate is a boarding bridge, open under its floor', () => {
  const parts = [outline('terminal', 0, 0, 100, 30), gate(50, 48)];
  const [style] = Object.values(looks(parts, [[48, 30, 52, 47, 0, 9]]));
  assert.deepEqual(style, { look: 'bridge', more: Math.round((9 - 2.8) / BRIDGE_STEP) });
  // without a gate, and away from the terminal
  assert.ok(Object.values(looks(parts.slice(0, 1), [[48, 30, 52, 47, 0, 9]])).every((l) => l?.look !== 'bridge'));
  assert.deepEqual(looks(parts, [[48, 40, 52, 47, 0, 9]]), {});
});

test('a tile takes what is near it', () => {
  const rect = { minE: E, minN: N, maxE: E + 1000, maxN: N + 1000 };
  const kinds = (parts: MappedAirport[]) => buildingParts(parts, rect).map((p) => p.kind);
  assert.deepEqual(kinds([outline('terminal', -300, 0, -200, 30), outline('hangar', -900, 0, -800, 30), { kind: 'taxiway', osm: 'w3', line: [[E, N], [E + 5, N]] }]), ['terminal']);
});
