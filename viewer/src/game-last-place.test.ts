/** Which vehicle the last place remembers. The world and the vehicles are stand-ins. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeGameLastPlace, type GameLastPlaceHost } from './game-last-place.ts';
import { readLastPlace } from './last-place.ts';
import { DEFAULT_OPTIONS, VEHICLE_CHOICES } from './settings.ts';
import { fakePage } from './test-dom.ts';

fakePage();
Object.assign(document, { addEventListener: () => undefined });

test('on the split screen the last place has the vehicle of the settings, not the one chosen there', () => {
  const kept = new Map<string, string>();
  const store = { key: 'place', storage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } };
  const at = { x: 0, y: 0, z: 0, yaw: 0 };
  const seats: unknown[] = [{}, {}];
  const place = makeGameLastPlace({
    store,
    signal: new AbortController().signal,
    renderer: { xr: { isPresenting: false } },
    game: {
      seats, loaded: true, walker: {}, driving: { active: true, kind: 'bike', vehicle: { grounded: true }, bike: {} },
      worldPkg: { outside: () => false, drivableAt: () => ({ ok: true }), terrainHeightAt: () => 0, origin: { e0: 2600000, n0: 1200000 } },
    },
    desktop: {}, prefs: { options: () => ({ ...DEFAULT_OPTIONS, vehicle: VEHICLE_CHOICES.indexOf('car') }) }, applied: {}, jumps: {}, bench: {}, pause: { on: false },
    playerPosition: () => at, placing: () => false,
  } as unknown as GameLastPlaceHost);
  /** (the place where the visit began is not written) */
  const save = () => {
    at.x += 10;
    place.save();
    return readLastPlace(store)?.mode;
  };
  save();
  assert.equal(save(), 'car');
  seats.pop();
  assert.equal(save(), 'bike');
});
