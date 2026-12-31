/** The local server of the workshop objects, with a small release on this computer (tools/workshop/test-release.ts). All objects are invented. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';
import { testFolder } from '../tools/lib/test-folder.ts';
import { sha256, webSource } from '../tools/workshop/source.ts';
import { LICENCE, model, modelKey, PLACE, Site, type Made } from '../tools/workshop/test-release.ts';
import type { ExtraObject } from './src/extra-objects.ts';
import { checkExtraObject } from './src/extra-object-file.ts';
import { WorkshopObjects, WorkshopRefused, type WorkshopState } from './src/workshop-objects.ts';
import { workshopAddress, WorkshopServer } from './workshop-server.ts';

const standing = (more: object = {}): Made => ({ fields: { real: true }, place: { ...PLACE, ...more } });
const OBJECTS: Record<string, Made> = {
  'a-fountain': standing(),
  'b-bench': { ...standing({ at: [2603999, 1200000] }), licence: LICENCE },
  'c-far': standing({ at: [2604000, 1200000] }),
  'd-nowhere': {},
};
const ALL = { format: 'ymyr-object-list', version: 1, objects: 'all' };
const SQUARE = { minE: 2600000, minN: 1200000, maxE: 2604000, maxN: 1204000 };
const never = new AbortController().signal;

const closing: (() => void)[] = [];
after(() => closing.forEach((close) => close()));

/** A local server with this user folder. */
async function start(address: string, userDir: string, landmarks?: ReadonlySet<string>) {
  const logged: string[] = [];
  const workshop = new WorkshopServer({ userDir, source: webSource(address, { retry: { retries: 0 }, idleMs: 2000 }), ...(landmarks ? { landmarks } : {}), log: (m) => logged.push(m) });
  const server: Server = createServer((req, res) => workshop.middleware(req as never, res, () => res.writeHead(418).end()));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  closing.push(() => (server.closeAllConnections(), server.close()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const page = new WorkshopObjects(base);
  const done = async (): Promise<WorkshopState> => {
    for (;;) {
      const s = await page.state();
      if (!s.running) return s;
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  return { base, page, done, logged, ask: (path: string, init?: RequestInit) => fetch(`${base}api/workshop/${path}`, init) };
}
async function setup(objects = OBJECTS, landmarks?: ReadonlySet<string>) {
  const site = new Site();
  site.release(objects);
  closing.push(() => site.close());
  const address = await site.serve();
  const userDir = path.join(testFolder('ymyr-user-'), 'user');
  return { site, address, userDir, ...(await start(address, userDir, landmarks)) };
}
const ids = (list: readonly ExtraObject[]): string[] => list.map((o) => o.id);
const list = (value: unknown): string => JSON.stringify(value);
const refused = (problem: string) => (err: unknown) => err instanceof WorkshopRefused && err.problem === problem;

test('a list is downloaded, and its objects are given square by square, as the engine wants them', async () => {
  const { page, done, address, base, ask } = await setup();
  assert.deepEqual({ ...(await page.state()), version: '' }, { objects: 0, hidden: {}, notes: [], version: '' });
  assert.ok((await page.choose(list(ALL))).running);
  const state = await done();
  assert.deepEqual([state.choice, state.objects, state.hidden, state.notes, state.problem], ['all', 4, { noPlace: 1 }, [], undefined]);
  const here = await page.inArea(SQUARE, never);
  assert.deepEqual(ids(here), ['a-fountain', 'b-bench']);
  assert.deepEqual(ids(await page.inArea({ ...SQUARE, minE: 2604000, maxE: 2608000 }, never)), ['c-far']);
  assert.deepEqual(await page.inArea({ ...SQUARE, minN: 1204000, maxN: 1208000 }, never), []);
  for (const entry of here) assert.equal(typeof checkExtraObject(entry), 'object');
  assert.deepEqual(new Uint8Array(await (await fetch(new URL(here[0]!.model, base))).arrayBuffer()), model('a-fountain'));
  const credits = await page.credits();
  assert.deepEqual([credits.length, credits.filter((c) => c.text).length], [4, 1]);
  assert.equal(await page.licenceText(credits[1]!.text!), new TextDecoder().decode(LICENCE));
  // nothing that the page is told has the address of the workshop
  for (const p of ['state', 'credits', `objects?minE=${SQUARE.minE}&minN=${SQUARE.minN}`]) assert.ok(!(await (await ask(p)).text()).includes(new URL(address).host));
});

test('after a restart the objects are there without a connection, and an update needs no new list', async () => {
  const first = await setup();
  await first.page.choose(list({ ...ALL, objects: ['a-fountain', 'gone'] }));
  const before = await first.done();
  assert.deepEqual([before.choice, before.notes], ['list', [{ kind: 'unknown', count: 1, ids: ['gone'] }]]);
  first.site.asked.length = 0;
  const second = await start(first.address, first.userDir);
  assert.deepEqual(await second.page.state(), before);
  assert.deepEqual(ids(await second.page.inArea(SQUARE, never)), ['a-fountain']);
  assert.equal(first.site.asked.length, 0);
  await second.page.update();
  assert.deepEqual([await second.done(), first.site.models], [before, 0]);

  // without a connection: said, and nothing is lost
  first.site.close();
  await second.page.update();
  const alone = await second.done();
  assert.deepEqual([alone.problem, alone.objects], ['connection', 1]);
  assert.match(second.logged.join(), /did not come/);
  assert.deepEqual(ids(await second.page.inArea(SQUARE, never)), ['a-fountain']);
});

test('the page learns that it shows other objects than those that are there now', async () => {
  const { page, done, site, userDir, address } = await setup();
  await page.choose(list(ALL));
  assert.equal(page.isOld(await done()), false, 'the game has asked for nothing yet');
  await page.inArea(SQUARE, never);
  await page.update();
  assert.equal(page.isOld(await done()), false);
  site.release({ ...OBJECTS, 'a-new': standing() });
  await page.update();
  assert.equal(page.isOld(await done()), true);
  assert.deepEqual(ids(await page.inArea(SQUARE, never)).sort(), ['a-fountain', 'a-new', 'b-bench']);
  assert.equal(page.isOld(await page.state()), true, 'it still shows the first ones elsewhere');
  const again = await start(address, userDir);
  await again.page.inArea(SQUARE, never);
  assert.equal(again.page.isOld(await again.page.state()), false);
});

test('a withdrawn object is gone and said, also when the rest of the update fails', async () => {
  const { page, done, site, ask, userDir, address } = await setup();
  await page.choose(list(ALL));
  await done();
  await page.inArea(SQUARE, never);
  const hash = sha256(model('a-fountain'));
  const releases = site.files.get('releases.json')!;
  site.withdraw(hash);
  site.files.set('releases.json', (_req, res) => res.writeHead(403).end());
  await page.update();
  const failed = await done();
  const notes = [{ kind: 'withdrawn', count: 1, ids: ['a-fountain'] }];
  assert.deepEqual([failed.problem, failed.objects, failed.notes, page.isOld(failed)], ['release', 3, notes, true]);
  assert.deepEqual([ids(await page.inArea(SQUARE, never)), (await ask(`models/${hash}`)).status], [['b-bench'], 404]);
  site.files.set('releases.json', releases);
  await page.update();
  assert.deepEqual(((s) => [s.problem, s.objects, s.notes])(await done()), [undefined, 3, notes]);

  // a list that cannot be read: said, and nothing new comes
  site.release({ ...OBJECTS, 'a-new': standing() });
  site.files.set('withdrawn.json', (_req, res) => res.writeHead(403).end());
  await page.update();
  assert.deepEqual(((s) => [s.problem, s.objects])(await done()), ['release', 3]);
  site.close();
  assert.deepEqual(ids(await (await start(address, userDir)).page.inArea(SQUARE, never)), ['b-bench']);
});

test('objects that the game cannot show are counted with the reason', async () => {
  const landmark = { fields: { kind: 'landmark', real: true, collision: 'none' } };
  const { page, done } = await setup(
    {
      castle: { ...landmark, place: PLACE },
      stadium: { ...landmark, place: { ...PLACE, clears: { pitches: [{ at: PLACE.at, size: [10, 10] }] } } },
      elsewhere: { fields: { real: true }, place: { ...PLACE, map: 'wgs84', at: [7.3586, 48.0779] } },
      nowhere: {},
      ...Object.fromEntries(Array.from({ length: 502 }, (_, i) => [`x-${i}`, { ...standing(), glb: model('x') }])),
    },
    new Set(['castle']),
  );
  await page.choose(list(ALL));
  assert.deepEqual((await done()).hidden, { noPlace: 1, clears: 1, otherMap: 1, landmark: 1, crowded: 2 });
  assert.equal((await page.inArea(SQUARE, never)).length, 500);
});

test('a made-up building keeps its mark on the way to the engine and to the credits', async () => {
  const place = { ...PLACE, replaces: [{ id: 'B1', at: PLACE.at, size: [12, 8] }] };
  const reality = { outside: 'made-up', inside: 'made-up' };
  const sources = [{ use: 'measure', title: 'Outlines of the map', licence: 'LicenseRef-swisstopo' }];
  const { page, done } = await setup({ 'a-fountain': standing(), tower: { fields: { kind: 'landmark', real: false, collision: 'replaced', sources, reality }, place } });
  await page.choose(list(ALL));
  await done();
  const [fountain, tower] = await page.inArea(SQUARE, never);
  assert.deepEqual([fountain!.reality, 'reality' in fountain!, tower!.reality], [undefined, false, reality]);
  const checked = checkExtraObject(tower);
  assert.ok(typeof checked === 'object', String(checked));
  assert.deepEqual(checked.entry.reality, reality);
  assert.deepEqual((await page.credits()).map((c) => c.reality), [undefined, reality]);
});

test('a list that is broken, too large or has an address is refused, and the old one stays', async () => {
  const { page, done, ask, userDir } = await setup();
  await page.choose(list({ ...ALL, objects: ['a-fountain'] }));
  const before = await done();
  const kept = readFileSync(path.join(userDir, 'workshop', 'list.json'), 'utf8');
  for (const bad of ['{', list({ ...ALL, from: 'https://example.test/' }), list({ ...ALL, objects: ['../x'] }), ' '.repeat(1024 * 1024 + 1)]) await assert.rejects(page.choose(bad), refused('list'));
  assert.equal((await ask('list', { method: 'PUT', body: list(ALL), headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.deepEqual([await done(), readFileSync(path.join(userDir, 'workshop', 'list.json'), 'utf8')], [before, kept]);
});

test('requests from another site are refused', async () => {
  const { base, ask, page } = await setup();
  const json = { 'Content-Type': 'application/json' };
  for (const headers of [{ Origin: 'https://example.test' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }] as Record<string, string>[]) {
    assert.equal((await ask('state', { headers })).status, 403);
    assert.equal((await ask('list', { method: 'PUT', body: list(ALL), headers: { ...json, ...headers } })).status, 403);
    assert.equal((await ask('list', { method: 'DELETE', headers })).status, 403);
  }
  assert.equal((await page.state()).choice, undefined);
  assert.equal((await ask('list', { method: 'PUT', body: list(ALL), headers: { ...json, Origin: new URL(base).origin } })).status, 200);
});

test('a model is served only by a hash that the objects name', async () => {
  const { page, done, ask, userDir, base } = await setup();
  const mine = path.join(userDir, 'workshop', `${'b'.repeat(64)}.glb`);
  mkdirSync(path.dirname(mine), { recursive: true });
  writeFileSync(mine, 'mine');
  await page.choose(list(ALL));
  await done();
  const [{ sha256 }] = (await page.inArea(SQUARE, never)) as [ExtraObject];
  assert.equal((await ask(`models/${sha256}`)).status, 200);
  const text = (await page.credits())[1]!.text!;
  for (const name of ['b'.repeat(64), sha256.toUpperCase(), sha256.slice(1), `${sha256}.glb`, `${sha256}/x`, text, 'objects.json', '..%2Fobjects.json', '..%2f..%2f..%2fetc%2fpasswd', '%00', '']) assert.equal((await ask(`models/${name}`)).status, 404, name);
  assert.equal((await ask(`texts/${sha256}`)).status, 404);
  for (const p of ['', 'list', 'x', 'state/x', 'list.json']) assert.equal((await ask(p)).status, 404, p);
  for (const q of ['', '?minE=1&minN=0', '?minE=2600000', '?minE=x&minN=1200000']) assert.equal((await ask(`objects${q}`)).status, 400, q);
  assert.equal((await fetch(base)).status, 418, 'the rest is not for this server');
});

test('one update at a time, it can be stopped, and removing leaves the files of others', async () => {
  const { site, page, done, userDir } = await setup();
  site.files.set(modelKey('b-bench'), (_req, res) => void res.writeHead(200).write('glTF'));
  await page.choose(list(ALL));
  for (const second of [() => page.update(), () => page.choose(list(ALL)), () => page.remove()]) await assert.rejects(second(), refused('busy'));
  while (!((await page.state()).running?.progress?.bytes ?? 0)) await new Promise((r) => setTimeout(r, 5));
  await page.stop();
  assert.deepEqual(((s) => [s.problem, s.objects, s.choice])(await done()), ['stopped', 0, 'all']);
  site.files.set(modelKey('b-bench'), model('b-bench'));
  await page.update();
  assert.deepEqual(((s) => [s.problem, s.objects])(await done()), [undefined, 4]);

  const mine = path.join(userDir, 'workshop', 'mine.txt');
  writeFileSync(mine, 'mine');
  const { choice, objects } = await page.remove();
  assert.deepEqual([choice, objects, await page.inArea(SQUARE, never)], [undefined, 0, []]);
  assert.ok(existsSync(mine) && !existsSync(path.join(userDir, 'workshop', 'list.json')));
  await page.update();
  assert.equal((await done()).problem, 'list', 'there is no list any more');
});

test('a folder with an objects.json of something else is said, not overwritten', async () => {
  const { page, done, userDir } = await setup();
  mkdirSync(path.join(userDir, 'workshop'), { recursive: true });
  writeFileSync(path.join(userDir, 'workshop', 'objects.json'), 'mine');
  assert.equal((await page.state()).problem, 'folder');
  await page.choose(list(ALL));
  assert.equal((await done()).problem, 'folder');
  assert.equal(readFileSync(path.join(userDir, 'workshop', 'objects.json'), 'utf8'), 'mine');
});

test('the address comes from the environment, else from the .env of the repository, and nothing else of it is used', () => {
  const repo = testFolder('ymyr-repo-');
  assert.equal(workshopAddress(repo, {}), '');
  writeFileSync(path.join(repo, '.env'), 'WORKSHOP_URL=https://example.test/a\nUSER_DIR=elsewhere\n');
  const env = {};
  assert.equal(workshopAddress(repo, env), 'https://example.test/a');
  assert.deepEqual(env, {});
  assert.equal(workshopAddress(repo, { WORKSHOP_URL: 'https://example.test/b' }), 'https://example.test/b');
  assert.equal(workshopAddress(repo, { WORKSHOP_URL: '' }), '', 'switched off');
});
