/** The falling snow: how it follows the camera, and the light looks behind it. Without a GPU. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { QUALITIES } from './graphics.ts';
import { LIGHT_LOOKS } from './light-looks.ts';
import { FLAKES, sheltersInView, Snowfall, SnowView, SNOW_REACH, wrap } from './snowfall.ts';
import { MAX_BOXES } from './tunnels.ts';
import type { OpeningBox } from '../../tools/map/tunnels.ts';

const flakes = LIGHT_LOOKS.snowing.flakes;

/** Where the flake of seed 0.3 lies in the world, up to whole boxes, as the shader places it. */
function flakeX(snow: Snowfall): number {
  const size = 36;
  const offset = (snow.mesh.material.uniforms.vtOffset!.value as Vector3).x;
  return ((((0.3 + offset) % 1) - 0.5) * size + snow.mesh.position.x + size * 1000) % size;
}

describe('falling snow', () => {
  it('falls in the snowing look only', () => {
    assert.equal(LIGHT_LOOKS.sunny.flakes, undefined);
    const snow = new Snowfall();
    snow.show(undefined, 'high');
    assert.equal(snow.mesh.visible, false);
    for (const q of QUALITIES) {
      snow.show(flakes, q);
      assert.equal(snow.mesh.visible, true);
      assert.equal(snow.mesh.geometry.instanceCount, FLAKES[q]);
    }
    assert.ok(FLAKES.lowest < FLAKES.low && FLAKES.low < FLAKES.medium && FLAKES.medium < FLAKES.high);
  });

  it('keeps the flakes in the world while the camera moves and turns', () => {
    const snow = new Snowfall();
    snow.show(flakes, 'high');
    const camera = new PerspectiveCamera();
    const view = new SnowView();
    camera.position.set(12345, 300, -6789);
    camera.updateMatrixWorld();
    snow.aim(view, camera, 0, () => []);
    const before = flakeX(snow);
    camera.position.x += 47.25;
    camera.rotation.y = 2;
    camera.updateMatrixWorld();
    snow.aim(view, camera, 0, () => []);
    assert.ok(Math.abs(flakeX(snow) - before) < 1e-6);
  });

  it('streaks the flakes with the speed, but never far, and not after a jump to another place', () => {
    const snow = new Snowfall();
    snow.show(flakes, 'high');
    const camera = new PerspectiveCamera();
    const view = new SnowView();
    const streak = () => (snow.mesh.material.uniforms.vtStreak!.value as Vector3).length();
    const drive = (step: number, frames: number) => {
      for (let i = 0; i < frames; i++) {
        camera.position.z -= step;
        camera.updateMatrixWorld();
        snow.aim(view, camera, 1 / 60, () => []);
      }
    };
    drive(0, 5);
    const standing = streak();
    assert.ok(standing < 0.05);
    drive(83 / 60, 60);
    assert.ok(streak() > 0.8 && streak() <= 1.2 + 1e-9, `${streak()}`);
    drive(20000, 1);
    assert.ok(streak() < 0.05);
  });

  it('asks for the shelters its flakes can reach', () => {
    const snow = new Snowfall();
    snow.show(flakes, 'high');
    let asked = 0;
    snow.aim(new SnowView(), new PerspectiveCamera(), 1 / 60, (_x, _z, r) => {
      asked = r;
      return [[0, 0, 1, 0, 5, 3, 0, 0, 1, 5]];
    });
    assert.equal(asked, SNOW_REACH);
    assert.equal(snow.mesh.material.uniforms.vtTunN!.value, 1);
  });

  it('keeps the shelters in front of the eye when there are more than the shader tests', () => {
    const box = (z: number): OpeningBox => [0, z, 0, 1, 1, 4, 0, 0, 1.5, 5];
    const eye = new Vector3(0, 2, 0);
    const ahead = new Vector3(0, 0, -1);
    const few = [box(20), box(-20)];
    assert.equal(sheltersInView(few, eye, ahead), few);
    const behind = Array.from({ length: 60 }, (_, i) => box(2 + i * 0.4));
    const front = Array.from({ length: 40 }, (_, i) => box(-i * 0.6));
    const kept = sheltersInView([...behind, ...front.toReversed()], eye, ahead);
    assert.equal(kept.length, MAX_BOXES);
    assert.deepEqual(new Set(kept), new Set(front.slice(0, MAX_BOXES)));
  });

  it('wraps negative places too', () => {
    assert.equal(wrap(-9, 36), 0.75);
    assert.equal(wrap(45, 36), 0.25);
  });
});
