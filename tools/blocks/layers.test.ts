import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { parseBlockId } from '../lib/blocks.ts';
import { writeFixture } from '../map/test-helpers.ts';
import type { WorldManifest } from '../map/world/types.ts';
import { BLOCK_FILE, buildBlocks, readBlockState } from './build.ts';
import { layerWarnings, previewLines } from './layers.ts';
import { run } from './main.ts';

const ID = '2592-1200';
const pkg = (o: object): WorldManifest => ({ terrain: {}, roads: {}, ground: {}, map: {}, address: {}, buildings: {}, buildingsFar: {}, ...o }) as unknown as WorldManifest;
const PLAIN = { survey: false, osm: false };

/** The checksum of every file of a block that is not of the build itself, by its path. */
async function files(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const f = path.relative(dir, path.join(e.parentPath, e.name));
    if (e.isFile() && !f.startsWith('.cache') && !['manifest.json', 'build-state.json', BLOCK_FILE].includes(f)) out[f] = createHash('sha256').update(await readFile(path.join(dir, f))).digest('hex');
  }
  return out;
}

test('--layers builds only these layers, in a copy too: the others, the cells and the sources stay', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const first = path.join(fx.dataDir, 'ch');
  const dir = path.join(first, ID);
  const lines: string[] = [];
  const o = { swisstopoDir: fx.swisstopoDir, mapDir: first, jobs: 2, log: (l: string) => void lines.push(l) };
  const whole = { block: parseBlockId(ID), cells: ['2599,1200', '2600,1200'] };

  // not built yet: nothing is written
  assert.deepEqual(await buildBlocks([whole], { ...o, layers: ['roads'] }), [ID]);
  assert.match(lines.join('\n'), /not built yet, skipped/);
  assert.equal(await readBlockState(dir), undefined);
  await buildBlocks([whole], { ...o, dryRun: true });
  await assert.rejects(readdir(dir), /ENOENT/, 'a dry run makes no folder');

  assert.deepEqual(await buildBlocks([{ ...whole, cells: ['2600,1200'] }], o), []);
  const copy = path.join(fx.dataDir, 'copy');
  await cp(first, copy, { recursive: true });
  const at = path.join(copy, ID);
  // as if built from the data of an earlier year, by an earlier version of the roads and the map
  const manifestFile = path.join(at, 'manifest.json');
  const before = JSON.parse(await readFile(manifestFile, 'utf8')) as WorldManifest;
  before.sources = before.sources.map((s) => (s.dataset === 'SWISSIMAGE' ? { ...s, dates: ['1999'], tiles: 7 } : s));
  await writeFile(manifestFile, JSON.stringify(before));
  const stateFile = path.join(at, 'build-state.json');
  const state = JSON.parse(await readFile(stateFile, 'utf8')) as { jobs: Record<string, { hash: string }> };
  for (const [id, j] of Object.entries(state.jobs)) if (/^(roads|nav|buildings)/.test(id)) j.hash = 'old';
  await writeFile(stateFile, JSON.stringify(state));
  const was = await files(at);
  const original = await files(dir);

  lines.length = 0;
  // another cell in the selection does not join: the other layers would not have it
  assert.deepEqual(await buildBlocks([whole], { ...o, mapDir: copy, layers: ['roads', 'map'], dryRun: true }), []);
  const text = lines.join('\n');
  assert.match(text, /1 cells \(1 built before\).*only the layers roads, map/);
  assert.match(text, /\n {2}roads +[1-9]\d* jobs to do/);
  assert.match(text, /\n {2}map +[1-9]\d* jobs to do/);
  assert.doesNotMatch(text, /\n {2}(terrain|buildings|ground|address) /);
  assert.match(text, /warning: terrain is not in the list/);
  assert.deepEqual(await files(at), was);

  // the file of a layer that is not in the list, changed by hand, stays; one of the list is made again
  const ground = Object.keys(was).find((f) => f.startsWith('ground'))!;
  await writeFile(path.join(at, ground), 'mine');
  await rm(path.join(at, 'nav', 'graph.json'));
  was[ground] = createHash('sha256').update('mine').digest('hex');
  lines.length = 0;
  assert.deepEqual(await buildBlocks([whole], { ...o, mapDir: copy, layers: ['roads', 'map'] }), []);
  assert.deepEqual(await files(at), was);
  const after = JSON.parse(await readFile(manifestFile, 'utf8')) as WorldManifest;
  assert.deepEqual(after.sources, before.sources);
  assert.match(lines.join('\n'), /warning: the downloaded data is not the same as that of the earlier build: SWISSIMAGE/);
  for (const k of ['terrain', 'ground', 'buildings', 'buildingsFar', 'address'] as const) assert.deepEqual(after[k], before[k], k);
  assert.deepEqual((await readBlockState(at))!.cells, ['2600,1200']);
  const jobs = (JSON.parse(await readFile(stateFile, 'utf8')) as typeof state).jobs;
  assert.notEqual(jobs.roads!.hash, 'old');
  assert.ok(Object.entries(jobs).filter(([id]) => id.startsWith('buildings')).every(([, j]) => j.hash === 'old'), 'an old layer that is not in the list is not built');
  assert.deepEqual(await files(dir), original, 'the map that was copied is as before');
});

test('the options that do not fit --layers stop the command', async () => {
  const said = async (...argv: string[]): Promise<[number, string]> => {
    const lines: string[] = [];
    return [await run([...argv, '--blocks', ID, '--data-dir', '/nowhere'], (l) => void lines.push(l)), lines.join('\n')];
  };
  const [code, text] = await said('build', '--layers', 'roads,streets');
  assert.equal(code, 2);
  assert.match(text, /unknown layer\(s\) streets; use any of terrain, imagery, buildings, roads,/);
  for (const [argv, why] of [
    [['build', '--layers', 'objects'], /needs --osm/],
    [['build', '--layers', 'roads', '--aerial'], /imagery/],
    [['list', '--layers', 'roads'], /belongs to build and publish/],
  ] as const) {
    const [c, l] = await said(...argv);
    assert.equal(c, 2);
    assert.match(l, why);
  }
});

test('the warnings name the layers that a build leaves behind', () => {
  const all = ['roads', 'terrain', 'map', 'ground', 'address'] as const;
  assert.deepEqual(layerWarnings(all, pkg({}), PLAIN), []);
  assert.match(layerWarnings(all, pkg({ tunnels: {} }), PLAIN).join(), /^buildings is not in the list: the mouths/);
  assert.match(layerWarnings(['roads'], pkg({ rails: {} }), PLAIN).join('\n'), /^terrain is.*\nground is.*\nmap is.*\naddress is.*\nrails is/);
  assert.match(layerWarnings(['terrain', 'map', 'ground', 'address'], pkg({}), PLAIN).join(), /^roads is not in the list: where/);
  assert.match(layerWarnings(['ground', 'address'], pkg({}), PLAIN).join(), /^ground, address without roads and terrain/);
  assert.match(layerWarnings(['buildings', 'far', 'ground', 'terrain', 'map', 'address'], pkg({ tunnels: {} }), PLAIN).join('\n'), /buildings without roads/);
  // the survey and OpenStreetMap: the same as before, lost, or new in a part of the layers
  assert.deepEqual(layerWarnings(all, pkg({ survey: {}, osm: {} }), { survey: true, osm: true }), []);
  assert.match(layerWarnings(all, pkg({ survey: {} }), PLAIN).join(), /built with --survey, this build is without it: terrain, roads, ground, map, address lose/);
  assert.match(layerWarnings(['roads', 'terrain'], pkg({}), { survey: false, osm: true }).at(-1)!, /built without --osm: ground stay/);
  assert.deepEqual(layerWarnings(['far'], pkg({ survey: {}, osm: {} }), PLAIN), []);
});

test('the jobs of a dry run are summed for each layer', () => {
  const n = { build: 2, skip: 1 };
  assert.deepEqual(previewLines({ heights: n, roads: n, 'roads-tile': n, fill: n, 'terrain:0': n, nav: n }).map((l) => l.trim().replace(/ +/g, ' ')), ['roads 6 jobs to do, 3 up to date', 'terrain 4 jobs to do, 2 up to date', 'map 2 jobs to do, 1 up to date']);
});
