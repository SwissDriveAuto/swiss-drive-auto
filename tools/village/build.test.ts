import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { readGlbInfo } from '../house/gltf.ts';
import { buildVillage } from './build.ts';
import { run } from './main.ts';
import { readSwisstopoFiles } from './sources.ts';
import { FIXTURE_CENTRE, fixtureHeight, writeFixture, type Fixture } from './test-helpers.ts';
import type { BuildingExtras, RoadLinesFile, VillageManifest } from './types.ts';
import { fromHex, toHex, wallColour } from './colours.ts';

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
        ['swissTLM3D', ['2024'], 1],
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
    const { colours, ...rest } = building.extras as unknown as BuildingExtras;
    assert.deepEqual(rest, { kind: 'building', id: 'A', egid: 9000001 });
    assert.deepEqual(info.json.materials.map((m) => m.name).sort(), ['roof', 'wall']);
    // the fixture image is dark blue near the centre: red and green grow towards the far east and north edges of each km tile
    assert.equal(colours?.roofSampled, true);
    const [r, g, b] = fromHex(colours!.roof);
    assert.ok(b > r && b > g, `roof ${colours!.roof}`);
    assert.equal(colours!.wall, toHex(wallColour('A', [r, g, b])));
    for (const n of building.children!.map((i) => info.json.nodes[i]!)) assert.ok(info.json.meshes[n.mesh!]!.primitives[0]!.attributes.COLOR_0 !== undefined, n.name);
    assert.equal(manifest.totals.buildingsWithRoofColour, 2);
  });

  it('builds the roads per chunk, one mesh with texture coordinates and vertex colours each, and summarises them', async () => {
    const roads = manifest.roads!;
    assert.deepEqual(roads.skipped, { tunnel: 1, other: 1 });
    assert.deepEqual(
      roads.classes.map((c) => [c.kind, c.segments]),
      [
        ['6m Strasse', 1],
        ['4m Strasse', 1],
        ['3m Strasse', 1],
        ['1m Weg', 1],
      ],
    );
    const fourMetre = roads.classes.find((c) => c.kind === '4m Strasse')!;
    assert.equal(fourMetre.length, Math.round(200 + Math.hypot(200, 25) + 200));
    const withRoads = manifest.chunks.filter((c) => c.roads);
    assert.equal(roads.triangles, withRoads.reduce((s, c) => s + c.roads!.triangles, 0));
    assert.equal(manifest.totals.terrainTriangles > 0, true);
    // the paved road runs from the south-west chunk through the corner of the north-west one into the north-east one
    assert.deepEqual(withRoads.map((c) => c.id).sort(), ['0_0', '0_1', '1_0', '1_1']);
    const sw = manifest.chunks.find((c) => c.id === '0_1')!;
    const glb = new Uint8Array(await readFile(path.join(out, sw.roads!.file)));
    const info = readGlbInfo(glb);
    assert.equal(info.triangles, sw.roads!.triangles);
    assert.equal(info.json.meshes.length, 1, 'one draw call per chunk');
    const attributes = info.json.meshes[0]!.primitives[0]!.attributes;
    assert.ok(attributes.COLOR_0 !== undefined && attributes.TEXCOORD_0 !== undefined && attributes.TEXCOORD_1 !== undefined);
    assert.ok(info.json.extensionsUsed?.includes('KHR_materials_unlit'));
    // every vertex lies about 3 cm (the lift) above the plane of the fixture: the smoothed profile of a plane is the plane,
    // except that the road is levelled across near the junction (the plane's 2 % cross-fall over the half width)
    const json = info.json as unknown as { accessors: { bufferView: number }[]; bufferViews: { byteOffset: number; byteLength: number }[] };
    const view = json.bufferViews[json.accessors[info.json.meshes[0]!.primitives[0]!.attributes.POSITION]!.bufferView]!;
    const bin = 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true) + 8;
    const pos = new Float32Array(glb.slice(bin + view.byteOffset, bin + view.byteOffset + view.byteLength).buffer);
    for (let i = 0; i < pos.length; i += 3) {
      const above = pos[i + 1]! - fixtureHeight(FIXTURE_CENTRE.e + pos[i]!, FIXTURE_CENTRE.n - pos[i + 2]!);
      assert.ok(above > 0.03 - 0.07 && above < 0.03 + 0.07, `vertex ${i / 3} is ${above} m above the terrain`);
    }
    // the bridge is carried 30 m above the terrain
    const se = manifest.chunks.find((c) => c.id === '1_1')!;
    const bridge = readGlbInfo(new Uint8Array(await readFile(path.join(out, se.roads!.file))));
    assert.ok(bridge.max[1] > fixtureHeight(FIXTURE_CENTRE.e + 260, FIXTURE_CENTRE.n - 100) + 29.9);
    // the centrelines for the viewer: one per drawn line, in the world frame, the bridge carried
    const lines = JSON.parse(await readFile(path.join(out, roads.lines!.file), 'utf8')) as RoadLinesFile;
    assert.equal(lines.format, 'village-twin-road-lines');
    assert.equal(lines.lines.length, roads.lines!.count);
    assert.ok(Math.abs(roads.lines!.length - roads.classes.reduce((s, c) => s + c.length, 0)) <= roads.classes.length);
    assert.ok(lines.lines.some((l) => l.carried));
    for (const l of lines.lines) assert.ok(l.profile && l.profile.length >= 6 && l.shoulder! > 0, 'every line has its driving profile');
    for (const l of lines.lines) for (let i = 0; i < l.points.length; i += 3) assert.ok(Math.abs(l.points[i]!) <= 500 && Math.abs(l.points[i + 2]!) <= 500);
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
