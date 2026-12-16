import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeGhost } from './ghost.ts';
import { checkPlaces } from './places.ts';
import { addResult, newRace, stampDiffers, type PackageStamp } from './race-model.ts';
import { emptyDoc } from './removals.ts';
import { checkRoadLines } from './roadnet.ts';
import { checkGraph } from './route.ts';
import { checkTunnels } from './tunnels.ts';
import { isWorldManifest } from './world-package.ts';
import { MemoryUserStore, validateDoc, type Collection } from './user-store.ts';

// Files saved before the rename carry "village-twin-*" format ids: they must load, and be written back with the new id.

const NEW_STAMP: PackageStamp = { format: 'yourmap-world', version: 2, data: 'invented 2026' };
const OLD_STAMP: PackageStamp = { format: 'village-twin-world', version: 2, data: 'invented 2026' };
const NOW = new Date('2026-01-01T00:00:00Z');

const race = newRace('Invented loop', OLD_STAMP, NOW, () => 0.25);
const result = addResult(undefined, race.id, OLD_STAMP, 61.2, [], NOW).doc;
const ghost = makeGhost(race.id, 12, [{ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 }, { x: 1, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 }], OLD_STAMP, NOW);
const removals = emptyDoc('trees');

const cases: [Collection, { id: string; format: string }, string][] = [
  ['races', race, 'yourmap-race'],
  ['drafts', race, 'yourmap-race'],
  ['results', result, 'yourmap-race-result'],
  ['ghosts', ghost, 'yourmap-ghost'],
  ['removals', removals, 'yourmap-removals'],
];

for (const [collection, doc, id] of cases) {
  test(`${collection}: the writers write ${id}`, () => {
    assert.equal(doc.format, id);
  });

  test(`${collection}: a document with the old format id loads and is saved with the new one`, async () => {
    const old = { ...doc, format: id.replace('yourmap-', 'village-twin-') };
    assert.equal((JSON.parse(validateDoc(collection, doc.id, old)) as { format: string }).format, id);
    const store = new MemoryUserStore();
    await store.put(collection, doc.id, old);
    assert.equal((await store.get<{ format: string }>(collection, doc.id))?.format, id);
  });

  test(`${collection}: another format id is refused`, () => {
    assert.throws(() => validateDoc(collection, doc.id, { ...doc, format: 'village-twin-other' }), /format/);
  });
}

test('a race made on a package with the old world id is the same package as one with the new id', () => {
  assert.equal(stampDiffers(OLD_STAMP, NEW_STAMP), '');
  assert.equal(stampDiffers(NEW_STAMP, OLD_STAMP), '');
});

// Package files built before the rename (blocks, world packages) are read as they are.

test('package files with an old format id are accepted by their readers', () => {
  const old = (name: string) => `village-twin-${name}`;
  assert.equal(checkPlaces({ format: old('places'), version: 1, places: [] }).places.length, 0);
  assert.equal(checkGraph({ format: old('nav'), version: 1, nodes: [], edges: [], counts: [], geom: [], names: [] }).nodes.length, 0);
  assert.equal(checkRoadLines({ format: old('road-lines'), version: 1, lines: [], junctions: [] }).lines.length, 0);
  assert.equal(checkTunnels({ format: old('tunnels'), version: 1, portals: [], lines: 0, length: 0 }).portals.length, 0);
  assert.ok(isWorldManifest({ format: old('world') }));
  assert.ok(isWorldManifest({ format: 'yourmap-world' }));
  assert.ok(!isWorldManifest({ format: old('race') }));
});
