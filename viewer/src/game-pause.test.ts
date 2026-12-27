import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FREE_CAMERA, FreeCamera, WorldClock, type CameraPose, type FreeCameraGround } from './game-pause.ts';

describe('the time of the world', () => {
  it('is the very same number without a pause, stands in one, and goes on from there', () => {
    const c = new WorldClock();
    assert.equal(c.at(1234.5678), 1234.5678);
    assert.equal(c.go(2000), 0, 'nothing to go on from');
    c.stop(2000);
    c.stop(2500);
    assert.equal(c.at(9000), 2000);
    assert.equal(c.go(7000), 5000);
    assert.equal(c.at(7016), 2016, 'no large step after the pause');
    c.stop(8000);
    c.go(9000);
    assert.equal(c.at(9000), 3000, 'a second pause adds up');
  });
});

const flat = (over: Partial<FreeCameraGround> = {}): FreeCameraGround => ({ floor: () => 0, tunnel: () => undefined, inside: (x, z) => ({ x, z }), ...over });
const eye = (over: Partial<CameraPose> = {}): CameraPose => ({ x: 0, y: 3, z: 8, yaw: 0, pitch: -Math.atan2(2, 8), ...over });
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a}, not ${b}`);

describe('the free camera', () => {
  it('starts with the picture of the game', () => {
    for (const [from, vehicle] of [[eye(), { x: 0, y: 1, z: 0 }], [eye({ yaw: 0.05 }), { x: 0, y: 1.3, z: 0 }], [eye({ yaw: 2, pitch: 0.3 }), undefined]] as const) {
      const cam = new FreeCamera(from, 70, vehicle);
      const p = cam.pose(cam.yaw, cam.pitch, flat());
      for (const k of ['x', 'y', 'z', 'yaw', 'pitch'] as const) near(p[k], from[k], k);
    }
  });

  it('starts behind the vehicle when the view was from inside it', () => {
    const cam = new FreeCamera(eye({ y: 1.5, z: -1, pitch: 0 }), 70, { x: 0, y: 1, z: 0 });
    assert.equal(cam.distance, FREE_CAMERA.distance);
    const p = cam.pose(cam.yaw, cam.pitch, flat());
    assert.ok(p.z > 6 && p.y > 1);
  });

  it('keeps its limits, and looks at the vehicle from each side', () => {
    const cam = new FreeCamera(eye(), 70, { x: 0, y: 1, z: 0 });
    for (let i = 0; i < 1000; i++) cam.move(0.1, -1, 1, 1);
    assert.deepEqual([cam.distance, cam.up, cam.fov], [FREE_CAMERA.farthest, FREE_CAMERA.highest, FREE_CAMERA.fovMin]);
    for (let i = 0; i < 1000; i++) cam.move(0.1, 1, -1, -1);
    assert.deepEqual([cam.distance, cam.up, cam.fov], [FREE_CAMERA.nearest, FREE_CAMERA.lowest, FREE_CAMERA.fovMax]);
    cam.wheel(1e6);
    assert.equal(cam.distance, FREE_CAMERA.farthest);
    const p = cam.pose(Math.PI / 2, -0.5, flat());
    assert.ok(p.x > 100, 'on the east side, it looks west');
    near(p.yaw, Math.PI / 2, 'yaw');
  });

  it('stays above the ground, and still looks at the vehicle', () => {
    const cam = new FreeCamera(eye(), 70, { x: 0, y: 1, z: 0 });
    const low = cam.pose(0, 0.6, flat());
    near(low.y, FREE_CAMERA.clearance, 'above the ground');
    // a hill of 20 m behind the vehicle
    const hill = cam.pose(0, 0, flat({ floor: (_, z) => (z > 4 ? 20 : 0) }));
    near(hill.y, 20 + FREE_CAMERA.clearance, 'above the hill');
    assert.ok(hill.pitch < -1, 'it looks down at the vehicle');
    // where no ground is loaded: not below the vehicle
    assert.ok(cam.pose(0, 0.6, flat({ floor: (_, z) => (z > 2 ? undefined : 0) })).y >= 0.9);
  });

  it('stays on the map', () => {
    const cam = new FreeCamera(eye(), 70, { x: 0, y: 1, z: 0 });
    assert.equal(cam.pose(0, 0, flat({ inside: (x) => ({ x, z: 3 }) })).z, 3);
  });

  it('stays between the deck and the roof of a tunnel, and leaves it through the mouth only', () => {
    // a tunnel along z, 6 m wide, 5 m high, from z = -50 to 10, under a hill
    const inTunnel = (x: number, z: number) => Math.abs(x) < 3 && z < 10;
    const tunnel = flat({ floor: (_, z) => (z < 10 ? 30 : 0), tunnel: (x, z, y) => (inTunnel(x, z) && y >= -1.5 ? { deck: 0, roof: 5 } : undefined) });
    const cam = new FreeCamera(eye(), 70, { x: 0, y: 1, z: 0 });
    cam.distance = 40;
    const side = cam.pose(Math.PI / 2, -0.3, tunnel);
    assert.ok(side.x < 3 && side.y < 5, `beside the wall: ${JSON.stringify(side)}`);
    const above = cam.pose(0, -1.2, tunnel);
    assert.ok(above.y <= 4.5 + 1e-9 || above.z >= 10, `under the roof: ${JSON.stringify(above)}`);
    const out = cam.pose(0, -0.05, tunnel);
    assert.ok(out.z > 35, 'out through the mouth');
  });
});

describe('the camera of an opened picture', () => {
  const from = eye({ x: 5, y: -20, z: 7, yaw: 1, pitch: 1.2 });
  it('stands exactly there, also below the ground and out of the map, until the player moves it', () => {
    const ground = flat({ inside: () => ({ x: 0, z: 0 }) });
    const cam = new FreeCamera(from, 33, 12);
    assert.ok(cam.stands(from.yaw, from.pitch));
    assert.deepEqual(cam.pose(from.yaw, from.pitch, ground), from);
    cam.move(0.1, 0, 0, 1);
    assert.ok(cam.fov < 33, 'a zoom');
    assert.deepEqual(cam.pose(from.yaw, from.pitch, ground), from, 'leaves it where it is');
    cam.move(0.1, 0, 1, 0);
    assert.ok(!cam.stands(from.yaw, from.pitch));
    const { x, z } = cam.pose(from.yaw, from.pitch, ground);
    assert.deepEqual([x, z], [0, 0], 'from then on the free camera of the pause');
  });

  it('zooms on from its own angle, also where that is over the limits of the pause', () => {
    for (const [fov, back] of [[140, 1], [5, -1]] as const) {
      const cam = new FreeCamera(from, 50, 12);
      cam.startFrom(fov);
      cam.move(0.01, 0, 0, back);
      assert.ok(Math.abs(cam.fov / fov - 1) < 0.01, `no jump: ${cam.fov}`);
      cam.move(5, 0, 0, -back);
      near(cam.fov, fov, 'and not over it');
    }
  });

  it('turns around the point at the saved distance', () => {
    const cam = new FreeCamera(eye(), 50, 20);
    assert.ok(!cam.stands(0.3, 0));
    const p = cam.pose(0.3, -0.5, flat());
    near(Math.hypot(p.x - 0, p.z - (8 - 20 * Math.cos(Math.atan2(2, 8)))), 20 * Math.cos(0.5), 'the distance in plan');
  });
});
