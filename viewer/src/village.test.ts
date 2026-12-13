import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildingEgids, checkVillage } from './village.ts';

const chunk = { id: '0_0', minX: -50, maxX: 0, minZ: -50, maxZ: 0, bounds: { min: [0, 0, 0], max: [1, 1, 1] }, terrain: { file: 'terrain/0_0.glb', spacing: 2, triangles: 2, texture: { width: 1, height: 1, metresPerPixel: 1, bytes: 1 } } };
const manifest = { format: 'village-twin-village', version: 1, origin: { e0: 2600000, n0: 1200000 }, size: 100, chunks: [chunk] };

describe('village package', () => {
  it('accepts a village manifest and refuses others', () => {
    assert.equal(checkVillage(manifest).chunks.length, 1);
    assert.throws(() => checkVillage({ ...manifest, format: 'x' }), /not a village/);
    assert.throws(() => checkVillage({ ...manifest, version: 2 }), /version/);
    assert.throws(() => checkVillage({ ...manifest, chunks: [] }), /chunks/);
    assert.throws(() => checkVillage({ ...manifest, chunks: [{ ...chunk, terrain: { ...chunk.terrain, file: '../x.glb' } }] }), /inside the package/);
    assert.equal(checkVillage({ ...manifest, chunks: [{ ...chunk, roads: { file: 'roads/0_0.glb', triangles: 2, length: 1 } }] }).chunks[0]!.roads?.file, 'roads/0_0.glb');
    assert.throws(() => checkVillage({ ...manifest, chunks: [{ ...chunk, roads: { file: '/etc/x.glb', triangles: 2, length: 1 } }] }), /inside the package/);
  });

  it('reads the EGIDs of a building node', () => {
    assert.deepEqual(buildingEgids({ kind: 'building', id: 'a', egid: 7 }), [7]);
    assert.deepEqual(buildingEgids({ kind: 'building', id: 'a', egid: 7, egids: [7, 8] }), [7, 8]);
    assert.deepEqual(buildingEgids({ kind: 'building', id: 'a' }), []);
  });
});
