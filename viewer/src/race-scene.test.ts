/** The gates of a race on the ground, on fictional ground only. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Object3D } from 'three';
import type { RoadLevel } from './gate-level.ts';
import type { Ramp } from './ramp.ts';
import { RaceScene, type RaceSceneHost, type SceneGate } from './race-scene.ts';
import { CompositeWorld } from './world.ts';

const gate = (x: number, z: number, look: SceneGate['look'] = 'checkpoint'): SceneGate => ({ x, z, yaw: 0, width: 14, look });

function sceneOn(host: Pick<RaceSceneHost, 'groundAt'> & Partial<RaceSceneHost>): RaceScene {
  return new RaceScene({ world: new CompositeWorld(), adopt: () => {}, keepBright: () => {}, ...host });
}
const gateHeights = (s: RaceScene): number[] => s.root.getObjectByName('race-gates')!.children.map((g: Object3D) => g.position.y);
/** The light column over the next gate: the one mesh directly in the scene's root. */
const columnOf = (s: RaceScene): Object3D => s.root.children.find((c) => (c as { isMesh?: boolean }).isMesh)!;

describe('race gates on the ground', () => {
  it('moves the gates near the camera and the light column when the ground gets finer', () => {
    let ground: number | undefined = 520;
    const s = sceneOn({ groundAt: () => ground });
    s.setGates([gate(0, 0, 'start'), gate(100, 0), gate(3000, 0, 'finish'), gate(5000, 0)]);
    s.styleGates(['hidden', 'next', 'after', 'hidden']);
    assert.deepEqual(gateHeights(s), [520, 520, 520, 520]);
    ground = 512;
    s.animate(10, 0, 0);
    assert.deepEqual(gateHeights(s), [512, 512, 520, 520], 'the far ones wait until the camera is near');
    assert.equal(columnOf(s).position.y, 512);
    ground = 511;
    s.animate(12, 3000, 0);
    assert.deepEqual(gateHeights(s), [512, 511, 511, 520], 'the next gate, seen from far, follows too');
    // tiles that unload leave the gates where they are
    ground = undefined;
    s.animate(14, 3000, 0);
    assert.deepEqual(gateHeights(s), [512, 511, 511, 520]);
    s.dispose();
  });

  it('puts a gate on its ground when that loads later, however far', () => {
    let ground: number | undefined;
    const s = sceneOn({ groundAt: () => ground });
    s.setGates([gate(9000, 0)]);
    ground = 430;
    s.animate(10, 0, 0);
    assert.deepEqual(gateHeights(s), [430]);
    s.dispose();
  });
});

describe('start markers and ramps on the ground', () => {
  const deck: RoadLevel = { y: 508, kind: 'deck' };
  const ramp = (x: number, angle = 15): Ramp => ({ x, z: 0, yaw: 0, length: 10, width: 5, angle, boost: { mode: 'off', value: 50 } });

  it('stand on the bridge that their road is on', () => {
    // the bridge carries what looks along it (yaw 0); 500 is the ground below
    const s = sceneOn({ groundAt: (_x, _z, level) => level?.y ?? 500, levelAt: (p) => (p.yaw === 0 ? deck : undefined) });
    s.setStartMarkers([0, 1].map((yaw) => ({ id: `r${yaw}`, start: { x: 0, z: 0, yaw }, width: 14, name: 'r', drivable: true })));
    const roots = s.root.getObjectByName('race-start-markers')!.children.filter((c) => c.type === 'Group');
    assert.deepEqual(roots.map((c) => c.position.y), [508, 500]);
    s.setRamps('r', [ramp(0), { ...ramp(50), yaw: 1 }]);
    assert.deepEqual(s.shownRamps.map((r) => [r.base.foot, r.base.top]), [[508, 508], [500, 500]]);
    s.dispose();
  });

  it('puts ramps on ground that loads later or gets finer, but not one that the vehicle can be on', () => {
    let ground: number | undefined;
    const world = new CompositeWorld();
    const s: RaceScene = sceneOn({ world, groundAt: (x, z) => (ground === undefined ? undefined : Math.max(ground, s.rampGroundAt(x, z, ground) ?? -Infinity)) });
    s.setRamps('r', [ramp(0), ramp(200), ramp(300, 0)]);
    const feet = () => s.shownRamps.map((r) => r.base.foot);
    assert.deepEqual(feet(), [0, 0, 0]);
    ground = 512;
    s.animate(10, 5, 0);
    assert.deepEqual(feet(), [512, 512, 512], 'unknown before: all of them');
    ground = 510;
    s.animate(13, 5, 0);
    assert.deepEqual(feet(), [512, 510, 510], 'the one at the camera stays; the ramp itself is not its ground');
    assert.deepEqual(s.shownRamps.map((r) => r.base.top), [512, 510, 510]);
    // drawn and solid at the new height
    const top = world.groundAt(200, -9.9, 600, 200)!;
    assert.ok(Math.abs(top - (510 + 9.9 * Math.tan(Math.PI / 12))) < 0.1, `${top}`);
    s.dispose();
  });
});
