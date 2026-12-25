/**
 * The closed racing helmet of the riders on road bikes, built in code: an original shape, no brand, no logo. A long round
 * shell with a chin bar, a dark wrap-round visor that mirrors the sky, vents, a small spoiler at the back and a painted
 * flash on each side. Nothing of a face shows. Its frame: origin in the middle of the head, y up, forward −z.
 */
import { BufferGeometry, Float32BufferAttribute, type Group, type Material } from 'three';
import type { BikeBuild } from './bike-model.ts';
import { skin, v3 } from './bike-parts.ts';
import { curve } from './car.ts';
import { mirrorSky } from './sky-mirror.ts';

/** The outline at a height: half the width, and how far it reaches to the front and to the back. */
const OUTLINE: readonly (readonly [y: number, side: number, front: number, back: number])[] = [
  [-0.138, 0.098, 0.128, 0.088],
  [-0.126, 0.112, 0.158, 0.108],
  [-0.09, 0.122, 0.181, 0.128],
  [-0.05, 0.128, 0.187, 0.146],
  [-0.015, 0.132, 0.177, 0.158],
  [0.02, 0.134, 0.169, 0.165],
  [0.055, 0.133, 0.16, 0.166],
  [0.09, 0.125, 0.142, 0.158],
  [0.12, 0.107, 0.114, 0.138],
  [0.145, 0.077, 0.077, 0.104],
  [0.16, 0.044, 0.042, 0.062],
  [0.166, 0.004, 0.004, 0.006],
];
const [side, front, back] = [1, 2, 3].map((i) => curve(OUTLINE.map((row) => [row[0], row[i]!]))) as [(y: number) => number, (y: number) => number, (y: number) => number];

/** The point of the shell at the height `y` and the angle `a` (0 in front, ±π behind, positive to the right), `out` m over it. */
function onShell(y: number, a: number, out = 0): ReturnType<typeof v3> {
  const [s, c] = [Math.sin(a), Math.cos(a)];
  const reach = c > 0 ? front(y) : back(y);
  return v3(s * (side(y) + out), y, -c * (reach + out));
}

/** A piece that lies on the shell: from `low` to `high` along the angles, `out` m over it, seen from outside. */
function patch(from: number, to: number, low: (t: number) => number, high: (t: number) => number, out: number, columns: number, rows: number): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= columns; i++) {
    const t = i / columns;
    for (let j = 0; j <= rows; j++) pos.push(...onShell(low(t) + ((high(t) - low(t)) * j) / rows, from + (to - from) * t, out).toArray());
  }
  for (let i = 0; i < columns; i++)
    for (let j = 0; j < rows; j++) {
      const a = i * (rows + 1) + j;
      const b = a + rows + 1;
      if (to > from) idx.push(a, a + 1, b, b, a + 1, b + 1);
      else idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Draws the helmet into `group`. `shell` is its colour, `flash` that of the sides, `black` that of the seal and the vents. `peak`: with a peak over the visor in place of the spoiler, as on a motocross bike. */
export function racingHelmet({ parts: p, phong }: Pick<BikeBuild, 'parts' | 'phong'>, group: Group, colours: { shell: number; flash: number }, black: Material, peak = false): void {
  const shell = phong(colours.shell, 110, 0xaaaaaa);
  const flash = phong(colours.flash, 110, 0xaaaaaa);
  const visor = phong(0x0c1016, 140, 0xb8ccdc);
  mirrorSky(visor, 0.12, 0.75);

  const around = 28;
  p.add(group, skin(OUTLINE.map(([y]) => Array.from({ length: around }, (_, i) => onShell(y, (i / around) * Math.PI * 2)))), shell);
  // the lining at the neck
  p.add(group, skin([-0.142, -0.13].map((y) => Array.from({ length: 16 }, (_, i) => onShell(-0.138, (i / 16) * Math.PI * 2, y < -0.14 ? -0.02 : 0.003).setY(y)))), black);

  // the visor in its dark seal: high in front, lower and rounded at its ends beside the temples
  const eye = (grow: number, out: number, mat: Material) => {
    const end = 1.32 + grow * 6;
    const round = (t: number) => Math.sqrt(Math.max(0, 1 - Math.abs(2 * t - 1) ** 5));
    p.add(group, patch(-end, end, (t) => 0.026 - (0.054 + grow) * round(t), (t) => 0.026 + (0.052 + grow) * round(t), out, 24, 5), mat);
  };
  eye(0.007, 0.0015, black);
  eye(0, 0.004, visor);

  for (const s of [-1, 1]) {
    // the flash: from the chin bar under the visor, widening to the back
    p.add(group, patch(s * 0.5, s * Math.PI, (t) => -0.098 + 0.075 * t, (t) => -0.088 + 0.045 * Math.sin(Math.min(1, t * 1.6) * 1.57) + 0.075 * t, 0.002, 16, 2), flash);
    // the pivot of the visor, the vents on the forehead
    p.add(group, patch(s * 1.44, s * 1.6, () => 0.016, () => 0.038, 0.007, 3, 2), black);
    p.add(group, patch(s * 0.22, s * 0.42, () => 0.1, (t) => 0.114 - 0.008 * t, 0.003, 3, 1), black);
  }
  // one small vent low in the chin bar: slots beside each other there look like a mouth
  p.add(group, patch(-0.2, 0.2, (t) => -0.112 + 0.02 * (t - 0.5) ** 2, () => -0.098, 0.002, 6, 1), black);

  if (peak) {
    /** Across the peak `forward` m in front of the shell, `h` m thick, a little arched. */
    const across = (forward: number, y: number, width: number, h: number) => {
      const row = (lift: number) => Array.from({ length: 9 }, (_, i) => {
        const x = i / 4 - 1;
        return v3(x * width, y - 0.022 * x * x + lift, -front(0.1) * (1 - 0.3 * x * x) - forward * (1 - 0.12 * x * x));
      });
      return [...row(h), ...row(0).toReversed()];
    };
    p.add(group, skin([across(-0.03, 0.09, 0.105, 0.02), across(0.06, 0.112, 0.1, 0.01), across(0.125, 0.112, 0.082, 0.006)]), flash);
    return;
  }
  // the spoiler: a lip that leaves the shell at the back
  const lip = (y: number, out: number) => Array.from({ length: 9 }, (_, i) => {
    const t = i / 4 - 1;
    return onShell(y, Math.PI + t * 0.75, out < 0 ? out : (out + 0.012) * (1 - t * t) - 0.012);
  });
  const ring = (top: number, low: number, out: number) => [...lip(top, out), ...lip(low, out).toReversed()];
  p.add(group, skin([ring(0.084, 0.04, -0.012), ring(0.07, 0.044, 0.02), ring(0.058, 0.049, 0.036)]), shell);
}
