import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CustomToneMapping, ShaderChunk } from 'three';
import { filmTone, filmToneMapping } from './film-tone.ts';

test('the film curve takes the place of the empty custom tone mapping, once', () => {
  assert.equal(filmToneMapping(), CustomToneMapping);
  const chunk = ShaderChunk.tonemapping_pars_fragment;
  assert.equal(chunk.split('vec3 CustomToneMapping(').length, 2);
  assert.ok(!chunk.includes('return color; }\n') || chunk.includes('2.51'));
  assert.match(chunk, /2\.51 \* v/);
  filmToneMapping();
  assert.equal(ShaderChunk.tonemapping_pars_fragment, chunk);
});

test('grey stays grey, and a brighter light is never darker on the screen', () => {
  let last = -1;
  for (let v = 0; v < 6; v += 0.02) {
    const [r, g, b] = filmTone([v, v, v]);
    assert.ok(Math.abs(r - g) < 1e-9 && Math.abs(g - b) < 1e-9);
    assert.ok(r >= last && r <= 1, `${v}`);
    last = r;
  }
  assert.ok(last > 0.97);
});

test('asphalt in the shade of a violet sky does not turn navy', () => {
  // 11 % grey under a fill light that is a third bluer than red
  const [r, , b] = filmTone([0.05, 0.046, 0.068]);
  assert.ok(b / r < 1.6, `${b / r}`);
  assert.ok(r > 0.012, `${r}`);
});
