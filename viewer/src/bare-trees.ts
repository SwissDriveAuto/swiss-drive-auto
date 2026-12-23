/**
 * The broadleaf tree in winter, without leaves: what trees.ts (3D trees) and
 * tree-impostors.ts (far cards) draw instead of the leafy crown. All made in
 * code, from the same masses of leaves (`CROWN_LOBES`) the summer crown has,
 * so a tree keeps its trunk, height and width in every season.
 *
 * - **Crown** (`bareCrown`): a leader that carries on the trunk, a limb into
 *   every mass of leaves, and sprays of twigs that grow from the limbs to
 *   the rim of the crown; fewer and wider sprays for the shapes farther
 *   away, with about the same cover.
 * - **Spray** (`sprayStrokes`): one branch with its side twigs, drawn once
 *   into a small texture (`bareTwigTexture`) for the cards of the 3D trees.
 *   A card keeps the direction its branch grows in and only rolls about it
 *   towards the eye.
 * - **Painter** (`paintStrokes`): draws tapered strokes with their depth into
 *   a picture; the spray's texture and the far card's pictures both come
 *   from it, so near and far trees have the same twigs.
 * - **Alpha:** twigs are thinner than a pixel from a few tens of metres on.
 *   Their pictures keep the true share of each texel that is covered (no
 *   sharpening in the smaller mip levels), and `BARE_ALPHA_GLSL` turns that
 *   share into a soft crown, so nothing flickers in the distance.
 */
import { ClampToEdgeWrapping, Vector3, type DataTexture } from 'three';
import { byte, hash, tilingTexture } from './procedural.ts';

/** x, y, z, radius of a point along a branch, m. */
export type BranchPoint = readonly [number, number, number, number];
/** Centre x, y, z and radius of a mass of leaves (trees.ts `CROWN_LOBES`). */
export type Lobe = readonly [number, number, number, number];

/** A spray of twigs: where it leaves its branch, its direction (unit), its length and width, m, and its brightness. */
export interface Spray {
  base: Vector3;
  axis: Vector3;
  length: number;
  width: number;
  shade: number;
}

/** The branches of a bare crown: thick ones as lines of points, the rest as sprays. */
export interface BareCrown {
  /** Carries on the trunk to the top of the crown. */
  leader: readonly BranchPoint[];
  /** One per mass of leaves beside the leader (none for the far shape: they are thinner than a pixel there). */
  limbs: readonly (readonly BranchPoint[])[];
  sprays: readonly Spray[];
}

/** Colour (linear) of twigs and limbs at a brightness: grey-brown. */
export const twigColour = (shade: number): [number, number, number] => [0.092 * shade, 0.076 * shade, 0.061 * shade];

/** The leader, from the top of the trunk (trees.ts `broadleafGeometry`). */
const LEADER: readonly BranchPoint[] = [
  [0, 5.4, 0, 0.2],
  [0.18, 7.7, -0.12, 0.13],
  [-0.06, 9.8, 0.05, 0.07],
  [0.2, 11.9, -0.4, 0.025],
];

/** The point of the trunk or the leader at a height. */
function stemAt(y: number): Vector3 {
  if (y <= LEADER[0]![1]) return new Vector3(0, y, 0);
  for (let i = 1; i < LEADER.length; i++) {
    const [x0, y0, z0] = LEADER[i - 1]!;
    const [x1, y1, z1] = LEADER[i]!;
    if (y <= y1) return new Vector3(x0, y0, z0).lerp(new Vector3(x1, y1, z1), (y - y0) / (y1 - y0));
  }
  const [x, top, z] = LEADER[LEADER.length - 1]!;
  return new Vector3(x, top, z);
}

/** Per detail (trees.ts `TreeDetail`): sprays per mass of leaves, their width, × their length, and their length, × what reaches the rim. */
const SPRAYS = [
  { count: 8, width: 0.85, reach: 1 },
  { count: 5, width: 1.15, reach: 1.04 },
  { count: 2, width: 2.25, reach: 1.15 },
] as const;

/** The bare crown inside the masses of leaves `lobes`, for one detail of the 3D trees (0 near … 2 far). */
export function bareCrown(lobes: readonly Lobe[], detail: 0 | 1 | 2 = 0): BareCrown {
  const { count, width, reach } = SPRAYS[detail];
  const limbs: BranchPoint[][] = [];
  const sprays: Spray[] = [];
  lobes.forEach(([x, y, z, r], l) => {
    const centre = new Vector3(x, y, z);
    const out = Math.hypot(x, z);
    if (out > 0.6 && detail < 2) {
      // a limb leaves the stem well below its mass, runs out, then turns up into it
      const from = stemAt(Math.min(9.4, Math.max(3.7, y - 0.7 * out - 1.3)));
      const mid = from.clone().lerp(centre, 0.55).add(new Vector3(0, -0.12 * out, 0));
      const tip = centre.clone().add(new Vector3(x / out, 0.9, z / out).multiplyScalar(0.3 * r));
      const thick = 0.075 + 0.02 * r;
      limbs.push([
        [from.x, from.y, from.z, thick],
        [mid.x, mid.y, mid.z, thick * 0.65],
        [tip.x, tip.y, tip.z, thick * 0.22],
      ]);
    }
    for (let i = 0; i < count; i++) {
      // spread evenly over the mass (a spiral), a little uneven; twigs grow outwards and up
      const u = count === 2 ? 0.45 - 0.7 * i : 1 - (2 * (i + 0.5)) / count;
      const a = i * 2.39996 + l * 1.7 + 0.7 * hash(i, l, 971);
      const s = Math.sqrt(1 - u * u);
      const axis = new Vector3(s * Math.cos(a), u, s * Math.sin(a));
      const base = centre.clone().addScaledVector(axis, (0.05 + 0.2 * hash(i, l, 973)) * r);
      if (out > 0.6) axis.add(new Vector3(x / out, 0, z / out).multiplyScalar(0.35));
      axis.y += 0.45;
      axis.normalize();
      // as long as the way to the rim of the mass
      const o = base.clone().sub(centre);
      const b = o.dot(axis);
      const rim = r * (1.1 + 0.12 * hash(i, l, 977));
      const length = (Math.sqrt(Math.max(0, b * b - o.lengthSq() + rim * rim)) - b) * reach;
      sprays.push({ base, axis, length, width: length * width, shade: 0.8 + 0.4 * hash(i, l, 979) });
    }
  });
  return { leader: LEADER, limbs, sprays };
}

// ------------------------------------------------------------------ the spray

/** A tapered line in a picture: its ends (across, up, towards the viewer) with their radii, its brightness and the normal it is lit with. */
export interface Stroke {
  a: BranchPoint;
  b: BranchPoint;
  shade: number;
  normal: readonly [number, number, number];
}

const TOWARDS_VIEWER = [0, 0, 1] as const;
/** The spray is drawn for a branch this long, m: sets how thick its twigs are. */
const SPRAY_LENGTH = 2.4;

/** Radius of the thinnest twigs, a share of the spray's length: about a texel wide. */
const THINNEST = 0.0021;

/** One spray in its card's frame: x −0.5 … 0.5 across, y 0 (its foot) … 1 (its tip); radii are shares of its length. */
export function sprayStrokes(): Stroke[] {
  const out: Stroke[] = [];
  let n = 0;
  const rnd = () => hash(n++, 7, 983);
  /** A twig from (x, y) at `angle` from the upright, bending on its way, with side twigs on alternating sides. */
  const grow = (x: number, y: number, angle: number, length: number, radius: number, level: number): void => {
    const steps = [11, 7, 4, 2][level]!;
    const step = length / steps;
    let side = rnd() < 0.5 ? -1 : 1;
    const bend = (rnd() - 0.5) * 0.5;
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      // twigs wander a little and turn up towards the light
      angle += bend / steps + (rnd() - 0.5) * 0.24 - angle * 0.05;
      const nx = x + Math.sin(angle) * step;
      const ny = y + Math.cos(angle) * step;
      const at = (k: number) => Math.max(THINNEST, radius * (1 - 0.72 * k));
      // nothing beyond the card
      if (Math.abs(nx) > 0.485 || ny > 0.985 || ny < 0.01) return;
      out.push({ a: [x, y, 0, at(t)], b: [nx, ny, 0, at(t + 1 / steps)], shade: 0.8 + 0.4 * rnd(), normal: TOWARDS_VIEWER });
      x = nx;
      y = ny;
      if (level < 3) {
        grow(x, y, angle + side * (0.55 + 0.45 * rnd()), length * [0.6, 0.45, 0.5][level]! * (1 - 0.55 * t) * (0.75 + 0.5 * rnd()), at(t) * 0.58, level + 1);
        side = -side;
      }
    }
  };
  grow(0, 0, 0, 0.98, 0.03 / SPRAY_LENGTH, 0);
  return out;
}

// ------------------------------------------------------------------ the painter

/** A square picture of strokes: per pixel (rows top-down) the share covered and, of the covered part, the mean brightness and normal (unit, or 0 where nothing is). */
export interface Painting {
  size: number;
  cover: Float32Array;
  shade: Float32Array;
  normal: Float32Array;
}

/** Draws strokes, the nearest in front, into a square picture `metres` wide whose lower middle is at x 0, y `bottom`; `samples` per pixel and axis. */
export function paintStrokes(strokes: readonly Stroke[], size: number, metres: number, bottom: number, samples: number): Painting {
  const n = size * samples;
  const scale = n / metres;
  const depth = new Float32Array(n * n).fill(-Infinity);
  const hit = new Int32Array(n * n).fill(-1);
  strokes.forEach(({ a, b }, s) => {
    const ax = a[0] * scale + n / 2;
    const ay = n - (a[1] - bottom) * scale;
    const bx = b[0] * scale + n / 2;
    const by = n - (b[1] - bottom) * scale;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const r = Math.max(a[3], b[3]) * scale;
    const x1 = Math.min(n - 1, Math.floor(Math.max(ax, bx) + r));
    const y1 = Math.min(n - 1, Math.floor(Math.max(ay, by) + r));
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r)); y <= y1; y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r)); x <= x1; x++) {
        const px = x + 0.5 - ax;
        const py = y + 0.5 - ay;
        const t = len2 ? Math.min(1, Math.max(0, (px * dx + py * dy) / len2)) : 0;
        const q = (a[3] + (b[3] - a[3]) * t) * scale;
        if ((px - t * dx) ** 2 + (py - t * dy) ** 2 > q * q) continue;
        const z = a[2] + (b[2] - a[2]) * t;
        const o = y * n + x;
        if (z <= depth[o]!) continue;
        depth[o] = z;
        hit[o] = s;
      }
  });
  const out: Painting = { size, cover: new Float32Array(size * size), shade: new Float32Array(size * size), normal: new Float32Array(size * size * 3) };
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const s = hit[y * n + x]!;
      if (s < 0) continue;
      const o = Math.floor(y / samples) * size + Math.floor(x / samples);
      const { shade, normal } = strokes[s]!;
      out.cover[o]!++;
      out.shade[o]! += shade;
      for (let k = 0; k < 3; k++) out.normal[o * 3 + k]! += normal[k]!;
    }
  for (let o = 0; o < size * size; o++) {
    const c = out.cover[o]!;
    if (!c) continue;
    out.cover[o] = c / (samples * samples);
    out.shade[o]! /= c;
    const l = Math.hypot(out.normal[o * 3]!, out.normal[o * 3 + 1]!, out.normal[o * 3 + 2]!) || 1;
    for (let k = 0; k < 3; k++) out.normal[o * 3 + k]! /= l;
  }
  return out;
}

/** The strokes of a whole bare crown seen from the side (viewer at +z, picture y up) or from above (viewer at +y, picture y to −z), each spray rolled towards the viewer as its card is. */
export function crownStrokes(crown: BareCrown, top: boolean): Stroke[] {
  const view = (v: Vector3): [number, number, number] => (top ? [v.x, -v.z, v.y] : [v.x, v.y, v.z]);
  const toViewer = top ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
  const out: Stroke[] = [];
  for (const branch of [crown.leader, ...crown.limbs])
    for (let i = 1; i < branch.length; i++) {
      const [a, b] = [branch[i - 1]!, branch[i]!];
      const normal = view(new Vector3((a[0] + b[0]) / 2, 1, (a[2] + b[2]) / 2).normalize());
      out.push({ a: [...view(new Vector3(a[0], a[1], a[2])), a[3]], b: [...view(new Vector3(b[0], b[1], b[2])), b[3]], shade: 0.9, normal });
    }
  const twigs = sprayStrokes();
  for (const s of crown.sprays) {
    const side = new Vector3().crossVectors(s.axis, toViewer).normalize();
    const normal = view(s.axis);
    const place = ([x, y, , r]: BranchPoint): BranchPoint => [...view(s.base.clone().addScaledVector(side, x * s.width).addScaledVector(s.axis, y * s.length)), (r * (s.width + s.length)) / 2];
    for (const t of twigs) out.push({ a: place(t.a), b: place(t.b), shade: t.shade * s.shade, normal });
  }
  return out;
}

// ------------------------------------------------------------------ the texture

/** Side of the spray's texture, px. */
export const SPRAY_SIZE = 256;

/** The spray on its card. R: brightness of the twigs, × 0.5; A: the share covered, true in every mip level. Rows run bottom-up (uv y = 0 is the foot). */
export function bareTwigTexture(): DataTexture {
  const n = SPRAY_SIZE;
  const p = paintStrokes(sprayStrokes(), n, 1, 0, 4);
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const o = (n - 1 - y) * n + x;
      // the gaps carry the mean brightness, so filtering does not darken the twigs
      data.set([byte(p.cover[o]! ? p.shade[o]! / 2 : 0.5), 128, 128, byte(p.cover[o]!)], (y * n + x) * 4);
    }
  const tex = tilingTexture(data, n, 4);
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  return tex;
}

/** Of `vtBareAlpha`: how much more a thin share counts, and the width of the noise (about one step of four samples). */
const GAIN = 1.5;
const NOISE = 0.35;

/**
 * `vtBareAlpha(a, seed)`: the alpha to write for a covered share `a`. With
 * multisampling (`VT_MSAA`) the share goes to the samples (alpha to
 * coverage), with a little noise that hides the steps between their few
 * levels. Cards behind each other cover the same samples first, so thin
 * shares count more than they are (`GAIN`), and a crown of many cards keeps
 * its cover. Without samples, each pixel is drawn or not by the noise, which
 * differs per card (`seed`).
 */
export const BARE_ALPHA_GLSL = /* glsl */ `
float vtBareAlpha(float a, float seed) {
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * floor(seed * 64.0 + 0.5), vec2(0.06711056, 0.00583715))));
#ifdef VT_MSAA
  a = 1.0 - pow(1.0 - a, ${GAIN.toFixed(2)});
  return a + (n - 0.5) * min(${NOISE.toFixed(2)}, 2.0 * min(a, 1.0 - a));
#else
  return a > n ? 1.0 : 0.0;
#endif
}`;
