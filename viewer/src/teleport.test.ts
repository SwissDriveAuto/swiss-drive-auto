import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flyAltitude, highest, nearestFree, placeFor, Teleporter, TELEPORT, type MoveMode, type Placement, type PlaceQueries, type TeleportHost } from './teleport.ts';

/**
 * An invented flat world at height 100: a road along x = 0 (facing north or
 * south), a square building of 20 m from x 30…50, z −10…10 with its roof at
 * 130, a tree at (−40, 0) whose top is at 120.
 */
const inBuilding = (x: number, z: number) => x > 29.5 && x < 50.5 && z > -10.5 && z < 10.5;
const world: PlaceQueries = {
  road: (x, z, reach, yaw) => (Math.abs(x) <= reach ? { x: 0, z, yaw: Math.cos(yaw) >= 0 ? 0 : Math.PI } : undefined),
  blocked: (x, z) => inBuilding(x, z),
  top: (x, z) => highest(100, inBuilding(x, z) || inBuilding(x + 4, z) || inBuilding(x - 4, z) ? 130 : undefined, Math.hypot(x + 40, z) < 5 ? 120 : undefined),
};

describe('teleport height rule (flying)', () => {
  it('keeps the altitude when it is 5 m or more above the highest thing', () => {
    assert.equal(flyAltitude(300, 130), 300);
    assert.equal(flyAltitude(135, 130), 135);
  });

  it('rises to 5 m above the highest thing when lower', () => {
    assert.equal(flyAltitude(110, 130), 135);
    assert.equal(flyAltitude(-20, 100), 105);
  });

  it('keeps the altitude where nothing is known', () => {
    assert.equal(flyAltitude(220, undefined), 220);
  });

  it('takes the highest of the heights given', () => {
    assert.equal(highest(100, undefined, 130, 120), 130);
    assert.equal(highest(undefined, undefined), undefined);
  });
});

describe('placement by mode', () => {
  it('flying: over a tall building 5 m above the roof, the altitude kept elsewhere', () => {
    const over = placeFor('fly', { x: 40, z: 0 }, { y: 110, yaw: 1 }, world);
    assert.equal(over.y, 135);
    assert.deepEqual([over.x, over.z, over.yaw], [40, 0, 1]);
    assert.equal(placeFor('fly', { x: -200, z: 0 }, { y: 250, yaw: 0 }, world).y, 250);
    // over the tree
    assert.equal(placeFor('fly', { x: -40, z: 0 }, { y: 101, yaw: 0 }, world).y, 125);
  });

  it('driving: onto the nearest road within reach, facing along it', () => {
    const p = placeFor('drive', { x: 25, z: -300 }, { y: 0, yaw: 0.2 }, world);
    assert.deepEqual({ x: p.x, z: p.z, yaw: p.yaw, how: p.how }, { x: 0, z: -300, yaw: 0, how: 'road' });
    const back = placeFor('drive', { x: -25, z: -300 }, { y: 0, yaw: 3 }, world);
    assert.equal(back.yaw, Math.PI);
  });

  it('driving: no road within reach, on the ground at the point, or out of a building', () => {
    const far = placeFor('drive', { x: 200, z: 50 }, { y: 0, yaw: 0.5 }, world);
    assert.deepEqual({ x: far.x, z: far.z, yaw: far.yaw, how: far.how }, { x: 200, z: 50, yaw: 0.5, how: 'point' });
    const noRoad: PlaceQueries = { ...world, road: () => undefined };
    const out = placeFor('drive', { x: 40, z: 0 }, { y: 0, yaw: 0 }, noRoad);
    assert.equal(out.how, 'outside');
    assert.ok(!inBuilding(out.x, out.z));
  });

  it('walking: on the ground at the point', () => {
    const p = placeFor('walk', { x: 80, z: 80 }, { y: 0, yaw: 0.3 }, world);
    assert.deepEqual({ x: p.x, z: p.z, yaw: p.yaw, how: p.how }, { x: 80, z: 80, yaw: 0.3, how: 'point' });
  });

  it('walking: a point inside a building ends just outside its nearest wall, facing it', () => {
    // 2 m inside the west wall (x 30)
    const p = placeFor('walk', { x: 32, z: 0 }, { y: 0, yaw: 0 }, world);
    assert.equal(p.how, 'outside');
    assert.ok(!inBuilding(p.x, p.z));
    assert.ok(p.x < 30 && p.x > 28, `just west of the wall: ${p.x}`);
    // facing east, back to the building (yaw −π/2 looks along +x)
    assert.ok(Math.abs(p.yaw + Math.PI / 2) < 1e-9, String(p.yaw));
  });

  it('walking: nothing free nearby, the nearest road', () => {
    const solid: PlaceQueries = { ...world, blocked: (x) => x > 5 };
    const p = placeFor('walk', { x: 300, z: 7 }, { y: 0, yaw: 0 }, solid);
    assert.deepEqual({ x: p.x, z: p.z, how: p.how }, { x: 0, z: 7, how: 'road-fallback' });
  });

  it('the nearest free spot is the point itself when free, and none when all is blocked', () => {
    assert.deepEqual(nearestFree(1, 2, () => false), { x: 1, z: 2 });
    assert.equal(nearestFree(0, 0, () => true, 5), undefined);
  });
});

/** A host over the invented world, recording what is done; `loaded` says whether the tiles are there. */
function host(mode: MoveMode, opts: { loaded?: () => boolean; left?: () => void; y?: number } = {}) {
  const log: { holds: number; placed: Placement[]; flyY: number[]; notes: string[] } = { holds: 0, placed: [], flyY: [], notes: [] };
  const me = { x: 1000, y: opts.y ?? 150, z: 1000, yaw: 0 };
  const h: TeleportHost = {
    mode: () => mode,
    player: () => ({ ...me }),
    ...(opts.left ? { leave: opts.left } : {}),
    extent: { minX: -5000, maxX: 5000, minZ: -5000, maxZ: 5000 },
    ready: () => opts.loaded?.() ?? true,
    ground: () => 100,
    // the buildings tile's tallest building, before it is loaded
    bound: () => (opts.loaded?.() ?? true ? undefined : 180),
    queries: { ...world, top: (x, z) => (opts.loaded?.() ?? true ? world.top(x, z) : 100) },
    hold() {
      log.holds++;
    },
    place(p) {
      log.placed.push(p);
      me.x = p.x;
      me.z = p.z;
      if (p.y !== undefined) me.y = p.y;
    },
    setFlyY(y) {
      log.flyY.push(y);
      me.y = y;
    },
    note: (t) => log.notes.push(t),
  };
  return { h, log, me };
}

/** The same world, whose building is one object with a tower up to 160 at its east end; its roof at 130 is what is right below. */
const withTower: PlaceQueries = { ...world, object: (x, z) => (inBuilding(x, z) ? 160 : undefined) };
describe('a point on a building or a landmark', () => {
  const on = { x: 35, z: 0 };
  const over = 160 + TELEPORT.overObject;
  it('who drives or walks arrives in the air over the highest point, looking down', () => {
    for (const mode of ['drive', 'walk'] as const) {
      const p = placeFor(mode, on, { y: 100, yaw: 1 }, withTower);
      assert.deepEqual([p.mode, p.how, p.x, p.z, p.yaw, p.y], ['fly', 'over', 35, 0, 1, over], mode);
      assert.ok(p.pitch! < -0.5);
    }
    // also from a road high in the mountains
    assert.equal(placeFor('drive', on, { y: 2000, yaw: 0 }, withTower).y, over);
  });

  it('who flies keeps the altitude when it is high enough, else goes over the highest point', () => {
    assert.equal(placeFor('fly', on, { y: 400, yaw: 0 }, withTower).y, 400);
    assert.equal(placeFor('fly', on, { y: 165, yaw: 0 }, withTower).y, 165);
    // over the roof, but lower than the tower
    assert.equal(placeFor('fly', on, { y: 150, yaw: 0 }, withTower).y, over);
    assert.equal(placeFor('fly', on, { y: 150, yaw: 0 }, withTower).pitch, undefined);
  });

  it('a landmark chosen by its name: just above it, also for who flies higher, and before its top is known', () => {
    for (const mode of ['drive', 'walk', 'fly'] as const) {
      const p = placeFor(mode, on, { y: 3000, yaw: 0 }, withTower, 'object');
      assert.deepEqual([p.mode, p.y], ['fly', over], mode);
      assert.ok(p.pitch! < -0.5);
      assert.equal(placeFor(mode, { x: 200, z: 0 }, { y: 3000, yaw: 0 }, withTower, 'object').y, 100 + TELEPORT.overObject, 'over the ground when its model did not come');
    }
  });

  it('elsewhere, over a tree, and with a name from the search all is as before', () => {
    assert.equal(placeFor('drive', { x: 25, z: 0 }, { y: 100, yaw: 0 }, withTower).how, 'road');
    assert.equal(placeFor('walk', { x: -40, z: 0 }, { y: 100, yaw: 0 }, withTower).how, 'point');
    assert.equal(placeFor('fly', { x: -40, z: 0 }, { y: 101, yaw: 0 }, withTower).y, 125);
    for (const mode of ['drive', 'walk', 'fly'] as const) assert.deepEqual(placeFor(mode, on, { y: 100, yaw: 0 }, withTower, 'ground'), placeFor(mode, on, { y: 100, yaw: 0 }, world), mode);
  });
});

/**
 * Two levels of a road along z = 0 over the building with the tower (160) and past it: the lower one at `low`, the upper
 * one at `high`, both 8 m wide. The nearest road of all is still the one along x = 0.
 */
const withDecks = (low: number, high = low): PlaceQueries => ({
  ...withTower,
  deck: (x, z, above, yaw) => {
    const y = highest(...[low, high].filter((h) => h > above));
    return Math.abs(z) <= 4 && y !== undefined ? { x, z: 0, y, yaw: Math.sin(yaw) >= 0 ? Math.PI / 2 : -Math.PI / 2 } : undefined;
  },
});
describe('a road over or through a building', () => {
  const on = { x: 35, z: 3 };
  const me = { y: 100, yaw: 1 };
  it('driving: on the bridge over it, on the higher one of two levels', () => {
    assert.deepEqual(placeFor('drive', on, me, withDecks(165)), { mode: 'drive', x: 35, z: 0, y: 165, yaw: Math.PI / 2, how: 'road' });
    assert.equal(placeFor('drive', on, me, withDecks(165, 172)).y, 172);
    assert.equal(placeFor('drive', on, me, withDecks(105, 165)).y, 165, 'the lower one goes through the building');
  });

  it('driving: above the building when the road goes through it, or beside it', () => {
    for (const q of [withDecks(105), withDecks(160)]) assert.deepEqual(placeFor('drive', on, me, q), placeFor('drive', on, me, withTower));
    const beside = placeFor('drive', { x: 35, z: 8 }, me, withDecks(165));
    assert.deepEqual([beside.mode, beside.how, beside.y], ['fly', 'over', 190]);
  });

  it('flying, walking, a landmark chosen by its name and a name from the search: as without the bridge', () => {
    for (const mode of ['fly', 'walk'] as const) for (const y of [100, 400]) assert.deepEqual(placeFor(mode, on, { y, yaw: 1 }, withDecks(165)), placeFor(mode, on, { y, yaw: 1 }, withTower), mode);
    for (const mode of ['drive', 'fly', 'walk'] as const) for (const aim of ['object', 'ground'] as const) assert.deepEqual(placeFor(mode, on, me, withDecks(165), aim), placeFor(mode, on, me, withTower, aim), `${mode} ${aim}`);
  });
});

describe('teleporter', () => {
  for (const first of ['road', 'building'] as const)
    it(`driving to a bridge over a building whose ${first} is loaded first: waits for both, then on the bridge`, async () => {
      const there = { road: false, building: false };
      const { h, log } = host('drive', { loaded: () => there.road && there.building });
      const q = withDecks(165);
      h.queries.object = (x, z) => (there.building ? q.object!(x, z) : undefined);
      h.queries.deck = (...a) => (there.road ? q.deck!(...a) : undefined);
      h.queries.road = (...a) => (there.road ? world.road(...a) : undefined);
      const asked: boolean[] = [];
      const ready = h.ready;
      h.ready = (x, z, roads) => (asked.push(roads), ready(x, z, roads));
      const t = new Teleporter(h);
      const done = t.go(35, 3);
      assert.equal(t.update(0), true);
      there[first] = true;
      assert.equal(t.update(100), true, 'held with only one of them');
      assert.equal(log.placed.length, 0);
      there.road = there.building = true;
      assert.equal(t.update(200), false);
      assert.equal(await done, true);
      assert.deepEqual([log.placed.length, log.placed[0]!.mode, log.placed[0]!.y], [1, 'drive', 165]);
      assert.ok(asked.length && asked.every(Boolean), 'it waits for the roads too');
      assert.equal(t.watching, false, 'no altitude to correct');
    });

  it('to one object: who flies or walks waits, then stands beside it and looks at it; a vehicle goes to its road', async () => {
    const object = { width: 2, length: 1, height: 1, heading: 180 };
    for (const mode of ['fly', 'walk', 'drive'] as const) {
      let loaded = false;
      const { h, log } = host(mode, { loaded: () => loaded, y: 400 });
      h.beside = { ground: () => 100, known: () => true, stand: () => true, top: () => 100, sees: () => true };
      const t = new Teleporter(h);
      const done = t.go(-300, 25, { object });
      assert.equal(t.update(0), true, mode);
      loaded = true;
      t.update(100);
      assert.equal(await done, true);
      const p = log.placed[0]!;
      assert.equal(p.mode, mode === 'drive' ? 'drive' : 'walk');
      assert.equal(t.watching, false);
      assert.equal(log.placed.length, 1);
      if (mode === 'drive') continue;
      assert.ok(Math.abs(p.x + 300) < 1e-9 && p.z > 27 && p.z < 31, 'in front of it, to the south');
      assert.ok(Math.abs(p.yaw) < 1e-9, 'looking north at it');
    }
  });

  const near = { ground: () => 100, known: () => true, stand: () => true, top: () => 100, sees: () => true };
  const post = { width: 2, length: 1, height: 1, heading: 180 };

  it('to one object: nobody lands where the ground, the roads or the water are not loaded; in time or from the air', async () => {
    for (const late of ['ready', 'known'] as const)
      for (const comes of [true, false]) {
        let there = false;
        const { h, log } = host('walk');
        // only farther away one can stand, and that is another tile
        const far = (x: number, z: number) => Math.hypot(x + 300, z - 25) > 5;
        h.bound = () => 180;
        h.beside = { ...near, stand: far, ...(late === 'known' ? { known: (x: number, z: number) => there || !far(x, z) } : {}) };
        if (late === 'ready') h.ready = (x, z) => there || !far(x, z);
        const t = new Teleporter(h);
        const done = t.go(-300, 25, { object: post });
        assert.equal(t.update(0), true, 'held');
        assert.equal(t.update(5000), true, 'still held');
        assert.equal(log.placed.length, 0);
        there = comes;
        t.update(comes ? 6000 : TELEPORT.holdMs + 1);
        assert.equal(await done, true);
        const p = log.placed[0]!;
        assert.equal(p.mode, comes ? 'walk' : 'fly', `${late} ${comes}`);
        if (comes) assert.ok(far(p.x, p.z));
        else assert.ok(p.pitch! < 0 && (!far(p.x, p.z) || p.y! >= 180), 'in the air, clear of what may stand there');
      }
  });

  it('to one object at the edge of the map: looks at the object, and lands inside', async () => {
    const { h, log } = host('walk');
    h.beside = near;
    const t = new Teleporter(h);
    const done = t.go(-4999.5, 0, { object: post });
    t.update(0);
    assert.equal(await done, true);
    const p = log.placed[0]!;
    assert.ok(p.x >= -4995);
    const d = Math.hypot(p.x + 4999.5, p.z);
    assert.ok(Math.hypot(p.x - Math.sin(p.yaw) * d + 4999.5, p.z - Math.cos(p.yaw) * d) < 1e-6);
  });

  it('with a vehicle an object changes nothing, also beside a gap of the map', async () => {
    const placed = [];
    for (const object of [undefined, { ...post, height: 60 }]) {
      const { h, log } = host('drive');
      h.beside = near;
      h.covers = (_x, z) => z < 30;
      const t = new Teleporter(h);
      const done = t.go(-20, 25, { yaw: 1, ...(object ? { object } : {}) });
      t.update(0);
      assert.equal(await done, true);
      placed.push(log.placed);
    }
    assert.deepEqual(placed[1], placed[0]);
    assert.equal(placed[0]![0]!.how, 'road');
  });

  it('leaves a race before the player is moved, and only when it goes', async () => {
    const at: number[] = [];
    const { h, log, me } = host('fly', { left: () => at.push(me.x) });
    h.reaches = () => false;
    assert.equal(await new Teleporter(h).go(50_000, 0), false, 'no map there');
    assert.deepEqual(at, []);
    assert.equal(await new Teleporter(h).go(0, 0), true);
    assert.deepEqual(at, [1000], 'still where the player was');
    assert.equal(log.placed.length, 1);
  });

  it('over a building: waits for it, tells the way back, and stays when the player is there', async () => {
    let loaded = false;
    const { h, log } = host('drive', { loaded: () => loaded });
    let mode: MoveMode = 'drive';
    h.mode = () => mode;
    h.backKey = (m) => (m === 'drive' ? 'V' : 'F');
    h.queries.object = (x, z) => (loaded ? withTower.object!(x, z) : undefined);
    const place = h.place;
    h.place = (p) => (place(p), (mode = p.mode));
    const t = new Teleporter(h);
    const done = t.go(35, 0, { label: 'Hall' });
    assert.equal(t.update(0), true);
    loaded = true;
    assert.equal(t.update(100), false);
    assert.equal(await done, true);
    assert.deepEqual([log.placed[0]!.mode, log.placed[0]!.y], ['fly', 190]);
    assert.match(log.notes.at(-1)!, /Hall.*V: back into the vehicle/);
    for (let now = 200; now < 5000; now += 200) t.update(now, true);
    assert.deepEqual(log.flyY, [], 'the altitude is right from the start');
    // a race start and a name from the search are on the ground
    for (const opts of [{ roads: true }, { aim: 'ground' as const }]) {
      mode = 'drive';
      void t.go(35, 0, opts);
      t.update(6000);
      assert.equal(log.placed.at(-1)!.mode, 'drive');
    }
  });

  it('flying low: from the safe bound to the height over the building when it is there', () => {
    let loaded = false;
    const { h, log, me } = host('fly', { loaded: () => loaded, y: 110 });
    h.queries.object = (x, z) => (loaded ? withTower.object!(x, z) : undefined);
    const t = new Teleporter(h);
    void t.go(35, 0);
    assert.equal(me.y, 185, 'over the tallest building of the tile');
    t.update(0);
    loaded = true;
    t.update(300);
    assert.deepEqual(log.flyY, [190]);
  });

  it('holds a walker until the area is loaded, then places them', async () => {
    let loaded = false;
    const { h, log } = host('walk', { loaded: () => loaded });
    const t = new Teleporter(h);
    const done = t.go(32, 0);
    assert.equal(t.update(0), true);
    assert.equal(t.update(500), true);
    assert.equal(log.placed.length, 0);
    loaded = true;
    assert.equal(t.update(600), false);
    assert.equal(await done, true);
    assert.equal(log.placed[0]!.how, 'outside');
  });

  it('places with what there is after the longest hold', async () => {
    const { h, log } = host('drive', { loaded: () => false });
    const t = new Teleporter(h);
    const done = t.go(10, -50);
    t.update(0);
    t.update(TELEPORT.holdMs + 1);
    assert.equal(await done, true);
    assert.equal(log.placed[0]!.how, 'road');
    assert.match(log.notes.at(-1)!, /still loading/);
  });

  it('flying: arrives at once over the safe bound, then settles to 5 m over the roof once loaded', () => {
    let loaded = false;
    const { h, log, me } = host('fly', { loaded: () => loaded, y: 110 });
    const t = new Teleporter(h);
    void t.go(40, 0);
    // the tile's tallest building (180) + 5, as the real roof is not known yet
    assert.equal(log.placed[0]!.y, 185);
    assert.equal(t.update(0), false);
    loaded = true;
    t.update(300);
    // the trees may still appear: not down yet
    assert.equal(me.y, 185);
    t.update(300 + TELEPORT.settleMs + 300);
    assert.equal(me.y, 135);
    assert.ok(t.watching);
  });

  it('flying: the note says how much higher only when that height is final', () => {
    const noteOf = (loaded: boolean, label?: string, change?: (h: TeleportHost) => void) => {
      const { h, log } = host('fly', { loaded: () => loaded, y: 110 });
      change?.(h);
      void new Teleporter(h).go(40, 0, label ? { label } : {});
      assert.equal(log.notes.length, 1);
      return log.notes[0]!;
    };
    // over the safe bound, 75 m higher, until the tiles are there
    assert.equal(noteOf(false), 'Teleported, flying');
    assert.equal(noteOf(false, 'Hall'), 'Teleported to Hall, flying');
    // the roof at 130 is known
    assert.match(noteOf(true), /^Teleported, flying.*\b25 m higher/);
    assert.match(noteOf(true, 'Hall'), /^Teleported to Hall, flying.*\b25 m higher/);
    // a world package has its bound also when all is loaded: down to the roof later
    assert.equal(noteOf(true, undefined, (h) => (h.bound = () => 180)), 'Teleported, flying');
    // over a whole object with a tower: up to it at the next frame
    assert.equal(noteOf(true, undefined, (h) => (h.queries = withTower)), 'Teleported, flying');
  });

  it('flying: several teleports before the tiles are there keep the altitude from before the first one', () => {
    let loaded = false;
    const { h, me } = host('fly', { loaded: () => loaded, y: 110 });
    const t = new Teleporter(h);
    // (a page behind another tab draws nothing: no update in between)
    for (let i = 0; i < 3; i++) void t.go(40, 0);
    assert.equal(me.y, 185);
    void t.go(300, 0);
    t.update(0);
    loaded = true;
    t.update(300);
    t.update(600 + TELEPORT.settleMs);
    assert.equal(me.y, 110, 'nothing stands there: the altitude from the beginning');

    // an altitude that the player chose, or that is the rule's, is theirs
    loaded = false;
    void t.go(40, 0);
    h.setFlyY(h.player().y + 20);
    void t.go(300, 0);
    assert.equal(me.y, 205);
    loaded = true;
    t.update(5000);
    t.update(5300 + TELEPORT.settleMs);
    assert.equal(me.y, 205);
  });

  it('flying: a height that a loaded place already asked for stays with the next teleport', () => {
    const { h, me } = host('fly', { y: 110 });
    const t = new Teleporter(h);
    void t.go(40, 0);
    assert.equal(me.y, 135);
    void t.go(300, 0);
    assert.equal(me.y, 135);
  });

  it('flying: a teleport after a pasted position that did not load in time keeps the height of the link', () => {
    const { h, me } = host('fly', { loaded: () => false, y: 110 });
    const t = new Teleporter(h);
    void t.go(-200, 0, { above: 300 });
    t.update(0);
    t.update(TELEPORT.holdMs + 1);
    assert.equal(me.y, 400);
    void t.go(300, 0);
    assert.equal(me.y, 400);
  });

  it('flying behind a loading screen: the altitude settles as soon as all is finished', () => {
    let loaded = false;
    const { h, me } = host('fly', { loaded: () => loaded, y: 110 });
    const t = new Teleporter(h);
    void t.go(40, 0);
    t.update(0);
    assert.equal(t.rising, true, 'the screen must wait for the last altitude');
    loaded = true;
    t.update(20);
    assert.equal(t.rising, true);
    t.update(40, true);
    assert.equal(me.y, 135);
    assert.equal(t.rising, false);
  });

  it('flying: the correction goes on when the edge of the world pushes the player a little inwards', () => {
    let loaded = false;
    const { h, me } = host('fly', { loaded: () => loaded, y: 110 });
    const t = new Teleporter(h);
    void t.go(40, 0);
    t.update(0);
    me.x -= 1.75;
    loaded = true;
    t.update(300);
    t.update(600 + TELEPORT.settleMs);
    assert.equal(me.y, 135);
  });

  it('flying: the correction stops once the player moves', () => {
    let loaded = false;
    const { h, me } = host('fly', { loaded: () => loaded, y: 110 });
    const t = new Teleporter(h);
    void t.go(40, 0);
    t.update(0);
    me.x += 10;
    loaded = true;
    t.update(5000);
    assert.equal(t.watching, false);
    assert.equal(me.y, 185);
  });

  it('flying to a pasted position: its height above the ground and its heading, not the altitude before', () => {
    const { h, log, me } = host('fly', { y: 900 });
    const t = new Teleporter(h);
    void t.go(-200, 0, { above: 20, yaw: 1.2 });
    t.update(0);
    assert.equal(log.placed[0]!.y, 120);
    assert.equal(log.placed[0]!.yaw, 1.2);
    // it stays there while the tiles settle
    t.update(TELEPORT.settleMs + 300);
    assert.equal(me.y, 120);
  });

  it('flying to a pasted position over a building: still clear of its roof', () => {
    const { h, log } = host('fly', { y: 900 });
    const t = new Teleporter(h);
    void t.go(40, 0, { above: 20 });
    t.update(0);
    assert.equal(log.placed[0]!.y, 135);
  });

  it('flying to a pasted position whose ground is not known yet: held until it is, then at its height', () => {
    let loaded = false;
    const { h, log, me } = host('fly', { loaded: () => loaded, y: 900 });
    h.ground = () => (loaded ? 100 : undefined);
    const t = new Teleporter(h);
    void t.go(-200, 0, { above: 20 });
    assert.equal(t.update(0), true);
    assert.equal(log.placed.length, 0);
    loaded = true;
    t.update(100);
    assert.equal(me.y, 120);
  });

  it('flying to a pasted position that does not load in time: over the safe bound, then down', () => {
    let loaded = false;
    const { h, me } = host('fly', { loaded: () => loaded, y: 900 });
    const t = new Teleporter(h);
    void t.go(-200, 0, { above: 20 });
    t.update(0);
    t.update(TELEPORT.holdMs + 1);
    assert.equal(me.y, 185);
    loaded = true;
    t.update(TELEPORT.holdMs + 300);
    t.update(TELEPORT.holdMs + 600 + TELEPORT.settleMs);
    assert.equal(me.y, 120);
  });

  it('flying: a teleport that replaces one still waiting keeps the altitude from before both', () => {
    const { h, log, me } = host('fly', { loaded: () => false, y: 900 });
    h.hold = (x, y, z) => Object.assign(me, { x, y, z });
    const t = new Teleporter(h);
    void t.go(-200, 0, { above: 20 });
    t.update(0);
    assert.equal(me.y, 102);
    void t.go(-300, 0);
    assert.equal(log.placed[0]!.y, 900);
  });

  it('walking to a pasted position inside a building: outside its wall, with the heading asked for', () => {
    const { h, log } = host('walk');
    const t = new Teleporter(h);
    void t.go(32, 0, { yaw: Math.PI });
    t.update(0);
    assert.deepEqual([log.placed[0]!.how, log.placed[0]!.yaw], ['outside', Math.PI]);
  });

  it('a gap inside the extent: refused without a map there, held when the world can open it', () => {
    const { h, log } = host('fly');
    h.covers = (x) => x < 2000;
    void new Teleporter(h).go(3000, 0);
    assert.equal(log.placed.length, 0);
    assert.match(log.notes.at(-1)!, /No map there yet/);
    h.reaches = () => true;
    const t = new Teleporter(h);
    void t.go(3000, 0);
    assert.ok(t.holding);
  });

  it('keeps the target inside the area', () => {
    const { h, log } = host('fly');
    void new Teleporter(h).go(9000, -9000);
    assert.deepEqual([log.placed[0]!.x, log.placed[0]!.z], [5000 - TELEPORT.edge, -5000 + TELEPORT.edge]);
  });

  /** A world that can grow to x > 5000: its ground there arrives when `joined`. */
  function farHost(mode: MoveMode) {
    const state = { joined: false, loaded: false };
    const made = host(mode, { loaded: () => state.loaded });
    made.h.reaches = (x) => x > 5000 && x < 40000;
    made.h.ground = (x) => (x <= 5000 || state.joined ? 100 : undefined);
    made.h.bound = () => undefined;
    return { ...made, state };
  }

  it('a point the world can grow to is not kept inside: held there (flying too) until its block loads', async () => {
    const { h, log, state } = farHost('fly');
    const held: number[] = [];
    h.hold = (_x, y) => void held.push(y);
    // before the block joined something answers a height there (the altitude): not trusted
    h.queries = { ...h.queries, top: () => 2000 };
    const t = new Teleporter(h);
    const done = t.go(20000, 0, { label: 'Beispielstadt' });
    assert.equal(log.placed.length, 0, 'not placed at once, flying too');
    assert.equal(t.update(0), true);
    // past the usual hold the far one still waits
    assert.equal(t.update(TELEPORT.holdMs + 1), true);
    state.joined = true;
    // held just over the ground that arrived (the camera there loads the fine tiles), not at the old altitude
    assert.equal(t.update(TELEPORT.holdMs + 200), true);
    assert.equal(held.at(-1), 102);
    state.loaded = true;
    assert.equal(t.update(TELEPORT.holdMs + 500), false);
    assert.equal(await done, true);
    assert.deepEqual([log.placed[0]!.x, log.placed[0]!.z], [20000, 0]);
  });

  it('flying to a pasted position in a block not open yet: at its height above the ground that arrived', async () => {
    const { h, log, state } = farHost('fly');
    const t = new Teleporter(h);
    const done = t.go(20000, 0, { above: 30, yaw: -0.5 });
    t.update(0);
    state.joined = state.loaded = true;
    t.update(500);
    assert.equal(await done, true);
    assert.deepEqual([log.placed[0]!.y, log.placed[0]!.yaw], [130, -0.5]);
  });

  it('a far point whose block never loads: back where the player was', async () => {
    const { h, log, me } = farHost('walk');
    const t = new Teleporter(h);
    const done = t.go(20000, 0);
    t.update(0);
    t.update(TELEPORT.farHoldMs + 1);
    assert.equal(await done, false);
    assert.deepEqual([me.x, me.z], [1000, 1000]);
    assert.match(log.notes.at(-1)!, /could not be loaded/);
  });

  it('a far point that never loads: a vehicle comes back at its height, so on the bridge where it was', async () => {
    const { h, log, me } = farHost('drive');
    me.y = 140;
    const t = new Teleporter(h);
    const done = t.go(20000, 0);
    t.update(0);
    t.update(TELEPORT.farHoldMs + 1);
    assert.equal(await done, false);
    assert.deepEqual([log.placed.at(-1)!.how, log.placed.at(-1)!.y], ['back', 140]);
  });

  it('a far point that never loads, chosen before the place of the flight was loaded: back there, and down to the right height', async () => {
    const { h, me, state } = farHost('fly');
    h.bound = (x) => (x <= 5000 && !state.loaded ? 180 : undefined);
    me.y = 110;
    const t = new Teleporter(h);
    void t.go(300, 0);
    assert.equal(me.y, 185);
    const done = t.go(20000, 0);
    t.update(0);
    t.update(TELEPORT.farHoldMs + 1);
    assert.equal(await done, false);
    assert.deepEqual([me.x, me.y], [300, 185]);
    state.loaded = true;
    t.update(TELEPORT.farHoldMs + 300);
    t.update(TELEPORT.farHoldMs + 600 + TELEPORT.settleMs);
    assert.equal(me.y, 110);
  });

  it('a far point whose block could not be opened: back at once', async () => {
    const { h, me } = farHost('walk');
    const t = new Teleporter(h);
    const done = t.go(20000, 0);
    assert.equal(t.far, true);
    t.update(0);
    t.update(1000);
    h.reaches = () => false;
    t.update(2000);
    assert.equal(await done, false);
    assert.deepEqual([me.x, me.z], [1000, 1000]);
  });

  it('a far teleport that replaces a far one still waiting: back where the player was before both', async () => {
    const { h, me } = farHost('walk');
    // the host moves the player to where they are held, as the game does
    h.hold = (x, y, z) => Object.assign(me, { x, y, z });
    const t = new Teleporter(h);
    const first = t.go(20000, 0);
    t.update(0);
    const second = t.go(30000, 0);
    assert.equal(await first, false);
    t.update(1);
    t.update(TELEPORT.farHoldMs + 2);
    assert.equal(await second, false);
    assert.deepEqual([me.x, me.z], [1000, 1000]);
  });

  it('a point just past the edge that the world cannot grow to is kept inside', () => {
    const { h, log } = farHost('fly');
    h.reaches = () => false;
    void new Teleporter(h).go(5000 + TELEPORT.noMapBeyond / 2, 0);
    assert.equal(log.placed[0]!.x, 5000 - TELEPORT.edge);
  });

  it('a point far beyond what the world can grow to is refused: no map there yet', async () => {
    const { h, log } = farHost('fly');
    h.reaches = () => false;
    assert.equal(await new Teleporter(h).go(90000, 0, { label: 'Fernwald' }), false);
    assert.equal(log.placed.length, 0);
    assert.match(log.notes.at(-1)!, /No map at Fernwald yet/);
  });
});
