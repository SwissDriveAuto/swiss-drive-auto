import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { nodeOk, run } from './main.ts';

describe('setup', () => {
  it('checks the Node version', () => {
    assert.ok(nodeOk('v24.2.0'));
    assert.ok(nodeOk('v25.0.1'));
    assert.ok(!nodeOk('v24.1.9'));
    assert.ok(!nodeOk('v22.12.0'));
  });

  it('without --yes runs the download dry run with the defaults and builds nothing', async () => {
    const calls: string[][] = [];
    const lines: string[] = [];
    const code = await run({ argv: ['--canton', 'XX', '--data-dir', '/tmp/vt-none'], log: (l) => lines.push(l), nodeVersion: 'v24.2.0', download: async (a) => (calls.push(a), 0), build: async (a) => (calls.push(a), 0) });
    assert.equal(code, 0);
    assert.deepEqual(calls, [['--profile', 'canton', '--canton', 'XX', '--imagery', 'low', '--heights', '2m', '--data-dir', '/tmp/vt-none']]);
    assert.match(lines.join('\n'), /Dry run/);
  });

  it('with --yes downloads, builds into world-<name> and prints the sizes', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'vt-setup-'));
    const calls: string[][] = [];
    const lines: string[] = [];
    const build = async (a: string[]) => {
      calls.push(a);
      await mkdir(path.join(dataDir, 'world-xx', 'terrain'), { recursive: true });
      await writeFile(path.join(dataDir, 'world-xx', 'terrain', 'a.bin'), new Uint8Array(2048));
      return 0;
    };
    const code = await run({ argv: ['--canton', 'XX', '--imagery', 'high', '--data-dir', dataDir, '--yes'], log: (l) => lines.push(l), nodeVersion: 'v24.2.0', download: async (a) => (calls.push(a), 0), build });
    assert.equal(code, 0);
    assert.ok(calls[0]!.includes('--yes') && calls[0]!.includes('high'));
    assert.deepEqual(calls[1], ['world', '--canton', 'XX', '--out', path.join(dataDir, 'world-xx'), '--base', 'national', '--data-dir', dataDir]);
    assert.match(lines.join('\n'), /terrain\s+2\.05 KB/);
  });

  it('rejects an old Node and a missing or double place', async () => {
    const quiet = { log: () => {}, download: async () => 0, build: async () => 0 };
    assert.equal(await run({ argv: ['--canton', 'XX'], nodeVersion: 'v20.0.0', ...quiet }), 2);
    assert.equal(await run({ argv: [], nodeVersion: 'v24.2.0', ...quiet }), 2);
    assert.equal(await run({ argv: ['--canton', 'XX', '--area', 'a.json'], nodeVersion: 'v24.2.0', ...quiet }), 2);
  });
});
