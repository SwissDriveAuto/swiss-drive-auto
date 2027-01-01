import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshLambertMaterial } from 'three';
import { evenRims, RIM } from './snow-cover.ts';
import { between, RAIL_HEIGHT, type Bridge, type Deck, type EdgePoint, type PathDeck } from './bridge.ts';

/** The sides of a beam that nothing hides: towards the road, away from it, above, below, and its two ends. */
const INNER = 1;
const OUTER = 2;
const TOP = 4;
const BOTTOM = 8;
const START = 16;
const END = 32;
const AROUND = INNER | OUTER | TOP | BOTTOM;

const colour = new Color();
/** A colour as the vertex colours have it (linear). */
const tint = (hex: number): readonly [number, number, number] => (colour.setHex(hex), [colour.r, colour.g, colour.b]);
const DECK = tint(0x85837e);
const UNDERSIDE = tint(0x777773);
const GIRDER = tint(0x898985);
const CORNICE = tint(0xb9b8af);
const REVEAL = tint(0x686965);
const MIDDLE_RAIL = tint(0x969fa3);
const HANDRAIL = tint(0xb9c0c1);
const SHINE = tint(0xc6cecf);
const POST = tint(0x646f75);
const FOOT = tint(0x82888a);

/** The bridge of a path: planks across two beams, a kerb and a railing. Wood for a narrow one, steel under the planks of a wider one. */
const PLANKS = [0x7f7466, 0x887c6c, 0x766c5f, 0x837764, 0x8d8272].map(tint);
const PLANK_GAP = tint(0x433c34);
const PLANK_UNDERSIDE = tint(0x554b40);
const WOODEN = { beam: tint(0x5f5142), post: tint(0x6e604e), rail: tint(0x85765f) };
const STEEL = { beam: tint(0x6c7376), post: tint(0x6b7478), rail: tint(0xa3abad) };
/** A path of this width or wider has the steel one, m. */
const STEEL_FROM = 1.8;
/** From the middle of one plank to the next, and the gap between two, m. */
const PLANK = 0.24;
const GAP = 0.018;
/** The planks lie just over the strip of road that the package draws there (at +3 cm), and hide it. */
const PLANK_TOP = 0.036;
/** Most m from one post of the railing to the next, how wide a post is, and the height of the railing over the deck. */
const POST_EVERY = 1.9;
const POST_WIDTH = 0.07;
const PATH_RAIL = 1.02;
/** The block of concrete that carries the end of a deck on the bank: how far down it goes and how far under the deck, m. */
const SILL = 0.75;
const SILL_LENGTH = 0.4;

/** Flat faces of four corners, one after the other. */
class Faces {
  count = 0;
  private positions = new Float32Array(12 * 512);
  private normals = new Float32Array(12 * 512);
  private colours = new Float32Array(12 * 512);

  /** A face between the points a, b, c and d (each: x, y, z). */
  // prettier-ignore
  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, c: readonly [number, number, number]): void {
    let o = this.count++ * 12;
    if (o === this.positions.length) this.grow();
    const { positions: p, normals: n, colours } = this;
    // (across its two diagonals)
    const [ux, uy, uz, vx, vy, vz] = [cx - ax, cy - ay, cz - az, dx - bx, dy - by, dz - bz];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    p[o] = ax; p[o + 1] = ay; p[o + 2] = az;
    p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz;
    p[o + 6] = cx; p[o + 7] = cy; p[o + 8] = cz;
    p[o + 9] = dx; p[o + 10] = dy; p[o + 11] = dz;
    for (let k = 0; k < 4; k++, o += 3) {
      n[o] = nx / l; n[o + 1] = ny / l; n[o + 2] = nz / l;
      colours[o] = c[0]; colours[o + 1] = c[1]; colours[o + 2] = c[2];
    }
  }

  private grow(): void {
    for (const k of ['positions', 'normals', 'colours'] as const) {
      const more = new Float32Array(this[k].length * 2);
      more.set(this[k]);
      this[k] = more;
    }
  }

  /** A beam along the exposed edge from a to b, between two offsets from it (positive: outwards) and two heights. */
  beam(a: EdgePoint, b: EdgePoint, inner: number, outer: number, low: number, high: number, c: readonly [number, number, number], sides = AROUND | START | END): void {
    const ax = a.x + inner * a.nx;
    const az = a.z + inner * a.nz;
    const Ax = a.x + outer * a.nx;
    const Az = a.z + outer * a.nz;
    const bx = b.x + inner * b.nx;
    const bz = b.z + inner * b.nz;
    const Bx = b.x + outer * b.nx;
    const Bz = b.z + outer * b.nz;
    const [a0, a1, b0, b1] = [a.y + low, a.y + high, b.y + low, b.y + high];
    if (sides & INNER) this.add(ax, a0, az, bx, b0, bz, bx, b1, bz, ax, a1, az, c);
    if (sides & OUTER) this.add(Bx, b0, Bz, Ax, a0, Az, Ax, a1, Az, Bx, b1, Bz, c);
    if (sides & TOP) this.add(ax, a1, az, bx, b1, bz, Bx, b1, Bz, Ax, a1, Az, c);
    if (sides & BOTTOM) this.add(Ax, a0, Az, Bx, b0, Bz, bx, b0, bz, ax, a0, az, c);
    if (sides & START) this.add(Ax, a0, Az, ax, a0, az, ax, a1, az, Ax, a1, Az, c);
    if (sides & END) this.add(bx, b0, bz, Bx, b0, Bz, Bx, b1, Bz, bx, b1, bz, c);
  }

  /** A slab's face at a height over its four corners. */
  flat([a, b, c, d]: Deck['slabs'][number], h: number, colour: readonly [number, number, number]): void {
    this.add(a.x, a.y + h, a.z, b.x, b.y + h, b.z, c.x, c.y + h, c.z, d.x, d.y + h, d.z, colour);
  }

  /** The block under the end of a deck, whose corners are p and q, and P and Q further in, from `low` to `high`. */
  block(p: EdgePoint, q: EdgePoint, P: EdgePoint, Q: EdgePoint, low: number, high: number, colour: readonly [number, number, number]): void {
    for (const [a, b] of [[p, q], [q, Q], [Q, P], [P, p]] as const) this.add(a.x, a.y + low, a.z, b.x, b.y + low, b.z, b.x, b.y + high, b.z, a.x, a.y + high, a.z, colour);
  }

  geometry(): BufferGeometry {
    const corners = this.count * 4;
    const index = corners > 65535 ? new Uint32Array(this.count * 6) : new Uint16Array(this.count * 6);
    const p = this.positions;
    const same = (a: number, b: number) => p[a * 3] === p[b * 3] && p[a * 3 + 1] === p[b * 3 + 1] && p[a * 3 + 2] === p[b * 3 + 2];
    let i = 0;
    for (let k = 0; k < corners; k += 4)
      for (const [b, c] of [[k + 1, k + 2], [k + 2, k + 3]] as const) {
        // (a face with two corners in one place is one triangle)
        if (same(k, b) || same(b, c) || same(c, k)) continue;
        index[i++] = k;
        index[i++] = b;
        index[i++] = c;
      }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.positions.slice(0, corners * 3), 3));
    geometry.setAttribute('normal', new BufferAttribute(this.normals.slice(0, corners * 3), 3));
    geometry.setAttribute('color', new BufferAttribute(this.colours.slice(0, corners * 3), 3));
    geometry.setIndex(new BufferAttribute(index.slice(0, i), 1));
    return geometry;
  }
}

/** Where an edge begins or ends, and across what: two pieces that share it go on without a gap. */
const joint = (p: EdgePoint): string => {
  let key = joints.get(p);
  if (key === undefined) joints.set(p, (key = `${p.x} ${p.y} ${p.z} ${p.nx} ${p.nz}`));
  return key;
};
/** (each corner is asked for several times, and writing its numbers takes long) */
const joints = new WeakMap<EdgePoint, string>();

/** Which ends of a piece from a to b are open: no other piece ends or begins there, and it is not one of those in `on`, where a piece of another batch does. */
function openEnds(pieces: readonly (readonly [EdgePoint, EdgePoint])[], on: readonly EdgePoint[] = []): (a: EdgePoint, b: EdgePoint) => number {
  const further = on.map(joint);
  const starts = new Set([...pieces.map(([a]) => joint(a)), ...further]);
  const ends = new Set([...pieces.map(([, b]) => joint(b)), ...further]);
  return (a, b) => (ends.has(joint(a)) ? 0 : START) | (starts.has(joint(b)) ? 0 : END);
}

/** A mesh of the faces, on whose first `bare` no snow lies. */
function meshOf(faces: Faces, bare: number, name: string, material: MeshLambertMaterial) {
  const geometry = faces.geometry();
  const rims = evenRims(faces.count * 4);
  rims.array.fill(0, 0, bare * 16);
  geometry.setAttribute(RIM, rims);
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  return mesh;
}

/** One batch per road tile. Offsets from the exposed edge are positive outwards.
 * The package already draws the road at +3 cm and the sides down to −77 cm. Faces that others always hide are left out. */
export function bridgeMesh(bridge: Bridge, detail: boolean) {
  const faces = new Faces();
  const girders = detail ? bridge.slabs.flatMap(([a, b, c, d]) => [[a, d], [b, c]] as const) : [];
  const girderEnds = openEnds(girders);
  bridge.slabs.forEach((slab, i) => {
    // The road material fades through its shoulder. Give it a solid backing.
    faces.flat(slab, -0.04, DECK);
    faces.flat(slab, -0.77, UNDERSIDE);
    if (detail) for (const [a, b] of girders.slice(2 * i, 2 * i + 2)) faces.beam(a, b, -0.87, -0.53, -1.04, -0.76, GIRDER, INNER | OUTER | BOTTOM | girderEnds(a, b));
  });
  // the deck is the road's: snow lies on the rails and their curb only
  const bare = faces.count;
  const railEnds = openEnds(bridge.rails.map(({ a, b }) => [a, b] as const));
  for (const { a, b } of bridge.rails) {
    const ends = railEnds(a, b);
    // Projecting concrete cornice with a dark reveal below the raised curb.
    faces.beam(a, b, -0.07, 0.34, -0.32, 0.18, CORNICE, AROUND | ends);
    faces.beam(a, b, 0.02, 0.29, -0.42, -0.32, REVEAL, INNER | OUTER | BOTTOM | ends);
    faces.beam(a, b, 0, 0.14, 0.47, 0.71, MIDDLE_RAIL, AROUND | ends);
    faces.beam(a, b, 0.04, 0.18, 0.84, RAIL_HEIGHT, HANDRAIL, AROUND | ends);
    if (!detail) continue;
    faces.beam(a, b, -0.018, 0.01, 0.49, 0.54, SHINE, INNER | TOP | BOTTOM | ends);
    faces.beam(a, b, -0.018, 0.01, 0.64, 0.69, SHINE, INNER | TOP | BOTTOM | ends);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const count = length < 1 ? 1 : 1 + Math.ceil((length - 0.44) / 2.5);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : (0.22 + (length - 0.44) * i / (count - 1)) / length;
      const half = Math.min(0.5 / count, 0.055 / length);
      const u = between(a, b, t - half);
      const v = between(a, b, t + half);
      faces.beam(u, v, 0.14, 0.24, 0.18, 0.88, POST, INNER | OUTER | TOP | START | END);
      faces.beam(u, v, 0.09, 0.29, 0.18, 0.23, FOOT, INNER | OUTER | TOP | START | END);
    }
  }
  return meshOf(faces, bare, 'bridge', new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
}

/**
 * Where a line across a slab lies at the share `k` of the way along it: left, right, and where it crosses the diagonal from a to c.
 * The package draws its strip of road there in two triangles with that diagonal. In a steep bend they are not in one plane,
 * and the road would stand out of straight planks by `off`.
 */
function across([a, b, c, d]: Deck['slabs'][number], k: number) {
  const [l, r] = [between(a, d, k), between(b, c, k)];
  const [lx, lz, dx, dz] = [l.x - a.x, l.z - a.z, c.x - a.x, c.z - a.z];
  const det = (r.x - l.x) * dz - (r.z - l.z) * dx;
  const v = Math.abs(det) < 1e-9 ? k : Math.min(1, Math.max(0, (lz * dx - lx * dz) / det));
  const m = between(l, r, v);
  const w = ((m.x - a.x) * dx + (m.z - a.z) * dz) / (dx * dx + dz * dz || 1);
  const y = a.y + (c.y - a.y) * w;
  return { l, r, m: { ...m, y }, off: Math.abs(y - m.y) };
}

/** Draws the strip of a slab between two lines across it. */
function strip(faces: Faces, p: ReturnType<typeof across>, q: ReturnType<typeof across>, h: number, colour: readonly [number, number, number]): void {
  if (Math.max(p.off, q.off) < 0.003) return faces.flat([p.l, p.r, q.r, q.l], h, colour);
  faces.flat([p.l, p.m, q.m, q.l], h, colour);
  faces.flat([p.m, p.r, q.r, q.m], h, colour);
}

/** Whether two corners are in one place. */
const meet = (p: EdgePoint, q: EdgePoint): boolean => p === q || (p.x === q.x && p.y === q.y && p.z === q.z);

/** The slabs of one segment in stretches without a hole, with where each begins along its stretch and how long it is in its middle, m. */
function stretches(slabs: Deck['slabs']) {
  const out: { slabs: { slab: Deck['slabs'][number]; start: number; length: number }[]; length: number }[] = [];
  slabs.forEach((slab, i) => {
    const [a, b, c, d] = slab;
    const length = Math.max(0.01, Math.hypot(d.x + c.x - a.x - b.x, d.z + c.z - a.z - b.z) / 2);
    const before = slabs[i - 1];
    if (!before || !meet(before[3], a) || !meet(before[2], b)) out.push({ slabs: [], length: 0 });
    const stretch = out.at(-1)!;
    stretch.slabs.push({ slab, start: stretch.length, length });
    stretch.length += length;
  });
  return out;
}

/** The railings of bridges of paths, each from end to end: its pieces one after the other, without those that are only a point. */
function railRuns(paths: readonly PathDeck[]): { a: EdgePoint; b: EdgePoint; length: number; wood: boolean }[][] {
  const pieces = paths.flatMap((p) => p.rails.map(({ a, b }) => ({ a, b, start: joint(a), end: joint(b), length: Math.hypot(b.x - a.x, b.z - a.z), wood: p.width < STEEL_FROM })));
  const from = new Map(pieces.map((p) => [p.start, p]));
  const ends = new Set(pieces.map((p) => p.end));
  const left = new Set(pieces);
  // (those that begin nowhere, in a ring, come last)
  return [...pieces.filter((p) => !ends.has(p.start)), ...pieces].map((first) => {
    const run = [];
    for (let p: typeof first | undefined = first; p && left.delete(p); p = from.get(p.end)) if (p.length > 0.01) run.push(p);
    return run;
  }).filter((run) => run.length);
}

/** The bridges of the paths of a road tile, two batches: the planks, and all that carries them with the railings. Offsets and heights as in `bridgeMesh`; the package's own sides are then left out (`showPathSides` in road-material.ts). */
export function pathBridgeMeshes(paths: readonly PathDeck[], detail: boolean) {
  const planks = new Faces();
  const faces = new Faces();
  const slabs = paths.flatMap((p) => p.slabs);
  const on = paths.flatMap((p) => p.on);
  const left = openEnds(slabs.map(([a, , , d]) => [a, d] as const), on);
  const right = openEnds(slabs.map(([, b, c]) => [b, c] as const), on);
  /** A beam along an edge, which is a point at the inside of a sharp bend. */
  const beam = (...[a, b, inner, outer, ...rest]: Parameters<Faces['beam']>) => {
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const length = Math.hypot(dx, dz);
    if (length < 0.01) return;
    // (where a hairpin lies within the width of the path, the outward side of its corner points along the edge: take that of the other end)
    const [u, v] = [a, b].map((p) => (p.nx * dz - p.nz * dx) / length) as [number, number];
    const turned = u * v < 0.1;
    const from = turned && Math.abs(u) < Math.abs(v) ? { ...a, nx: b.nx, nz: b.nz } : a;
    const to = turned && from === a ? { ...b, nx: a.nx, nz: a.nz } : b;
    faces.beam(from, to, inner, outer, ...rest);
  };
  for (const { slabs, width } of paths) for (const stretch of stretches(slabs)) {
    const { beam: under } = width < STEEL_FROM ? WOODEN : STEEL;
    const total = stretch.length;
    let at = 0;
    /** Draws the part of the deck from `s0` to `s1` m along it, over the slabs that it crosses. */
    const part = (s0: number, s1: number, h: number, colour: readonly [number, number, number]) => {
      // (the parts come in order)
      while (at < stretch.slabs.length - 1 && stretch.slabs[at]!.start + stretch.slabs[at]!.length <= s0) at++;
      for (let k = at; k < stretch.slabs.length && stretch.slabs[k]!.start < s1; k++) {
        const { slab, start, length } = stretch.slabs[k]!;
        const [t, u] = [Math.max(0, (s0 - start) / length), Math.min(1, (s1 - start) / length)];
        if ((u - t) * length > 1e-3) strip(planks, across(slab, t), across(slab, u), h, colour);
      }
    };
    if (detail) {
      const count = Math.max(1, Math.round(total / PLANK));
      const pitch = total / count;
      const gap = Math.min(GAP, 0.4 * pitch);
      for (let i = 0; i < count; i++) {
        part(i * pitch + gap / 2, (i + 1) * pitch - gap / 2, PLANK_TOP, PLANKS[(i * 7 + (i >> 2) * 3) % PLANKS.length]!);
        // (each gap is a strip of its own: one face under all planks would stand out of them where the deck is twisted in a bend)
        if (i < count - 1) part((i + 1) * pitch - gap / 2, (i + 1) * pitch + gap / 2, PLANK_TOP - 0.004, PLANK_GAP);
      }
    }
    /** The two corners of the deck `s` m along it. */
    const cornersAt = (s: number) => {
      const { slab: [a, b, c, d], start, length } = stretch.slabs.find((p) => s <= p.start + p.length) ?? stretch.slabs.at(-1)!;
      const t = Math.min(1, (s - start) / length);
      return [between(a, d, t), between(b, c, t)] as const;
    };
    const sill = Math.min(total / 2, SILL_LENGTH);
    for (const { slab, length } of stretch.slabs) {
      const [a, b, c, d] = slab;
      // (an edge that is one point, in a sharp bend, is no end)
      const ends = left(a, d) | right(b, c);
      if (!detail) planks.flat(slab, PLANK_TOP, PLANKS[0]!);
      faces.flat(slab, -0.05, PLANK_UNDERSIDE);
      // (a little short of the face of the block at an end)
      const short = Math.min(0.2, 0.1 / length);
      for (const [p, q] of [[a, d], [b, c]] as const) {
        // the ends of the planks, and the beam below them
        beam(p, q, -0.03, 0.03, -0.05, PLANK_TOP, PLANKS[2]!, INNER | OUTER | TOP | BOTTOM | ends);
        beam(ends & START ? between(p, q, short) : p, ends & END ? between(p, q, 1 - short) : q, -0.2, -0.04, -0.36, -0.05, under, INNER | OUTER | BOTTOM);
      }
      if (ends & START) faces.block(a, b, ...cornersAt(sill), -SILL, -0.03, DECK);
      if (ends & END) faces.block(d, c, ...cornersAt(total - sill), -SILL, -0.03, DECK);
    }
  }
  const bare = faces.count;
  const rails = openEnds(paths.flatMap((p) => p.rails.map(({ a, b }) => [a, b] as const)), paths.flatMap((p) => p.railsOn));
  for (const path of paths) {
    const { post, rail } = path.width < STEEL_FROM ? WOODEN : STEEL;
    for (const { a, b } of path.rails) {
      const ends = rails(a, b);
      beam(a, b, -0.05, 0.05, PLANK_TOP + 0.03, 0.14, post, AROUND | ends);
      beam(a, b, -0.02, 0.08, PATH_RAIL - 0.07, PATH_RAIL, rail, AROUND | ends);
      if (!detail) continue;
      beam(a, b, 0.01, 0.05, 0.38, 0.46, rail, AROUND | ends);
      beam(a, b, 0.01, 0.05, 0.66, 0.74, rail, AROUND | ends);
    }
  }
  if (detail) for (const run of railRuns(paths)) {
    const length = run.reduce((sum, r) => sum + r.length, 0);
    if (length < 0.1) continue;
    // one at each open end; where the railing goes on in the next tile, that one has it
    const count = Math.max(1, Math.ceil(length / POST_EVERY));
    const open = rails(run.at(-1)!.a, run.at(-1)!.b) & END;
    let [k, before] = [0, 0];
    for (let i = 0; i < count + (open ? 1 : 0); i++) {
      const at = Math.min(length - POST_WIDTH / 2, Math.max(POST_WIDTH / 2, (length * i) / count));
      while (k < run.length - 1 && before + run[k]!.length < at) before += run[k++]!.length;
      const { a, b, length: long, wood } = run[k]!;
      const p = between(a, b, (at - before) / long);
      const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z].map((d) => (d / long) * POST_WIDTH / 2) as [number, number, number];
      faces.beam({ ...p, x: p.x - dx, y: p.y - dy, z: p.z - dz }, { ...p, x: p.x + dx, y: p.y + dy, z: p.z + dz }, 0.03, 0.1, -0.3, PATH_RAIL - 0.07, (wood ? WOODEN : STEEL).post);
    }
  }
  const look = { vertexColors: true, side: DoubleSide } as const;
  return [
    // drawn in front of the strip of road under them also far away, where the depth cannot tell them apart; only they:
    // the offset grows with the slope, and would pull a beam seen from its edge through the planks
    meshOf(planks, planks.count, 'path-planks', new MeshLambertMaterial({ ...look, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 })),
    meshOf(faces, bare, 'path-bridge', new MeshLambertMaterial(look)),
  ];
}
