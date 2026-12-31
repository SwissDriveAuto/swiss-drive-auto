/** Where the little hills go, which one the key takes away, and when they are gone (jump-hills.ts). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HILL_STRENGTHS, JUMP_HILL } from './jump-hill.ts';
import { hillDistance, JumpHills, type HillMap, type Rider, type View } from './jump-hills.ts';

const map = (more: Partial<HillMap> = {}): HillMap => ({ groundAt: () => 400, roofAt: () => undefined, loadedAt: () => true, underground: () => false, waterAt: () => false, blocked: () => false, hidden: () => false, ...more });
/** At the origin, facing and going along −z. */
const rider = (kmh = 0, more: Partial<Rider> = {}): Rider => ({ x: 0, y: 400, z: 0, yaw: 0, vx: 0, vz: -kmh / 3.6, underground: false, ...more });
const view = (more: Partial<View> = {}): View => ({ x: 0, y: 402.5, z: 7, yaw: 0, ...more });
const [ANNA, BEN] = [{}, {}];

describe('where a hill goes', () => {
  it('lies ahead, farther at speed, and always within 20 to 50 m', () => {
    assert.deepEqual([0, 30, 300].map((kmh) => hillDistance(kmh / 3.6)), [20, 20, 50]);
    for (const kmh of [0, 30, 80, 300]) {
      const h = new JumpHills(map());
      assert.equal(h.press(ANNA, view(), rider(kmh), [], HILL_STRENGTHS[1]!), 'placed');
      assert.ok(Math.abs(h.list[0]!.x) < 1e-9 && Math.abs(-h.list[0]!.z - hillDistance(kmh / 3.6)) < 1e-9);
    }
  });

  it('lies where one goes, not where the vehicle looks; backwards where it looks', () => {
    const at = (r: Rider) => {
      const h = new JumpHills(map());
      h.press(ANNA, view(), r, [], HILL_STRENGTHS[1]!);
      return h.list[0]!;
    };
    const slide = at(rider(0, { vx: 10, vz: -10 }));
    assert.ok(Math.abs(slide.x + slide.z) < 1e-9 && slide.x > 10);
    assert.ok(at(rider(-20)).z < -19);
  });

  it('stands on the ground, also up a slope', () => {
    const h = new JumpHills(map({ groundAt: (_x, z) => 400 - 0.2 * z }));
    assert.equal(h.press(ANNA, view(), rider(100), [], HILL_STRENGTHS[1]!), 'placed');
    assert.ok(Math.abs(h.list[0]!.y - (400 - 0.2 * h.list[0]!.z)) < 1e-9);
  });

  it('looks for room a little nearer or farther, and else says why there is none', () => {
    const near = new JumpHills(map({ blocked: (_x, _y, z) => Math.abs(z + 20) < 5 }));
    assert.equal(near.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!), 'placed');
    assert.ok(near.list[0]!.z <= -25);
    const says = (more: Partial<HillMap>, r = rider()) => {
      const h = new JumpHills(map(more));
      const did = h.press(ANNA, view(), r, [], HILL_STRENGTHS[1]!);
      assert.equal(h.list.length, 0);
      return did;
    };
    assert.equal(says({ loadedAt: () => false }), 'loading');
    assert.equal(says({ groundAt: () => undefined }), 'loading');
    assert.equal(says({ blocked: () => true }), 'blocked');
    assert.equal(says({ hidden: () => true }), 'blocked');
    assert.equal(says({ waterAt: () => true }), 'water');
    assert.equal(says({ underground: () => true }), 'tunnel');
    assert.equal(says({}, rider(0, { underground: true })), 'tunnel');
    // the edge of a bridge or a wall along the way, a ditch across it everywhere, a slope like a roof
    assert.equal(says({ groundAt: (x) => (x > 2 ? 395 : 400) }), 'uneven');
    assert.equal(says({ groundAt: (_x, z) => 400 - 0.6 * z }), 'uneven');
    // a crest or a camber is fine
    const h = new JumpHills(map({ groundAt: (x, z) => 400 - 0.003 * z * z - 0.01 * x * x }));
    assert.equal(h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!), 'placed');
  });

  it('keeps away from the vehicle and the hill of the other one', () => {
    const h = new JumpHills(map());
    h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    assert.equal(h.press(BEN, view({ yaw: Math.PI }), rider(), [{ x: 0, z: -29 }], HILL_STRENGTHS[1]!), 'placed');
    assert.equal(h.list.length, 2);
    assert.ok(Math.hypot(h.list[0]!.x - h.list[1]!.x, h.list[0]!.z - h.list[1]!.z) >= 2 * JUMP_HILL.radius);
    assert.ok(Math.abs(h.list[1]!.z + 29) > JUMP_HILL.radius);
  });
});

describe('the key takes a hill away', () => {
  it('that one has in front and sees, else it puts the own one in front', () => {
    const h = new JumpHills(map());
    assert.equal(h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!), 'placed');
    assert.equal(h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!), 'removed');
    assert.equal(h.list.length, 0);
    // turned away: the new one takes the place of the old one
    h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    const [old] = h.list;
    assert.equal(h.press(ANNA, view({ yaw: Math.PI, z: -7 }), rider(0, { yaw: Math.PI }), [], HILL_STRENGTHS[1]!), 'placed');
    assert.ok(!h.list.includes(old!) && h.list[0]!.z > 0);
  });

  it('not when it is behind a house, or far away', () => {
    let house = false;
    const h = new JumpHills(map({ hidden: (_from, _to, ground) => ground && house }));
    h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    house = true;
    assert.equal(h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!), 'placed');
    house = false;
    assert.equal(h.seen(ANNA, view({ z: JUMP_HILL.removeWithin })), undefined);
    assert.ok(h.seen(ANNA, view()));
  });

  it('also the hill of the other one, and each has one of their own', () => {
    const h = new JumpHills(map());
    h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    h.press(BEN, view({ x: 200 }), rider(0, { x: 200 }), [], HILL_STRENGTHS[1]!);
    assert.equal(h.list.length, 2);
    assert.equal(h.press(BEN, view(), rider(), [], HILL_STRENGTHS[1]!), 'removed');
    assert.deepEqual(h.list.map((x) => x.x), [200]);
    // side by side both have one
    const both = new JumpHills(map());
    both.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    assert.equal(both.press(BEN, view({ x: 3 }), rider(0, { x: 3 }), [], HILL_STRENGTHS[1]!), 'placed');
    both.strengthen(BEN, HILL_STRENGTHS[3]!);
    assert.deepEqual(both.list.map((x) => x.strength), [HILL_STRENGTHS[1], HILL_STRENGTHS[3]], 'only their own hill gets the new strength');
    assert.equal(both.list.length, 2);
  });
});

describe('hills go', () => {
  it('with their ground and with their player, and follow finer ground', () => {
    let [loaded, y] = [true, 400];
    const h = new JumpHills(map({ loadedAt: () => loaded, groundAt: () => y }));
    const { list } = h;
    h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    y = 400.4;
    h.settle([ANNA, BEN]);
    assert.equal(list[0]!.y, 400.4);
    h.settle([BEN]);
    assert.deepEqual(list, []);
    h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    loaded = false;
    h.settle([ANNA]);
    assert.deepEqual(list, []);
    loaded = true;
    h.press(ANNA, view(), rider(), [], HILL_STRENGTHS[1]!);
    h.clear();
    assert.equal(h.list, list, 'the vehicles keep the same list');
    assert.deepEqual(list, []);
  });
});
