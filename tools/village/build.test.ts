import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { readGlbInfo } from '../house/gltf.ts';
import { buildVillage } from './build.ts';
import { run } from './main.ts';
import { readSwisstopoFiles } from './sources.ts';
import { FIXTURE_CENTRE, fixtureHeight, writeFixture, type Fixture } from './test-helpers.ts';
import type { VillageManifest } from './types.ts';

describe('village build', () => {
  let fx: Fixture;
  let out: string;
  let manifest: VillageManifest;
  const lods = [
    { within: 300, spacing: 50, texture: 32 },
    { within: Infinity, spacing: 100, texture: 16 },
  ];

  before(async () => {
    fx = await writeFixture();
    out = path.join(fx.dataDir, 'village');
    const c = FIXTURE_CENTRE;
    const files = await readSwisstopoFiles(fx.swisstopoDir, { minE: c.e - 510, minN: c.n - 510, maxE: c.e + 510, maxN: c.n + 510 });
    const res = await buildVillage({ files, centre: { e: c.e + 0.4, n: c.n - 0.3 }, size: 1000, chunkSize: 500, lods, out, now: new Date('2020-01-02T00:00:00Z') });
    manifest = res.manifest;
    assert.deepEqual(res.warnings, []);
  });
  after(() => rm(fx.dataDir, { recursive: true, force: true }));

  it('writes a manifest with origin, chunks, sources and attribution', async () => {
    const onDisk = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8')) as VillageManifest;
    assert.deepEqual(onDisk, manifest);
    assert.equal(manifest.format, 'village-twin-village');
    assert.deepEqual(manifest.origin, { e0: FIXTURE_CENTRE.e, n0: FIXTURE_CENTRE.n }, 'rounded to whole metres');
    assert.equal(manifest.chunks.length, 4);
    assert.equal(manifest.attribution, '© swisstopo');
    assert.deepEqual(
      manifest.sources.map((s) => [s.dataset, s.dates, s.tiles]),
      [
        ['swissALTI3D', ['2020'], 4],
        ['SWISSIMAGE', ['2021'], 4],
        ['swissBUILDINGS3D 3.0 Beta', ['2022'], 1],
      ],
    );
    assert.deepEqual(manifest.totals.buildings, 2, 'building C lies outside the square');
    assert.deepEqual(manifest.totals.buildingsWithEgid, 1);
    const c = manifest.chunks.find((ch) => ch.id === '0_0')!;
    assert.deepEqual([c.minX, c.maxX, c.minZ, c.maxZ], [-500, 0, -500, 0]);
  });

  it('writes terrain GLBs in the world frame with an embedded unlit image', async () => {
    const c = manifest.chunks[0]!;
    const glb = new Uint8Array(await readFile(path.join(out, c.terrain.file)));
    const info = readGlbInfo(glb);
    assert.equal(info.triangles, c.terrain.triangles);
    assert.equal(info.json.images?.[0]?.mimeType, 'image/jpeg');
    assert.ok(info.json.extensionsUsed?.includes('KHR_materials_unlit'));
    assert.ok(info.json.meshes[0]!.primitives[0]!.attributes.TEXCOORD_0 !== undefined);
    // the north-west corner post sits at the terrain height there
    const e = FIXTURE_CENTRE.e - 500;
    const n = FIXTURE_CENTRE.n + 500;
    assert.ok(Math.abs(info.max[1] - fixtureHeight(e + 500, n)) < 0.01, `max height ${info.max[1]}`);
    assert.deepEqual([info.min[0], info.max[0]], [-500, 0]);
  });

  it('writes building chunks with one node per building and the EGID', async () => {
    const withBuildings = manifest.chunks.filter((c) => c.buildings);
    assert.equal(withBuildings.length, 2);
    const ne = manifest.chunks.find((c) => c.id === '1_0')!;
    const info = readGlbInfo(new Uint8Array(await readFile(path.join(out, ne.buildings!.file))));
    const building = info.json.nodes.find((n) => n.name === 'building/A')!;
    assert.deepEqual(building.extras, { kind: 'building', id: 'A', egid: 9000001 });
    assert.deepEqual(info.json.materials.map((m) => m.name).sort(), ['roof', 'wall']);
  });

  it('the command line reads the site file and reports a missing one', async () => {
    const lines: string[] = [];
    await assert.rejects(run(['build', '--data-dir', fx.dataDir], (l) => lines.push(l)), /site file not found/);
    await mkdir(path.join(fx.dataDir, 'personal'), { recursive: true });
    await writeFile(path.join(fx.dataDir, 'personal', 'site.json'), JSON.stringify({ aoi: { center_lv95_e: null, center_lv95_n: null, size_m: 3000 } }));
    await assert.rejects(run(['build', '--data-dir', fx.dataDir], (l) => lines.push(l)), /not filled in/);
    assert.equal(await run(['--help'], (l) => lines.push(l)), 0);
    assert.match(lines.join('\n'), /Usage: village build/);
  });
});
