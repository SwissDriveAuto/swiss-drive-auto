/** A fence of wire in panels, around an airport or a court: equal ones, each upright on the ground at its own place. */
import { CylinderGeometry, type BufferGeometry } from 'three';
import type { Foot, Rgb, StandingPart } from './object-catalog.ts';
import { shape, tube } from './object-shapes.ts';
import { netPiece } from './object-sports.ts';
import { coloured } from './street-furniture.ts';

/** The length of a panel, m; the fence starts anew where it turns by more than this, degrees. */
export const PANEL = 3;
const CORNER = 15;
const STEEL: Rgb = [0.2, 0.21, 0.21];

/** A panel of the fence along x: a post in its middle, two wires on top and the mesh. */
const panel = (height: number): { posts: BufferGeometry; net: BufferGeometry } => ({
  posts: shape(`posts ${height}`, () => [
    tube(0.035, 0.035, height + 0.5, -0.5, 5, STEEL),
    ...[height - 0.02, height - 0.3].map((y) => coloured(new CylinderGeometry(0.012, 0.012, PANEL, 3).rotateZ(Math.PI / 2).translate(0, y, 0), STEEL)),
  ]),
  net: shape(`net ${height}`, () => [netPiece([[-PANEL / 2, height - 0.3, 0], [-PANEL / 2, -0.3, 0], [PANEL / 2, -0.3, 0], [PANEL / 2, height - 0.3, 0]], [[0, height], [0, 0], [PANEL, 0], [PANEL, height]])]),
});

/** Where the panels of a fence stand, relative to its place: along `[x, z, x, z, …]`. `long`: of one panel, m. */
export function panelsOf(path: readonly number[], long = PANEL): Foot[] {
  const points = Array.from({ length: path.length / 2 }, (_, i) => [path[2 * i]!, path[2 * i + 1]!] as const);
  const legs = points.slice(1).flatMap((b, i) => {
    const a = points[i]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return length > 0.01 ? [{ a, b, length }] : [];
  });
  const runs: (typeof legs)[] = [];
  for (const leg of legs) {
    const last = runs.at(-1)?.at(-1);
    const straight = last && ((leg.b[0] - leg.a[0]) * (last.b[0] - last.a[0]) + (leg.b[1] - leg.a[1]) * (last.b[1] - last.a[1])) / (leg.length * last.length) > Math.cos((CORNER * Math.PI) / 180);
    if (straight) runs.at(-1)!.push(leg);
    else runs.push([leg]);
  }
  return runs.flatMap((run) => {
    const length = run.reduce((s, l) => s + l.length, 0);
    const at = (s: number): readonly [number, number] => {
      let i = 0;
      for (; i + 1 < run.length && s > run[i]!.length; i++) s -= run[i]!.length;
      const { a, b, length: whole } = run[i]!;
      const t = Math.min(1, s / whole);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    };
    // (they overlap a little, so that no gap is left)
    const n = Math.ceil(length / long - 0.05);
    return Array.from({ length: Math.max(1, n) }, (_, k): Foot => {
      const [p, q] = [at((k * length) / Math.max(1, n)), at(((k + 1) * length) / Math.max(1, n))];
      return { x: (p[0] + q[0]) / 2, z: (p[1] + q[1]) / 2, turn: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI };
    });
  });
}

/** The fence along `paths`, each `[x, z, x, z, …]` from its place. */
export function fenceParts(height: number, paths: readonly (readonly number[])[]): StandingPart[] {
  const [{ posts, net }, feet] = [panel(height), paths.flatMap((p) => panelsOf(p))];
  return [{ geometry: posts, material: 'solid', feet }, { geometry: net, material: 'net', feet }];
}
