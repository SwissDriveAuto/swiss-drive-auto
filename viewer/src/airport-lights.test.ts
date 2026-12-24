import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { AirportFences } from './airport-fences.ts';
import { AirportLights } from './airport-lights.ts';
import { panelsOf } from './fence-panels.ts';
import { placeOfAirport } from './mapped-airports.ts';

const lights = (more: Partial<MapObject> = {}): MapObject => ({ kind: 'airport-lights', x: 1000, z: 500, paths: [[0, 0, 60, 0]], colour: 'white', raised: true, ...more });

describe('the lights of an airport', () => {
  const eye = new Vector3(900, 20, 500);
  const placed = (l: AirportLights): number[][] => {
    const at = l.mesh.geometry.getAttribute('at');
    const p = l.mesh.position;
    return Array.from({ length: l.count }, (_, i) => [at.getX(i) + p.x, at.getY(i) + p.y, at.getZ(i) + p.z].map((v) => Math.round(v * 100) / 100)).sort((a, b) => a[0]! - b[0]!);
  };
  const shine = (l: AirportLights, ground: Parameters<AirportLights['update']>[2]): void => {
    for (let i = 0; i < 20; i++) l.update(eye, 'high', ground);
  };

  it('stand on the ground, follow it when it changes, and go with their tile', () => {
    const l = new AirportLights();
    const ground = { drawnVersion: 1, terrainHeightAt: (x: number) => (x > 1050 ? undefined : 10) as number | undefined };
    l.setObjects([lights(), lights({ kind: 'windsock' }), lights({ colour: 'pink' as 'white' })]);
    shine(l, ground);
    assert.deepEqual(placed(l), [[1000, 10.4, 500]], 'none where there is no ground, and no colour of a later version');
    shine(l, { drawnVersion: 2, terrainHeightAt: () => 12 });
    assert.deepEqual(placed(l), [[1000, 12.4, 500], [1060, 12.4, 500]]);
    l.off();
    assert.equal(l.count, 0);
    l.setObjects([]);
    shine(l, ground);
    assert.equal(l.count, 0);
  });

  it('have their beam and colour', () => {
    const l = new AirportLights();
    l.setObjects([lights({ heading: Math.PI / 2, colour: 'red', paths: [[0, 0]] })]);
    shine(l, { drawnVersion: 1, terrainHeightAt: () => 0 });
    const [beam, tint] = ['beam', 'tint'].map((n) => l.mesh.geometry.getAttribute(n));
    assert.ok(Math.abs(beam!.getX(0) - 1) < 1e-6 && Math.abs(beam!.getY(0)) < 1e-6 && tint!.getX(0) > 3 * tint!.getY(0));
  });

  it('are lamps only when they stand on the ground', () => {
    assert.equal(placeOfAirport(lights())!.parts().standing![0]!.feet.length, 2);
    const { raised: _, ...inset } = lights();
    assert.equal(placeOfAirport(inset), undefined);
  });
});

describe('the fence of an airport', () => {
  const fence: MapObject = { kind: 'airport-fence', x: 100, z: 100, height: 3, paths: [[-50, 0, 50, 0]] };
  const fences = (ground: number | undefined = 10): AirportFences => {
    const f = new AirportFences(() => ground);
    f.addTile('0_0', [fence]);
    return f;
  };

  it('pushes back to the side where one is, also a fast car, and ends where it ends', () => {
    const f = fences();
    assert.ok(Math.abs(f.push(100, 10, 100.5, 0.9)!.z - 0.4) < 1e-6);
    assert.ok(Math.abs(f.push(100, 10, 99.5, 0.9)!.z + 0.4) < 1e-6);
    // from the south to 3 m north of it in one step
    assert.ok(97 + f.push(100, 10, 97, 0.9, 0, -5)!.z > 100);
    assert.equal(f.push(151, 10, 100, 0.9), undefined);
  });

  it('stops nobody over it, in a tunnel under it, or when the rule says so', () => {
    const f = fences();
    assert.equal(f.push(100, 13, 100.5, 0.9), undefined);
    assert.equal(f.push(100, 4, 100.5, 0.9), undefined);
    f.solid = false;
    assert.equal(f.push(100, 10, 100.5, 0.9), undefined);
    assert.ok(f.pushOut(new Vector3(100, 10.3, 100.2), new Vector3(100, 11.5, 100.2), 0.3), 'on foot it is there');
    f.removeTile('0_0');
    assert.equal(f.pushOut(new Vector3(100, 10.3, 100.2), new Vector3(100, 11.5, 100.2), 0.3), undefined);
  });

  it('stands in panels without a gap, and starts anew at a corner', () => {
    const feet = panelsOf([0, 0, 10, 0, 10, 6]);
    assert.deepEqual(feet.map((f) => [f.x, f.z, Math.round(f.turn)]), [[1.25, 0, 0], [3.75, 0, 0], [6.25, 0, 0], [8.75, 0, 0], [10, 1.5, 90], [10, 4.5, 90]]);
    assert.deepEqual(panelsOf([0, 0, 0, 0]), []);
    const { standing } = placeOfAirport(fence)!.parts();
    assert.deepEqual(standing!.map((p) => [p.material, p.feet.length]), [['solid', 34], ['net', 34]]);
  });
});
