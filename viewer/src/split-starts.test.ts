/** The setting "Show race starts" with two people at the screen: which starts the races show, and at whose start each one is. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group } from 'three';
import { newRace, type PackageStamp } from './race-model.ts';
import { Races, type RacesHost } from './races.ts';
import { fakePage, FakeNode } from './test-dom.ts';
import { MemoryUserStore } from './user-store.ts';
import { CompositeWorld } from './world.ts';

fakePage();
const paint = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (() => ({ width: 0, addColorStop: () => undefined })), set: (o, k: string, v) => ((o[k] = v), true) });
Object.assign(FakeNode.prototype, { getContext: () => paint });

const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2600000, n0: 1200000 }, data: 'invented 2026' };

/** Two races; the first person stands at the start of "a", the second one at that of "b". */
async function races() {
  const setting = { shown: false };
  const store = new MemoryUserStore();
  for (const [id, x] of [['a', 0], ['b', 500]] as const) await store.put('races', id, { ...newRace(id, STAMP), id, start: { x, z: 0, yaw: 0 }, finish: { x, z: -300, yaw: 0 } });
  const host: Partial<RacesHost> = {
    store, parent: new FakeNode('div') as unknown as HTMLElement, stamp: STAMP, scene: new Group(), world: new CompositeWorld(),
    adopt: () => undefined, keepBright: () => undefined, groundAt: () => 0, driving: () => undefined, canDrive: () => true,
    split: () => true, others: () => [{ x: 500, y: 0, z: 0 }], player: () => ({ x: 0, y: 0, z: 0, yaw: 0, driving: true }), vehicle: () => 'car',
    note: () => undefined, hint: () => '', startKeys: () => ({ key: '', pad: '' }), ghostOn: () => false, startsShown: () => setting.shown,
    trees: () => true, realistic: () => false, obstaclesStand: () => false,
  };
  const all = new Races(host as RacesHost);
  await all.load();
  let now = 0;
  /** What shows after a frame: the starts in the world and on the minimaps, and the race of the line of each person. */
  const look = () => {
    all.update(++now, 0, 0, 0, { x: 500, z: 0 });
    return [all.scene.startMarkers.map((m) => m.id), all.startsNear().length, all.startsNear({ x: 500, z: 0 }).length, all.promptOf(0)?.title, all.promptOf(1)?.title];
  };
  return { all, setting, look };
}

test('off: no start in the world and on the minimaps, and no line for anybody; the list has all races', async () => {
  const { all, setting, look } = await races();
  assert.deepEqual(look(), [[], 0, 0, undefined, undefined]);
  assert.deepEqual(all.list().map((r) => [r.id, r.startable]), [['a', true], ['b', true]]);
  setting.shown = true;
  assert.deepEqual(look(), [['a', 'b'], 2, 2, 'a', 'b']);
});

test('off: a race that somebody chose shows its start, until both have started it', async () => {
  const { all, look } = await races();
  all.choose('b');
  assert.deepEqual(look(), [['b'], 1, 1, undefined, 'b']);
  const race = (await all.prepare('b', 'start'))!;
  assert.ok(all.startTogether(race, [], () => []));
  assert.deepEqual(look(), [[], 0, 0, undefined, undefined]);
});
