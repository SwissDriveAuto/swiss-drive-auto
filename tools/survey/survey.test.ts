import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { parseBlockId } from '../lib/blocks.ts';
import type { FetchFn } from '../lib/http.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { gpkgPolygon } from '../map/test-helpers.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { readManifest, writeManifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { cutRect, cutSurvey, surveyCutOf } from './cut.ts';
import { downloadSurvey, swissDay } from './download.ts';
import { isCovered, readCoverage } from './format.ts';
import { surveyEntries } from './source.ts';

/** A fictional canton XX in the block 2592-1200 (its south-west corner is E, N), and another one, YY, east of it. */
const BLOCK = parseBlockId('2592-1200');
const { e: E, n: N } = BLOCK;

type XY = [number, number];
const square = (e: number, n: number, size: number): XY[] => [[E + e, N + n], [E + e + size, N + n], [E + e + size, N + n + size], [E + e, N + n + size], [E + e, N + n]];

interface Shape {
  table: 'lcsf' | 'sosf' | 'soli';
  art: string;
  rings?: XY[][];
  line?: XY[];
  valid?: string;
}

/** The land of canton XX: a road, a pavement with a hole, an island, a yard, a vineyard, a meadow, and one road far outside the block. */
const SHAPES: Shape[] = [
  { table: 'lcsf', art: 'Strasse_Weg', rings: [square(1000, 1000, 100)] },
  { table: 'lcsf', art: 'Trottoir', rings: [square(1100, 1000, 100), square(1130, 1030, 40)] },
  { table: 'lcsf', art: 'Verkehrsinsel', rings: [square(1130, 1030, 40)] },
  { table: 'lcsf', art: 'uebrige_befestigte', rings: [square(-60, 2000, 30)] },
  { table: 'lcsf', art: 'Reben', rings: [square(1200, 1000, 100)] },
  { table: 'lcsf', art: 'Acker_Wiese_Weide', rings: [square(1300, 1000, 100)] },
  { table: 'lcsf', art: 'Strasse_Weg', rings: [square(-500, 1000, 100)] },
  { table: 'sosf', art: 'Mauer', rings: [square(1000, 1200, 5)] },
  { table: 'sosf', art: 'Mauer', rings: [square(1010, 1200, 5)], valid: 'projektiert' },
  { table: 'sosf', art: 'Bruecke_Passerelle', rings: [square(1020, 1200, 5)] },
  { table: 'soli', art: 'Mauer', line: [[E + 1000, N + 1300], [E + 1050, N + 1300]] },
  { table: 'soli', art: 'Hecke', line: [[E + 1000, N + 1310], [E + 1050, N + 1310]] },
];

/** A canton file as the platform makes it: numbers of buildings and municipalities are in it, and must not reach a cut. */
function writeExtract(file: string, shapes: readonly Shape[]): void {
  const db = new DatabaseSync(file);
  for (const t of ['lcsf', 'sosf', 'soli'])
    db.exec(`CREATE TABLE ${t} (fid INTEGER PRIMARY KEY, wkb_geometry BLOB, BFSNr INTEGER, Art TEXT, GWR_EGID TEXT${t === 'lcsf' ? '' : ', Gueltigkeit TEXT'});
      CREATE VIRTUAL TABLE rtree_${t}_wkb_geometry USING rtree(id, minx, maxx, miny, maxy);`);
  for (const s of shapes) {
    const pts = s.line ?? s.rings![0]!;
    const blob = s.rings ? gpkgPolygon(s.rings) : geometryBlob({ values: {}, line: s.line!.flatMap(([e, n]) => [e, n, NaN]) })!.blob;
    const { lastInsertRowid } = db.prepare(`INSERT INTO ${s.table} (wkb_geometry, BFSNr, Art, GWR_EGID${s.table === 'lcsf' ? '' : ', Gueltigkeit'}) VALUES (?, 9999, ?, '123456789'${s.table === 'lcsf' ? '' : ', ?'})`).run(blob, s.art, ...(s.table === 'lcsf' ? [] : [s.valid ?? 'gueltig']));
    const es = pts.map((p) => p[0]);
    const ns = pts.map((p) => p[1]);
    db.prepare(`INSERT INTO rtree_${s.table}_wkb_geometry VALUES (?, ?, ?, ?, ?)`).run(lastInsertRowid, Math.min(...es), Math.max(...es), Math.min(...ns), Math.max(...ns));
  }
  db.close();
}

async function scratch(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'survey-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function zipOf(dir: string, shapes: readonly Shape[]): Promise<Buffer> {
  const file = path.join(dir, `made-${Math.random()}.gpkg`);
  writeExtract(file, shapes);
  return Buffer.from(zipSync({ 'README_de.txt': strToU8('Liesmich'), 'geopackage/av_XX_2056.gpkg': new Uint8Array(await readFile(file)) }));
}

const ROOT = 'https://platform.test';
const FILE_URL = `${ROOT}/downloads/av_XX.zip`;
const quick = { retries: 2, sleep: async () => {} };

/** The platform: canton XX is free, ZZ is not. `gets` counts the requests of the file itself. */
function platform(zip: Buffer, updated = '2026-12-02T21:00:00Z') {
  const p = {
    zip,
    updated,
    /** The md5 the catalogue names, when it is not the one of the file. */
    md5: undefined as string | undefined,
    /** The file's transfer stops after this many bytes, once. */
    cutAt: undefined as number | undefined,
    ranges: true,
    gets: [] as (string | undefined)[],
    urls: [] as string[],
    fetch: undefined as unknown as FetchFn,
  };
  p.fetch = async (url, init) => {
    p.urls.push(url);
    if (url.startsWith(`${ROOT}/info/services.json`)) return Response.json({ services: [{ canton: 'XX', publication_data: 'Frei erhältlich', terms_of_use_data: 'https://xx.test/terms' }, { canton: 'ZZ', publication_data: 'Freigabe erforderlich' }] });
    if (url === `${ROOT}/stac/collections/av/items/av-XX`)
      return Response.json({ id: 'av-XX', assets: { interlis: { href: `${ROOT}/other` }, geopackage_zip: { href: FILE_URL, 'file:size': p.zip.length, md5: p.md5 ?? createHash('md5').update(p.zip).digest('hex'), updated: p.updated } } });
    if (url !== FILE_URL) return new Response('?', { status: 404 });
    const range = (init?.headers as Record<string, string> | undefined)?.Range;
    p.gets.push(range);
    const start = range && p.ranges ? Number(/\d+/.exec(range)![0]) : 0;
    const end = p.cutAt ?? p.zip.length;
    p.cutAt = undefined;
    return new Response(new Uint8Array(p.zip.subarray(start, end)), { status: range && p.ranges ? 206 : 200 });
  };
  return p;
}

const OTHER: ManifestEntry = { dataset: 'roads', collection: 'ch.swisstopo.swisstlm3d', item: 'swisstlm3d_2026-03', itemDate: '2026-03-01T00:00:00Z', asset: 'a.zip', size: 1, sha256: 'ab', path: 'ch.swisstopo.swisstlm3d/a.zip', href: 'x' };

async function downloader(t: TestContext, p: ReturnType<typeof platform>) {
  const dir = await scratch(t);
  await writeManifest(dir, { source: 'swisstopo', updated: '2026-01-01T00:00:00Z', entries: [OTHER] });
  const lines: string[] = [];
  const run = (now: string, o: { yes?: boolean; cantons?: { code: string; named: boolean }[] } = {}) =>
    downloadSurvey({ swisstopoDir: dir, cantons: o.cantons ?? [{ code: 'XX', named: true }], yes: o.yes ?? true, log: (l) => lines.push(l), fetch: p.fetch, retry: quick, root: ROOT, now: new Date(now) });
  return { dir, lines, run, entries: async () => (await readManifest(dir))!.entries };
}

test('download: one canton with its date, checksums and terms page; nothing again on the same day or while the file is the same', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES));
  const d = await downloader(t, p);
  assert.deepEqual(await d.run('2026-12-03T08:00:00Z', { yes: false }), []);
  assert.equal(p.gets.length, 0, 'a dry run downloads nothing');
  assert.equal(surveyEntries(await readManifest(d.dir)).length, 0);

  assert.deepEqual(await d.run('2026-12-03T08:00:00Z'), []);
  const [entry] = surveyEntries(await readManifest(d.dir));
  assert.equal(entry!.itemDate, '2026-12-02T21:00:00Z');
  assert.equal(entry!.sha256, createHash('sha256').update(p.zip).digest('hex'));
  assert.deepEqual(entry!.survey, { canton: 'XX', md5: createHash('md5').update(p.zip).digest('hex'), downloaded: '2026-12-03', terms: 'https://xx.test/terms' });
  assert.match(entry!.path, /^ch\.geodienste\.av\/XX\//);
  assert.deepEqual((await d.entries()).filter((e) => e.dataset === 'roads'), [OTHER], 'the other entries stay');

  await d.run('2026-12-03T18:00:00Z');
  await d.run('2026-12-09T08:00:00Z');
  assert.equal(p.gets.length, 1);

  // a new file: not on the day of the last download, then once, next to the old one
  const old = entry!.path;
  await d.run('2026-12-10T08:00:00Z');
  p.zip = await zipOf(await scratch(t), SHAPES.slice(1));
  p.updated = '2026-12-11T21:00:00Z';
  await d.run('2026-12-12T08:00:00Z');
  p.zip = await zipOf(await scratch(t), SHAPES.slice(2));
  await d.run('2026-12-12T20:00:00Z');
  assert.equal(p.gets.length, 2);
  const now = surveyEntries(await readManifest(d.dir));
  assert.deepEqual(now.map((e) => e.itemDate), ['2026-12-11T21:00:00Z']);
  assert.ok(existsSync(path.join(d.dir, old)) && existsSync(path.join(d.dir, now[0]!.path)));
  assert.ok(!p.urls.some((u) => /wfs/i.test(u)));
});

test('download: a canton that is not free is refused by name, and left out when a block found it', async (t) => {
  const p = platform(Buffer.alloc(0));
  const d = await downloader(t, p);
  assert.deepEqual(await d.run('2026-12-03T08:00:00Z', { cantons: [{ code: 'ZZ', named: true }] }), ['ZZ']);
  assert.deepEqual(await d.run('2026-12-03T08:00:00Z', { cantons: [{ code: 'ZZ', named: false }] }), []);
  assert.match(d.lines[0]!, /not free/);
  assert.equal(p.gets.length, 0);
});

test('download: an interrupted transfer goes on where it stopped, a wrong file is not fetched again on the same day', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES));
  p.cutAt = 1000;
  const d = await downloader(t, p);
  assert.deepEqual(await d.run('2026-12-03T08:00:00Z'), []);
  assert.deepEqual(p.gets, [undefined, 'bytes=1000-']);

  const q = platform(p.zip);
  q.md5 = '0'.repeat(32);
  const e = await downloader(t, q);
  assert.deepEqual(await e.run('2026-12-03T08:00:00Z'), ['XX']);
  assert.deepEqual(await e.run('2026-12-03T09:00:00Z'), ['XX']);
  assert.equal(q.gets.length, 1);
  assert.deepEqual(await e.entries(), [OTHER]);

  // a server that starts the file again: that would be a second download
  const r = platform(p.zip);
  r.cutAt = 1000;
  r.ranges = false;
  const f = await downloader(t, r);
  assert.deepEqual(await f.run('2026-12-03T08:00:00Z'), ['XX']);
  assert.match(f.lines.join('\n'), /does not continue/);
});

test('download: a file with other tables or classes is not taken into the manifest', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES.map((s) => ({ ...s, art: 'Neue_Klasse' }))));
  const d = await downloader(t, p);
  assert.deepEqual(await d.run('2026-12-03T08:00:00Z'), ['XX']);
  assert.match(d.lines.join('\n'), /no roads/);
  assert.deepEqual(await d.entries(), [OTHER]);
});

test('the day is the one of Switzerland', () => {
  assert.equal(swissDay(new Date('2026-12-02T23:30:00Z')), '2026-12-03');
});

/** A data folder with the extracts of some cantons, as the download leaves it. */
async function withExtracts(t: TestContext, extracts: Record<string, readonly Shape[]>, date = '2026-12-02') {
  const dir = await scratch(t);
  const entries: ManifestEntry[] = [OTHER];
  for (const [canton, shapes] of Object.entries(extracts)) {
    const rel = `ch.geodienste.av/${canton}/av_${canton}.gpkg.zip`;
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), await zipOf(dir, shapes));
    entries.push({ dataset: 'survey', collection: 'ch.geodienste.av', item: `av-${canton}`, itemDate: `${date}T21:00:00Z`, asset: `av_${canton}.gpkg.zip`, size: 1, sha256: `sum of ${canton} ${date}`, path: rel, href: '', survey: { canton, md5: 'm', downloaded: date, terms: `https://${canton}.test` } });
  }
  await writeManifest(dir, { source: 'swisstopo', updated: '2026-01-01T00:00:00Z', entries });
  const lines: string[] = [];
  const cut = async (cantons = Object.keys(extracts)) => {
    await cutSurvey({ swisstopoDir: dir, blocks: [{ block: BLOCK, cantons }], log: (l) => lines.push(l) });
    const entry = surveyCutOf((await readManifest(dir))!.entries, BLOCK.id)!;
    return { entry, file: entry && path.join(dir, entry.path) };
  };
  return { dir, lines, cut };
}

const rowsOf = (file: string, table: string, columns: string[]) => featuresInRect(file, table, columns, cutRect(BLOCK)).map((r) => columns.map((c) => r[c]).join(' '));

test('cut: the tables of the design, in the block and 100 m around it', async (t) => {
  const { cut, dir } = await withExtracts(t, { XX: SHAPES });
  const { entry, file } = await cut();
  assert.deepEqual(rowsOf(file, 'cover', ['kind', 'canton']).sort(), ['island XX', 'paved XX', 'pavement XX', 'road XX', 'vineyard XX']);
  assert.deepEqual(rowsOf(file, 'wall_area', ['canton']), ['XX'], 'no planned wall, no bridge');
  assert.deepEqual(rowsOf(file, 'wall_line', ['canton']), ['XX']);
  const pavement = featuresInRect(file, 'cover', ['kind'], cutRect(BLOCK)).find((r) => r.kind === 'pavement')!;
  assert.deepEqual(parseGpkg(pavement.geom as Uint8Array).polygons, [SHAPES[1]!.rings]);
  assert.deepEqual(parseGpkg(featuresInRect(file, 'wall_line', [], cutRect(BLOCK))[0]!.geom as Uint8Array).lines[0]!.filter((_, i) => i % 3 < 2), SHAPES.find((s) => s.art === 'Mauer' && s.line)!.line!.flat());

  const c = readCoverage(file);
  assert.equal(c.bits.length, 328050);
  for (const [e, n, covered] of [[1005, 1005, true], [1150, 1050, true], [1395, 1095, true], [1405, 1005, false], [995, 1005, false], [-45, 2015, true], [-450, 1050, false], [1002, 1202, false]] as const) assert.equal(isCovered(c, E + e, N + n), covered, `${e}, ${n}`);
  assert.equal(c.bits.reduce((s, b) => s + b.toString(2).replaceAll('0', '').length, 0), 4 * 100 + 9);

  assert.deepEqual(entry.cut!.cantons, [{ canton: 'XX', date: '2026-12-02', sha256: 'sum of XX 2026-12-02', terms: 'https://XX.test' }]);
  assert.deepEqual(Object.keys(entry.cut!.tables).sort(), ['cover', 'coverage', 'wall_area', 'wall_line']);
  assert.deepEqual(await readdir(path.join(dir, 'ch.geodienste.av.cut')), [entry.asset]);
  const db = new DatabaseSync(file, { readOnly: true });
  t.after(() => db.close());
  const columns = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).flatMap(({ name }) => (db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map((x) => x.name));
  assert.ok(!columns.some((x) => /egid|bfs/i.test(x)), 'no numbers of buildings or municipalities');
});

test('cut: the same data gives the same bytes, whatever the order and the date of the canton file; other data another file', async (t) => {
  const a = await withExtracts(t, { XX: SHAPES });
  const b = await withExtracts(t, { XX: [...SHAPES].reverse() }, '2026-12-09');
  const [x, again, y] = [await a.cut(), await a.cut(), await b.cut()];
  assert.equal(again.entry.asset, x.entry.asset);
  assert.equal(y.entry.asset, x.entry.asset);
  assert.equal(Buffer.compare(await readFile(x.file), await readFile(y.file)), 0);
  assert.equal(y.entry.cut!.cantons[0]!.date, '2026-12-09');

  const c = await withExtracts(t, { XX: SHAPES.filter((s) => !s.line) });
  const z = await c.cut();
  assert.notEqual(z.entry.asset, x.entry.asset);
  const changed = Object.keys(z.entry.cut!.tables).filter((k) => z.entry.cut!.tables[k] !== x.entry.cut!.tables[k]);
  assert.deepEqual(changed, ['wall_line'], 'only the table that changed has another checksum');
});

test('cut: a block of two cantons names both; one that is not on disk is said, and one without data in the block is not named', async (t) => {
  const { cut, lines } = await withExtracts(t, { XX: SHAPES, YY: [{ table: 'lcsf', art: 'Trottoir', rings: [square(5000, 5000, 50)] }], VV: [{ table: 'lcsf', art: 'Trottoir', rings: [square(-900, 0, 50)] }] });
  const { entry, file } = await cut(['VV', 'WW', 'XX', 'YY']);
  assert.deepEqual(entry.cut!.cantons.map((c) => c.canton), ['XX', 'YY']);
  assert.ok(rowsOf(file, 'cover', ['kind', 'canton']).includes('pavement YY'));
  assert.match(lines.join('\n'), /no survey of WW on disk/);
});
