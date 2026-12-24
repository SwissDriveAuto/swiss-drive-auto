/**
 * The model of a vine: a piece of a row, the one that every vineyard in the game is made of (vines.ts draws the mapped
 * ones; a vineyard that a player places should take the same). Simple shapes made here, no file.
 *
 * A piece is one unit long along x (whoever draws it stretches it to its length, up to `VINE_PIECE` m), with y up and z
 * across the row, both in metres. The wall of leaves hangs on wires between posts. `part` says what a corner belongs to
 * (`VINE_PARTS`), `near` is 1 for what is only drawn close by.
 * `uv` places a twig with leaves (`twigTexture` of trees.ts) on the cards of leaves; elsewhere it is -1.
 */
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { hash } from './procedural.ts';

/** The longest piece of a row, m: from one post to the next. */
export const VINE_PIECE = 4;
/** Height of the top of the leaves, m. */
export const VINE_TOP = 1.75;
/** The leaves begin this high over the ground, m. */
export const VINE_FOOT = 0.55;
/** Width of the wall of leaves, m. */
export const VINE_WIDTH = 0.5;

export const VINE_PARTS = { leaves: 0, wood: 1, post: 2 } as const;

/** Colours (linear) of the vines: in leaf, without leaves, the stems and the posts, and the open soil under a row. */
export const VINE_COLOURS = {
  leaves: [0.046, 0.082, 0.022],
  bare: [0.12, 0.088, 0.06],
  wood: [0.07, 0.05, 0.036],
  post: [0.17, 0.152, 0.13],
  soil: [0.115, 0.09, 0.058],
} as const;

/** The wall of leaves in cross-section, from its foot to its top: half its width and its height, m. */
const SECTION: readonly (readonly [half: number, y: number])[] = [
  [0.1, VINE_FOOT],
  [VINE_WIDTH / 2, 1.05],
  [0.17, 1.6],
  [0, VINE_TOP],
];

/** A piece of a row. `close`: with the stems, a post at its start and single leaves around the wall; else the wall alone. */
export function vinePiece(close: boolean): BufferGeometry {
  const pos: number[] = [];
  const normal: number[] = [];
  const part: number[] = [];
  const uv: number[] = [];
  const tri = (corners: readonly (readonly number[])[], n: readonly (readonly number[])[], kind: number, near: number, at?: readonly (readonly number[])[]): void => {
    corners.forEach((c, i) => {
      pos.push(...c);
      normal.push(...n[i]!);
      part.push(kind, near);
      uv.push(...(at ? at[i]! : [-1, -1]));
    });
  };
  const quad = (a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], na: readonly number[], nc: readonly number[], kind: number, near: number, card = false): void => {
    tri([a, b, c], [na, na, nc], kind, near, card ? [[0, 0], [1, 0], [1, 1]] : undefined);
    tri([a, c, d], [na, nc, nc], kind, near, card ? [[0, 0], [1, 1], [0, 1]] : undefined);
  };
  const bays = close ? VINE_PIECE : 1;
  for (let i = 0; i < bays; i++) {
    const [x0, x1] = [i / bays, (i + 1) / bays];
    for (const side of [-1, 1])
      for (let k = 0; k + 1 < SECTION.length; k++) {
        const [[h0, y0], [h1, y1]] = [SECTION[k]!, SECTION[k + 1]!];
        const n = (at: number): number[] => [0, [-0.3, 0.25, 0.7, 1][at]!, side * [1, 1, 0.7, 0][at]!];
        quad([x0, y0, side * h0], [x1, y0, side * h0], [x1, y1, side * h1], [x0, y1, side * h1], n(k), n(k + 1), VINE_PARTS.leaves, 0);
      }
  }
  if (close) {
    // twigs with leaves on both sides of the wall, leaning a little, some reaching over its top
    const twigs = 16;
    for (let i = 0; i < twigs; i++) {
      const at = (salt: number): number => hash(i, 7, salt);
      const side = i % 2 ? 1 : -1;
      const x = (i + 0.2 + 0.6 * at(3)) / twigs;
      const y = 0.95 + 0.62 * at(5);
      const half = 0.36 + 0.12 * at(9);
      const turn = (at(11) - 0.5) * 1.4;
      const z = side * (0.17 + 0.1 * at(13));
      const lean = side * (0.1 + 0.25 * at(17));
      const corner = (u: number, v: number): number[] => {
        const [a, b] = [(u * Math.cos(turn) - v * Math.sin(turn)) * half, (u * Math.sin(turn) + v * Math.cos(turn)) * half];
        return [x + a / VINE_PIECE, y + b, z - lean * (b / half) + 0.08 * u * side];
      };
      const n = [0, 0.5, side];
      quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), n, n, VINE_PARTS.leaves, 1, true);
    }
    // a stem every metre
    for (let i = 0; i < VINE_PIECE; i++) {
      const x = (i + 0.5) / VINE_PIECE;
      const w = 0.035;
      quad([x - w / VINE_PIECE, 0, 0], [x + w / VINE_PIECE, 0, 0], [x + w / VINE_PIECE, 0.8, 0], [x - w / VINE_PIECE, 0.8, 0], [0, 0.6, 0.8], [0, 0.6, 0.8], VINE_PARTS.wood, 1);
      quad([x, 0, -w], [x, 0, w], [x, 0.8, w], [x, 0.8, -w], [1, 0.6, 0], [1, 0.6, 0], VINE_PARTS.wood, 1);
    }
    // the post
    const [w, h] = [0.032, 1.95];
    const dx = w / VINE_PIECE;
    for (const side of [-1, 1]) {
      quad([-dx, 0, side * w], [dx, 0, side * w], [dx, h, side * w], [-dx, h, side * w], [0, 0.5, side], [0, 0.5, side], VINE_PARTS.post, 1);
      quad([side * dx, 0, -w], [side * dx, 0, w], [side * dx, h, w], [side * dx, h, -w], [side, 0.5, 0], [side, 0.5, 0], VINE_PARTS.post, 1);
    }
    quad([-dx, h, -w], [dx, h, -w], [dx, h, w], [-dx, h, w], [0, 1, 0], [0, 1, 0], VINE_PARTS.post, 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setAttribute('vtPart', new Float32BufferAttribute(part, 2));
  return g;
}
