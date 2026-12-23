import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import { run } from '../../blocks/main.ts';
import { writeGlb } from '../../house/gltf.ts';
import { Mesh } from '../../house/mesh.ts';
import { publishedRaceBuild, raceBuildOf, writeRaceBuild } from './race-build.ts';
import { TILE_FLAG_GROUND, type WorldManifest } from './types.ts';

/** A tiny fictional block: a coarse and a fine terrain tile, one road, one house. */
const manifest = {
  format: 'yourmap-world',
  version: 2,
  origin: { e0: 2600000, n0: 1208000 },
  area: { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 8000 },
  levels: [{ roadsFitted: false }, { roadsFitted: true }],
  terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 1, 2, 1 | TILE_FLAG_GROUND], [1, 0, 0, 1, 2, TILE_FLAG_GROUND]] },
  ground: { files: 'ground/{level}/{x}_{y}.bin', size: 4, tiles: 2 },
  buildings: { level: 1, files: 'buildings/{x}_{y}.glb', tiles: [[0, 0, 1, 2, 1, 1]] },
  roads: { level: 1, files: 'roads/{x}_{y}.glb', tiles: [[0, 0, 1, 2, 1, 1]] },
  roadLines: { level: 1, files: 'roads/lines/{x}_{y}.json', tiles: [[0, 0, 1, 2, 1, 1]] },
  tunnels: { files: ['roads/tunnels.json'], portals: 0, lines: 0, length: 0 },
} as unknown as WorldManifest;

const house = (height: number, generator: string) => {
  const m = new Mesh();
  m.triangle([1, height, 3], [7, 5, 6], [4, 8, 9], [0, 1, 0]);
  return writeGlb([{ name: 'walls', mesh: m }], generator);
};

describe('race build', () => {
  let map: string;
  let dir: string;
  const put = async (file: string, data: string | Uint8Array) => {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), data);
  };
  const ids = async () => (await raceBuildOf(dir, manifest)).groups;

  before(async () => {
    map = await mkdtemp(path.join(os.tmpdir(), 'race-build-'));
    dir = path.join(map, '2592-1200');
    for (const f of ['terrain/0/0_0.bin', 'terrain/1/0_0.bin', 'ground/0/0_0.bin', 'ground/1/0_0.bin', 'roads/0_0.glb', 'roads/lines/0_0.json', 'roads/tunnels.json']) await put(f, f);
    await put('buildings/0_0.glb', house(2, 'one'));
    await put('manifest.json', JSON.stringify(manifest));
    await put('block.json', '{}');
  });
  after(() => rm(map, { recursive: true, force: true }));

  it('names the block, what it covers and an id per group', async () => {
    const b = await raceBuildOf(dir, manifest);
    assert.equal(b.id, '2592-1200');
    assert.deepEqual(b.area, { minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 });
    assert.deepEqual(Object.keys(b.groups), ['roads', 'terrain', 'buildings', 'ground']);
    for (const id of Object.values(b.groups)) assert.match(id, /^[0-9a-f]{8}$/);
  });

  it('keeps every id when nothing that a vehicle meets changes', async () => {
    const was = await ids();
    await put('roads/0_0.glb', 'another look of the road');
    await put('terrain/0/0_0.bin', 'another terrain far away');
    await put('terrain/1/0_0.bin', gzipSync('terrain/1/0_0.bin'));
    await put('buildings/0_0.glb', house(2, 'two'));
    assert.deepEqual(await ids(), was);
  });

  it('changes the id of the group that changed, and no other', async () => {
    const changes: [string, string, string | Uint8Array][] = [
      ['roads', 'roads/lines/0_0.json', 'wider'],
      ['roads', 'roads/tunnels.json', 'another mouth'],
      ['terrain', 'terrain/1/0_0.bin', 'higher'],
      ['buildings', 'buildings/0_0.glb', house(3, 'two')],
      ['ground', 'ground/1/0_0.bin', 'paved'],
    ];
    for (const [group, file, data] of changes) {
      const was = await ids();
      await put(file, data);
      const is = await ids();
      assert.deepEqual(Object.keys(is).filter((g) => is[g] !== was[g]), [group], file);
    }
  });

  it('is written into the manifest of a block built before it, by the command', async () => {
    const lines: string[] = [];
    assert.equal(await run(['race-build', '--map-dir', map], (l) => lines.push(l)), 0);
    assert.match(lines[0]!, /2592-1200 {2}no race build/);
    assert.equal(await readFile(path.join(dir, 'manifest.json'), 'utf8'), JSON.stringify(manifest), 'nothing written without --yes');
    assert.equal(await run(['race-build', '--map-dir', map, '--yes'], () => {}), 0);
    const { raceBuild, ...rest } = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as WorldManifest;
    assert.deepEqual(rest, manifest);
    assert.deepEqual(raceBuild, [await raceBuildOf(dir, manifest)]);
    assert.equal((await writeRaceBuild(dir)).changed, false);
    assert.equal(await run(['race-build', '--map-dir', path.join(map, 'none'), '--yes'], () => {}), 1);
  });

  it('loses the groups whose layers are not published', async () => {
    const m = { ...manifest, raceBuild: [{ ...(await raceBuildOf(dir, manifest)) }] };
    m.raceBuild[0]!.groups.later = 'aaaa0001';
    assert.deepEqual(Object.keys(publishedRaceBuild(m, (l) => l !== 'ground' && l !== 'tunnels')![0]!.groups), ['terrain', 'buildings', 'later']);
    assert.equal(publishedRaceBuild(manifest, () => true), undefined);
  });
});
