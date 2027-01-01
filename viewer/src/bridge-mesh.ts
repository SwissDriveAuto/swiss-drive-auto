import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshLambertMaterial } from 'three';
import { evenRims, RIM } from './snow-cover.ts';
import { between, RAIL_HEIGHT, type Bridge, type EdgePoint } from './bridge.ts';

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
  flat([a, b, c, d]: Bridge['slabs'][number], h: number, colour: readonly [number, number, number]): void {
    this.add(a.x, a.y + h, a.z, b.x, b.y + h, b.z, c.x, c.y + h, c.z, d.x, d.y + h, d.z, colour);
  }

  geometry(): BufferGeometry {
    const corners = this.count * 4;
    const index = corners > 65535 ? new Uint32Array(this.count * 6) : new Uint16Array(this.count * 6);
    for (let k = 0, i = 0; k < corners; k += 4) {
      index[i++] = k;
      index[i++] = k + 1;
      index[i++] = k + 2;
      index[i++] = k;
      index[i++] = k + 2;
      index[i++] = k + 3;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.positions.slice(0, corners * 3), 3));
    geometry.setAttribute('normal', new BufferAttribute(this.normals.slice(0, corners * 3), 3));
    geometry.setAttribute('color', new BufferAttribute(this.colours.slice(0, corners * 3), 3));
    geometry.setIndex(new BufferAttribute(index, 1));
    return geometry;
  }
}

/** Where an edge begins or ends, and across what: two pieces that share it go on without a gap. */
const joint = (p: EdgePoint): string => `${p.x} ${p.y} ${p.z} ${p.nx} ${p.nz}`;

/** Which ends of a piece from a to b are open: no other piece ends or begins there. */
function openEnds(pieces: readonly (readonly [EdgePoint, EdgePoint])[]): (a: EdgePoint, b: EdgePoint) => number {
  const starts = new Set(pieces.map(([a]) => joint(a)));
  const ends = new Set(pieces.map(([, b]) => joint(b)));
  return (a, b) => (ends.has(joint(a)) ? 0 : START) | (starts.has(joint(b)) ? 0 : END);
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
  const deck = faces.count * 4;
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
  const geometry = faces.geometry();
  const rims = evenRims(faces.count * 4);
  rims.array.fill(0, 0, deck * 4);
  geometry.setAttribute(RIM, rims);
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
  mesh.name = 'bridge';
  mesh.receiveShadow = true;
  return mesh;
}
