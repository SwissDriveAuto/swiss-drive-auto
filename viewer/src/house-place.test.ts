import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Manifest } from '../../tools/house/types.ts';
import { FileStore } from '../user-storage.ts';
import { defaultBindings, keyActions, padChips } from './bindings.ts';
import { PadMapper } from './gamepad.ts';
import { broughtTo, checkHousePlace, distanceBetween, fromObjectPlace, grounded, HoldSteps, houseId, moved, PlaceHistory, placeDoc, placeOf, raised, samePlace, toObjectPlace, turned, withPlace } from './house-place.ts';
import { placeHouse } from './placement.ts';
import { MemoryUserStore } from './user-store.ts';

const manifest = JSON.parse(readFileSync(new URL('../../examples/sample-house/manifest.json', import.meta.url), 'utf8')) as Manifest;
const own = placeOf(manifest);
const origin = { e0: 2600000, n0: 1200000 };

describe('the place of the house', () => {
  it('moves, turns and raises, and the manifest at that place puts the house there', () => {
    const p = raised(turned(moved(own, 10, -4), 90), 0.5);
    assert.deepEqual(p, { anchor: { lv95_e: 2600010, lv95_n: 1200004, height_ln02: null, height_offset: 0.5 }, rotation_deg: 270 });
    const at = placeHouse(withPlace(manifest, p), origin, () => 400);
    const before = placeHouse(manifest, origin, () => 400);
    assert.equal(at.y - before.y, 0.5);
    // the anchor's local point [4, 3] stays the one that sits at the place; east is +x, north −z
    assert.ok(Math.abs(at.yaw - (3 * Math.PI) / 2) < 1e-9);
    assert.ok(Math.abs(at.x - (10 + 3)) < 1e-9 && Math.abs(at.z - (-4 - 4)) < 1e-9, `${at.x} ${at.z}`);
    assert.deepEqual(manifest.anchor.lv95_e, 2600000, 'the package is not changed');
  });

  it('keeps the offset within the schema, and goes to the ground', () => {
    assert.equal(raised(own, 99).anchor.height_offset, 10);
    const fixed = { ...own, anchor: { ...own.anchor, height_ln02: 500, height_offset: 1 } };
    assert.deepEqual(grounded(fixed), own);
    const here = broughtTo(fixed, 2600030, 1200040);
    assert.equal(here.anchor.height_ln02, null);
    assert.equal(distanceBetween(here, own), 50);
  });

  it('leaves no tail of small steps', () => {
    let p = own;
    for (let i = 0; i < 30; i++) p = raised(turned(moved(p, 0.05, 0.05), 0.5), 0.01);
    assert.deepEqual(p, { anchor: { lv95_e: 2600001.5, lv95_n: 1199998.5, height_ln02: null, height_offset: 0.3 }, rotation_deg: 345 });
    assert.ok(samePlace(turned(turned(own, 5), -5), own));
  });

  it('is stored per house: another anchor or name is another document', () => {
    assert.match(houseId(manifest), /^house-[0-9a-f]{8}$/);
    assert.equal(houseId(withPlace(manifest, { ...own, rotation_deg: 12 })), houseId(manifest));
    assert.notEqual(houseId({ ...manifest, name: 'Another' }), houseId(manifest));
    assert.notEqual(houseId({ ...manifest, anchor: { ...manifest.anchor, lv95_e: 2600001 } }), houseId(manifest));
  });
});

describe('the saved place', () => {
  const doc = placeDoc(houseId(manifest), turned(moved(own, 3, 4), 30));

  it('comes back as it was saved, and the package’s own place without it', async () => {
    const store = new MemoryUserStore();
    await store.put('houses', doc.id, doc);
    assert.deepEqual(await store.get('houses', doc.id), doc);
    await store.remove('houses', doc.id);
    assert.equal(await store.get('houses', doc.id), undefined);
  });

  it('is a file of the user folder', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'house-place-'));
    const store = new FileStore(dir);
    store.write('houses', doc.id, doc);
    assert.deepEqual(readdirSync(dir), ['houses']);
    assert.deepEqual(checkHousePlace(JSON.parse(store.read('houses', doc.id)!)), doc);
  });

  it('refuses what is no place', () => {
    for (const bad of [null, {}, { ...doc, version: 2 }, { ...doc, rotation_deg: 'x' }, { ...doc, anchor: { ...doc.anchor, lv95_e: NaN } }, { ...doc, anchor: { ...doc.anchor, height_offset: 11 } }, { ...doc, anchor: undefined }]) assert.throws(() => checkHousePlace(bad));
  });
});

describe('the history of placing', () => {
  it('undoes a held key or a drag as one step, and does it again', () => {
    const h = new PlaceHistory(own);
    const hold = {};
    h.set(moved(h.now, 1, 0), hold);
    h.set(moved(h.now, 1, 0), hold);
    const far = h.now;
    h.set(turned(h.now, 5));
    assert.ok(h.dirty);
    assert.ok(h.undo());
    assert.deepEqual(h.now, far);
    assert.ok(h.undo());
    assert.ok(samePlace(h.now, own) && !h.dirty && !h.undo());
    assert.ok(h.redo());
    assert.deepEqual(h.now, far);
    h.reset();
    assert.ok(samePlace(h.now, own) && !h.undo() && !h.redo());
  });

  it('steps once per press, then several times a second', () => {
    const s = new HoldSteps();
    assert.deepEqual([0, 100, 340, 351, 360, 422].map((now) => s.update(1, now)), [1, 0, 0, 1, 0, 1]);
    assert.equal(s.update(0, 430), 0);
    assert.equal(s.update(-1, 431), -1);
  });
});

describe('the keys and buttons of placing', () => {
  const b = defaultBindings();
  it('take nothing from the player while the tool is off, and win while it is on', () => {
    assert.deepEqual(keyActions(b, 'Home', 'fly'), []);
    assert.deepEqual(keyActions(b, 'Home', 'fly', 'place'), ['place-ground']);
    assert.deepEqual(keyActions(b, 'PageUp', 'fly', 'place'), [], 'raises the house, not the player');
    assert.deepEqual(keyActions(b, 'PageUp', 'fly'), ['level-up']);
    assert.deepEqual(keyActions(b, 'KeyF', 'fly', 'place'), ['fly'], 'the rest stays');
  });

  it('are named side by side', () => {
    assert.deepEqual((['place-forward', 'place-turn', 'place-ground'] as const).map((id) => padChips(b, id)), ['D-pad ↑ ↓', 'RB LB', 'Right stick click']);
  });

  it('work on the gamepad: the d-pad moves, the bumpers turn, and the player does not climb', () => {
    const m = new PadMapper();
    const pad = (pressed: number[]) => ({ connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });
    m.update(pad([9]), 'fly', 0, false, 'place');
    m.update(pad([]), 'fly', 1, false, 'place');
    const f = m.update(pad([12, 4, 1]), 'fly', 2, false, 'place');
    assert.deepEqual(f.intent.place, { forward: 1, side: 0, turn: -1, raise: 0, fine: true });
    assert.equal(f.intent.climb, 0);
    assert.deepEqual(f.actions, []);
    m.update(pad([]), 'fly', 3, false, 'place');
    assert.deepEqual(m.update(pad([8]), 'fly', 4, false, 'place').actions, ['place-save']);
    m.update(pad([]), 'fly', 5);
    const off = m.update(pad([4]), 'fly', 6);
    assert.equal(off.intent.climb, -1);
    assert.equal(off.intent.place, undefined);
  });
});

describe('the place of an object', () => {
  it('turns with the compass, a house against it', () => {
    const place = { map: 'lv95' as const, at: [2_600_000, 1_200_000] as [number, number], heading: 90 };
    assert.equal(fromObjectPlace(place).rotation_deg, 270);
    assert.deepEqual(toObjectPlace(fromObjectPlace(place)), place);
    assert.equal(toObjectPlace(fromObjectPlace({ ...place, heading: 0 })).heading, 0);
  });
});
