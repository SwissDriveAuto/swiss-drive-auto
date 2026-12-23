/** The night: a step over any weather, and the headlights of the vehicle. Without a GPU. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial, ShaderLib, Vector3, type Material, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { headlightReach, Headlights, headlightUniforms, lightAtNight, type HeadlightPose } from './headlights.ts';
import { LIGHT_LOOKS, lightLook, type LightLookName } from './light-looks.ts';

const WEATHERS = Object.keys(LIGHT_LOOKS) as LightLookName[];

describe('the night of a weather', () => {
  it('leaves the day as it is, and is the same object each time', () => {
    for (const w of WEATHERS) {
      assert.equal(lightLook(w, false), LIGHT_LOOKS[w]);
      assert.equal(lightLook(w, false).night, undefined);
      assert.equal(lightLook(w, true), lightLook(w, true));
    }
  });

  it('is darker than the day in all that gives or mirrors light', () => {
    const bright = (hex: number) => (hex >> 16) + ((hex >> 8) & 255) + (hex & 255);
    const sum = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);
    for (const w of WEATHERS) {
      const day = lightLook(w, false);
      const night = lightLook(w, true);
      for (const k of ['zenith', 'horizon'] as const) assert.ok(bright(night.atmosphere[k]) < 0.25 * bright(day.atmosphere[k]), `${w} ${k}`);
      assert.ok(bright(night.flat.sky) < 0.25 * bright(day.flat.sky));
      for (const k of ['sun', 'hemi', 'indoor'] as const) assert.ok(night.atmosphere[k] < 0.25 * day.atmosphere[k], `${w} ${k}`);
      for (const k of ['sun', 'hemi'] as const) assert.ok(night.flat[k] < 0.25 * day.flat[k], `${w} flat ${k}`);
      for (const k of ['low', 'high', 'cloud', 'land'] as const) assert.ok(sum(night.mirror[k]) < 0.1 * sum(day.mirror[k]), `${w} mirror ${k}`);
      for (const k of ['low', 'high'] as const) assert.ok(sum(night.water[k]) < 0.1 * sum(day.water[k]), `${w} water ${k}`);
      assert.ok(sum(night.night!.unlit) < 0.75);
    }
  });

  it('keeps what makes the weather: no moon, stars or shadows behind closed clouds, and its haze and flakes', () => {
    const snow = lightLook('snowing', true);
    assert.equal(snow.night!.stars, 0);
    assert.equal(snow.atmosphere.sunDisc, 0);
    assert.equal(snow.atmosphere.shadows, false);
    assert.equal(snow.atmosphere.minFogDensity, LIGHT_LOOKS.snowing.atmosphere.minFogDensity);
    assert.equal(snow.flat.fogFar, LIGHT_LOOKS.snowing.flat.fogFar);
    assert.ok(snow.flakes);
    assert.equal(lightLook('sunny', true).night!.stars, 1);
    assert.equal(lightLook('sunny', true).flakes, undefined);
  });
});

describe('headlights', () => {
  const pose: HeadlightPose = { kind: 'car', x: 100, y: 20, z: -50, yaw: 0.7, pitch: 0.05, speed: 0 };
  const white = [1, 1, 1];

  it('reach at least three seconds ahead at any speed', () => {
    for (const kmh of [0, 80, 150, 300]) assert.ok(headlightReach(kmh / 3.6) >= (3 * kmh) / 3.6);
    assert.ok(headlightReach(300 / 3.6) > headlightReach(100 / 3.6));
    assert.equal(headlightReach(400 / 3.6), headlightReach(300 / 3.6));
  });

  it('stand at the front of the vehicle and look where it drives', () => {
    const h = new Headlights();
    h.update(pose, white, 0.016);
    const u = h.uniforms;
    const ahead = new Vector3(-Math.sin(pose.yaw), Math.tan(pose.pitch), -Math.cos(pose.yaw)).normalize();
    // 50 m along the slope from the lamps: straight ahead
    const q = ahead.clone().multiplyScalar(50).applyMatrix3(u.vtHeadFrame.value);
    assert.ok(Math.abs(q.x) < 1e-4 && Math.abs(q.y) < 1e-4 && Math.abs(q.z - 50) < 1e-4, `${q.toArray()}`);
    // to its right, and above it
    const right = new Vector3(Math.cos(pose.yaw), 0, -Math.sin(pose.yaw)).applyMatrix3(u.vtHeadFrame.value);
    assert.ok(right.x > 0.999);
    assert.ok(new Vector3(0, 1, 0).applyMatrix3(u.vtHeadFrame.value).y > 0.99);
    assert.ok(u.vtHeadPos.value.clone().sub(new Vector3(pose.x, pose.y, pose.z)).dot(ahead) > 1);
  });

  it('are off by day and without a vehicle, two on the car and one on the motorbike', () => {
    const h = new Headlights();
    h.update(pose, undefined, 0.016);
    assert.equal(h.uniforms.vtHeadReach.value, 0);
    h.update(pose, white, 0.016);
    assert.ok(h.uniforms.vtHeadReach.value > 0 && h.uniforms.vtHeadSide.value > 0);
    h.update({ ...pose, kind: 'bike' }, white, 0.016);
    assert.equal(h.uniforms.vtHeadSide.value, 0);
    h.update(undefined, white, 0.016);
    assert.equal(h.uniforms.vtHeadReach.value, 0);
  });

  it('do not jump when the speed or the slope does', () => {
    const h = new Headlights();
    h.update({ ...pose, speed: 80 }, white, 0.016);
    const before = h.uniforms.vtHeadReach.value;
    h.update(pose, white, 0.016);
    assert.ok(before - h.uniforms.vtHeadReach.value < 0.05 * before);
  });

  it('are added to every kind of lit material after its other patches', () => {
    const uniforms = { ...headlightUniforms(), vtUnlit: { value: new Vector3(1, 1, 1) } };
    for (const [make, lib] of [
      [() => new MeshLambertMaterial(), ShaderLib.lambert],
      [() => new MeshPhongMaterial(), ShaderLib.phong],
      [() => new MeshStandardMaterial(), ShaderLib.standard],
    ] as [() => Material, { vertexShader: string; fragmentShader: string }][]) {
      const m = make();
      let before = 0;
      m.onBeforeCompile = () => void before++;
      const lamps = { value: new Vector3() };
      lightAtNight(m, uniforms, { lamps });
      const shader = { uniforms: {}, ...lib } as WebGLProgramParametersWithUniforms;
      m.onBeforeCompile(shader, {} as WebGLRenderer);
      assert.equal(before, 1);
      assert.equal(shader.uniforms.vtHeadReach, uniforms.vtHeadReach);
      assert.equal(shader.uniforms.vtLamps, lamps);
      assert.ok(shader.fragmentShader.includes('directDiffuse += diffuseColor.rgb * vtHeadlights('));
      assert.ok(shader.fragmentShader.includes('indirectDiffuse += diffuseColor.rgb * vtLamps'));
      const plain = make();
      lightAtNight(plain, uniforms);
      assert.notEqual(plain.customProgramCacheKey(), m.customProgramCacheKey());
      const unlit = make();
      lightAtNight(unlit, uniforms, { unlit: true });
      const own = { uniforms: {}, ...lib } as WebGLProgramParametersWithUniforms;
      unlit.onBeforeCompile(own, {} as WebGLRenderer);
      assert.ok(own.fragmentShader.includes('outgoingLight *= vtUnlit'));
    }
  });
});
