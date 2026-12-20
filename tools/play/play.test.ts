import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { builtMaps, matching, run } from './main.ts';

async function data(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'play-'));
  const put = async (folder: string, text: string): Promise<void> => {
    await mkdir(path.join(dir, folder), { recursive: true });
    await writeFile(path.join(dir, folder, 'manifest.json'), text);
  };
  const world = JSON.stringify({ format: 'yourmap-world', version: 2 });
  await put('world-xx', world);
  await put('osm-sample/world', world);
  await put('osm-half/world', '{"format":');
  await put('house', JSON.stringify({ format: 'yourmap-house' }));
  return dir;
}

test('the built maps are found, other packages and half written ones are not', async () => {
  const dir = await data();
  const maps = await builtMaps(dir);
  assert.deepEqual(maps, [
    { name: 'osm-sample', dir: path.join(dir, 'osm-sample', 'world') },
    { name: 'world-xx', dir: path.join(dir, 'world-xx') },
  ]);
  assert.deepEqual(matching(maps, 'SAMPLE').map((m) => m.name), ['osm-sample']);
  assert.deepEqual(await builtMaps(path.join(dir, 'none')), []);
});

test('a map is started by a part of its name, or chosen from the list', async () => {
  const dir = await data();
  const started: { map: string; args: string[] }[] = [];
  const lines: string[] = [];
  const play = (argv: string[], answer?: string) =>
    run({ argv: [...argv, '--data-dir', dir], log: (l) => void lines.push(l), ask: answer === undefined ? undefined : async () => answer, serve: async (m, args) => (started.push({ map: path.relative(dir, m), args }), 0) });
  assert.equal(await play(['sample', '--at', '10,20.5']), 0);
  assert.deepEqual(started.pop(), { map: path.join('osm-sample', 'world'), args: ['--host', '127.0.0.1', '--open', '/?at=10,20.5'] });
  assert.equal(await play(['--lan', '--no-open'], '2'), 0);
  assert.deepEqual(started.pop(), { map: 'world-xx', args: [] });
  // several maps and nobody to ask, a wrong answer, an unknown name
  assert.equal(await play([]), 1);
  assert.equal(await play([], '7'), 1);
  assert.equal(await play(['nowhere']), 1);
  assert.equal(started.length, 0);
  assert.match(lines.join('\n'), /osm-sample/);
  await assert.rejects(play(['sample', '--at', 'here']), /E,N/);
});
