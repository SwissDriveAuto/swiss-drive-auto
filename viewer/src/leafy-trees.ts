/**
 * Trees with real leaves, around the cameras: what trees.ts shows instead of its painted crowns at medium and high quality
 * (tree-near.ts chooses the trees). A photograph of a branch full of leaves hangs on every twig, the trunk has real bark.
 *
 * - **Picture** (`leafPhotos`, tools/textures/leaves.mjs, authors in CREDITS.md): four pictures in one texture: a branch
 *   of oval leaves, one of maple leaves, one of a fir, and bark. Each holds how bright it is, how it turns towards the
 *   light, and what it covers; the colours come from here. Its smaller copies keep the cover, so that a crown does not
 *   thin out with distance.
 * - **Shapes** (`leafyGeometry`): the same trunks, masses of leaves and heights as the painted trees, so nothing moves
 *   when these take over: leafy branches over the masses of a broadleaf crown, and whorls of drooping branches on a fir.
 *   Every branch knows how much of the sky it sees through the rest of the crown.
 * - **Branches on cards:** a leafy branch turns a good half of the way to the eye, a fir's branch only rolls about
 *   itself. So the crown fills from every side and still moves like a thing in space when one drives past.
 * - **Light:** leaves that the sun shines through glow in a yellower green, their fronts have a slight shine. In the
 *   shadow pass some branches are left out: specks of light lie under the tree.
 * - **Optional:** without the file the painted trees stay.
 */
import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshDepthMaterial, MeshLambertMaterial, NoColorSpace, RGBADepthPacking, RGBAFormat, UnsignedByteType, Vector3, type Material, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { bareCrown, type BranchPoint, type Lobe } from './bare-trees.ts';
import { SNOW_GLSL } from './ground-material.ts';
import { hash } from './procedural.ts';
import { SNOW_UP_GLSL } from './snow-cover.ts';
import { calm, FACING_LIGHT, FRAGMENT_BODY, FRAGMENT_HEAD, SCREEN_BODY, SHADOW_BODY, VERTEX_BODY, VERTEX_HEAD, type TreeUniforms } from './tree-shaders.ts';

// ------------------------------------------------------------------ the picture

/** The pictures of `leaves.jpg`: column and row. */
const PICTURES = { oval: [0, 0], maple: [1, 0], fir: [0, 1], bark: [1, 1] } as const;
/** The side of one of them, px. */
export const LEAF_CELL = 512;
/** What the branches cover of their pictures, both kinds of leaves together: eight corners (across, up), counter-clockwise. A card is cut to them: its empty corners would cost as much time as its leaves. */
export const OUTLINES = {
  leafy: [[0.33, 0], [0.655, 0], [0.965, 0.305], [0.965, 0.71], [0.685, 0.99], [0.307, 0.99], [0.025, 0.708], [0.025, 0.3]],
  fir: [[0.336, 0], [0.725, 0], [0.975, 0.245], [0.975, 0.618], [0.597, 0.995], [0.392, 0.995], [0.066, 0.67], [0.066, 0.264]],
} as const;

/** Puts the four grey pictures of the file (two by two, each with the four cells) into the channels of one: brightness, slopes along u and v, cover. */
export function gatherLeaves(from: Uint8ClampedArray | Uint8Array, side: number): Uint8Array<ArrayBuffer> {
  const to = new Uint8Array(side * side * 4);
  for (let k = 0; k < 4; k++) {
    const left = (k & 1) * side;
    const top = (k >> 1) * side;
    for (let y = 0; y < side; y++) {
      let read = ((top + y) * 2 * side + left) * 4;
      let write = y * side * 4 + k;
      for (let x = 0; x < side; x++, read += 4, write += 4) to[write] = from[read]!;
    }
  }
  return to;
}

/** The smaller copies of a texture of 2 × 2 cells, down to one pixel per cell. In each cell as many pixels are covered by half or more as in the first: averaging alone would thin the leaves out. */
export function leafMips(level0: Uint8Array<ArrayBuffer>, side: number): Uint8Array<ArrayBuffer>[] {
  const out = [level0];
  const count = new Uint32Array(256);
  /** How the cover of a cell is spread: pixels for each value. */
  const spread = (data: Uint8Array, size: number, cell: number, cx: number, cy: number): void => {
    count.fill(0);
    for (let y = 0; y < cell; y++) for (let o = ((cy * cell + y) * size + cx * cell) * 4 + 3, x = 0; x < cell; x++, o += 4) count[data[o]!]!++;
  };
  const want: number[] = [];
  for (let c = 0; c < 4; c++) {
    spread(level0, side, side / 2, c & 1, c >> 1);
    let n = 0;
    for (let v = 128; v < 256; v++) n += count[v]!;
    want.push(n / (side / 2) ** 2);
  }
  for (let size = side / 2; size >= 2; size /= 2) {
    const prev = out[out.length - 1]!;
    const next = new Uint8Array(size * size * 4);
    const row = size * 2 * 4;
    for (let y = 0, o = 0; y < size; y++)
      for (let x = 0; x < size; x++, o += 4) {
        const at = y * 2 * row + x * 8;
        // (the light and the slopes of what is covered count, not those of the gaps)
        const [a, b, c, d] = [prev[at + 3]!, prev[at + 7]!, prev[at + row + 3]!, prev[at + row + 7]!];
        const all = a + b + c + d;
        for (let k = 0; k < 3; k++) next[o + k] = all ? (prev[at + k]! * a + prev[at + 4 + k]! * b + prev[at + row + k]! * c + prev[at + row + 4 + k]! * d) / all + 0.5 : prev[at + k]!;
        next[o + 3] = (all + 2) >> 2;
      }
    const cell = size / 2;
    for (let c = 0; c < 4; c++) {
      if (want[c]! > 0.999) continue;
      spread(next, size, cell, c & 1, c >> 1);
      // the value above which the wanted share lies becomes the half
      let left = want[c]! * cell * cell;
      let v = 255;
      while (v > 8 && left > count[v]!) left -= count[v--]!;
      const by = 128 / v;
      for (let y = 0; y < cell; y++) for (let o = (((c >> 1) * cell + y) * size + (c & 1) * cell) * 4 + 3, x = 0; x < cell; x++, o += 4) next[o] = Math.min(255, next[o]! * by);
    }
    out.push(next);
  }
  // (a complete chain: the last one is the mean of the four)
  const last = out[out.length - 1]!;
  out.push(new Uint8Array([0, 1, 2, 3].map((k) => (last[k]! + last[4 + k]! + last[8 + k]! + last[12 + k]!) / 4)));
  return out;
}

async function load(url: string, anisotropy: number): Promise<DataTexture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const side = 2 * LEAF_CELL;
  let data: Uint8ClampedArray;
  try {
    if (image.width !== 2 * side || image.height !== 2 * side) throw new Error(`${url}: ${image.width} × ${image.height} px, not ${2 * side}`);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2 * side;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(image, 0, 0);
    data = g.getImageData(0, 0, 2 * side, 2 * side).data;
  } finally {
    image.close();
  }
  // (in two steps, so that no frame waits for both)
  const level0 = gatherLeaves(data, side);
  await new Promise((r) => setTimeout(r));
  return leafTexture(leafMips(level0, side), side, anisotropy);
}

function leafTexture(levels: Uint8Array<ArrayBuffer>[], side: number, anisotropy: number): DataTexture {
  const t = new DataTexture(levels[0], side, side, RGBAFormat, UnsignedByteType);
  t.mipmaps = levels.map((data, i) => ({ data, width: side >> i, height: side >> i })) as unknown as DataTexture['mipmaps'];
  t.generateMipmaps = false;
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

let loading: Promise<DataTexture | undefined> | undefined;

/** The photographs of the leaves, fetched at the first call; undefined when they cannot be had (a host without the file): the painted trees stay. */
export function leafPhotos(folder = './textures/', anisotropy = 2): Promise<DataTexture | undefined> {
  return (loading ??= load(`${folder}leaves.jpg`, anisotropy).catch((e: unknown) => {
    console.info(`no leaves from photographs: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }));
}

// ------------------------------------------------------------------ shapes

/** What a vertex belongs to (`color.z`): bark, the dark inside of a crown, a leafy branch, or a branch of a fir. */
const BARK = 0;
const INSIDE = 1;
const LEAVES = 2;
const NEEDLES = 3;

/** A shape while it is put together. `twig`: the corner of a card, m, from its place. `color`: how much of the sky it sees, its brightness, and what it belongs to. */
class Shape {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly twig: number[] = [];
  private readonly color: number[] = [];
  private readonly index: number[] = [];

  /** Adds a corner and gives its number; `at` in the picture: across and up, 0 … 1. */
  corner(p: Vector3, n: Vector3, picture: keyof typeof PICTURES, at: readonly [number, number], twig: readonly [number, number], sky: number, light: number, kind: number): number {
    const [column, row] = PICTURES[picture];
    // (a little inside the picture: its smaller copies would show what is beside it)
    const [u, v] = at.map((k) => 0.012 + 0.976 * k) as [number, number];
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.uv.push((column + u) / 2, (row + 1 - v) / 2);
    this.twig.push(...twig);
    this.color.push(sky, light, kind);
    return this.position.length / 3 - 1;
  }

  face(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }

  /** A card at `p`, cut to the outline of its branch; `place` gives the corner of a point of the picture, m. */
  card(p: Vector3, n: Vector3, picture: 'oval' | 'fir', place: (across: number, up: number) => readonly [number, number], sky: number, light: number, kind: number): void {
    const corners = OUTLINES[picture === 'fir' ? 'fir' : 'leafy'].map(([u, v]) => this.corner(p, n, picture, [u, v], place(u, v), sky, light, kind));
    for (let i = 2; i < corners.length; i++) this.face(corners[0]!, corners[i - 1]!, corners[i]!);
  }

  /** A branch of bark along points, with an even number of sides. `cell`: so many metres of its length show the picture once, every second time upside down (a ring stands at each turn), or undefined: each piece shows it once. */
  tube(points: readonly BranchPoint[], sides: number, sky: number): void {
    let before: number[] | undefined;
    const [from, to] = [new Vector3(...points[0]!.slice(0, 3)), new Vector3(...points[points.length - 1]!.slice(0, 3))];
    const along = to.clone().sub(from).normalize();
    const side = new Vector3(1, 0, 0).addScaledVector(along, -along.x).normalize();
    const other = new Vector3().crossVectors(along, side);
    points.forEach(([x, y, z, r], i) => {
      const ring = Array.from({ length: sides }, (_, k) => {
        const a = (k / sides) * Math.PI * 2;
        const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a));
        return this.corner(new Vector3(x, y, z).addScaledVector(n, r), n, 'bark', [1 - Math.abs((2 * k) / sides - 1), i % 2], [0, 0], sky, 1, BARK);
      });
      if (before) for (let k = 0; k < sides; k++) {
        const [a, b, c, d] = [before[k]!, before[(k + 1) % sides]!, ring[(k + 1) % sides]!, ring[k]!];
        this.face(a, b, c);
        this.face(a, c, d);
      }
      before = ring;
    });
  }

  /** The dark inside of a crown: a lump around `centre`, `radii` wide (× `narrow` of its height, -1 … 1), with the leaves of `picture`. */
  lump(centre: Vector3, radii: Vector3, picture: 'oval' | 'fir', sky: number, narrow: (up: number) => number = () => 1): void {
    const [rings, sides] = [4, 6];
    const at = (i: number, k: number): number => {
      const [up, a] = [(i / rings) * Math.PI, ((k + (i % 2) / 2) / sides) * Math.PI * 2];
      const n = new Vector3(Math.sin(up) * Math.cos(a), Math.cos(up), Math.sin(up) * Math.sin(a));
      const wide = narrow(n.y);
      // (each face shows the picture once, every second time the other way round: leaves as large as those outside)
      const at: [number, number] = [i === 0 || i === rings ? 0.5 : 0.1 + 0.8 * (k % 2), 0.1 + 0.8 * (i % 2)];
      return this.corner(n.clone().multiply(radii).multiply(new Vector3(wide, 1, wide)).add(centre), n, picture, at, [0, 0], sky, 0.8, INSIDE);
    };
    const all = Array.from({ length: rings + 1 }, (_, i) => Array.from({ length: i === 0 || i === rings ? 1 : sides }, (_, k) => at(i, k)));
    for (let i = 0; i < rings; i++)
      for (let k = 0; k < sides; k++) {
        const [upper, lower] = [all[i]!, all[i + 1]!];
        const [a, b] = [upper[k % upper.length]!, upper[(k + 1) % upper.length]!];
        const [c, d] = [lower[k % lower.length]!, lower[(k + 1) % lower.length]!];
        if (upper.length > 1) this.face(a, b, c);
        if (lower.length > 1) this.face(upper.length > 1 ? b : a, d, c);
      }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    for (const [name, data, n] of [['position', this.position, 3], ['normal', this.normal, 3], ['color', this.color, 3], ['uv', this.uv, 2], ['twig', this.twig, 2]] as const) g.setAttribute(name, new BufferAttribute(new Float32Array(data), n));
    g.setIndex(this.index);
    return g;
  }
}

/** How much of the light of the sky reaches a place in or on a crown: 1 none is in the way. */
export function skyShare(p: Vector3, lobes: readonly Lobe[]): number {
  const RAYS = 26;
  let [got, all] = [0, 0];
  for (let i = 0; i < RAYS; i++) {
    const up = 1 - (2 * (i + 0.5)) / RAYS;
    const a = i * 2.39996;
    const s = Math.sqrt(1 - up * up);
    const d = [s * Math.cos(a), up, s * Math.sin(a)] as const;
    // the metres of leaves on the way out
    let through = 0;
    for (const [x, y, z, r] of lobes) {
      const [ox, oy, oz] = [p.x - x, p.y - y, p.z - z];
      const b = ox * d[0] + oy * d[1] + oz * d[2];
      const q = b * b - (ox * ox + oy * oy + oz * oz - r * r);
      if (q <= 0) continue;
      through += Math.max(0, -b + Math.sqrt(q)) - Math.max(0, -b - Math.sqrt(q));
    }
    // (the ground gives back a little)
    const weight = up > 0 ? 1 : 0.3;
    got += weight * Math.exp(-0.5 * through);
    all += weight;
  }
  return got / all;
}

/** The trunk of a broadleaf, a little bent and wider at its foot; it goes on in the leader of the crown. */
const TRUNK: readonly BranchPoint[] = [
  [0, -0.9, 0, 0.56],
  [0, 0.35, 0, 0.37],
  [0.02, 1.5, 0.01, 0.31],
  [0.04, 2.7, -0.02, 0.275],
  [0.02, 3.9, -0.02, 0.245],
];

/** Per detail: leafy branches on each mass of leaves, the half side of their cards, m, and how far out on the mass they sit. */
const LEAFY = [
  { count: 14, half: 1.0, out: 0.74 },
  { count: 4, half: 1.7, out: 0.58 },
] as const;

/** A broadleaf tree with the crown of `lobes` (trees.ts `CROWN_LOBES`): 0 close by, 1 simpler. */
export function leafyBroadleaf(lobes: readonly Lobe[], detail: 0 | 1): BufferGeometry {
  const s = new Shape();
  const crown = bareCrown(lobes, 0);
  s.tube([...TRUNK, ...(detail === 0 ? crown.leader : crown.leader.slice(0, 2))], detail === 0 ? 8 : 4, 0.6);
  if (detail === 0) for (const limb of crown.limbs) s.tube(limb, 4, 0.35);
  s.lump(new Vector3(0, 8.4, 0), new Vector3(2.3, 2.9, 2.3), 'oval', 0.34);
  const { count, half, out } = LEAFY[detail];
  lobes.forEach(([lx, ly, lz, r], l) => {
    for (let i = 0; i < count; i++) {
      // spread evenly over the mass (a spiral), a little uneven
      const u = 1 - (2 * (i + 0.5)) / count;
      const a = i * 2.39996 + l * 1.7 + 0.6 * hash(i, l, 1021);
      const w = Math.sqrt(1 - u * u);
      const n = new Vector3(w * Math.cos(a), u, w * Math.sin(a));
      // (some reach farther out, so that the outline is ragged)
      const p = new Vector3(lx, ly, lz).addScaledVector(n, r * (out + 0.42 * (hash(i, l, 1023) - 0.45)));
      // deep inside another mass it would not be seen
      if (lobes.some(([x, y, z, q], m) => m !== l && Math.hypot(p.x - x, p.y - y, p.z - z) < q * 0.55)) continue;
      const sky = Math.min(1, 0.22 + 1.35 * skyShare(p, lobes));
      // it faces out of its mass and of the whole crown
      n.lerp(new Vector3(p.x / 4.3, (p.y - 7.6) / 4.6, p.z / 4.3).normalize(), 0.45).normalize();
      const size = half * (0.82 + 0.36 * hash(i, l, 1027));
      const turn = (hash(i, l, 1031) - 0.5) * 1.5;
      const [c, d] = [Math.cos(turn) * size, Math.sin(turn) * size];
      const light = (detail === 0 ? 0.36 : 0.16) * (hash(i, l, 1033) - 0.5);
      s.card(p, n, 'oval', (u, v) => [(2 * u - 1) * c - (2 * v - 1) * d, (2 * u - 1) * d + (2 * v - 1) * c], sky, 1 + light, LEAVES);
    }
  });
  return s.build();
}

/** A fir about 18 m high, as wide as the layers of trees.ts `coniferTiers`: 0 close by, 1 simpler. */
export function leafyConifer(detail: 0 | 1): BufferGeometry {
  const s = new Shape();
  const top = 17.6;
  const stem = [-0.9, 0.4, 3, 7, 12, top - 0.5];
  s.tube(stem.map((y): BranchPoint => [0, y, 0, y < 0 ? 0.42 : 0.3 * (1 - y / top) + 0.02]), detail === 0 ? 6 : 4, 0.4);
  const reach = (y: number): number => 3.35 * (1 - Math.max(0, y - 1.7) / (top - 1.7)) ** 0.85;
  // the dark inside, slim and slimmer towards the top: the branches that hang down before it must stay outside
  s.lump(new Vector3(0, 7.6, 0), new Vector3(0.62, 6, 0.62), 'fir', 0.42, (up) => 0.62 - 0.38 * up);
  const step = detail === 0 ? 0.74 : 1.5;
  const around = detail === 0 ? 6 : 4;
  let k = 0;
  for (let y = 1.7, w = 0; y < top - 0.7; y += step * (0.72 + 0.4 * (reach(y) / 3.35)), w++)
    for (let i = 0; i < around; i++, k++) {
      const a = ((i + 0.5 * (hash(k, 1, 1051) - 0.5)) / around) * Math.PI * 2 + w * 1.1;
      const at = y + step * 0.6 * (hash(k, 2, 1051) - 0.5);
      const long = Math.max(0.7, reach(at) * (0.86 + 0.3 * hash(k, 3, 1051)));
      // the lower branches hang, the upper ones rise
      const height = Math.max(0, (at - 1.7) / (top - 1.7));
      const up = -0.42 + 0.95 * height ** 1.2 + 0.16 * (hash(k, 4, 1051) - 0.5);
      const axis = new Vector3(Math.cos(a), up, Math.sin(a)).normalize();
      const wide = (detail === 0 ? 0.42 : 0.62) * long + 0.18;
      // more light outside and higher up
      const sky = Math.min(1, 0.45 + 0.3 * height + 0.2 * hash(k, 5, 1051));
      s.card(new Vector3(0, at, 0).addScaledVector(axis, 0.04), axis, 'fir', (u, v) => [(2 * u - 1) * wide, v * long], sky, 0.8 + 0.4 * hash(k, 6, 1051), NEEDLES);
    }
  // its tip
  s.card(new Vector3(0, top - 1.9, 0), new Vector3(0.02, 1, 0.01).normalize(), 'fir', (u, v) => [(2 * u - 1) * 0.45, v * 2.1], 0.9, 1.05, NEEDLES);
  return s.build();
}

// ------------------------------------------------------------------ shaders

export interface LeafUniforms {
  vtLeaves: { value: DataTexture | null };
}

/** Colours (linear) of what the photographs shade: leaves with the little sky that they mirror, needles, bark, and × what the light through a leaf has. */
const COLOURS = {
  leaves: 'vec3(0.07, 0.115, 0.034)',
  needles: 'vec3(0.036, 0.068, 0.031)',
  bark: 'vec3(0.105, 0.09, 0.072)',
  through: 'vec3(1.28, 1.22, 0.55)',
} as const;
/** The colour of the light through a leaf, × that of the leaf. */
export const THROUGH_LEAVES = COLOURS.through;

const HEAD = /* glsl */ `
varying vec4 vtLook;
varying vec3 vtCard;`;

// no two crowns alike: each bulges in other places
const CROWN = /* glsl */ `
    if (color.z > 1.5 && color.z < 2.5) {
      vec3 q = transformed - vec3(0.0, 7.8, 0.0);
      transformed += q * (0.12 * sin(q.x * 1.3 + vtR * 83.0) * cos(q.z * 1.1 + vtR * 47.0) + 0.08 * sin(q.y * 1.5 + vtR * 131.0) - 0.03);
    }`;

const facing = (to: string, across: string): string => /* glsl */ `
      vec3 vtOut = vtTurn(normal, vtTree2.x);
      vec3 vtSide;
      vec3 vtAbove;
      // the branches on the far side are hidden by those on this one: they shrink away, and cost nothing
      float vtSeen = color.z > 2.5 ? smoothstep(-0.8, -0.6, dot(vtOut, vtTo)) : smoothstep(-0.5, -0.25, dot(vtOut, vtTo));
      if (color.z > 2.5) {
        // a fir's branch keeps its way and only rolls about it; one that points to the eye hangs down before the stem
        float vtEnd = abs(dot(vtOut, vtTo));
        vtAbove = normalize(vtOut * (1.0 - 0.75 * vtEnd * vtEnd) - vec3(0.0, 0.7 * vtEnd * vtEnd, 0.0));
        vtSide = normalize(cross(vtAbove, ${across}) + vec3(1e-4, 0.0, 0.0));
      } else {
${to}
      }`;

/** Towards the eye: a leafy branch turns a good half of the way, and grows up and out as one sees it. */
const FACE_EYE = facing(
  /* glsl */ `        vec3 vtD3 = normalize(mix(vtOut, vtTo, 0.62));
        vec3 vtGrows = 0.8 * normalize(vec3(1e-3, 1.0, 1e-3) - vtOut * vtOut.y) + 0.6 * vtOut;
        vtAbove = normalize(vtGrows - vtD3 * dot(vtGrows, vtD3));
        vtSide = cross(vtAbove, vtD3);`,
  'vtTo',
);
/** Towards the light, mirrored: the shadow pass draws back faces (as `FACING_LIGHT`). */
const FACE_LIGHT = facing(
  /* glsl */ `        vtSide = -vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vtAbove = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);`,
  '-vtTo',
);

// what is seen of a corner: the colour of its tree, how much sky it sees, and how its card lies on the screen
const LOOK = /* glsl */ `
    {
      float vtLeafy = step(1.5, color.z);
      // every second broadleaf has the leaves of a maple
      if (vtLeafy > 0.5 && color.z < 2.5) vtTwigUv.x += 0.5 * step(0.5, fract(vtR * 29.3));
      vec3 vtBase = color.z < 0.5 ? ${COLOURS.bark} * vtBareTint(vtR) : (color.z > 2.5 || (vtLeafy < 0.5 && uv.y > 0.5) ? ${COLOURS.needles} : ${COLOURS.leaves}) * vtTreeTint(vtR);
      // a bunch of leaves is round: its rim faces away from its middle
      if (vtLeafy > 0.5) vNormal = normalize(normalMatrix * (vtTurn(objectNormal0, vtTree2.x) + (vtSide * twig.x + vtAbove * twig.y) * (color.z > 2.5 ? 0.12 : 0.42)));
      vtLook = vec4(vtBase * color.y, color.x);
      vec3 vtRight = mat3(viewMatrix) * vtSide;
      vtCard = vec3(vtLeafy > 0.5 ? normalize(vtRight.xy + 1e-5) : vec2(1.0, 0.0), color.z);
    }`;

const FRAGMENT = /* glsl */ `
uniform sampler2D vtLeaves;
varying vec4 vtLook;
varying vec3 vtCard;
vec4 vtLeaf;
float vtLeafy;`;

// one look at the picture gives the light, the slopes and the cover; smooth edges where there are samples for them
const COLOUR = /* glsl */ `
  vtLeafy = step(1.5, vtCard.z);
  {
    // (the inside of a crown shows the middle of the picture, folded: its corners are empty)
    vec2 cell = floor(vtTwigUv * 2.0);
    vec2 inner = 0.25 + 0.5 * abs(mod(2.0 * (vtTwigUv * 2.0 - cell), 2.0) - 1.0);
    vtLeaf = texture2D(vtLeaves, vtCard.z > 0.5 && vtCard.z < 1.5 ? (cell + inner) * 0.5 : vtTwigUv);
    float edge = max(fwidth(vtLeaf.a), 0.04);
    float cover = mix(1.0, clamp((vtLeaf.a - 0.5) / edge + 0.5, 0.0, 1.0), vtLeafy);
    #ifndef VT_MSAA
      cover = step(0.5, cover);
    #endif
    if (cover < 0.06) discard;
    diffuseColor.a = cover;
    float l = 2.0 * vtLeaf.r;
    // (deep in the crown the gaps are dark, not open)
    if (vtCard.z > 0.5 && vtLeafy < 0.5) l *= 0.4 + 0.6 * smoothstep(0.2, 0.7, vtLeaf.a);
    // leaves in the light are yellower, those behind others cooler
    diffuseColor.rgb = vtLook.rgb * l * mix(vec3(1.0), mix(vec3(0.86, 0.96, 1.15), vec3(1.1, 1.03, 0.84), clamp(l - 0.5, 0.0, 1.0)), vtLeafy);
  }`;

// each leaf turns the light its own way
const NORMAL = /* glsl */ `
  {
    vec2 s = 2.0 * vtLeaf.gb - 1.0;
    vec2 turned = vec2(vtCard.x * s.x + vtCard.y * s.y, vtCard.y * s.x - vtCard.x * s.y);
    normal = normalize(normal + vec3(turned, 0.0) * mix(1.0, 0.85, vtLeafy));
  }`;

const SNOW = /* glsl */ `
  if (vtSnow > 0.0 && vtLeafy > 0.5) {
    float up = vtSnowUp(normalize(vNormal));
    float rough = vtLeaf.r - 0.5;
    // the branches of a fir carry it, a crown in leaf only a little
    float lie = vtCard.z > 2.5 ? 0.9 * smoothstep(0.2, 0.75, up + 1.1 * rough) : 0.5 * smoothstep(0.1, 0.7, up + 0.9 * rough);
    diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL}, lie * vtSnow);
  }`;

// the sun on a leaf: on its front, through it from behind, and a little shine
const LIGHT = /* glsl */ `
void vtLeafDirect(const in IncidentLight light, const in vec3 at, const in vec3 n, const in vec3 eye, const in vec3 coat, const in LambertMaterial material, inout ReflectedLight reflected) {
  float nl = dot(n, light.direction);
  vec3 lit = saturate(nl) * material.diffuseColor;
  if (vtLeafy > 0.5) {
    float against = saturate(-dot(eye, light.direction));
    lit += saturate(0.3 - 0.8 * nl) * (0.45 + 0.9 * against * against * against) * material.diffuseColor * ${COLOURS.through};
    lit += (vtCard.z > 2.5 ? 0.012 : 0.03) * pow(saturate(dot(n, normalize(light.direction + eye))), 16.0);
  }
  reflected.directDiffuse += lit * light.color * RECIPROCAL_PI;
}
#undef RE_Direct
#define RE_Direct vtLeafDirect`;

/** The dark inside throws no shadow: light falls through the gaps between the leaves. */
const GAPS = /* glsl */ `
    if (color.z > 0.5 && color.z < 1.5) vtSolid = 0.0;`;

/** `TREE_BODY` with a step for the crown before it is placed. */
const BODY = VERTEX_BODY.replace('    transformed = vtTurn(transformed', '    VT_CROWN\n    transformed = vtTurn(transformed');

/** The materials of the trees with real leaves. `fade`: patches the leaf material like the rest of the world. */
export function leafyMaterials(uniforms: TreeUniforms & LeafUniforms, fade?: (m: Material) => void): { material: MeshLambertMaterial; depth: MeshDepthMaterial } {
  const material = new MeshLambertMaterial({ alphaToCoverage: true });
  material.name = 'trees-leafy';
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
    Object.assign(shader.uniforms, uniforms);
    const body = BODY.replace('VT_CROWN', CROWN).replace('VT_FACING', `\n      vec3 vtTo = normalize(vtTreeEye - transformed + vec3(1e-3, 0.0, 1e-3));${FACE_EYE}`).replace('transformed += (vtSide', `${LOOK}\n      transformed += vtSeen * (vtSide`).replace('VT_LEAF', '').replace('VT_SHADOW', SCREEN_BODY);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 color;${VERTEX_HEAD}${HEAD}`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  vec3 objectNormal0 = color.z > 2.5 ? normalize(vec3(normal.x, 0.75, normal.z)) : objectNormal;\n  objectNormal = vtTurn(objectNormal0, vtTree2.x);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>${body}`);
    let f = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}${FRAGMENT}${SNOW_UP_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${FRAGMENT_BODY}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${COLOUR}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL}`)
      .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>${LIGHT}`)
      .replace('#include <lights_lambert_fragment>', `${SNOW}\n#include <lights_lambert_fragment>`)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n  reflectedLight.indirectDiffuse *= vtLook.a;');
    if (renderer.getContext().getContextAttributes()?.antialias) f = `#define VT_MSAA\n${f}`;
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => 'vt-trees-leafy';
  fade?.(material);
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  const still = calm(uniforms);
  depth.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, still);
    const light = FACING_LIGHT.slice(FACING_LIGHT.indexOf('transformed -='));
    const body = BODY.replace('VT_CROWN', CROWN).replace('VT_FACING', `\n      vec3 vtTo = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);${FACE_LIGHT}\n      if (color.z > 1.5) ${light}`).replace('transformed += (vtSide', 'transformed += vtSeen * (vtSide').replace('VT_LEAF', 'if (color.z > 1.5 && color.z < 2.5) vtTwigUv.x += 0.5 * step(0.5, fract(vtR * 29.3));').replace('VT_SHADOW', `${GAPS}${SHADOW_BODY}`);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\nattribute vec3 color;${VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${body}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}\nuniform sampler2D vtLeaves;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n  if (texture2D(vtLeaves, vtTwigUv).a < 0.45) discard;${FRAGMENT_BODY}`);
  };
  depth.customProgramCacheKey = () => 'vt-trees-leafy-depth';
  return { material, depth };
}
