import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { BACKUP_NAME, changeManifest, readManifest, readOrSetAside, replaceEntries, updateEntries, writeManifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { withLock } from './lock.ts';

async function scratch(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'lock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const entry = (name: string): ManifestEntry => ({ dataset: 'd', collection: 'c', item: name, itemDate: '', asset: name, size: 1, path: `c/${name}`, href: '' });
/** The id of a process that has ended. */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;
/** The record that a lock of this process holds. */
async function record(dir: string): Promise<Record<string, unknown>> {
  const file = path.join(dir, 'record.lock');
  return withLock(file, 'it', async () => JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>);
}

test('processes and callers that write the manifest at once keep the entries of each other', async (t) => {
  const dir = await scratch(t);
  await writeManifest(dir, { source: 's', updated: '', entries: [entry('first')] });
  const module = new URL('../swisstopo-download/manifest.ts', import.meta.url).href;
  const script = `const { replaceEntries } = await import(${JSON.stringify(module)}); const [dir, who] = process.argv.slice(1);
    for (let i = 0; i < 8; i++) await replaceEntries(dir, [{ collection: 'c', item: who + i, path: 'c/' + who + i }], 's');`;
  const children = ['a', 'b', 'c'].map((who) => spawn(process.execPath, ['--input-type=module', '-e', script, dir, who], { stdio: ['ignore', 'ignore', 'inherit'] }));
  const own = [0, 1, 2, 3].map((i) => (i % 2 ? updateEntries(dir, [entry(`own${i}`)], 's') : replaceEntries(dir, [entry(`own${i}`)], 's')));
  assert.deepEqual((await Promise.all(children.map((c) => once(c, 'exit')))).map(([code]) => code), [0, 0, 0]);
  await Promise.all(own);
  assert.equal((await readManifest(dir))!.entries.length, 1 + 3 * 8 + 4);
  assert.deepEqual((await readdir(dir)).sort(), ['manifest.json', BACKUP_NAME], 'no lock and no temporary file stays');
});

test('the lock of a process that ended is taken over, also by several at once; one of a running process or another computer is not', async (t) => {
  const dir = await scratch(t);
  const file = path.join(dir, 'x.lock');
  const mine = await record(dir);
  const owner = (change: object) => JSON.stringify({ ...mine, id: 'x', ...change });
  await writeFile(file, owner({ pid: deadPid() }));
  let inside = 0;
  let most = 0;
  const job = async () => {
    most = Math.max(most, ++inside);
    await new Promise((r) => setTimeout(r, 5));
    inside--;
  };
  await Promise.all([1, 2, 3, 4].map(() => withLock(file, 'it', job, { pollMs: 1 })));
  assert.equal(most, 1);
  assert.deepEqual(await readdir(dir), []);
  // the process id is in use again, by another process
  if (process.platform === 'linux') {
    await writeFile(file, owner({ start: '1' }));
    await withLock(file, 'it', job, { waitMs: 0 });
  }
  const dead = deadPid();
  for (const content of [owner({}), owner({ pid: dead, host: 'another-computer' }), owner({ pid: dead, place: 'another boot or container' }), owner({ pid: dead, place: undefined }), '']) {
    await writeFile(file, content);
    await assert.rejects(withLock(file, 'the thing', job, { waitMs: 20, pollMs: 5 }), (err: Error) => /the thing is in use by/.test(err.message) && err.message.includes(`delete ${file}`));
    assert.equal(await readFile(file, 'utf8'), content, 'the lock stays');
  }
  // a process that ended while it took over a lock
  await writeFile(file, owner({ pid: dead }));
  await writeFile(`${file}.stale`, owner({ pid: dead }));
  await assert.rejects(withLock(file, 'it', job, { waitMs: 20, pollMs: 5 }), (err: Error) => err.message.endsWith(`delete ${file} and ${file}.stale`));
});

test('a lock that cannot be read at the end is reported with the file to delete; the work counts', async (t) => {
  const file = path.join(await scratch(t), 'x.lock');
  const warn = t.mock.method(console, 'warn', () => {});
  assert.equal(await withLock(file, 'it', async () => (await writeFile(file, '{'), 7), { pollMs: 1 }), 7);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0]!.arguments[0]), new RegExp(`Delete ${file}`));
  // one that is another process's by now, or gone, is left alone
  await rm(file);
  await withLock(file, 'it', () => writeFile(file, '{"id":"other"}'));
  assert.equal(await readFile(file, 'utf8'), '{"id":"other"}');
  assert.equal(warn.mock.callCount(), 1);
});

test('an unreadable manifest is set aside, one that was repaired meanwhile is not', async (t) => {
  const dir = await scratch(t);
  const file = path.join(dir, 'manifest.json');
  const lines: string[] = [];
  await writeFile(file, '{');
  const both = [1, 2].map(async () => {
    const m = await readOrSetAside(dir, (l) => lines.push(l), 0);
    if (!m) await replaceEntries(dir, [entry('survey')], 's');
    return m;
  });
  await Promise.all(both);
  assert.ok((await readManifest(dir))!.entries.some((e) => e.item === 'survey'));
  await readOrSetAside(dir, (l) => lines.push(l), 0);
  assert.equal(lines.length, 1);
  assert.equal((await readdir(dir)).filter((f) => f.includes('unreadable')).length, 1);
});

test('a failed change leaves the manifest, the backup and no lock', async (t) => {
  const dir = await scratch(t);
  await writeManifest(dir, { source: 's', updated: '', entries: [entry('a')] });
  await assert.rejects(changeManifest(dir, () => Promise.reject(new Error('no'))), /no/);
  assert.deepEqual(await readdir(dir), ['manifest.json']);
});

test('with only the backup left it is the base and is not written again', async (t) => {
  const dir = await scratch(t);
  // written in a way that no tool writes it: any rewrite would show
  const text = JSON.stringify({ source: 's', updated: '', entries: [entry('a')] });
  await writeFile(path.join(dir, BACKUP_NAME), text);
  await replaceEntries(dir, [entry('b')], 's');
  assert.equal(await readFile(path.join(dir, BACKUP_NAME), 'utf8'), text);
  assert.deepEqual((await readManifest(dir))!.entries.map((e) => e.item), ['a', 'b']);
});
