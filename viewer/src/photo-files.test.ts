import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { loadedOnce, photoFile } from './photo-files.ts';

/** A network whose answers are given one after another: a status, or no connection. */
function network(t: TestContext, ...answers: (number | 'offline')[]) {
  const asked: string[] = [];
  t.mock.method(console, 'info', () => undefined);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(url);
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (answer === 'offline') throw new TypeError('fetch failed');
    return new Response('picture', { status: answer });
  });
  const g = globalThis as { createImageBitmap?: unknown };
  const had = g.createImageBitmap;
  g.createImageBitmap = async (file: Blob) => file.text();
  t.after(() => (g.createImageBitmap = had));
  return asked;
}

test('a picture that came is kept', async (t) => {
  const asked = network(t, 200);
  const load = loadedOnce('none', (name: string) => photoFile(`./${name}.jpg`));
  assert.deepEqual([await load('a'), await load('b')], ['picture', 'picture']);
  assert.deepEqual(asked, ['./a.jpg']);
});

test('a file that is not there is asked for once: a host can leave it out', async (t) => {
  const asked = network(t, 404);
  const load = loadedOnce('none', () => photoFile('./a.jpg'));
  assert.deepEqual([await load(), await load()], [undefined, undefined]);
  assert.equal(asked.length, 1);
});

for (const failure of ['offline', 503] as const)
  test(`one that did not come (${failure}) is asked for again, and all wait for one try together`, async (t) => {
    const asked = network(t, failure, 200);
    const load = loadedOnce('none', () => photoFile('./a.jpg'));
    assert.deepEqual(await Promise.all([load(), load()]), [undefined, undefined]);
    assert.equal(asked.length, 1);
    assert.deepEqual([await load(), await load()], ['picture', 'picture']);
    assert.equal(asked.length, 2);
  });
