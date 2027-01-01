/**
 * The picture on the cards of the grass (grass.ts): four bunches of blades side by side, each drawn blade by blade:
 * the mown lawn, a meadow, a meadow with its ears, and one in flower. Drawn once by the game itself, no file.
 *
 * In the channels: red the light (0.5 is that of the whole bunch), green how dry or yellow, blue the petals, alpha the
 * cover. What is empty has the mean of the blades, so the smaller versions of the picture get no dark edges.
 */
import { ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, UnsignedByteType } from 'three';
import { hash } from './procedural.ts';

/** The side of one bunch, pixels, and how many there are. */
export const BUNCH = 256;
export const BUNCHES = 4;

interface Blade {
  /** Where it starts, how far its tip is to the side, its height, and its width at the root, in sides of the picture. */
  x: number;
  lean: number;
  height: number;
  width: number;
  light: number;
  dry: number;
}

/** The blades of bunch `k`, those behind first. */
function bladesOf(k: number): Blade[] {
  const r = (i: number, s: number): number => hash(i, k, 1301 + s);
  const count = [54, 40, 30, 34][k]!;
  const out: Blade[] = [];
  for (let i = 0; i < count; i++) {
    const front = i / count;
    // the bunch is higher in its middle
    const x = 0.07 + 0.86 * r(i, 0);
    const middle = 1 - Math.abs(2 * x - 1) ** 2;
    const long = k === 0 ? 0.6 + 0.3 * r(i, 1) : 0.3 + 0.62 * r(i, 1) ** 0.8;
    const height = Math.min(0.97, long * (0.72 + 0.28 * middle));
    const lean = (k === 0 ? 0.16 : 0.34) * (r(i, 2) - 0.5) * 2 * height + 0.12 * (x - 0.5);
    out.push({ x, lean: Math.max(0.015 - x, Math.min(0.985 - x, lean)), height, width: (k === 0 ? 0.026 : 0.03) * (0.7 + 0.6 * r(i, 3)), light: 0.3 + 0.32 * front + 0.16 * (r(i, 4) - 0.5), dry: r(i, 5) < 0.12 ? 0.75 : 0.18 + 0.3 * r(i, 6) });
  }
  return out;
}

/** The grass as RGBA bytes, `BUNCH × BUNCHES` wide and `BUNCH` high, the roots in the first row. */
export function grassPicture(): Uint8Array {
  const W = BUNCH * BUNCHES;
  const light = new Float32Array(W * BUNCH);
  const dry = new Float32Array(W * BUNCH);
  const petal = new Float32Array(W * BUNCH);
  const cover = new Float32Array(W * BUNCH);
  const put = (at: number, c: number, l: number, d: number, p: number): void => {
    light[at] = light[at]! * (1 - c) + l * c;
    dry[at] = dry[at]! * (1 - c) + d * c;
    petal[at] = petal[at]! * (1 - c) + p * c;
    cover[at] = cover[at]! + c * (1 - cover[at]!);
  };
  /** A stroke from the root of bunch `k` upwards: `half(t)` its half width in pixels at the share `t` of its height. */
  const stroke = (k: number, b: Blade, half: (t: number) => number, p = 0): void => {
    const top = Math.min(BUNCH - 2, Math.round(b.height * BUNCH));
    for (let y = 0; y < top; y++) {
      const t = y / top;
      const w = half(t);
      const middle = (b.x + b.lean * t * t) * BUNCH;
      for (let x = Math.max(0, Math.floor(middle - w)); x <= Math.min(BUNCH - 1, Math.floor(middle + w)); x++) {
        const c = Math.min(1, Math.min(middle + w, x + 1) - Math.max(middle - w, x));
        // one side of the fold in the light, the root in the shade of the others (less so on a short lawn)
        if (c > 0) put(y * W + k * BUNCH + x, c, b.light * (k === 0 ? 0.72 + 0.42 * t : 0.5 + 0.7 * t) * (x + 0.5 > middle ? 1.12 : 0.92), b.dry, p);
      }
    }
  };
  /** A disc of the picture, `r` in pixels, `wave`: how deep the gaps between its petals are. */
  const disc = (k: number, cx: number, cy: number, r: number, petals: number, l: number, d: number, p: number): void => {
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(BUNCH - 1, cy + r); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(BUNCH - 1, cx + r); x++) {
        // (seen from the side and above: flatter than wide)
        const [dx, dy] = [x + 0.5 - cx, (y + 0.5 - cy) * 1.45];
        const reach = r * (petals ? 0.82 + 0.18 * Math.cos(petals * Math.atan2(dy, dx)) : 1);
        const c = Math.max(0, Math.min(1, reach - Math.hypot(dx, dy) + 0.5));
        if (c > 0) put(y * W + k * BUNCH + x, c, l * (0.85 + (0.3 * dy) / r), d, p);
      }
  };
  for (let k = 0; k < BUNCHES; k++) {
    const r = (i: number, s: number): number => hash(i, k, 1401 + s);
    for (const b of bladesOf(k)) stroke(k, b, (t) => Math.max(0.45, 0.5 * b.width * BUNCH * (1 - t ** 1.7)));
    // the ears of a meadow, on thin stems over the blades
    if (k === 2)
      for (let i = 0; i < 9; i++) {
        const b: Blade = { x: 0.14 + 0.72 * r(i, 0), lean: 0.2 * (r(i, 1) - 0.5), height: 0.76 + 0.2 * r(i, 2), width: 0, light: 0.6 + 0.12 * r(i, 3), dry: 0.85 };
        stroke(k, b, (t) => (t < 0.72 ? 0.8 : 0.8 + (1.9 + 0.9 * Math.sin(140 * t)) * Math.sin(((t - 0.72) / 0.28) * Math.PI) ** 0.7));
      }
    // the flowers of the last one: petals, and what they stand around
    if (k === 3)
      for (let i = 0; i < 3; i++) {
        const b: Blade = { x: 0.2 + 0.28 * i + 0.14 * (r(i, 0) - 0.5), lean: 0.16 * (r(i, 1) - 0.5), height: 0.56 + 0.34 * r(i, 2), width: 0, light: 0.5, dry: 0.3 };
        stroke(k, b, () => 0.9);
        const [cx, cy] = [(b.x + b.lean) * BUNCH, b.height * BUNCH];
        disc(k, cx, cy, 13 + 4 * r(i, 3), 11, 0.62, 0.2, 1);
        disc(k, cx, cy + 1, 4.6, 0, 0.6, 1, 0.5);
      }
  }
  const out = new Uint8Array(W * BUNCH * 4);
  for (let i = 0; i < cover.length; i++) {
    const c = cover[i]!;
    // (what was painted over nothing is thinner by its cover)
    const of = (v: number, empty: number): number => Math.round(255 * Math.max(0, Math.min(1, c > 0.004 ? v / c : empty)));
    out[i * 4] = of(light[i]!, 0.46);
    out[i * 4 + 1] = of(dry[i]!, 0.3);
    out[i * 4 + 2] = of(petal[i]!, 0);
    out[i * 4 + 3] = Math.round(255 * c);
  }
  return out;
}

let picture: DataTexture | undefined;

/** The texture of `grassPicture`, one for all (it stays for the next game on the page). */
export function grassTexture(): DataTexture {
  if (picture) return picture;
  const t = new DataTexture(grassPicture(), BUNCH * BUNCHES, BUNCH, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 2;
  t.colorSpace = NoColorSpace;
  t.needsUpdate = true;
  return (picture = t);
}
