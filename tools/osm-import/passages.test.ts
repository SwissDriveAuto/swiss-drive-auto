import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildingModel, openBuildings, type BuildingModel } from './buildings.ts';
import type { Row } from './features.ts';
import { HEADROOM, passagesOf, posts } from './passages.ts';
import type { Tags } from './pbf.ts';

type P2 = [number, number];
const H = 100;
const ground = (): number => H;
/** A closed rectangle around a point. */
const block = (e: number, n: number, w: number, d: number): P2[] => [[e - w / 2, n - d / 2], [e + w / 2, n - d / 2], [e + w / 2, n + d / 2], [e - w / 2, n + d / 2], [e - w / 2, n - d / 2]];
const road = (line: P2[], pass: Row['pass'], values: Record<string, string> = {}, h = H): Row => ({
  values: { objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', verkehrsbedeutung: 'k_W', ...values },
  line: line.flatMap(([e, n]) => [e, n, h]),
  pass,
});
const main = { objektart: '6m Strasse', richtungsgetrennt: 'Wahr', verkehrsbedeutung: 'Durchgangsstrasse' };

/** The volume of a building with the roads through it, and how it was opened. */
function make(tags: Tags, outline: P2[], roads: Row[]): { model: BuildingModel; count: Record<string, number> } {
  const plain = buildingModel('b', tags, [outline], ground)!;
  const models: BuildingModel[] = [plain];
  const count = openBuildings(models, [{ id: 'b', tags, polygon: [outline], urban: 0 }], ground, passagesOf(roads, ground));
  return { model: models[0]!, count };
}

/** The smallest distance from a path (level, at the ground) to the walls that a vehicle can touch: those between 0.3 m and `HEADROOM` − 0.1 m. */
function clearance(model: BuildingModel, path: P2[]): number {
  let best = Infinity;
  for (const w of model.walls) {
    const z = w.map((p) => p[2]);
    if (Math.max(...z) < H + 0.3 || Math.min(...z) > H + HEADROOM - 0.1) continue;
    for (let i = 0; i < w.length; i++) {
      const [a, b] = [w[i]!, w[(i + 1) % w.length]!];
      for (let k = 0; k <= 50; k++) {
        const p = [a[0] + ((b[0] - a[0]) * k) / 50, a[1] + ((b[1] - a[1]) * k) / 50];
        for (let j = 0; j + 1 < path.length; j++) {
          const [c, d] = [path[j]!, path[j + 1]!];
          const l2 = (d[0] - c[0]) ** 2 + (d[1] - c[1]) ** 2;
          const t = Math.max(0, Math.min(1, ((p[0]! - c[0]) * (d[0] - c[0]) + (p[1]! - c[1]) * (d[1] - c[1])) / l2));
          best = Math.min(best, Math.hypot(p[0]! - c[0] - (d[0] - c[0]) * t, p[1]! - c[1] - (d[1] - c[1]) * t));
        }
      }
    }
  }
  return best;
}
/** Half the width of the car's body and some air, m. */
const CAR = 1.5;

test('a customs yard is a roof on posts beside the lanes', () => {
  const lanes: P2[][] = [[[-60, -6], [60, -6]], [[60, 6], [-60, 6]]];
  for (const tags of [{ building: 'yes', barrier: 'border_control' }, { building: 'roof' }, { building: 'yes' }] as Tags[]) {
    const { model, count } = make(tags, block(0, 0, 30, 28), lanes.map((l) => road(l, 'public', main)));
    assert.deepEqual(count, { roof: 1, opening: 0 }, JSON.stringify(tags));
    for (const l of lanes) assert.ok(clearance(model, l) > 3, `${JSON.stringify(tags)}: ${clearance(model, l)}`);
    // it stands on something, and the roof is high enough for a lorry
    assert.ok(model.standing! >= 16, `${model.standing}`);
    assert.ok(Math.min(...model.walls.slice(0, model.standing).flat().map((p) => p[2])) < H);
    assert.ok(Math.min(...model.roofs.flat(2).map((p) => p[2])) > H + HEADROOM);
  }
});

test('a roof with no road under it stands on posts at its corners', () => {
  const { model, count } = make({ building: 'carport' }, block(0, 0, 6, 5), []);
  assert.equal(count.roof, 0);
  assert.equal(model.standing, 4 * 4);
});

test('no post stands on a lane', () => {
  const lane = { ring: [[-20, -3], [20, -3], [20, 3], [-20, 3]] as P2[], top: H };
  const all = posts([block(0, 0, 24, 20).slice(0, -1)], [lane]);
  assert.ok(all.length > 6);
  assert.ok(all.every(([, n]) => Math.abs(n) > 3));
});

test('a house over a road keeps its walls, with an opening for the road', () => {
  // a bend inside the house
  const line: P2[] = [[-40, 0], [0, 0], [30, 14]];
  const { model, count } = make({ building: 'house' }, block(0, 0, 16, 24), [road(line, 'covered')]);
  assert.deepEqual(count, { roof: 0, opening: 1 });
  assert.ok(clearance(model, line) > CAR, `${clearance(model, line)}`);
  // still a house: walls on the ground beside the road, the sides of the passage, and a wall over it
  assert.ok(clearance(model, line) < 4);
  assert.ok(clearance(model, [[-8, 8], [-8, 9]]) < 0.01);
  assert.ok(model.walls.some((w) => w.every((p) => Math.abs(p[0] + 8) < 1e-6 && p[2] >= H + HEADROOM - 1e-6)));
  const low = model.walls.slice(0, model.standing);
  assert.ok(low.length > 5 && low.every((w) => Math.min(...w.map((p) => p[2])) < H));
  assert.ok(model.walls.slice(model.standing).every((w) => Math.min(...w.map((p) => p[2])) >= H + HEADROOM - 1e-6));
});

test('a public road through a building that no tag explains gets an opening, a drive does not', () => {
  const line: P2[] = [[-40, 0], [40, 0]];
  assert.equal(make({ building: 'yes' }, block(0, 0, 12, 20), [road(line, 'public')]).count.opening, 1);
  assert.equal(make({ building: 'yes', layer: '1' }, block(0, 0, 12, 20), [road(line, 'service')]).count.opening, 1);
  const { model, count } = make({ building: 'yes' }, block(0, 0, 12, 20), [road(line, 'service')]);
  assert.deepEqual(count, { roof: 0, opening: 0 });
  assert.ok(clearance(model, line) < 0.01);
});

test('a building beside a road stays solid, and so does one under a bridge', () => {
  const solid = buildingModel('b', { building: 'house' }, [block(0, 9, 12, 12)], ground)!;
  // (the edge of the lane touches the wall)
  assert.deepEqual(make({ building: 'house' }, block(0, 9, 12, 12), [road([[-40, 1.5], [40, 1.5]], 'public')]).model, solid);
  const bridge = road([[-40, 9], [40, 9]], 'public', { kunstbaute: 'Bruecke' }, H + 12);
  assert.deepEqual(make({ building: 'house' }, block(0, 9, 12, 12), [bridge]).model, solid);
});

test('a road that runs in and out along a wall has no piece of the wall in its lane', () => {
  // into the house over the middle of its south side, out again, and in once more
  const line: P2[] = [[-40, -3], [-7, -1], [-5, 0.4], [-1, -0.4], [8, -0.4], [11, 0.4], [14, -3], [40, -3]];
  const { model, count } = make({ building: 'house' }, block(4, 6, 24, 12), [road(line, 'public')]);
  assert.equal(count.opening, 1);
  assert.ok(clearance(model, line) > CAR, `${clearance(model, line)}`);
});
