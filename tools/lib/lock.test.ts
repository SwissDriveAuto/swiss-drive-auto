import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { BACKUP_NAME, changeManifest, readManifest, replaceEntries, updateEntries, writeManifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { withLock } from './lock.ts';

async function scratch(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'lock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const entry = (name: string): ManifestEntry => ({ dataset: 'd', collection: 'c', item: name, itemDate: '', asset: name, size: 1, path: `c/${name}`, href: '' });
/** The id of a process that has ended. */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;
const owner = (pid: number, host = hostname()) => JSON.stringify({ pid, host, since: '2026-01-01', id: 'x' });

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
  const file = path.join(await scratch(t), 'x.lock');
  await writeFile(file, owner(deadPid()));
  let inside = 0;
  let most = 0;
  const job = async () => {
    most = Math.max(most, ++inside);
    await new Promise((r) => setTimeout(r, 5));
    inside--;
  };
  await Promise.all([1, 2, 3, 4].map(() => withLock(file, 'it', job, { pollMs: 1 })));
  assert.equal(most, 1);
  for (const content of [owner(process.pid), owner(deadPid(), 'another-computer'), '']) {
    await writeFile(file, content);
    await assert.rejects(withLock(file, 'the thing', job, { waitMs: 20, pollMs: 5 }), (err: Error) => /the thing is in use by/.test(err.message) && err.message.includes(`delete ${file}`));
    assert.equal(await readFile(file, 'utf8'), content, 'the lock stays');
  }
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
