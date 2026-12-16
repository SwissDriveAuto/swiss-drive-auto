import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from './main.ts';

test('--help shows the usage of the world build and succeeds', async () => {
  const lines: string[] = [];
  assert.equal(await run(['--help'], (l) => lines.push(l)), 0);
  assert.match(lines.join('\n'), /Usage: map world/);
});

test('anything but the world command shows the usage and fails (the single-square build was removed)', async () => {
  for (const argv of [[], ['build']]) {
    const lines: string[] = [];
    assert.equal(await run(argv, (l) => lines.push(l)), 1);
    assert.match(lines.join('\n'), /Usage: map world/);
  }
});
