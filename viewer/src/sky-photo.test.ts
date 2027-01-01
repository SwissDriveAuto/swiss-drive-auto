import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { LIGHT_LOOKS } from './light-looks.ts';
import { SKY_PHOTO_GLSL, SKY_PHOTOS, SKY_RIM, skyPhotoUniforms, skyPlace } from './sky-photo.ts';

const at = (bearing: number, up: number): [number, number, number] => [Math.cos(up) * Math.cos(bearing), Math.sin(up), Math.cos(up) * Math.sin(bearing)];
const near = (a: readonly number[], b: readonly number[], by = 1e-3) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < by, `${a.join(', ')} is not ${b.join(', ')}`));

test('the zenith is in the middle of the picture and the horizon on its rim, inside it', () => {
  near(skyPlace([0, 1, 0], [1, 0]), [0.5, 0.5]);
  for (let b = 0; b < 6.28; b += 0.1) {
    const [u, v] = skyPlace(at(b, 0), [1, 0]);
    assert.ok(Math.abs(Math.hypot(u - 0.5, v - 0.5) - 0.4985) < 1e-6);
    assert.ok(u > 0 && u < 1 && v > 0 && v < 1);
  }
});

test('what is below the horizon shows the rim, not the other side of the sky', () => {
  near(skyPlace(at(0.7, -0.4), [1, 0]), skyPlace(at(0.7, 0), [1, 0]));
});

test('the sun is to the right in the picture, wherever it stands in the game', () => {
  for (const bearing of [0, 1.1, 2.5, -2]) {
    const sun = [Math.cos(bearing), Math.sin(bearing)] as const;
    const [u, v] = skyPlace(at(bearing, 0.8), sun);
    assert.ok(u > 0.5);
    near([v], [0.5]);
    // a quarter turn further is always the same place too
    near(skyPlace(at(bearing + Math.PI / 2, 0), sun), [0.5, 0.9985]);
  }
});

test('the picture is finer towards the horizon', () => {
  const r = (up: number) => skyPlace(at(0, up), [1, 0])[0] - 0.5;
  assert.ok(r(0) - r(0.1) > r(1.4) - r(1.5));
  assert.ok(SKY_RIM > 1);
});

test('the shader turns the picture with the same numbers', () => {
  assert.ok(SKY_PHOTO_GLSL.includes(SKY_RIM.toFixed(2)) && SKY_PHOTO_GLSL.includes('0.4985'));
});

test('every photograph belongs to a light look and has its file', () => {
  for (const [look, file] of Object.entries(SKY_PHOTOS)) {
    assert.ok(look in LIGHT_LOOKS, look);
    assert.ok(existsSync(new URL(`../public/textures/${file}.jpg`, import.meta.url)), file);
  }
});

test('a material that no game has taken over shows no photograph', () => {
  const [a, b] = [skyPhotoUniforms(), skyPhotoUniforms()];
  assert.equal(a.vtSkyPhotoOn.value, 0);
  assert.notEqual(a.vtSkySun.value, b.vtSkySun.value);
});
