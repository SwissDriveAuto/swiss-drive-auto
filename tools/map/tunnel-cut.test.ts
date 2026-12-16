/** Road tunnels cut out of the buildings over them. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Mesh } from '../house/mesh.ts';
import { buildRoadNetwork } from './road-network.ts';
import type { RoadLine } from './roads.ts';
import { cutTubes, tubeBoxes } from './tunnel-cut.ts';
import { tubeSection } from './tunnels.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };

/** A level tunnel at 500 m running north from N to N+200 at E+100 (in the world frame: x 100, z 0 to −200). */
const tunnel: RoadLine = { kind: '6m Strasse', surface: 'paved', width: 7, carried: false, markings: 'centre-dashed-edges', axisOffset: 0, tunnel: true, points: [E + 100, N, 500, E + 100, N + 200, 500] };

const area = (m: Mesh, keep: (c: number[]) => boolean = () => true) => {
  let a = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const p = [0, 1, 2].map((k) => m.positions.slice(m.indices[t + k]! * 3, m.indices[t + k]! * 3 + 3));
    const c = [0, 1, 2].map((d) => (p[0]![d]! + p[1]![d]! + p[2]![d]!) / 3);
    if (!keep(c)) continue;
    const u = [0, 1, 2].map((d) => p[1]![d]! - p[0]![d]!);
    const v = [0, 1, 2].map((d) => p[2]![d]! - p[0]![d]!);
    a += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
  }
  return a;
};

describe('tunnel cut', () => {
  it('opens a wall that stands across a tunnel to the tube, and leaves the rest of it', () => {
    const net = buildRoadNetwork([tunnel], { minE: E - 100, minN: N - 100, maxE: E + 300, maxN: N + 300 }, { heightAt: () => 530 });
    const tubes = tubeBoxes(net, origin);
    assert.ok(tubes.length >= 1);
    // a wall 40 m wide (x 80 to 120) and 30 m high (495 to 525) across the tunnel at z −50
    const wall = new Mesh();
    wall.quad([80, 495, -50], [120, 495, -50], [120, 525, -50], [80, 525, -50], [0, 0, 1]);
    const before = area(wall);
    const cut = cutTubes(wall, tubes);
    assert.ok(cut > 0);
    const sec = tubeSection(7, net.lines[0]!.ext - net.lines[0]!.hw);
    const hw = sec.halfWidth + 0.3;
    const top = 500 + sec.height + 0.5;
    // nothing left inside the tube's box, all left outside it
    const inTube = (c: number[]) => Math.abs(c[0]! - 100) < hw - 0.01 && c[1]! > 498.5 + 0.01 && c[1]! < top - 0.01;
    assert.ok(area(wall, inTube) < 1e-6, 'nothing of the wall inside the tube');
    const hole = 2 * hw * (top - 498.5);
    assert.ok(Math.abs(before - area(wall) - hole) < 1e-3, `the hole is the tube's section (${(before - area(wall)).toFixed(2)} of ${hole.toFixed(2)} m²)`);
    assert.equal(wall.positions.length, wall.normals.length);
  });

  it('leaves a building beside the tunnel or above it alone', () => {
    const net = buildRoadNetwork([tunnel], { minE: E - 100, minN: N - 100, maxE: E + 300, maxN: N + 300 }, { heightAt: () => 530 });
    const tubes = tubeBoxes(net, origin);
    const beside = new Mesh();
    beside.quad([110, 495, -50], [130, 495, -50], [130, 525, -50], [110, 525, -50], [0, 0, 1]);
    const above = new Mesh();
    above.quad([80, 515, -50], [120, 515, -50], [120, 525, -50], [80, 525, -50], [0, 0, 1]);
    const a0 = [area(beside), area(above)];
    assert.equal(cutTubes(beside, tubes), 0);
    assert.equal(cutTubes(above, tubes), 0);
    assert.deepEqual([area(beside), area(above)], a0);
  });
});
