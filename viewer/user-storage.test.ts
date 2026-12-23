import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { newRace } from './src/race-model.ts';
import { emptyDoc, newRemoval, restoreRemoval, type RemovalsDoc } from './src/removals.ts';
import { MemoryUserStore } from './src/user-store.ts';
import { FileStore, parseApiPath, userDir, userStorage } from './user-storage.ts';

const STAMP = { format: 'yourmap-world', version: 2, data: 'invented' };
const race = (name = 'Invented loop') => newRace(name, STAMP, new Date('2026-01-01T00:00:00Z'), () => 0.25);

describe('user storage', () => {
  // a temporary folder of the test's own, removed afterwards (never anything under data/)
  const dir = mkdtempSync(path.join(tmpdir(), 'vt-user-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it('takes the folder from USER_DIR, default data/user', () => {
    assert.equal(userDir('/repo', {}), '/repo/data/user');
    assert.equal(userDir('/repo', { USER_DIR: 'data/user-test' }), '/repo/data/user-test');
    assert.equal(userDir('/repo', { USER_DIR: '/abs/x' }), '/abs/x');
  });

  it('accepts only known collections and slug ids', () => {
    assert.deepEqual(parseApiPath('races'), { collection: 'races' });
    assert.deepEqual(parseApiPath('races/my-race-1'), { collection: 'races', id: 'my-race-1' });
    for (const bad of ['../races', 'races/../x', 'races/..', 'races/a/b', 'races/A', 'races/a.json', 'other/x', '%2e%2e/x', 'races/a%2Fb', 'trash/x', '']) assert.throws(() => parseApiPath(bad), /no such/, bad);
  });

  it('validates, writes atomically and keeps the previous version', () => {
    const s = new FileStore(dir);
    const r = race();
    s.write('races', r.id, r);
    assert.deepEqual(JSON.parse(s.read('races', r.id)!), r);
    assert.ok(!existsSync(path.join(dir, 'races', `${r.id}.json.bak`)), 'nothing to keep the first time');
    s.write('races', r.id, { ...r, name: 'Renamed' });
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'races', `${r.id}.json.bak`), 'utf8')).name, 'Invented loop');
    assert.equal(JSON.parse(s.read('races', r.id)!).name, 'Renamed');
    assert.deepEqual(
      s.list('races').map((e) => e.id),
      [r.id],
    );
    assert.ok(!readdirSync(path.join(dir, 'races')).some((f) => f.includes('.tmp-')), 'no temporary files left');
    assert.throws(() => s.write('races', r.id, { ...r, gateWidth: -1 }), /gateWidth/);
    assert.throws(() => s.write('races', 'other-id', r), /id/);
    assert.throws(() => s.write('races', r.id, { ...r, checkpoints: Array.from({ length: 300 }, () => ({ x: 0, z: 0, yaw: 0 })) }), /checkpoints/);
  });

  it('refuses placed objects that were made from another revision than the stored one', () => {
    const s = new FileStore(dir);
    const objects = (revision: string, replaces?: string) => ({ format: 'yourmap-objects', version: 1, id: 'lv95', revision, ...(replaces ? { replaces } : {}), items: [] });
    s.write('objects', 'lv95', objects('r-1'));
    s.write('objects', 'lv95', objects('r-2', 'r-1'));
    for (const late of [objects('r-3', 'r-1'), objects('r-3')]) assert.throws(() => s.write('objects', 'lv95', late), (e: Error & { status?: number }) => e.status === 409 && /changed meanwhile/.test(e.message));
    assert.equal(JSON.parse(s.read('objects', 'lv95')!).revision, 'r-2');
  });

  it('moves deleted documents into the trash instead of deleting them', () => {
    const s = new FileStore(dir, () => new Date('2026-02-03T04:05:06Z'));
    const r = race('To delete');
    s.write('races', r.id, r);
    s.write('races', r.id, r);
    assert.ok(s.remove('races', r.id));
    assert.equal(s.read('races', r.id), undefined);
    const trash = readdirSync(path.join(dir, 'trash', 'races'));
    assert.ok(trash.includes(`${r.id}.2026-02-03T04-05-06-000Z.json`));
    assert.ok(trash.includes(`${r.id}.2026-02-03T04-05-06-000Z.json.bak`));
    assert.ok(!s.remove('races', r.id), 'gone');
  });

  describe('over HTTP', () => {
    let server: Server;
    let base = '';
    before(async () => {
      const mw = userStorage(new FileStore(path.join(dir, 'http')));
      server = createServer((req, res) => mw(req as never, res as never, () => ((res.statusCode = 404), res.end('next'))));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const a = server.address();
      base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/api/user/`;
    });
    after(() => server.close());

    it('lists, writes, reads and deletes', async () => {
      const r = race('Over http');
      assert.deepEqual(await (await fetch(`${base}races`)).json(), { entries: [] });
      const put = await fetch(`${base}races/${r.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) });
      assert.equal(put.status, 200);
      assert.equal(((await (await fetch(`${base}races/${r.id}`)).json()) as { name: string }).name, 'Over http');
      assert.equal((await fetch(`${base}races/${r.id}`, { method: 'DELETE' })).status, 200);
      assert.equal((await fetch(`${base}races/${r.id}`)).status, 404);
    });

    it('refuses bad requests', async () => {
      const r = race('Bad');
      const put = (body: string, type = 'application/json', id = r.id, headers: Record<string, string> = {}) => fetch(`${base}races/${id}`, { method: 'PUT', headers: { 'Content-Type': type, ...headers }, body });
      assert.equal((await put(JSON.stringify(r), 'text/plain')).status, 415);
      assert.equal((await put('{not json')).status, 400);
      assert.equal((await put(JSON.stringify({ ...r, kind: 'drag' }))).status, 422);
      assert.equal((await put('x'.repeat(600 * 1024))).status, 413);
      assert.equal((await put(JSON.stringify(r), 'application/json', r.id, { Origin: 'https://evil.example' })).status, 403);
      assert.equal((await put(JSON.stringify(r), 'application/json', r.id, { Origin: new URL(base).origin })).status, 200);
      assert.equal((await fetch(`${base}races/..%2F..%2Fpackage`)).status, 404);
      assert.equal((await fetch(`${base}races`, { method: 'POST' })).status, 405);
    });

    it('refuses road styles made from another revision than the stored one', async () => {
      const doc = (revision: string, replaces?: string) => ({ format: 'yourmap-roads', version: 2, id: 'lv95', revision, ...(replaces ? { replaces } : {}), copied: [], changes: [] });
      const put = async (body: unknown) => (await fetch(`${base}roads/lv95`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
      assert.equal(await put(doc('r-1')), 200);
      assert.equal(await put(doc('r-2', 'r-1')), 200);
      assert.equal(await put(doc('r-3', 'r-1')), 409, 'a second tab');
      assert.equal(await put(doc('r-3')), 409, 'a tab that saw no file');
      assert.equal(((await (await fetch(`${base}roads/lv95`)).json()) as { revision: string }).revision, 'r-2');
      // a file that cannot be read stays as it is
      writeFileSync(path.join(dir, 'http', 'roads', 'lv95.json'), '{');
      assert.equal(await put(doc('r-4', 'r-2')), 409);
      assert.equal(readFileSync(path.join(dir, 'http', 'roads', 'lv95.json'), 'utf8'), '{');
    });

    it('keeps removed objects, one document per kind, with the first deletion date', async () => {
      // invented coordinates
      const r = newRemoval({ kind: 'building', scope: 'map', e: 2_100_000, n: 1_100_000, label: 'Invented building' }, new Date('2026-03-01T10:00:00Z'));
      const doc: RemovalsDoc = { ...emptyDoc('building'), records: [restoreRemoval(r, new Date('2026-03-02T10:00:00Z'))] };
      const put = (id: string, body: unknown) => fetch(`${base}removals/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal((await put('buildings', doc)).status, 200);
      const back = (await (await fetch(`${base}removals/buildings`)).json()) as RemovalsDoc;
      assert.equal(back.records[0]!.deletedAt, '2026-03-01T10:00:00.000Z');
      assert.equal(back.records[0]!.restoredAt, '2026-03-02T10:00:00.000Z');
      assert.equal((await put('trees', doc)).status, 422, 'the buildings document under the trees id');
      assert.equal((await put('buildings', { ...doc, records: [{ ...r, history: [] }] })).status, 422);
      assert.deepEqual(((await (await fetch(`${base}removals`)).json()) as { entries: { id: string }[] }).entries.map((e) => e.id), ['buildings']);
    });
  });

  it('has an in-memory store with the same validation', async () => {
    const m = new MemoryUserStore();
    const r = race('In memory');
    await m.put('races', r.id, r);
    assert.equal((await m.get<typeof r>('races', r.id))!.name, 'In memory');
    assert.deepEqual(
      (await m.list('races')).map((e) => e.id),
      [r.id],
    );
    await assert.rejects(m.put('races', 'bad id', r), /id/);
    await m.remove('races', r.id);
    assert.equal(await m.get('races', r.id), undefined);
  });
});
