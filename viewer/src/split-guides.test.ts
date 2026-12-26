import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { Seat } from './game-seat.ts';
import { markOther } from './minimap.ts';
import { mppForAll, PEOPLE_MPP, peopleOf, personColour } from './people.ts';
import { partsOf } from './split-layout.ts';
import { makeSplitGuides, MAP_EDGE, mapSize, type SplitGuidesHost } from './split-guides.ts';
import { fakePage, FakeNode } from './test-dom.ts';

fakePage();
/** The colours that every canvas was filled with. */
const fills: string[] = [];
const paint = new Proxy({ measureText: () => ({ width: 30 }) } as Record<string, unknown>, {
  get: (o, k: string) => o[k] ?? (() => undefined),
  set: (o, k: string, v) => ((o[k] = v), k === 'fillStyle' && fills.push(String(v)), true),
});
Object.assign(FakeNode.prototype, { getContext: () => paint });
Object.assign(globalThis.window, { devicePixelRatio: 1 });

/** Somebody at (x, z) who drives north, or along `yaw`. */
function seat(x: number, z: number, yaw = 0): Seat {
  const drawn = { position: new Vector3(x, 0, z), yaw };
  return { desktop: { yaw: 1 }, driving: { active: true, vehicle: { position: drawn.position, yaw, drawn }, world: { roads: undefined } } } as unknown as Seat;
}

function setup(seats: Seat[], options = { minimap: true, showAddress: true }) {
  const container = new FakeNode('div');
  const guides = makeSplitGuides({ container, game: { seats, races: undefined, addressTiles: undefined }, navOf: () => undefined, options: () => options, minimap: {}, locationHud: { tunnelAt: undefined }, height: () => 0 } as unknown as SplitGuidesHost);
  const parts = partsOf(seats.length, 1280, 720);
  const root = container.children[0]!;
  return { guides, parts, root, options, list: (i: number) => root.children[i]!.children.find((e) => e.className.includes('split-others'))!, map: (i: number) => root.children[i]!.children.find((e) => e.className === 'split-map')! };
}

const turn = (e: FakeNode) => (e.children[0]!.style as unknown as { transform: string }).transform;

test('without the minimap an arrow and the distance stand in its place, seen from the own vehicle', () => {
  // the first one looks west, the second one is north of it: to the right
  const g = setup([seat(0, 0, Math.PI / 2), seat(0, -100)], { minimap: false, showAddress: true });
  g.guides.update(g.parts, 0);
  assert.equal(g.root.children.length, 2);
  const [own, other] = g.list(0).children;
  assert.deepEqual([g.list(0).hidden, own!.hidden, other!.hidden], [false, true, false]);
  assert.equal(other!.textContent, '100 m');
  assert.equal(turn(other!), 'rotate(1.57rad)');
  assert.equal(turn(g.list(1).children[0]!), 'rotate(3.14rad)', 'the one behind');
  g.options.minimap = true;
  g.guides.update(g.parts, 16);
  assert.deepEqual([g.list(0).hidden, g.map(0).hidden], [true, false], 'one or the other');
});

test('on the minimap the other one is a dot inside, and an arrow at the rim outside; it turns with the vehicle', () => {
  const view = { x: 10, z: 20, yaw: 0, range: 100 };
  const text = { width: 30, height: 12 };
  const mark = (dx: number, dz: number, yaw = 0) => markOther({ ...view, yaw }, { x: 10 + dx, z: 20 + dz }, 80, text);
  const near = mark(30, 0);
  assert.equal(near.far, false);
  assert.deepEqual([Math.round(near.x), Math.abs(Math.round(near.y))], [24, 0]);
  const ahead = mark(0, -500);
  assert.equal(ahead.far, true);
  assert.deepEqual([Math.round(ahead.x), Math.round(ahead.y), ahead.angle], [0, -60, 0]);
  const behind = mark(0, 500);
  assert.deepEqual([Math.round(behind.y), Math.abs(behind.angle)], [60, Math.PI]);
  // north of a vehicle that looks west is on its right
  const turned = mark(0, -500, Math.PI / 2);
  assert.deepEqual([Math.round(turned.x), Math.abs(Math.round(turned.y)), turned.angle.toFixed(2)], [60, 0, '1.57']);
});

test('the distance is beside the mark and never on the letters of the compass, on maps of every size', () => {
  for (const half of [48, 70, 85, 170])
    for (const metres of [5, 40, 99, 101, 9000])
      for (let a = 0; a < 6.28; a += 0.1) {
        const text = { width: half < 60 ? 34 : half * 0.45, height: Math.max(11, half * 0.13) };
        const m = markOther({ x: 0, z: 0, yaw: 0, range: 100 }, { x: Math.sin(a) * metres, z: -Math.cos(a) * metres }, half, text);
        const corner = Math.hypot(Math.abs(m.textX) + text.width / 2, Math.abs(m.textY) + text.height / 2);
        assert.ok(corner <= half * 0.78, `${half} px, ${metres} m, ${a.toFixed(1)}: ${corner}`);
        assert.ok(Math.abs(m.textY - m.y) >= text.height / 2 + half * 0.08, 'not on the mark');
      }
});

test('who flies is seen where they are, and sees the others from there; the vehicle below does not count', () => {
  const flyer = seat(0, 0);
  Object.assign(flyer, { walker: { fly: true, position: new Vector3(500, 80, 0) }, desktop: { yaw: 0 } });
  Object.assign(flyer.driving!, { active: false });
  const g = setup([flyer, seat(0, 0)], { minimap: false, showAddress: true });
  g.guides.update(g.parts, 0);
  assert.equal(g.list(0).children[1]!.textContent, '500 m');
  assert.equal(turn(g.list(0).children[1]!), 'rotate(-1.57rad)', 'to the west');
  assert.equal(turn(g.list(1).children[0]!), 'rotate(1.57rad)');
});

test('the minimaps are there when the setting is on; one part has nothing', () => {
  fills.length = 0;
  const g = setup([seat(0, 0), seat(40, 0)]);
  g.guides.update(g.parts, 0);
  g.guides.update(g.parts, 16);
  assert.equal(g.map(0).hidden, false);
  for (const colour of [0, 1].map(personColour)) assert.equal(fills.filter((f) => f === colour).length, 2, 'once as the arrow in the middle, once as the dot');
  g.options.minimap = false;
  g.guides.update(g.parts, 32);
  assert.deepEqual([g.map(0).hidden, g.map(1).hidden], [true, true]);
  g.guides.update(partsOf(1, 1280, 720), 48);
  assert.equal(g.root.children.length, 0);
});

test('the minimap has room beside the speed in every part', () => {
  for (const [count, width, height] of [[2, 1280, 720], [2, 1920, 1080], [2, 800, 900], [2, 1000, 700], [4, 1920, 1080]] as const)
    for (const part of partsOf(count, width, height)) assert.ok(mapSize(part) + MAP_EDGE.right <= part.width / 2 - 50, `${width} × ${height}`);
});

test('everybody is in the list with their place, direction and colour; one alone is white', () => {
  const [a, b] = [seat(1, 2), seat(3, 4)];
  assert.deepEqual(peopleOf([a, b]), [{ x: 1, z: 2, yaw: 0, colour: personColour(0) }, { x: 3, z: 4, yaw: 0, colour: personColour(1) }]);
  assert.equal(peopleOf([a])[0]!.colour, '#ffffff');
});

test('the map goes out as far as it must for all, and stays when they are too far apart', () => {
  const own = { x: 0, z: 0 };
  assert.equal(mppForAll(own, [own, { x: 100, z: 0 }], 1280, 720, 6), 6, 'on it already');
  const mpp = mppForAll(own, [{ x: 0, z: 3000 }], 1280, 720, 6);
  assert.equal(mpp, 10);
  assert.ok(3000 / mpp <= 720 / 2 - 60);
  assert.equal(mppForAll(own, [{ x: 0, z: PEOPLE_MPP * 301 }], 1280, 720, 6), 6);
});
