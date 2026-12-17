import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkExpires, checkKey, contentTypeFor, immutableCacheControl } from './types.ts';

test('checkKey accepts normal keys', () => {
  for (const k of ['files/ab/0123abcd', 'catalog.json', 'blocks/2704-1088/index.json', 'a', 'x_y-z.v8']) assert.equal(checkKey(k), k);
});

test('checkKey rejects bad keys', () => {
  const bad = ['', '/a', 'a/', 'a//b', 'a/../b', '..', 'a/./b', 'a/.', '../a', 'A', 'a b', 'ä', 'a\\b', '.hidden', '-a', 'a?b', 'a'.repeat(513)];
  for (const k of bad) assert.throws(() => checkKey(k), Error, JSON.stringify(k));
  assert.equal(checkKey('a'.repeat(512)).length, 512);
});

test('contentTypeFor', () => {
  const table: Record<string, string> = {
    'a.json': 'application/json',
    'x/y.glb': 'model/gltf-binary',
    'a.bin': 'application/octet-stream',
    'a.v8': 'application/octet-stream',
    'a.jpg': 'image/jpeg',
    'a.png': 'image/png',
    'a.webp': 'image/webp',
  };
  for (const [p, t] of Object.entries(table)) assert.equal(contentTypeFor(p), t);
  for (const p of ['a.txt', 'a', 'dir.json/a', 'a.JSON', 'a.constructor', 'a.toString']) assert.throws(() => contentTypeFor(p), Error, p);
});

test('checkExpires and cache control', () => {
  assert.equal(checkExpires(60), 60);
  assert.equal(checkExpires(3600), 3600);
  for (const n of [59, 3601, 1.5, NaN]) assert.throws(() => checkExpires(n));
  assert.equal(immutableCacheControl(true), 'private, max-age=31536000, immutable');
  assert.equal(immutableCacheControl(false), 'public, max-age=31536000, immutable');
});
