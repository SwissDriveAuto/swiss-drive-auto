import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deltaEncode, MAP_TILE_FORMAT, type MapTileFile } from '../../tools/map/world/nav-format.ts';
import { BorderLine } from './border-line.ts';
import type { TileSource } from './world-package.ts';

/** A file with one straight line of the border, east along z = `z`. */
const file = (x0: number, z: number): MapTileFile => ({ format: MAP_TILE_FORMAT, version: 1, x0, z0: 0, q: 0.5, lines: { border: [deltaEncode([0, z * 2, 2000, z * 2], 2)] }, areas: {} });

test('the border is read once per file, again after a failure, and found near a point', async () => {
  const asked: string[] = [];
  let broken: 'missing' | 'unreadable' | '' = 'missing';
  const source = {
    fetch: (rel: string) => {
      asked.push(rel);
      if (rel === 'b.json' && broken === 'missing') return Promise.resolve(undefined);
      if (rel === 'b.json' && broken) return Promise.resolve(new TextEncoder().encode('{}').buffer);
      return Promise.resolve(new TextEncoder().encode(JSON.stringify(file(rel === 'a.json' ? 0 : 1000, 100))).buffer);
    },
  } as unknown as TileSource;
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
  const near = (x: number, z: number) => {
    const out: number[][] = [];
    border.forEachNear(x, z, 50, (l) => out.push([...l]));
    return out;
  };
  const border = new BorderLine(source);
  // an older package names no files
  border.add(undefined);
  const warn = console.warn;
  console.warn = () => {};
  try {
    border.add(['a.json', 'b.json']);
    await settled();
    broken = 'unreadable';
    border.add(['a.json', 'b.json']);
    await settled();
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(near(500, 120), [[0, 100, 1000, 100]]);
  assert.deepEqual(near(500, 200), []);
  assert.deepEqual(near(1500, 120), []);
  broken = '';
  border.add(['a.json', 'b.json']);
  await settled();
  assert.deepEqual(near(1500, 120), [[1000, 100, 2000, 100]]);
  assert.deepEqual(asked, ['a.json', 'b.json', 'b.json', 'b.json']);
});
