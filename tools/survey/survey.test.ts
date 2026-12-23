import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { parseBlockId } from '../lib/blocks.ts';
import type { FetchFn } from '../lib/http.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { gpkgPolygon, writeRoadsGpkg } from '../map/test-helpers.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { readManifest, writeManifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { run } from '../blocks/main.ts';
import { cutRect, cutSurvey, lineMeetsRect, readCut, replacedExtracts, surveyCutOf } from './cut.ts';
import { downloadSurvey, swissDay } from './download.ts';
import { isCovered, readCoverage, readRoadWidths } from './format.ts';
import { checkExtract, surveyEntries, surveyRows } from './source.ts';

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

/** The names in the French file of a canton. */
const FRENCH: Readonly<Record<string, string>> = { Strasse_Weg: 'route_chemin', Trottoir: 'trottoir', Verkehrsinsel: 'ilot', uebrige_befestigte: 'autre_revetement_dur', Reben: 'vigne', Acker_Wiese_Weide: 'champ_pre_paturage', Mauer: 'mur', gueltig: 'valable', projektiert: 'projete' };

/** Gives a canton file French names. */
function toFrench(file: string): void {
  const db = new DatabaseSync(file);
  for (const t of ['lcsf', 'sosf', 'soli'])
    for (const [from, to] of t === 'lcsf' ? [['Art', 'Genre']] : [['Art', 'Genre'], ['Gueltigkeit', 'Validite']]) {
      for (const [de, fr] of Object.entries(FRENCH)) db.prepare(`UPDATE ${t} SET ${from} = ? WHERE ${from} = ?`).run(fr, de);
      db.exec(`ALTER TABLE ${t} RENAME COLUMN ${from} TO ${to}`);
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

/** The platform: the cantons XX and YY are free (with the same file), ZZ is not. `gets` counts the requests of the file itself. */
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
    languages: new Set<string | undefined>(),
    fetch: undefined as unknown as FetchFn,
  };
  p.fetch = async (url, init) => {
    p.urls.push(url);
    p.languages.add((init?.headers as Record<string, string> | undefined)?.['Accept-Language']);
    if (url.startsWith(`${ROOT}/info/services.json`)) return Response.json({ services: [{ canton: 'XX', publication_data: 'Frei erhältlich', terms_of_use_data: 'https://xx.test/terms' }, { canton: 'YY', publication_data: 'Frei erhältlich' }, { canton: 'ZZ', publication_data: 'Freigabe erforderlich' }] });
    if (/\/stac\/collections\/av\/items\/av-(XX|YY)$/.test(url))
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
    downloadSurvey({ swisstopoDir: dir, cantons: o.cantons ?? [{ code: 'XX', named: true }], yes: o.yes ?? true, log: (l) => lines.push(l), fetch: p.fetch, retry: quick, root: ROOT, now: () => new Date(now) });
  return { dir, lines, run, entries: async () => (await readManifest(dir))!.entries };
}

test('download: one canton with its date, checksums and terms page; nothing again on the same day or while the file is the same', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES));
  const d = await downloader(t, p);
  assert.deepEqual(await d.run('2026-12-03T08:00:00Z', { yes: false }), []);
  assert.equal(p.gets.length, 0, 'a dry run downloads nothing');
  assert.equal(surveyEntries((await readManifest(d.dir))?.entries).length, 0);

  assert.deepEqual(await d.run('2026-12-03T08:00:00Z'), []);
  assert.deepEqual([...p.languages], ['de'], 'always the German file');
  const [entry] = surveyEntries((await readManifest(d.dir))?.entries);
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
  const now = surveyEntries((await readManifest(d.dir))?.entries);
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

test('download: a failure before any data came ends the day, tomorrow it may go on', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES));
  const good = p.fetch;
  let asked = 0;
  p.fetch = async (url, init) => (url === FILE_URL && ++asked === 1 ? new Response('busy', { status: 503 }) : good(url, init));
  const d = await downloader(t, p);
  assert.deepEqual(await d.run('2026-12-03T08:00:00Z'), ['XX']);
  assert.deepEqual(await d.run('2026-12-03T09:00:00Z'), ['XX']);
  assert.equal(asked, 1);
  assert.match(d.lines.join('\n'), /try again tomorrow/);
  assert.deepEqual(await d.run('2026-12-04T09:00:00Z'), []);
  assert.equal(asked, 2);
});

test('download: two runs at once ask for the file once, and the marker holds the day of the request, not of the start', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES));
  const d = await downloader(t, p);
  const both = await Promise.all([d.run('2026-12-03T08:00:00Z'), d.run('2026-12-03T08:00:00Z')]);
  assert.equal(p.gets.length, 1);
  assert.ok(both.some((f) => !f.length));

  // a batch that runs past midnight
  const q = platform(p.zip);
  const e = await downloader(t, q);
  const times = ['2026-12-03T22:59:00Z', '2026-12-03T23:01:00Z'];
  await downloadSurvey({ swisstopoDir: e.dir, cantons: ['XX', 'YY'].map((code) => ({ code, named: true })), yes: true, log: () => {}, fetch: q.fetch, retry: quick, root: ROOT, now: () => new Date(times.shift()!) });
  const dayOf = async (canton: string) => JSON.parse(await readFile(path.join(e.dir, 'ch.geodienste.av', canton, 'last-request.json'), 'utf8')).day;
  assert.deepEqual([await dayOf('XX'), await dayOf('YY')], ['2026-12-03', '2026-12-04']);
});

test('download: an older answer of the catalogue does not replace a newer extract', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES));
  const d = await downloader(t, p);
  await d.run('2026-12-03T08:00:00Z');
  const old = { zip: p.zip, updated: p.updated };
  Object.assign(p, { zip: await zipOf(await scratch(t), SHAPES.slice(1)), updated: '2026-12-04T21:00:00Z' });
  await d.run('2026-12-05T08:00:00Z');
  const now = await d.entries();
  Object.assign(p, old);
  assert.deepEqual(await d.run('2026-12-06T08:00:00Z'), []);
  assert.deepEqual(await d.entries(), now);
  assert.equal(p.gets.length, 2);
  assert.match(d.lines.at(-1)!, /on disk is newer/);
});

test('download: a file on disk without an entry is checked before it is recorded, not taken by its size', async (t) => {
  const p = platform(await zipOf(await scratch(t), SHAPES));
  const d = await downloader(t, p);
  await d.run('2026-12-03T08:00:00Z');
  const [entry] = surveyEntries(await d.entries());
  const others = async () => writeManifest(d.dir, { source: 's', updated: 'u', entries: [OTHER] });
  await others();
  assert.deepEqual(await d.run('2026-12-03T09:00:00Z'), []);
  assert.deepEqual(surveyEntries(await d.entries()), [entry], 'the same entry, with its SHA-256');
  await others();
  const bad = Buffer.from(p.zip);
  bad[50]! ^= 1;
  await writeFile(path.join(d.dir, entry!.path), bad);
  assert.deepEqual(await d.run('2026-12-03T10:00:00Z'), ['XX']);
  assert.match(d.lines.at(-1)!, /damaged/);
  assert.deepEqual(await d.entries(), [OTHER]);
  assert.equal(p.gets.length, 1);
});

test('the command takes a named canton without the canton outlines (swissBOUNDARIES3D)', async (t) => {
  const data = await scratch(t);
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => (urls.push(url), Response.json({ services: [{ canton: 'TI', publication_data: 'Freigabe erforderlich' }] }))) as unknown as typeof fetch;
  const lines: string[] = [];
  assert.equal(await run(['download', '--survey', '--canton', 'ti', '--data-dir', data], (l) => lines.push(l)), 1);
  assert.match(lines.join('\n'), /^TI: refused/);
  assert.equal(urls.length, 1);
  assert.equal(await run(['download', '--survey', '--data-dir', data], (l) => lines.push(l)), 2);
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
    await cutSurvey({ swisstopoDir: dir, blocks: [BLOCK], cantonsIn: () => cantons, log: (l) => lines.push(l) });
    const { entries } = (await readManifest(dir))!;
    const entry = surveyCutOf(entries, BLOCK.id)!;
    assert.deepEqual(replacedExtracts(entries, entry.cut!), []);
    const [first] = entry.cut!.cantons;
    assert.deepEqual(replacedExtracts(entries.map((e) => (e.survey?.canton === first!.canton ? { ...e, sha256: 'newer' } : e)), entry.cut!), [first!.canton], 'a newer file of the canton is on disk');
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
  assert.deepEqual(Object.keys(entry.cut!.tables).sort(), ['cover', 'coverage', 'road_width', 'wall_area', 'wall_line']);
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

test('cut: a wall whose box meets the cut but that runs around its corner is left out, and so is such an area', async (t) => {
  const around: XY[] = [[E - 200, N + 15000], [E - 200, N + 16200], [E + 500, N + 16200]];
  const ell: XY[] = [...around, [E + 500, N + 16210], [E - 210, N + 16210], [E - 210, N + 15000], [E - 200, N + 15000]];
  const { cut } = await withExtracts(t, { XX: [...SHAPES, { table: 'soli', art: 'Mauer', line: around }, { table: 'sosf', art: 'Mauer', rings: [ell] }, { table: 'lcsf', art: 'Trottoir', rings: [ell] }] });
  const plain = await withExtracts(t, { XX: SHAPES });
  assert.equal((await cut()).entry.sha256, (await plain.cut()).entry.sha256);
  const r = { minE: 0, minN: 0, maxE: 10, maxN: 10 };
  const line = (...p: XY[]) => p.flatMap(([x, y]) => [x, y, NaN]);
  assert.ok(lineMeetsRect(line([-5, 5], [15, 6]), r), 'through it, both ends outside');
  assert.ok(lineMeetsRect(line([-9, 20], [-5, 5], [0, 5]), r), 'touches the edge');
  assert.ok(!lineMeetsRect(line([-5, 8], [3, 16]), r), 'past the corner');
  assert.ok(!lineMeetsRect(line([11, -5], [11, 15]), r));
});

test('cut: a cut from older survey files does not replace one that another run made from newer files', async (t) => {
  const { dir, lines, cut } = await withExtracts(t, { XX: SHAPES });
  const first = await cut();
  const newer = { ...first.entry, asset: 'newer.gpkg', path: 'ch.geodienste.av.cut/newer.gpkg', sha256: 'newer' };
  /** Cuts, and meanwhile (at the first line of the log) another process changes the manifest. */
  const during = async (change: (entries: ManifestEntry[]) => ManifestEntry[]) => {
    const m = (await readManifest(dir))!;
    let done = false;
    return cutSurvey({
      swisstopoDir: dir,
      blocks: [BLOCK],
      cantonsIn: () => ['XX'],
      log: (l) => {
        lines.push(l);
        if (!done) writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...m, entries: change(m.entries) }));
        done = true;
      },
    });
  };
  const extract = (e: ManifestEntry) => (e.survey ? { ...e, sha256: 'new extract' } : e);
  assert.deepEqual(await during((es) => es.map((e) => (e.cut ? newer : extract(e)))), []);
  assert.equal(surveyCutOf((await readManifest(dir))!.entries, BLOCK.id)!.sha256, 'newer');
  assert.match(lines.at(-1)!, /not recorded/);
  // a new extract alone, without a cut of it: this cut is still the newest
  assert.equal((await during((es) => es.map((e) => (e.survey ? { ...e, sha256: 'yet another' } : e)))).length, 1);
});

test('cut: the widths of the roads that the block reads, with the canton that gave them, for one release of the roads', async (t) => {
  /** A road from the middle of the block to its east, beyond the edge of the cut; YY lies in the east. */
  const at = (e: number): [number, number, number] => [E + e, N + 5000, 400];
  const strip = (e0: number, e1: number, w: number): XY[] => [[E + e0, N + 5000 - w / 2], [E + e1, N + 5000 - w / 2], [E + e1, N + 5000 + w / 2], [E + e0, N + 5000 + w / 2], [E + e0, N + 5000 - w / 2]];
  const road = (w: number): Shape => ({ table: 'lcsf', art: 'Strasse_Weg', rings: [strip(8000, 16150, w)] });
  const east: Shape = { table: 'lcsf', art: 'Strasse_Weg', rings: [strip(16150, 17000, 8)] };
  const made = async (w: number, release = 'r1') => {
    const x = await withExtracts(t, { XX: [road(w)], YY: [east] });
    const gpkg = path.join(x.dir, 'roads.gpkg');
    writeRoadsGpkg(gpkg, [
      { uuid: 'west', objektart: '6m Strasse', points: [at(8000), at(9000)] },
      { uuid: 'edge', objektart: '6m Strasse', points: [at(9000), at(16160)] },
      { uuid: 'east', objektart: '6m Strasse', points: [at(16160), at(16900)] },
      { uuid: 'path', objektart: '2m Weg', points: [at(8000), at(8500)] },
      { uuid: 'far', objektart: '6m Strasse', points: [at(40000), at(41000)] },
    ]);
    const rel = 'ch.swisstopo.swisstlm3d/roads.gpkg.zip';
    await mkdir(path.dirname(path.join(x.dir, rel)), { recursive: true });
    await writeFile(path.join(x.dir, rel), zipSync({ 'roads.gpkg': new Uint8Array(await readFile(gpkg)) }));
    const m = (await readManifest(x.dir))!;
    await writeManifest(x.dir, { ...m, entries: [...m.entries.filter((e) => e !== OTHER && e.dataset !== 'roads'), { ...OTHER, asset: 'roads.gpkg.zip', path: rel, sha256: release }] });
    // the border lies 150 m east of the block
    const [entry] = await cutSurvey({ swisstopoDir: x.dir, blocks: [BLOCK], cantonsIn: (r) => ['XX', ...(r.maxE > E + 16150 ? ['YY'] : [])], log: () => {} });
    return { entry: entry!, widths: readRoadWidths(path.join(x.dir, entry!.path)) };
  };
  const a = await made(7.4);
  assert.deepEqual([...a.widths.values()].map((w) => `${w.uuid} ${w.width} ${w.source}`), ['east 8 measured', 'edge 7.4 measured', 'west 7.4 measured']);
  assert.deepEqual(a.entry.cut!.widths, { roads: 'r1', cantons: ['XX', 'YY'] });
  assert.deepEqual(a.entry.cut!.cantons.map((c) => c.canton), ['XX', 'YY'], 'also the canton that gave only a width');
  const [same, other, wider] = [await made(7.4), await made(7.4, 'r2'), await made(8)];
  assert.equal(same.entry.sha256, a.entry.sha256);
  assert.notEqual(other.entry.sha256, a.entry.sha256, 'the release is in the file');
  assert.equal(other.entry.cut!.tables.road_width, a.entry.cut!.tables.road_width);
  assert.notEqual(wider.entry.cut!.tables.road_width, a.entry.cut!.tables.road_width);
});

/** Puts a swissTLM3D release with these roads into the data folder, as the newest or an older one. */
async function addRoads(dir: string, lines: Parameters<typeof writeRoadsGpkg>[1], release: string, itemDate: string): Promise<ManifestEntry> {
  const gpkg = path.join(dir, `${release}.gpkg`);
  writeRoadsGpkg(gpkg, lines);
  const rel = `ch.swisstopo.swisstlm3d/${release}.gpkg.zip`;
  await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await writeFile(path.join(dir, rel), zipSync({ 'roads.gpkg': new Uint8Array(await readFile(gpkg)) }));
  const entry: ManifestEntry = { ...OTHER, asset: `${release}.gpkg.zip`, path: rel, sha256: release, itemDate };
  const m = (await readManifest(dir))!;
  await writeManifest(dir, { ...m, entries: [...m.entries.filter((e) => e !== OTHER && e.path !== OTHER.path), entry] });
  return entry;
}

test('cut: a line over the edge of two blocks has one width in both, however far from the edge a canton border lies', async (t) => {
  const east = parseBlockId(`${(E + 16000) / 1000}-${N / 1000}`);
  const strip = (e0: number, e1: number, w: number): XY[] => [[E + e0, N + 5000 - w / 2], [E + e1, N + 5000 - w / 2], [E + e1, N + 5000 + w / 2], [E + e0, N + 5000 + w / 2], [E + e0, N + 5000 - w / 2]];
  // one line from 100 m before the edge to 6.5 km behind it; the border is 3 km behind it
  const border = E + 19000;
  const x = await withExtracts(t, { XX: [{ table: 'lcsf', art: 'Strasse_Weg', rings: [strip(15900, 19000, 9)] }], YY: [{ table: 'lcsf', art: 'Strasse_Weg', rings: [strip(19000, 22500, 9)] }] });
  await addRoads(x.dir, [{ uuid: 'long', objektart: '6m Strasse', points: [[E + 15900, N + 5000, 400], [E + 22500, N + 5000, 400]] }], 'r1', '2026-01-01T00:00:00Z');
  const cuts = await cutSurvey({ swisstopoDir: x.dir, blocks: [BLOCK, east], cantonsIn: (r) => [...(r.minE < border ? ['XX'] : []), ...(r.maxE > border ? ['YY'] : [])], log: () => {} });
  assert.deepEqual(cuts.map((c) => [...readRoadWidths(path.join(x.dir, c.path)).values()].map((w) => `${w.width} ${w.share}`)), [['9 1'], ['9 1']]);
  assert.deepEqual(cuts.map((c) => c.cut!.widths!.cantons), [['XX', 'YY'], ['XX', 'YY']]);
});

test('cut: a slow run on an older release of the roads does not replace a cut for the current one', async (t) => {
  const { dir, lines } = await withExtracts(t, { XX: SHAPES });
  const roads = [{ uuid: 'a', objektart: '6m Strasse', points: [[E, N, 400], [E + 100, N, 400]] as [number, number, number][] }];
  await addRoads(dir, roads, 'r1', '2026-01-01T00:00:00Z');
  const run = (log: (l: string) => void) => cutSurvey({ swisstopoDir: dir, blocks: [BLOCK], cantonsIn: () => ['XX'], log });
  const [old] = await run(() => {});
  /** A run that starts on the roads of now, while `meanwhile` changes the entries. */
  const during = async (meanwhile: (entries: ManifestEntry[]) => ManifestEntry[]) => {
    let done = false;
    const m = (await readManifest(dir))!;
    return run((l) => {
      lines.push(l);
      if (!done) writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...m, entries: meanwhile(m.entries) }));
      done = true;
    });
  };
  const r2: ManifestEntry = { ...OTHER, asset: 'r2.gpkg.zip', path: 'ch.swisstopo.swisstlm3d/r2.gpkg.zip', sha256: 'r2', itemDate: '2026-02-01T00:00:00Z' };
  const forR2 = { ...old!, sha256: 'for r2', cut: { ...old!.cut!, widths: { roads: 'r2', cantons: [] } } };
  assert.deepEqual(await during((es) => [...es.filter((e) => !e.cut), r2, forR2]), []);
  assert.equal(surveyCutOf((await readManifest(dir))!.entries, BLOCK.id)!.sha256, 'for r2');
  assert.match(lines.at(-1)!, /not recorded/);
  // the other way round: another run left a cut for an older release than this one
  const m = (await readManifest(dir))!;
  await writeManifest(dir, { ...m, entries: m.entries.filter((e) => e.sha256 !== 'r2') });
  const forR0 = { ...old!, sha256: 'for r0', cut: { ...old!.cut!, widths: { roads: 'r0', cantons: [] } } };
  const [now] = await during((es) => es.map((e) => (e.cut ? forR0 : e.survey ? { ...e, sha256: 'another extract' } : e)));
  assert.equal(now?.cut!.widths!.roads, 'r1');
});

test('the command refuses a value after --survey: "off" would turn it on', async (t) => {
  const lines: string[] = [];
  assert.equal(await run(['build', '--blocks', BLOCK.id, '--survey', 'off', '--data-dir', await scratch(t)], (l) => lines.push(l)), 2);
  assert.match(lines.join('\n'), /unexpected "off".*without --survey/);
});

test('a canton file with French names gives the same shapes', async (t) => {
  const dir = await scratch(t);
  const [de, fr, other] = ['de', 'fr', 'other'].map((n) => path.join(dir, `${n}.gpkg`)) as [string, string, string];
  writeExtract(de, SHAPES);
  writeExtract(fr, SHAPES);
  toFrench(fr);
  assert.doesNotThrow(() => checkExtract(fr));
  const rect = { minE: E, minN: N, maxE: E + 3000, maxN: N + 3000 };
  const cut = readCut(rect, [{ canton: 'XX', gpkg: de }]);
  assert.ok(Object.values(cut.features).every((rows) => rows.length), 'roads and walls');
  assert.deepEqual(readCut(rect, [{ canton: 'XX', gpkg: fr }]), cut);
  const ids = surveyRows(fr, 'lcsf', rect).map((r) => r.rowid);
  assert.equal(new Set(ids).size, ids.length, 'each area has its own number');
  assert.equal(ids.length, surveyRows(de, 'lcsf', rect).length);

  writeExtract(other, SHAPES.map((s) => ({ ...s, art: 'Neue_Klasse' })));
  toFrench(other);
  assert.throws(() => checkExtract(other), /no roads/);
});
