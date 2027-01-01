/**
 * The picture of a railway's bed: crushed stone with concrete sleepers across it, each with the two plates that hold the
 * rails. It repeats along the track (v) after `REPEAT` m, and lies over the bed once from foot to foot (u). Drawn row by
 * row, so it can be spread over many frames. Pure: no three.js.
 */
import { hash } from './procedural.ts';

/** Metres along the track of one repeat (8 sleepers), and how far the bed goes to each side, m. */
export const REPEAT = 4.8;
const SLEEPERS = 8;
/** The middle of a rail of the standard gauge, m from the middle of the track. */
const RAIL_AT = 0.754;
const SLEEPER = { half: 1.25, width: 0.26 } as const;
const PLATE = { half: 0.15, width: 0.16 } as const;

/** Stones to a side of the picture, and the sides of each. */
const STONES = 76;
const SIDES = 5;
/** So much of a stone, from its middle, is its flat top. */
const FLAT = 0.42;
/** Where the light comes from in the picture; the sides of the stones are bright or dark by it. */
const LIGHT = [0.55, -0.83] as const;

interface Stones {
  /** The middles in the squares, by square. */
  at: Float32Array;
  /** Each side: its direction and one over its distance from the middle. */
  sides: Float32Array;
  /** How high each lies, and its colour. */
  up: Float32Array;
  rgb: Float32Array;
}

let made: Stones | undefined;

/** The stones, the same in every picture. */
function stones(): Stones {
  if (made) return made;
  const n = STONES * STONES;
  const s: Stones = { at: new Float32Array(2 * n), sides: new Float32Array(3 * SIDES * n), up: new Float32Array(n), rgb: new Float32Array(3 * n) };
  for (let i = 0; i < n; i++) {
    const [x, y] = [i % STONES, Math.floor(i / STONES)];
    const r = (k: number): number => hash(x, y, 40 + k);
    s.at[2 * i] = 0.5 + (r(0) - 0.5) * 0.8;
    s.at[2 * i + 1] = 0.5 + (r(1) - 0.5) * 0.8;
    s.up[i] = r(2);
    const turn = r(3) * Math.PI * 2;
    const size = 0.56 + 0.34 * r(4);
    for (let k = 0; k < SIDES; k++) {
      const a = turn + ((k + 0.5 * r(5 + k)) / SIDES) * Math.PI * 2;
      s.sides.set([Math.cos(a), Math.sin(a), 1 / (size * (0.78 + 0.3 * r(10 + k)))], 3 * (i * SIDES + k));
    }
    // grey ones, some brown, some pale
    const light = 0.62 + 0.5 * r(15) ** 1.4;
    const warm = r(16) < 0.3 ? 0.9 : 0.35;
    s.rgb.set([light * (1 + 0.06 * warm), light, light * (1 - 0.13 * warm)], 3 * i);
  }
  return (made = s);
}

/** The colour and the height of the stones at (x, y), in squares; into `out`. */
function stoneAt(s: Stones, x: number, y: number, out: number[]): void {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  let high = -1;
  out[0] = out[1] = out[2] = 0.16;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const c = ((iy + j + STONES) % STONES) * STONES + ((ix + i + STONES) % STONES);
      const dx = x - ix - i - s.at[2 * c]!;
      const dy = y - iy - j - s.at[2 * c + 1]!;
      let far = 0;
      let side = 0;
      for (let k = 0; k < SIDES; k++) {
        const o = 3 * (c * SIDES + k);
        const d = (dx * s.sides[o]! + dy * s.sides[o + 1]!) * s.sides[o + 2]!;
        if (d > far) {
          far = d;
          side = o;
        }
      }
      if (far >= 1) continue;
      const h = s.up[c]! + 0.9 * (1 - Math.max(far, FLAT));
      if (h <= high) continue;
      high = h;
      const lit = far < FLAT ? 1 : 0.8 + 0.34 * (s.sides[side]! * LIGHT[0] + s.sides[side + 1]! * LIGHT[1]);
      // (what lies deep between others gets less light)
      const l = lit * (0.55 + 0.45 * Math.min(1, h));
      for (let k = 0; k < 3; k++) out[k] = s.rgb[3 * c + k]! * l;
    }
  out[3] = high;
}

/** Draws row `j` of the picture of `n` × `n` texels, `across` m wide, into `data` (RGBA, display colours). */
export function bedRow(data: Uint8Array, n: number, j: number, across: number): void {
  const s = stones();
  const at = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    let [red, green, blue] = [0, 0, 0];
    // two samples: the stones are only a few texels wide
    for (let k = 0; k < 2; k++) {
      const [u, v] = [(i + 0.25 + 0.5 * k) / n, (j + 0.25 + 0.5 * k) / n];
      const x = Math.abs(u - 0.5) * across;
      const along = v * SLEEPERS;
      const sleeper = Math.floor(along);
      const y = Math.abs(along - sleeper - 0.5) * (REPEAT / SLEEPERS);
      stoneAt(s, u * STONES, v * STONES, at);
      // brown dust of the brakes and the rails, most beside them
      const dust = Math.exp(-(((x - RAIL_AT) / 0.33) ** 2));
      let [r, g, b] = [158 * at[0]! * (1 - 0.14 * dust), 152 * at[1]! * (1 - 0.23 * dust), 144 * at[2]! * (1 - 0.32 * dust)];
      // a stone here and there lies on the edge of a sleeper
      const edge = Math.min(SLEEPER.width / 2 - y, SLEEPER.half - x);
      if (edge > (at[3]! > 1.25 ? 0.035 : 0)) {
        const old = 0.86 + 0.2 * hash(sleeper, 11, 2) + 0.05 * (hash(i, j, 4) - 0.5) - 0.14 * dust - (edge < 0.02 ? 0.22 : 0);
        [r, g, b] = [158 * old, (155 - 7 * dust) * old, (148 - 16 * dust) * old];
        const p = Math.max(Math.abs(x - RAIL_AT) / PLATE.half, y / (PLATE.width / 2));
        // the plate, and the clips on both sides of the rail
        if (p < 1) [r, g, b] = Math.abs(Math.abs(x - RAIL_AT) - 0.105) < 0.028 && y < 0.045 ? [58, 47, 40] : [92, 80, 70];
      }
      red += r / 2;
      green += g / 2;
      blue += b / 2;
    }
    data.set([Math.min(255, red), Math.min(255, green), Math.min(255, blue), 255], (j * n + i) * 4);
  }
}
