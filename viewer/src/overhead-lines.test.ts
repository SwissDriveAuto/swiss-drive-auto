import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mesh } from 'three';
import { RAILS_FORMAT, RAILS_VERSION, type RailPath, type RailsFile } from '../../tools/map/world/rails-format.ts';
import { isTram, lineGeometry, OverheadLines, poleAt, WIRE, type LineSource } from './overhead-lines.ts';
import { RAIL_TOP, RailNet } from './rail-paths.ts';
import { trackTiles } from './rail-tracks.ts';

/** Straight tracks along x at the given z, from 10 m to 110 m, in a street. */
const net = (...at: number[]): RailNet => {
  const path = (z: number): RailPath => ({ points: [1000, 40000, 100 * z, 11000, 40000, 100 * z], kind: 'main', spans: [[0, 100, 'street']], switches: [] });
  return new RailNet([{ format: RAILS_FORMAT, version: RAILS_VERSION, x0: 0, z0: 0, paths: at.map(path), stations: [] } as unknown as RailsFile]);
};
/** Land with a road between two distances to the south of the first track. */
const land = (from: number, to: number): LineSource => ({ ground: (_x, z) => ({ paved: 1, clear: z < from ? from - z : z > to ? z - to : -1 }), terrain: () => 400 });
const piecesOf = (n: RailNet): number[] => n.tracks.flatMap((t) => [t.x[0]!, t.z[0]!, t.x[1]!, t.z[1]!]);

test('the tracks of a tram lie in streets, those of a railway only at its crossings', () => {
  assert.equal(isTram({ length: 1000, spans: [[100, 110, 'street'], [500, 512, 'street']] }), false);
  assert.equal(isTram({ length: 900, spans: [[0, 300, 'street'], [300, 340, 'bridge'], [340, 700, 'street']] }), true);
});

test('a pole stands where there is room nearest to its track: not on a road, not on another track', () => {
  const one = net(20);
  assert.equal(poleAt(one.tracks[0]!, 30, piecesOf(one), land(23, 30))!.off, 2);
  // the road begins 1.5 m beside the track, and on the other side there is a second track
  const two = net(20, 16.6);
  const pole = poleAt(two.tracks[0]!, 30, piecesOf(two), land(21.5, 32))!;
  assert.equal(pole.off, -5.5);
  assert.equal(pole.foot, 400);
  assert.equal(poleAt(two.tracks[0]!, 30, piecesOf(two), { ground: () => ({ paved: 1, clear: 0.1 }), terrain: () => 400 }), null, 'no room');
  assert.equal(poleAt(two.tracks[0]!, 30, piecesOf(two), { ground: () => undefined, terrain: () => 400 }), undefined, 'not known yet');
  const bridge = { ...one.tracks[0]!, spans: [[0, 100, 'bridge']] as RailPath['spans'] };
  assert.equal(poleAt(bridge, 30, piecesOf(one), land(23, 30)), null, 'none beside a bridge');
});

test('the wire runs over the track, and every 30 m a pole holds it', () => {
  const n = net(20);
  const tile = [...trackTiles(n).values()].find((t) => t.x === 0)!;
  const { poles, wires } = lineGeometry(tile, piecesOf(n), land(23, 30))!;
  const p = poles!.getAttribute('position');
  const nor = poles!.getAttribute('normal');
  const feet = new Set<number>();
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 400) feet.add(Math.round(p.getX(i) / 10) * 10);
  assert.deepEqual([...feet].sort((a, b) => a - b), [10, 40, 70, 100], 'at 0, 30, 60 and 90 m along the track');
  // every face looks away from the axis of its tube
  const index = poles!.getIndex()!;
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index.getX(t + k)) as [number, number, number];
    const [ux, uy, uz] = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)];
    const [vx, vy, vz] = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)];
    const out = (uy * vz - uz * vy) * (nor.getX(a) + nor.getX(c)) + (uz * vx - ux * vz) * (nor.getY(a) + nor.getY(c)) + (ux * vy - uy * vx) * (nor.getZ(a) + nor.getZ(c));
    assert.ok(out > 0, `face ${t / 3}`);
  }
  // the first strips are the contact wire, at its height over the rails
  const w = wires!.getAttribute('position');
  assert.ok(Math.abs(w.getY(0) - (400 - 0.28 + RAIL_TOP + WIRE)) < 1e-3, `${w.getY(0)}`);
  assert.equal(wires!.getAttribute('vtAlong').itemSize, 4);
  assert.equal(lineGeometry(tile, piecesOf(n), { ground: () => undefined, terrain: () => undefined }), undefined, 'waits for the land');
});

test('tracks side by side share their poles', () => {
  // (the second one is laid out from the other end)
  const n = net(20, 16.6);
  const back = n.tracks[1]!;
  for (const v of [back.x, back.z]) v.reverse();
  const tile = [...trackTiles(n).values()].find((t) => t.x === 0)!;
  const p = lineGeometry(tile, piecesOf(n), land(23, 30))!.poles!.getAttribute('position');
  const feet = new Set<string>();
  let across = 0;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) < 400) feet.add(`${Math.round(p.getX(i) / 10)} ${Math.round(p.getZ(i))}`);
    across = Math.min(across, p.getZ(i) - 20);
  }
  assert.deepEqual([...feet].map((f) => f.split(' ')[1]), feet.size === 4 ? ['22', '22', '22', '22'] : [], [...feet].join());
  assert.ok(Math.abs(across - (16.6 - 20 - 0.35)) < 0.1, `an arm reaches over the second track: ${across}`);
});

test('the lines stand near the camera at medium and high, once the land is known, and go with the switch', () => {
  const lines = new OverheadLines(() => {});
  lines.grow(net(20, 16.6));
  assert.equal(lines.count.tiles, 1);
  const eye = [{ x: 50, z: 50 }];
  lines.update(eye, 'high', { ground: () => undefined, terrain: () => undefined });
  assert.equal(lines.count.shown, 0);
  lines.update([{ x: 90, z: 50 }], 'high', land(23, 30));
  assert.equal(lines.count.shown, 1);
  const kinds = lines.root.children[0]!.children.map((m) => ((m as Mesh).material as { name: string }).name);
  assert.deepEqual(kinds, ['overhead-poles', 'overhead-wires']);
  const west = new OverheadLines(() => {});
  west.grow(net(-20));
  west.update([{ x: 90, z: -50 }], 'high', land(23, 30));
  assert.equal(west.root.children[0]!.children[0]!.matrix.elements[14], -256, 'in its tile');
  lines.update([{ x: 90, z: 50 }], 'low', land(23, 30));
  assert.equal(lines.count.shown, 0, 'none at low');
  lines.update([{ x: 90, z: 50 }], 'medium', land(23, 30));
  assert.equal(lines.count.shown, 1);
  lines.update([{ x: 90, z: 50 }], 'medium', land(23, 30), false);
  assert.equal(lines.count.shown, 0, 'switched off');
  lines.update([{ x: 90, z: 50 }], 'medium', land(23, 30));
  lines.update([{ x: 900, z: 50 }], 'medium', land(23, 30));
  assert.equal(lines.count.shown, 0, 'far away');
  lines.dispose();
});
