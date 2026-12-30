import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import jpeg from 'jpeg-js';
import { gather, PHOTO_SURFACES, photoLayer, photoScale, photoUniforms, SURFACE_SIZE, WEAR, type PhotoSurface } from './photo-surfaces.ts';

const decode = (name: string) => jpeg.decode(readFileSync(new URL(`../public/textures/${name}.jpg`, import.meta.url)), { useTArray: true });
/** The mean and the spread of one channel of a layer. */
function measure(data: Uint8Array, channel: number): { mean: number; spread: number } {
  let [sum, squares] = [0, 0];
  for (let i = channel; i < data.length; i += 4) {
    sum += data[i]!;
    squares += data[i]! ** 2;
  }
  const n = data.length / 4;
  return { mean: sum / n, spread: Math.sqrt(squares / n - (sum / n) ** 2) };
}

test('each surface has a picture whose brightness is even and whose slopes cancel out', () => {
  const n = SURFACE_SIZE;
  for (const name of Object.keys(PHOTO_SURFACES) as PhotoSurface[]) {
    const { width, height, data } = decode(name);
    assert.deepEqual([width, height], [2 * n, 2 * n], name);
    const layer = new Uint8Array(n * n * 4);
    gather(data, 2, 2, n, n, layer, 0);
    // (the shaders take 0.5 for the mean: another one would make the ground lighter or darker close up than from afar)
    const [light, u, v] = [0, 1, 2].map((c) => measure(layer, c)) as [ReturnType<typeof measure>, ReturnType<typeof measure>, ReturnType<typeof measure>];
    assert.ok(Math.abs(light.mean - 128) < 8, `${name}: brightness ${light.mean}`);
    assert.ok(light.spread > 4, `${name}: nothing to see`);
    for (const s of [u, v]) assert.ok(Math.abs(s.mean - 128) < 5, `${name}: slope ${s.mean}`);
  }
});

test('the wear of the roads leaves the middle free of tar, and the ends of its panels free of all but the seam', () => {
  const { width, height, data } = decode('road-wear');
  assert.deepEqual([width, height], [3 * WEAR.width, WEAR.panels * WEAR.height]);
  const at = (panel: number, plane: number, x: number, y: number): number => data[((panel * WEAR.height + y) * width + plane * WEAR.width + x) * 4]!;
  const middle = WEAR.width / 2;
  for (let p = 0; p < WEAR.panels; p++) {
    let sealed = 0;
    for (let y = 0; y < WEAR.height; y++) for (let x = middle - 5; x < middle + 5; x++) if (at(p, 2, x, y) > 128) sealed++;
    // (a trench may cross it, but no seal runs along the middle line, whose paint it would hide)
    assert.ok(sealed / (WEAR.height * 10) < 0.12, `panel ${p}: ${sealed}`);
    for (const y of [0, WEAR.height - 1])
      for (let x = 0; x < WEAR.width; x++) {
        if (Math.abs(x - middle) < 12) continue;
        assert.ok(at(p, 0, x, y) < 40 && at(p, 2, x, y) < 40, `panel ${p}: something ends at its edge, at ${x}`);
      }
  }
});

test('the shaders get the layer and the scale of a surface, and nothing before the pictures are there', () => {
  const names = Object.keys(PHOTO_SURFACES) as PhotoSurface[];
  assert.deepEqual(names.map(photoLayer), names.map((_, i) => `${i}.0`));
  assert.equal(photoScale('grass'), '0.50000');
  const u = photoUniforms();
  assert.equal(u.vtPhotoOn.value, 0);
  assert.equal(u.vtPhoto.value.image.depth, names.length);
  assert.equal(u.vtWear.value.image.depth, WEAR.panels);
});

test('gather puts the pictures side by side into the channels of one layer', () => {
  // two by two pictures of 1 × 2 px
  const grey = [1, 2, 3, 4, 5, 6, 7, 8];
  const from = Uint8Array.from(grey.flatMap((g) => [g, g, g, 255]));
  const to = new Uint8Array(2 * 1 * 2 * 4);
  gather(from, 2, 2, 1, 2, to, 1);
  assert.deepEqual([...to], [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 5, 6, 3, 4, 7, 8]);
});
