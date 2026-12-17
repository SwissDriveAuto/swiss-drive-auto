import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { sha256Plain } from './sha256.ts';

test('plain SHA-256 equals node:crypto at every padding boundary and on a larger buffer', () => {
  const lengths = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 100_003];
  for (const n of lengths) {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 0xff;
    const want = createHash('sha256').update(b).digest('hex');
    assert.equal(Buffer.from(sha256Plain(b)).toString('hex'), want, `length ${n}`);
  }
  assert.equal(Buffer.from(sha256Plain(new TextEncoder().encode('abc'))).toString('hex'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
