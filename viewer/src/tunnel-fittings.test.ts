/** Emergency exits, cabins and signs in the road tunnels, on made-up tunnels. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FrontSide, Mesh, MeshBasicMaterial, Raycaster, Vector3, type BufferGeometry } from 'three';
import { tubeSection } from '../../tools/map/tunnels.ts';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { distanceCell, EXIT_SPACING, fittingsAlong, isFitted, SIGN, SIGN_SPACING, type TunnelEnd } from './tunnel-fittings.ts';
import { joinTubes } from './tunnel-joints.ts';
import { TUBE_KIND, tubeGeometry } from './tunnel-mesh.ts';

const DECK = 500;
const tunnel = (length: number, over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: 'Autostrasse', surface: 'paved', width: 9, carried: false, tunnel: {}, points: [0, DECK, 0, 0, DECK, -length], profile: [0, DECK, 0, length, DECK, 0], shoulder: 0.45, endOffsets: [null, null], ...over });
const geometry = (l: RoadCentreline): BufferGeometry => tubeGeometry(joinTubes([l]))!;
/** The vertices of a kind: x, y, z. */
const vertices = (g: BufferGeometry, is: (kind: number) => boolean): [number, number, number][] => {
  const [p, t] = [g.getAttribute('position'), g.getAttribute('vtTube')];
  return Array.from({ length: p.count }, (_, i) => i).filter((i) => is(t.getW(i))).map((i) => [p.getX(i), p.getY(i), p.getZ(i)]);
};

describe('the fittings of a tunnel', () => {
  const ends: [TunnelEnd, TunnelEnd][] = [['mouth', 'mouth'], ['mouth', 'on'], ['on', 'mouth'], ['on', 'on']];
  it('keep the distances of the rule, also where the tunnel goes on in the next line', () => {
    for (const [a, b] of ends)
      for (const length of [305, 390, 700, 1020, 4300]) {
        const { exits, signs } = fittingsAlong(length, [a, b]);
        const reach = (e: TunnelEnd) => (e === 'mouth' ? EXIT_SPACING : EXIT_SPACING / 2) + 1e-6;
        assert.ok(exits[0]! <= reach(a) && length - exits.at(-1)! <= reach(b), `${a} ${length} ${b}`);
        for (let i = 1; i < exits.length; i++) assert.ok(exits[i]! - exits[i - 1]! <= EXIT_SPACING + 1e-6);
        const at = [...exits, ...signs.map((q) => q.s)].sort((p, q) => p - q);
        for (let i = 1; i < at.length; i++) assert.ok(at[i]! - at[i - 1]! <= SIGN_SPACING + 1e-6, `${a} ${length} ${b}: ${at[i - 1]} to ${at[i]}`);
      }
  });

  it('say how far the next exits are', () => {
    const { exits, signs } = fittingsAlong(1000, ['mouth', 'mouth']);
    for (const q of signs) {
      const way = [0, ...exits, 1000].map((e) => e - q.s);
      assert.ok(Math.abs(q.on - Math.min(...way.filter((w) => w > 0))) < 1e-6);
      assert.ok(Math.abs(q.back + Math.max(...way.filter((w) => w < 0))) < 1e-6);
    }
    assert.deepEqual([4, 43, 300].map(distanceCell), [1, 4, 30]);
    assert.ok(distanceCell(1e4) < SIGN.man);
  });

  it('are not in a short tunnel', () => {
    for (const length of [20, 140]) for (const e of ends) assert.deepEqual(fittingsAlong(length, e), { exits: [], cabins: [], signs: [] });
    assert.deepEqual(fittingsAlong(290, ['mouth', 'mouth']).exits, []);
  });

  it('are for tunnels for cars: no path, no narrow street, no low box', () => {
    const l = { kind: 'Autobahn', surface: 'paved', width: 9 };
    assert.ok(isFitted(l, tubeSection(9, 0.4)));
    assert.ok(!isFitted(l, tubeSection(9, 0.4, 3)));
    assert.ok(!isFitted({ ...l, kind: '1m Weg', width: 1.5 }, tubeSection(1.5, 0.4)));
    assert.ok(!isFitted({ ...l, width: 3.5 }, tubeSection(3.5, 0.4)));
  });

  it('stand at the wall and leave the road free', () => {
    const line = tunnel(1000);
    const g = geometry(line);
    const { halfWidth } = tubeSection(line.width, line.shoulder!);
    const road = line.width / 2 + line.shoulder!;
    const drawn = vertices(g, (k) => k >= TUBE_KIND.exit);
    assert.ok(drawn.length > 0);
    for (const [x, y] of drawn) {
      assert.ok(Math.abs(x) <= halfWidth, `${x} m beside`);
      // (a lit sign may reach over the kerb, above every car)
      assert.ok(Math.abs(x) >= road || y - DECK >= 2.9, `${x} m beside, ${y - DECK} m up`);
    }
  });

  it('is seen from inside: the walkways from above, the panels from the road', () => {
    const mesh = new Mesh(geometry(tunnel(1000)), new MeshBasicMaterial({ side: FrontSide }));
    const kind = mesh.geometry.getAttribute('vtTube');
    const seen = (from: Vector3, to: Vector3) => new Raycaster(from, to.clone().sub(from).normalize()).intersectObject(mesh)[0]!;
    const walk = 9 / 2 + 0.45 + 0.6;
    for (const side of [-1, 1]) {
      const hit = seen(new Vector3(0, DECK + 2, -20), new Vector3(side * walk, DECK, -20));
      assert.ok(Math.abs(hit.point.y - DECK) < 0.02 && Math.abs(hit.point.x - side * walk) < 0.05, `${side}: ${hit.point.toArray()}`);
    }
    // the first of four exits, on the right (the tunnel goes on at both ends)
    const exit = seen(new Vector3(0, DECK + 1.5, -115), new Vector3(5.8, DECK + 1.5, -125));
    assert.equal(kind.getW(exit.face!.a), TUBE_KIND.exit);
  });

  it('has its exits on the right in a tunnel for both directions, on the left in a bore', () => {
    const side = (l: RoadCentreline) => new Set(vertices(geometry(l), (k) => k === TUBE_KIND.exit).map(([x]) => Math.sign(x)));
    // (the line goes north: its right is the east)
    assert.deepEqual([...side(tunnel(1000))], [1]);
    assert.deepEqual([...side(tunnel(1000, { tunnel: { walkway: 0.9 } }))], [-1]);
    // a bore without room for a walkway has its panels flat on the wall
    assert.deepEqual([...side(tunnel(1000, { tunnel: { walkway: 0 } }))], [-1]);
  });
});
