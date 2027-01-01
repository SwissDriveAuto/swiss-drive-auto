import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShaderChunk } from 'three';
import { smoothShadowEdges } from './shadow-edge.ts';

test('the even edge takes the place of the dots of three.js, once, and only for the sun and other flat maps', () => {
  const before = ShaderChunk.shadowmap_pars_fragment;
  smoothShadowEdges();
  const chunk = ShaderChunk.shadowmap_pars_fragment;
  assert.notEqual(chunk, before, 'this version of three.js has other lines there: see THEIRS');
  // what is around it stays: the lookup is still one function, with the check of the frustum before and the intensity after
  const own = chunk.slice(chunk.indexOf('float getShadow( sampler2DShadow'), chunk.indexOf('SHADOWMAP_TYPE_VSM'));
  assert.match(own, /if \( frustumTest \) \{[\s\S]*textureSize\( shadowMap, 0 \)[\s\S]*\}\s*return mix\( 1\.0, shadow, shadowIntensity \);/);
  assert.ok(!own.includes('vogelDiskSample'));
  assert.equal(own.split('{').length, own.split('}').length);
  smoothShadowEdges();
  assert.equal(ShaderChunk.shadowmap_pars_fragment, chunk);
});

/** The weight that each texel has along one side: `places` and `weights` of the blends of two, from the middle of texel 0. */
function along(places: readonly number[], weights: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  const all = weights.reduce((a, b) => a + b);
  places.forEach((p, i) => {
    const first = Math.floor(p);
    const share = p - first;
    for (const [k, w] of [[first, 1 - share], [first + 1, share]] as const) out.set(k, (out.get(k) ?? 0) + (w * weights[i]!) / all);
  });
  return out;
}

test('the places and weights are a tent: they add up to one, lie even around the place and move with it', () => {
  for (const [half, at] of [
    [2.5, (s: number) => [[(3 - 2 * s) / (4 - 3 * s) - 2, (3 + s) / 7, s / (1 + 3 * s) + 2], [4 - 3 * s, 7, 1 + 3 * s]]],
    [1.5, (s: number) => [[(2 - s) / (3 - 2 * s) - 1, s / (1 + 2 * s) + 1], [3 - 2 * s, 1 + 2 * s]]],
  ] as const) {
    let last: number | undefined;
    for (let s = 0; s <= 1.0001; s += 0.1) {
      const [places, weights] = at(Math.min(1, s)) as [number[], number[]];
      const texels = along(places, weights);
      let [sum, mean] = [0, 0];
      for (const [k, w] of texels) {
        assert.ok(w >= -1e-9 && Math.abs(k) <= Math.ceil(half) + 1);
        sum += w;
        mean += k * w;
      }
      assert.ok(Math.abs(sum - 1) < 1e-9);
      // its middle goes evenly with the place
      if (last !== undefined) assert.ok(Math.abs(mean - last - 0.1) < 0.021, `${half} at ${s}: ${mean - last}`);
      last = mean;
    }
  }
});
