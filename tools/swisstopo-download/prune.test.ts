import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { run } from './main.ts';
import { applyPrune, groupRects, planPrune, PRUNE_MARGIN_M, readKeepList } from './prune.ts';
import { readManifest, type ManifestEntry } from './manifest.ts';

const ALTI = 'ch.swisstopo.swissalti3d';
const IMG = 'ch.swisstopo.swissimage-dop10';
const BLD = 'ch.swisstopo.swissbuildings3d_3_0';
const TLM = 'ch.swisstopo.swisstlm3d';

/** A synthetic data folder with fictional cells: 2 m terrain at cells 2600-2603 / 1200, a 0.5 m tile, two sheets, the national files. */
async function fixture() {
  const data = await mkdtemp(path.join(os.tmpdir(), 'vt-prune-'));
  const dir = path.join(data, 'swisstopo');
  const entries: ManifestEntry[] = [];
  const put = async (collection: string, asset: string, dataset: string, content: string) => {
    await mkdir(path.join(dir, collection), { recursive: true });
    await writeFile(path.join(dir, collection, asset), content);
    entries.push({ dataset, collection, item: asset, itemDate: '2022-01-01T00:00:00Z', asset, size: content.length, path: `${collection}/${asset}`, href: 'x' });
  };
  for (const e of [2600, 2601, 2602, 2603]) await put(ALTI, `swissalti3d_2022_${e}-1200_2_2056_5728.tif`, 'terrain-2m', 'tile');
  await put(ALTI, 'swissalti3d_2022_2600-1200_0.5_2056_5728.tif', 'terrain-0.5m', 'tile');
  await put(IMG, 'swissimage-dop10_2022_2600-1200_2_2056.tif', 'imagery-2m', 'tile');
  const sheet = (name: string, lo: [number, number], hi: [number, number]) =>
    put(BLD, `${name}.gml`, 'buildings', `<gml:Envelope><gml:lowerCorner>${lo.join(' ')} 0</gml:lowerCorner><gml:upperCorner>${hi.join(' ')} 0</gml:upperCorner></gml:Envelope>`);
  await sheet('sheet-near', [2599500, 1199500], [2600500, 1200500]);
  await sheet('sheet-far', [2700000, 1100000], [2701000, 1101000]);
  await put(TLM, 'swisstlm3d_2026-02_2056_5728.gpkg.zip', 'roads', 'roads');
  await writeFile(path.join(dir, TLM, 'extra.gpkg'), 'unknown');
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ source: 's', updated: 'u', entries }));
  const keepFile = path.join(data, 'keep.json');
  const keep = { format: 'your-map-swisstopo-keep', version: 1, keep: [{ cells: ['2600,1200'], datasets: ['terrain-2m', 'imagery-2m', 'buildings'] }] };
  await writeFile(keepFile, JSON.stringify(keep));
  return { data, dir, keepFile, keep };
}

const exists = (dir: string, collection: string, name: string) => existsSync(path.join(dir, collection, name));
const prune = (data: string, keepFile: string, ...extra: string[]) => {
  const lines: string[] = [];
  return run({ argv: ['--prune', '--data-dir', data, '--keep', keepFile, ...extra], log: (l) => lines.push(l) }).then((code) => ({ code, lines }));
};

test('prune is a dry run without --yes and deletes nothing', async () => {
  const f = await fixture();
  try {
    const { code, lines } = await prune(f.data, f.keepFile);
    assert.equal(code, 0);
    assert.match(lines.join('\n'), /Nothing removed/);
    assert.match(lines.join('\n'), /extra\.gpkg/);
    assert.equal((await readManifest(f.dir))!.entries.length, 9);
    assert.ok(exists(f.dir, ALTI, 'swissalti3d_2022_2603-1200_2_2056_5728.tif'));
  } finally {
    await rm(f.data, { recursive: true });
  }
});

test('--yes removes exactly the files outside the keep list plus margin, and their manifest entries', async () => {
  const f = await fixture();
  try {
    const { code } = await prune(f.data, f.keepFile, '--yes');
    assert.equal(code, 0);
    // 2601 starts at the kept cell's edge, inside the 100 m margin: kept; 2602 is a whole tile further
    assert.ok(exists(f.dir, ALTI, 'swissalti3d_2022_2600-1200_2_2056_5728.tif'));
    assert.ok(exists(f.dir, ALTI, 'swissalti3d_2022_2601-1200_2_2056_5728.tif'), 'the margin reaches the neighbouring tile');
    for (const e of [2602, 2603]) assert.ok(!exists(f.dir, ALTI, `swissalti3d_2022_${e}-1200_2_2056_5728.tif`));
    assert.ok(!exists(f.dir, ALTI, 'swissalti3d_2022_2600-1200_0.5_2056_5728.tif'), 'a dataset not in the keep list goes');
    assert.ok(exists(f.dir, IMG, 'swissimage-dop10_2022_2600-1200_2_2056.tif'));
    assert.ok(exists(f.dir, BLD, 'sheet-near.gml'), 'a sheet overlapping a kept cell stays');
    assert.ok(!exists(f.dir, BLD, 'sheet-far.gml'));
    assert.ok(exists(f.dir, TLM, 'swisstlm3d_2026-02_2056_5728.gpkg.zip'), 'national files stay');
    assert.ok(exists(f.dir, TLM, 'extra.gpkg'), 'unknown files are never deleted');
    const paths = (await readManifest(f.dir))!.entries.map((e) => e.path);
    assert.equal(paths.length, 5);
    assert.ok(!paths.some((p) => p.includes('2602-1200')));
    assert.ok(existsSync(path.join(f.dir, 'manifest.json.bak')));
  } finally {
    await rm(f.data, { recursive: true });
  }
});

test('the kept rectangles carry the build margin', async () => {
  const [r] = groupRects({ cells: ['2600,1200'], datasets: ['terrain-2m'] });
  assert.deepEqual(r, { minE: 2600000 - PRUNE_MARGIN_M, minN: 1200000 - PRUNE_MARGIN_M, maxE: 2601000 + PRUNE_MARGIN_M, maxN: 1201000 + PRUNE_MARGIN_M });
});

test('a block is kept whole, also when only some of its cells were built', async () => {
  const f = await fixture();
  try {
    // its root terrain spans the whole block: tiles outside the built cells are inputs too
    await mkdir(path.join(f.data, 'ch', '2592-1200'), { recursive: true });
    await writeFile(path.join(f.data, 'ch', '2592-1200', 'block.json'), JSON.stringify({ id: '2592-1200', cells: ['2600,1200'] }));
    await writeFile(f.keepFile, JSON.stringify({ ...f.keep, keep: [{ blocks: ['2592-1200'], datasets: ['terrain-2m'] }] }));
    await prune(f.data, f.keepFile, '--yes');
    for (const e of [2600, 2601, 2602, 2603]) assert.ok(exists(f.dir, ALTI, `swissalti3d_2022_${e}-1200_2_2056_5728.tif`));
  } finally {
    await rm(f.data, { recursive: true });
  }
});

test('cells and blocks off the national grid are refused (E and N swapped)', async () => {
  const f = await fixture();
  try {
    for (const k of [{ cells: ['1200,2600'] }, { blocks: ['1200-2592'] }, { cells: [2600] }]) {
      await writeFile(f.keepFile, JSON.stringify({ ...f.keep, keep: [{ ...k, datasets: ['terrain-2m'] }] }));
      await assert.rejects(readKeepList(f.keepFile), /outside|not a/);
    }
  } finally {
    await rm(f.data, { recursive: true });
  }
});

test('a sheet whose only envelope is one building is kept (its extent is unknown)', async () => {
  const f = await fixture();
  try {
    const member = '<core:cityObjectMember><bldg:Building gml:id="b"><gml:Envelope><gml:lowerCorner>2700000 1100000 0</gml:lowerCorner><gml:upperCorner>2700010 1100010 0</gml:upperCorner></gml:Envelope></bldg:Building></core:cityObjectMember>';
    await writeFile(path.join(f.dir, BLD, 'sheet-far.gml'), `<CityModel>${member}</CityModel>`);
    await prune(f.data, f.keepFile, '--yes');
    assert.ok(exists(f.dir, BLD, 'sheet-far.gml'));
  } finally {
    await rm(f.data, { recursive: true });
  }
});

test('a file behind a linked folder is not removed and stays in the manifest', async () => {
  const f = await fixture();
  const other = await mkdtemp(path.join(os.tmpdir(), 'vt-prune-other-'));
  try {
    const name = 'swissimage-dop10_2022_2700-1100_2_2056.tif';
    await writeFile(path.join(other, name), 'elsewhere');
    await symlink(other, path.join(f.dir, 'linked'));
    const m = (await readManifest(f.dir))!;
    m.entries.push({ ...m.entries.find((e) => e.dataset === 'imagery-2m')!, asset: name, item: name, collection: 'linked', path: `linked/${name}` });
    await writeFile(path.join(f.dir, 'manifest.json'), JSON.stringify(m));
    const plan = await planPrune({ swisstopoDir: f.dir, keep: await readKeepList(f.keepFile) });
    assert.ok(plan.removed.some((e) => e.path === `linked/${name}`));
    const { failed } = await applyPrune(f.dir, plan);
    assert.deepEqual(failed.map((x) => x.path), [`linked/${name}`]);
    assert.equal(await readFile(path.join(other, name), 'utf8'), 'elsewhere');
    const paths = (await readManifest(f.dir))!.entries.map((e) => e.path);
    assert.ok(paths.includes(`linked/${name}`), 'a file not removed keeps its entry');
    assert.ok(!paths.some((p) => p.includes('2602-1200')), 'the others are removed');
  } finally {
    await rm(f.data, { recursive: true });
    await rm(other, { recursive: true });
  }
});

test('a national file is removed only when named with --drop', async () => {
  const f = await fixture();
  try {
    await prune(f.data, f.keepFile, '--yes', '--drop', 'roads');
    assert.ok(!exists(f.dir, TLM, 'swisstlm3d_2026-02_2056_5728.gpkg.zip'));
    assert.ok(exists(f.dir, TLM, 'extra.gpkg'));
  } finally {
    await rm(f.data, { recursive: true });
  }
});

test('a missing, empty or wrong keep list is refused and nothing is removed', async () => {
  const f = await fixture();
  try {
    const bad = [{}, { ...f.keep, keep: [] }, { ...f.keep, keep: [{ cells: ['2600,1200'], datasets: ['nope'] }] }, { ...f.keep, keep: [{ blocks: ['1-2'], datasets: ['terrain-2m'] }] }, { ...f.keep, keep: [{ datasets: ['terrain-2m'] }] }];
    for (const b of bad) {
      await writeFile(f.keepFile, JSON.stringify(b));
      assert.equal((await prune(f.data, f.keepFile, '--yes')).code, 2);
    }
    assert.equal((await prune(f.data, path.join(f.data, 'missing.json'), '--yes')).code, 2);
    assert.equal((await prune(f.data, f.keepFile, '--yes', '--drop', 'terrain-2m')).code, 2);
    assert.equal((await readManifest(f.dir))!.entries.length, 9);
    assert.equal(await readFile(path.join(f.dir, ALTI, 'swissalti3d_2022_2603-1200_2_2056_5728.tif'), 'utf8'), 'tile');
  } finally {
    await rm(f.data, { recursive: true });
  }
});

test('prune refuses while a download leaves a .part file', async () => {
  const f = await fixture();
  try {
    await writeFile(path.join(f.dir, ALTI, 'swissalti3d_2022_2610-1200_2_2056_5728.tif.part'), 'x');
    assert.equal((await prune(f.data, f.keepFile, '--yes')).code, 2);
    assert.ok(exists(f.dir, ALTI, 'swissalti3d_2022_2603-1200_2_2056_5728.tif'));
  } finally {
    await rm(f.data, { recursive: true });
  }
});
