import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { jsonBytes } from './test-source.ts';
import { chainSources, readJson, readOptionalJson, type FetchOptions, type TileSource } from './world-package.ts';

/** An in-memory source over package-relative paths. */
function memory(files: Record<string, ArrayBuffer>, log: { file: string; opts?: FetchOptions }[] = []): TileSource {
  return {
    fetch: async (file, _signal, opts) => {
      log.push(opts ? { file, opts } : { file });
      return files[file];
    },
  };
}

describe('readJson / readOptionalJson', () => {
  const source = memory({ 'a.json': jsonBytes({ n: 1 }), 'bad.json': new TextEncoder().encode('{nope').buffer as ArrayBuffer });

  it('parse a present file', async () => {
    assert.deepEqual(await readJson(source, 'a.json'), { n: 1 });
    assert.deepEqual(await readOptionalJson(source, 'a.json'), { n: 1 });
  });

  it('treat a missing file as an error or as undefined', async () => {
    await assert.rejects(readJson(source, 'gone.json'), /gone\.json: missing/);
    assert.equal(await readOptionalJson(source, 'gone.json'), undefined);
  });

  it('reject invalid JSON', async () => {
    await assert.rejects(readJson(source, 'bad.json'), SyntaxError);
    await assert.rejects(readOptionalJson(source, 'bad.json'), SyntaxError);
  });

  it('pass the options on', async () => {
    const log: { file: string; opts?: FetchOptions }[] = [];
    await readOptionalJson(memory({ 'm.json': jsonBytes(1) }, log), 'm.json', { fresh: true });
    assert.deepEqual(log, [{ file: 'm.json', opts: { fresh: true } }]);
  });
});

describe('chainSources', () => {
  it('passes the options to both sources', async () => {
    const first: { file: string; opts?: FetchOptions }[] = [];
    const second: { file: string; opts?: FetchOptions }[] = [];
    const chain = chainSources(memory({}, first), memory({ 'x.json': jsonBytes(2) }, second));
    assert.deepEqual(await readJson(chain, 'x.json', { fresh: true }), 2);
    assert.deepEqual(first, [{ file: 'x.json', opts: { fresh: true } }]);
    assert.deepEqual(second, [{ file: 'x.json', opts: { fresh: true } }]);
  });
});
