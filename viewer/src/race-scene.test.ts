/** The gates of a race on the ground, on fictional ground only. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Object3D } from 'three';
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
