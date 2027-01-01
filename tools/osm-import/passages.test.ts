import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoadNetwork, profileAt } from '../map/road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from '../map/roads.ts';
import { buildingModel, openBuildings, swissModel, type BuildingModel } from './buildings.ts';
import type { Row } from './features.ts';
import { posts } from '../map/roof-posts.ts';
import { footprint, HEADROOM, passagesOf, withoutLanes } from './passages.ts';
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
function make(tags: Tags, outline: P2[], roads: Row[], { holes = [], on = ground, covered = [] }: { holes?: P2[][]; on?: (e: number, n: number) => number; covered?: Row[] } = {}): { model: BuildingModel; count: Record<string, number> } {
  const plain = buildingModel('b', tags, [outline, ...holes], on)!;
  const models: BuildingModel[] = [plain];
  const { roof, opening, ...rest } = openBuildings(models, [{ id: 'b', tags, polygon: [outline, ...holes], urban: 0 }], on, passagesOf(roads, on, covered));
  const count = { roof, opening, ...(rest.corner || rest.left ? rest : {}) };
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

/** The area of the undersides at the height of a passage's ceiling, seen from above, m²; and whether one lies over a point. */
const area = (r: readonly (readonly number[])[]): number => Math.abs(r.reduce((s, p, i) => s + p[0]! * r[(i + 1) % r.length]![1]! - r[(i + 1) % r.length]![0]! * p[1]!, 0)) / 2;
const ceilings = (model: BuildingModel): number[][][] => model.walls.slice(model.standing).filter((w) => w.every((p) => p[2] === w[0]![2]) && area(w) > 1e-6) as unknown as number[][][];
const covers = (r: number[][], [e, n]: P2): boolean => r.reduce((odd, [x, y], i) => {
  const [u, v] = r[(i + 1) % r.length]!;
  return y! > n !== v! > n && e < x! + ((n - y!) / (v! - y!)) * (u! - x!) ? !odd : odd;
}, false);

test('a motorway opens a building where its lanes are drawn, not where its line is', () => {
  // the line is the left edge of the lanes, 5 m beside their middle
  const motorway = { objektart: 'Autobahn', richtungsgetrennt: 'Wahr', verkehrsbedeutung: 'Hochleistungsstrasse' };
  const line: P2[] = [[-400, 5], [400, 5]];
  const { model, count } = make({ building: 'yes' }, block(0, 0, 12, 8), [road(line, 'covered', motorway)]);
  assert.equal(count.opening! + count.roof!, 1);
  assert.ok(clearance(model, [[-40, 0], [40, 0]]) > 4, `${clearance(model, [[-40, 0], [40, 0]])}`);
  // and not a house that only the line runs through
  assert.deepEqual(make({ building: 'yes' }, block(0, 9, 12, 7.8), [road(line, 'covered', motorway)]).count, { roof: 0, opening: 0 });
});

test('a road that goes on along the building is free all the way', () => {
  // out through the south wall, then along it
  const line: P2[] = [[0, 40], [0, -1.5], [80, -1.5]];
  const { model } = make({ building: 'house' }, block(20, 10, 50, 20), [road(line, 'covered')]);
  assert.ok(clearance(model, line) > CAR, `${clearance(model, line)}`);
});

test('no post of an open roof stands on a road of the other data, which can open a building too', () => {
  // (a Swiss road has no number of an OpenStreetMap way)
  const swiss = road([[-40, 4], [40, 4]], 'service', { uuid: '{1}' });
  const { model } = make({ building: 'roof' }, block(0, 0, 24, 20), [swiss]);
  assert.ok(clearance(model, [[-40, 4], [40, 4]]) > 2.5);
  // a drive opens a house only where its open copy is mapped as a passage
  assert.equal(make({ building: 'house' }, block(0, 0, 24, 20), [swiss]).count.opening, 0);
  assert.equal(make({ building: 'house' }, block(0, 0, 24, 20), [swiss], { covered: [road([[-20, 5], [20, 5]], 'covered')] }).count.opening, 1);
  assert.equal(make({ building: 'house' }, block(0, 0, 24, 20), [swiss], { covered: [road([[2, -20], [2, 20]], 'covered')] }).count.opening, 0);
});

test('the sides of a passage have no gap where the pieces of the road meet', () => {
  const { model } = make({ building: 'house' }, block(0, 0, 30, 20), [road([[-40, 0], [3, 0]], 'covered', { objektart: '6m Strasse' }), road([[3, 0], [40, 0]], 'covered', { objektart: '6m Strasse' })]);
  for (const side of [-1, 1]) {
    // the walls beside the lane, along it
    const walls = model.walls.slice(0, model.standing).filter((w) => w.every((p) => Math.abs(p[1] - side * 3.8) < 1e-6));
    const spans = walls.map((w) => [Math.min(...w.map((p) => p[0])), Math.max(...w.map((p) => p[0]))]).sort((a, b) => a[0]! - b[0]!);
    assert.ok(Math.abs(spans.reduce((s, [a, b]) => s + b! - a!, 0) - 30) < 0.01, JSON.stringify(spans));
    spans.slice(1).forEach(([a], i) => assert.ok(Math.abs(a! - spans[i]![1]!) < 0.01));
  }
  // one ceiling, not two in the same place
  assert.ok(Math.abs(ceilings(model).reduce((s, r) => s + area(r), 0) - 30 * 7.6) < 0.1);
});

test('a passage has no ceiling over an open courtyard', () => {
  const yard = block(0, 0, 12, 30).reverse();
  const { model, count } = make({ building: 'house' }, block(0, 0, 40, 40), [road([[-60, 0], [60, 0]], 'covered', { ...main, objektart: '6m Strasse' })], { holes: [yard] });
  // one carriageway through two wings is no customs yard
  assert.deepEqual(count, { roof: 0, opening: 1 });
  assert.ok(ceilings(model).some((r) => covers(r, [-13, 0.01])) && ceilings(model).some((r) => covers(r, [13, 0.01])));
  assert.ok(!ceilings(model).some((r) => covers(r, [0.01, 0.01])));
  assert.ok(clearance(model, [[-60, 0], [60, 0]]) > 3);
});

test('the footprint of lanes that cross is one area', () => {
  const lanes: P2[][] = [[[-30, -3], [30, -3], [30, 3], [-30, 3]], [[-3, -30], [3, -30], [3, 30], [-3, 30]], [[-20, -3], [40, -3], [40, 3], [-20, 3]]];
  const { sides, parts } = footprint([block(0, 0, 40, 40).slice(0, -1)], lanes);
  assert.ok(Math.abs(parts.reduce((s, r) => s + area(r), 0) - (2 * 40 * 6 - 36)) < 1e-6);
  // four corners, each with two sides of 17 m
  assert.ok(Math.abs(sides.reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0) - 8 * 17) < 1e-6);
});

test('one carriageway is one, wherever its pieces end', () => {
  for (const e of [40, 41]) {
    const { count } = make({ building: 'house' }, block(0, 0, 20, 12), [road([[-e, 0], [e, 0]], 'public', { ...main, richtungsgetrennt: 'Falsch' })]);
    assert.deepEqual(count, { roof: 0, opening: 1 }, `${e}`);
  }
});

test('a public road that cuts a corner of a building takes the corner off, without an opening', () => {
  const house = block(5, 5, 10, 10);
  const line = (off: number): P2[] => [[-10, off], [10, 20 + off]];
  // it touches the corner, then cuts 1.4 m of it, then runs through for 5.7 m
  for (const [off, count] of [[0, { roof: 0, opening: 0 }], [-1, { roof: 0, opening: 0, corner: 1, left: 0 }], [-4, { roof: 0, opening: 1 }]] as const) assert.deepEqual(make({ building: 'yes' }, house, [road(line(off), 'public')]).count, count, `${off}`);
  const { model } = make({ building: 'yes' }, house, [road(line(-1), 'public')]);
  // the wall ends beside the lane (5 m wide), and is a house as before: no wall over the lane, the roof on the walls
  assert.ok(Math.abs(clearance(model, line(-1)) - 2.8) < 0.01, `${clearance(model, line(-1))}`);
  assert.equal(model.standing, 5);
  const over = (r: BuildingModel['roofs'][number]): boolean => covers(r[0] as unknown as number[][], [0.6, 9.4]);
  assert.ok(!model.roofs.some(over) && model.roofs.some((r) => covers(r[0] as unknown as number[][], [6, 4])));
  // a drive leaves it as it is, and a road mapped as a passage opens it
  assert.deepEqual(make({ building: 'yes' }, house, [road(line(-1), 'service')]).count, { roof: 0, opening: 0 });
  assert.equal(make({ building: 'yes' }, house, [road(line(-1), 'covered')]).count.opening, 1);
  // a hut that would lose most of itself stays
  assert.deepEqual(make({ building: 'yes' }, block(1.5, 8.5, 3, 3), [road(line(-1), 'public')]).count, { roof: 0, opening: 0, corner: 0, left: 1 });
});

test('a building without the lanes keeps its courtyard', () => {
  const lane: P2[] = [[-1, 7], [4, 12], [1, 15], [-4, 10]];
  const yard = block(5, 5, 2, 2).reverse();
  const cut = withoutLanes([block(5, 5, 10, 10), yard], [lane])!;
  assert.equal(cut.length, 2);
  // the corner is a triangle of 2 m
  assert.ok(Math.abs(area(cut[0]!.slice(0, -1)) - 98) < 1e-6 && Math.abs(area(cut[1]!.slice(0, -1)) - 4) < 1e-6);
  // a lane through the middle would leave two buildings
  assert.equal(withoutLanes([block(5, 5, 10, 10)], [[[-5, 4], [15, 4], [15, 5], [-5, 5]]]), undefined);
});

/** Whether a wall at car height stands across a–b. */
function crosses(model: BuildingModel, a: P2, b: P2): boolean {
  const turn = (p: readonly number[], q: readonly number[], r: readonly number[]): number => (q[0]! - p[0]!) * (r[1]! - p[1]!) - (q[1]! - p[1]!) * (r[0]! - p[0]!);
  return model.walls.some((w) => {
    const zs = w.map((p) => p[2]);
    const [c, d] = [w[0]!, w[1]!];
    return Math.min(...zs) < H + CAR && Math.max(...zs) > H + CAR && turn(a, b, c) > 0 !== turn(a, b, d) > 0 && turn(c, d, a) > 0 !== turn(c, d, b) > 0;
  });
}

test('a passage has its whole ceiling where a road has a node a few millimetres off its line', () => {
  for (const off of [0, 0.004, -0.008, 0.011, 0.05]) {
    const { model } = make({ building: 'house' }, block(0, 0, 24, 20), [road([[-20, 0], [0, off], [20, 0]], 'covered')]);
    const sum = ceilings(model).reduce((n, c) => n + area(c), 0);
    assert.ok(Math.abs(sum - 24 * 5.6) < 0.2, `${off}: ${sum}`);
  }
});

test('a corner comes off also where the road has a node beside it, a few millimetres off its line', () => {
  for (const off of [0, 0.004, -0.004, 0.008, -0.011]) for (const at of [-2, 0, 1.3]) {
    const diamond: P2[] = [[0, 0], [10, -10], [20, 0], [10, 10], [0, 0]];
    const { count, model } = make({ building: 'yes' }, diamond, [road([[0.7, -60], [0.7 + off, at], [0.7, 60]], 'public')]);
    assert.deepEqual(count, { roof: 0, opening: 0, corner: 1, left: 0 }, `${off} ${at}`);
    assert.ok(!crosses(model, [0.7, -30], [0.7, 30]));
  }
});

test('a building with a passage loses the corner that is in another street as well', () => {
  const street = road([[-10, -1], [10, 19]], 'public');
  const { count, model } = make({ building: 'yes' }, block(15, 5, 30, 10), [street, road([[22, -40], [22, 40]], 'covered')]);
  assert.deepEqual(count, { roof: 0, opening: 1, corner: 1, left: 0 });
  assert.ok(!crosses(model, [-9, 0], [9, 18]) && !crosses(model, [22, -30], [22, 30]));
});

test('a house of some storeys over a dual carriageway keeps its walls', () => {
  const lanes = (pass: Row['pass']): Row[] => [road([[-60, -6], [60, -6]], pass, main), road([[60, 6], [-60, 6]], pass, main)];
  const kind = (tags: Tags, pass: Row['pass']): string => Object.entries(make(tags, block(0, 0, 30, 30), lanes(pass)).count).filter(([, n]) => n).map(([k]) => k).join();
  assert.equal(kind({ building: 'yes' }, 'covered'), 'roof');
  assert.equal(kind({ building: 'yes', 'building:levels': '1' }, 'covered'), 'roof');
  assert.equal(kind({ building: 'yes', 'building:levels': '6' }, 'covered'), 'opening');
  // a customs yard that is only mapped as a public building
  assert.equal(kind({ building: 'public', amenity: 'police' }, 'public'), 'roof');
  assert.equal(kind({ building: 'office' }, 'covered'), 'opening');
  assert.equal(kind({ building: 'yes' }, 'passage'), 'opening');
  // what is mapped as a customs building is one
  assert.equal(kind({ building: 'yes', barrier: 'border_control', 'building:levels': '2' }, 'public'), 'roof');
});

test('a drive from the street into another wing opens no garage', () => {
  const wings: P2[] = [[0, 0], [40, 0], [40, 40], [24, 40], [24, 14], [0, 14], [0, 0]];
  const { count, model } = make({ building: 'yes' }, wings, [road([[-40, 7], [43, 7], [90, 7]], 'public'), road([[43, 7], [42, 20], [34, 24]], 'service')]);
  assert.equal(count.opening, 1);
  assert.ok(crosses(model, [42, 20], [34, 24]) && !crosses(model, [-30, 7], [60, 7]));
});

test('a wall at the edge of a lane stays', () => {
  for (const off of [-0.003, -0.001, 0, 0.001, 0.003]) {
    const y = 2.8 + off;
    const { model } = make({ building: 'house' }, [[-10, -10], [10, -10], [10, y], [2, y], [2, 10], [-10, 10], [-10, -10]], [road([[-40, 0], [40, 0]], 'covered')]);
    assert.ok(crosses(model, [5, 1], [5, 4]), `the outline, ${off}`);
    assert.ok(crosses(model, [-5, 1], [-5, 4]), `the side of the passage, ${off}`);
    assert.ok(!crosses(model, [-30, 0], [30, 0]));
  }
});

test('a passage is high enough over a crest between its ends', () => {
  // the middle of a stretch of 10 m is 2 m higher than its ends
  const crest = (e: number): number => H + 2 * Math.max(0, 1 - Math.abs(e - 5) / 5);
  const line: Row = { ...road([[-40, 0], [40, 0]], 'covered') };
  const { model } = make({ building: 'house' }, block(5, 0, 10, 12), [line], { on: crest });
  const top = Math.max(...[...Array(41)].map((_, i) => {
    const net = buildRoadNetwork([{ ...(classifyRoad(line.values as unknown as RoadAttributes) as Omit<RoadLine, 'points'>), points: line.line! }], { minE: -100, minN: -100, maxE: 100, maxN: 100 }, { heightAt: crest });
    return profileAt(net.lines[0]!.profile, 40 + i / 4).h;
  }));
  assert.ok(top > H + 0.6, `${top}`);
  const lowest = Math.min(...ceilings(model).flat().map((p) => p[2]!));
  assert.ok(lowest >= top + HEADROOM - 0.01, `${lowest - top}`);
});

test('a building over a road in a strip keeps the look of the Swiss ones, and a roof on posts its own', () => {
  const look = (tags: Tags, pass: Row['pass']): BuildingModel => {
    const models = [swissModel('b', tags, [block(0, 0, 14, 12)], ground)!];
    openBuildings(models, [{ id: 'b', tags, polygon: [block(0, 0, 14, 12)], urban: 0 }], ground, passagesOf([road([[-40, 0], [40, 0]], pass)], ground), swissModel);
    return models[0]!;
  };
  const plain = swissModel('b', { building: 'house' }, [block(0, 0, 14, 12)], ground)!;
  const opened = look({ building: 'house' }, 'covered');
  assert.ok(opened.walls.length > plain.walls.length);
  assert.deepEqual([opened.facade, opened.roofColour], [plain.facade, plain.roofColour]);
  assert.equal(look({ building: 'roof' }, 'public').facade, 'shed');
});
