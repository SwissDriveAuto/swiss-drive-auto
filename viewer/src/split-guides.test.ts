import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import type { Seat } from './game-seat.ts';
import { mppForAll, PEOPLE_MPP, peopleOf, personColour } from './people.ts';
import { partsOf } from './split-layout.ts';
import { guideLayout, makeSplitGuides, MAP_EDGE, type SplitGuidesHost } from './split-guides.ts';
import { fakePage, FakeNode } from './test-dom.ts';

fakePage();
/** The colours that every canvas was filled with. */
const fills: string[] = [];
const paint = new Proxy({} as Record<string, unknown>, {
  get: (o, k: string) => o[k] ?? (() => undefined),
  set: (o, k: string, v) => ((o[k] = v), k === 'fillStyle' && fills.push(String(v)), true),
});
Object.assign(FakeNode.prototype, { getContext: () => paint });
Object.assign(globalThis.window, { devicePixelRatio: 1 });

/** Somebody at (x, z) who drives north, with the camera 7 m behind. */
function seat(x: number, z: number): Seat {
  const camera = new PerspectiveCamera(70, 640 / 720);
  camera.position.set(x, 3, z + 7);
  const drawn = { position: new Vector3(x, 0, z), yaw: 0 };
  return { camera, desktop: { yaw: 1 }, driving: { active: true, vehicle: { position: drawn.position, yaw: 0, drawn }, world: { roads: undefined } } } as unknown as Seat;
}

function setup(seats: Seat[], options = { minimap: true, showAddress: true }) {
  const container = new FakeNode('div');
  const guides = makeSplitGuides({ container, game: { seats, races: undefined, addressTiles: undefined }, navOf: () => undefined, options: () => options, minimap: {}, locationHud: { tunnelAt: undefined } } as unknown as SplitGuidesHost);
  const parts = partsOf(seats.length, 1280, 720);
  const root = container.children[0]!;
  return { guides, parts, root, options, others: (i: number) => root.children[i]!.children.filter((e) => e.className === 'split-other'), map: (i: number) => root.children[i]!.children.find((e) => e.className === 'split-map')! };
}

test('each one has an arrow to the other one in its colour, with the distance', () => {
  const g = setup([seat(0, 0), seat(0, -100)]);
  g.guides.update(g.parts, 0);
  assert.equal(g.root.children.length, 2);
  const [own, other] = g.others(0);
  assert.deepEqual([own!.hidden, other!.hidden], [true, false]);
  assert.equal(other!.textContent, '100 m');
  assert.equal(g.others(1)[0]!.textContent, '100 m', 'also to the one behind');
  assert.equal(g.others(1)[1]!.hidden, true);
});

test('a vehicle that one sees nearby has no mark, and one that is near but out of the picture has', () => {
  const g = setup([seat(0, 0), seat(0, -15)]);
  g.guides.update(g.parts, 0);
  assert.equal(g.others(0)[1]!.hidden, true, 'in front');
  assert.equal(g.others(1)[0]!.hidden, false, 'behind');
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

test('the arrows stay clear of the minimap and the top in every part', () => {
  for (const [count, width, height] of [[2, 1280, 720], [2, 1920, 1080], [2, 800, 900], [2, 1000, 700], [4, 1920, 1080]] as const)
    for (const part of partsOf(count, width, height)) {
      const { map, frame } = guideLayout(part);
      assert.ok(frame.top < frame.bottom && frame.left < frame.right);
      assert.ok(map <= part.width / 2, 'the map has room beside the speed');
      if (part.height >= 340) assert.ok(frame.bottom * part.height + 28 <= part.height - MAP_EDGE.bottom - map, `${width} × ${height}: over the map`);
    }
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
