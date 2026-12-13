import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripGlbImages } from './glb.ts';

/** A GLB with the given JSON and binary chunk. */
function glb(json: object, bin: Uint8Array): ArrayBuffer {
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const j = new TextEncoder().encode(text);
  const out = new Uint8Array(12 + 8 + j.length + 8 + bin.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, j.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(j, 20);
  dv.setUint32(20 + j.length, bin.length, true);
  dv.setUint32(24 + j.length, 0x004e4942, true);
  out.set(bin, 28 + j.length);
  return out.buffer;
}

function parse(buf: ArrayBuffer): { json: Record<string, unknown>; bin: Uint8Array } {
  const dv = new DataView(buf);
  assert.equal(dv.getUint32(8, true), buf.byteLength);
  const jl = dv.getUint32(12, true);
  assert.equal(jl % 4, 0);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))) as Record<string, unknown>;
  const bl = dv.getUint32(20 + jl, true);
  return { json, bin: new Uint8Array(buf, 28 + jl, bl) };
}

test('stripGlbImages drops the images and texture references and keeps the geometry', () => {
  const bin = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const src = glb(
    {
      asset: { version: '2.0' },
      buffers: [{ byteLength: 8 }],
      images: [{ bufferView: 1, mimeType: 'image/jpeg' }],
      textures: [{ source: 0, sampler: 0 }],
      samplers: [{}],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, baseColorFactor: [1, 1, 1, 1] }, extensions: { KHR_materials_unlit: {} } }],
    },
    bin,
  );
  const { json, bin: out } = parse(stripGlbImages(src));
  assert.equal(json.images, undefined);
  assert.equal(json.textures, undefined);
  assert.equal(json.samplers, undefined);
  assert.deepEqual(json.materials, [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] }, extensions: { KHR_materials_unlit: {} } }]);
  assert.deepEqual(json.buffers, [{ byteLength: 8 }]);
  assert.deepEqual([...out], [...bin]);
});

test('stripGlbImages leaves a file without images alone and rejects other data', () => {
  const src = glb({ asset: { version: '2.0' } }, new Uint8Array(4));
  assert.equal(stripGlbImages(src), src);
  assert.throws(() => stripGlbImages(new ArrayBuffer(24)), /binary glTF/);
});
