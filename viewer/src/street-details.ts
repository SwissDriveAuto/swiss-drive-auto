/**
 * Small things in the streets of a town (the option "Street details"), near
 * the camera: covers of the sewers and grates at the kerb, newer asphalt where
 * the road was dug up, road signs, and bins beside lamps and benches.
 *
 * - **Guessed:** none of them is mapped. They are seeded by their place
 *   (street-places.ts), so they are always the same ones, and only where the
 *   land beside the street is paved: in towns (but for the signs of crossings
 *   and junctions). A sign says only what the drawn streets say: a crossing
 *   before a crossing, and at a junction of a side street with a wider one who
 *   gives way. No sign has a number or a name.
 * - **Only drawn:** nothing here stops a vehicle or counts in a race, whatever
 *   the graphics. Signs and bins that a vehicle runs into fall over (`fallOf`),
 *   and stand again when nobody is near any more (`STANDS_AGAIN`).
 * - **Drawing** (street-life.ts): one draw for each kind.
 */
import { BufferAttribute, CanvasTexture, CylinderGeometry, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshLambertMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3, type BufferGeometry, type Material, type Texture } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoadNetwork, type Segment } from './roadnet.ts';
import { PAVED, type StreetGround } from './sidewalks.ts';
import { coloured, type Standing } from './street-furniture.ts';
import type { Strip } from './street-life.ts';
import { eachSlot, kindOf, NO_ORIGIN, placeSeed, type MapOrigin } from './street-places.ts';

/** A flat piece on the road, as wide as this, m. */
export interface Decal extends Strip {
  wide: number;
}

export const SIGNS = ['crossing', 'yield', 'priority', 'no-parking'] as const;
export type SignKind = (typeof SIGNS)[number];
/** A road sign: it looks to those who come. */
export interface Sign extends Standing {
  sign: SignKind;
}

export interface StreetDetails {
  covers: Decal[];
  grates: Decal[];
  patches: Decal[];
  signs: Sign[];
  bins: Standing[];
}
export const noDetails = (): StreetDetails => ({ covers: [], grates: [], patches: [], signs: [], bins: [] });

export interface DetailSource {
  roads: Pick<RoadNetwork, 'forEachNear' | 'junctionAt' | 'heightOn' | 'groundAt'>;
  ground: (x: number, z: number) => StreetGround | undefined;
  terrain: (x: number, z: number) => number | undefined;
  origin?: MapOrigin;
}

/** How far they are drawn: this share of what else stands beside the streets, and at most so far, m. */
export const DETAIL = { share: 0.5, most: 110 } as const;
/** From one slot to the next along a street, m, and how many of them have the thing. */
const COVER = { slot: 26, share: 0.6, size: 0.68 } as const;
const GRATE = { slot: 19, share: 0.8, length: 0.5, wide: 0.34, edge: 0.26 } as const;
const PATCH = { slot: 17, share: 0.3 } as const;
/** The places of a sign's post from the edge of the street, of which it has the first with `room` around it (the land cover is coarse), how far it stands before what it is about, and how far below the street the ground may be (its post goes 0.3 m into it), m. */
const SIGN = { beside: [0.6, 0.85, 1.1, 1.4], room: 0.2, before: 0.9, drop: 0.45 } as const;
/** A street is wider than another from this much of half a width on, m. */
const WIDER = 0.45;
/** How many of the lamps have a bin, and a sign that forbids to park. */
const BINS = 0.3;
const NO_PARKING = 0.16;
/** The asphalt is drawn up to this far above the surface the wheels roll on, m. */
const ASPHALT = 0.035;

/** The point `d` m along a segment and `u` m to the left of its middle. */
const place = (s: Segment, d: number, u: number): [number, number] => {
  const [ux, uz] = [(s.bx - s.ax) / s.length, (s.bz - s.az) / s.length];
  return [s.ax + ux * d + uz * u, s.az + uz * d - ux * u];
};

/** What lies in the road along a segment of a street, where the middle of its slot is `within` a part of the map. */
export function decalsAlong(src: DetailSource, s: Segment, within: (x: number, z: number) => boolean, out: StreetDetails): void {
  const { roads, ground, origin = NO_ORIGIN } = src;
  if (s.surface !== 'paved' || s.carried || s.tunnel || s.length < 1 || kindOf(s) < 2) return;
  const [ux, uz] = [(s.bx - s.ax) / s.length, (s.bz - s.az) / s.length];
  const paved = (d: number, side: number): boolean => (ground(...place(s, d, side * (s.half + 0.9)))?.paved ?? 0) >= PAVED;
  const height = (x: number, z: number, d: number): number => {
    const near = roads.heightOn(s, Math.min(1, Math.max(0, d / s.length)));
    return (roads.groundAt(x, z, near, near) ?? near) + ASPHALT;
  };
  /** A piece `length` long, turned by an angle from the way of the street. */
  const lay = (list: Decal[], d: number, u: number, length: number, wide: number, turn = 0): void => {
    const [x, z] = place(s, d, u);
    const [dx, dz] = [((ux * Math.cos(turn) - uz * Math.sin(turn)) * length) / 2, ((uz * Math.cos(turn) + ux * Math.sin(turn)) * length) / 2];
    const along = dx * ux + dz * uz;
    const [ya, yb] = [height(x - dx, z - dz, d - along), height(x + dx, z + dz, d + along)];
    // (how it leans across the way it lies)
    const [sx, sz] = [(dz / (length / 2)) * (wide / 2), (-dx / (length / 2)) * (wide / 2)];
    const tilt = (height(x + sx, z + sz, d) - height(x - sx, z - sz, d)) / wide;
    list.push({ x, y: (ya + yb) / 2, z, dx, dy: (yb - ya) / 2, dz, tilt, wide });
  };
  eachSlot(roads, s, COVER.slot, within, (d) => {
    const [x, z] = place(s, d, 0);
    const v = placeSeed(origin, x, z, 1009);
    if (v > COVER.share || (!paved(d, 1) && !paved(d, -1))) return;
    const side = v < COVER.share / 2 ? 1 : -1;
    lay(out.covers, d, side * s.half * (0.3 + 0.25 * placeSeed(origin, x, z, 1013)), COVER.size, COVER.size, 6.28 * placeSeed(origin, x, z, 1019));
  });
  eachSlot(roads, s, GRATE.slot, within, (d) => {
    for (const side of [1, -1]) {
      const [x, z] = place(s, d, side * (s.half - GRATE.edge));
      if (placeSeed(origin, x, z, 1021) < GRATE.share && paved(d, side)) lay(out.grates, d, side * (s.half - GRATE.edge), GRATE.length, GRATE.wide);
    }
  });
  eachSlot(roads, s, PATCH.slot, within, (d) => {
    const [x, z] = place(s, d, 0);
    const v = placeSeed(origin, x, z, 1031);
    if (v > PATCH.share || (!paved(d, 1) && !paved(d, -1))) return;
    // a trench along or across the street, or a square piece
    const [shape, long, aside] = [v / PATCH.share, placeSeed(origin, x, z, 1033), 2 * placeSeed(origin, x, z, 1039) - 1];
    const [length, wide] = shape < 0.4 ? [3 + 2.5 * long, 0.55] : shape < 0.6 ? [0.6, Math.min(2 * s.half - 0.5, 2.2 + 2 * long)] : [1.2 + 1.6 * long, 1 + 0.8 * shape];
    if (d - length / 2 < 0 || d + length / 2 > s.length) return;
    lay(out.patches, d, aside * Math.max(0, s.half - wide / 2 - 0.15), length, wide);
  });
}

/** What a crossing is for its signs (street-life.ts has the whole). */
interface AtCrossing {
  x: number;
  z: number;
  ux: number;
  uz: number;
  half: number;
}

/** A sign for those who come along (ux, uz): beside the street of this half width through (x, z), on their right, where it is free and the ground does not fall away under its post. */
function signAt({ ground, terrain }: DetailSource, x: number, z: number, ux: number, uz: number, half: number, street: number, sign: SignKind): Sign[] {
  for (const beside of SIGN.beside) {
    const [px, pz] = [x - uz * (half + beside), z + ux * (half + beside)];
    if ((ground(px, pz)?.clear ?? 0) < SIGN.room) continue;
    const y = terrain(px, pz);
    if (y !== undefined && y < street - SIGN.drop) continue;
    return [{ x: px, y: y === undefined ? street : Math.min(street + 0.4, Math.max(y, street - 0.2)), z: pz, dx: -ux, dz: -uz, sign }];
  }
  return [];
}

/** The two signs of a crossing `length` m long, for each direction one. */
export const signsOfCrossing = (src: DetailSource, c: AtCrossing, y: number, length: number): Sign[] =>
  [1, -1].flatMap((way) => signAt(src, c.x - way * c.ux * (length / 2 + SIGN.before), c.z - way * c.uz * (length / 2 + SIGN.before), way * c.ux, way * c.uz, c.half, y, 'crossing'));

/** The streets of a junction pass this near to each other's ends in it, m. */
const MEET = 9;

/** The signs that say who gives way, where a segment comes into a junction of a wider street with a smaller one. */
export function signsOfWay(src: DetailSource, s: Segment, within: (x: number, z: number) => boolean): Sign[] {
  const { roads } = src;
  if (s.surface !== 'paved' || s.carried || s.tunnel || s.length < 0.5 || kindOf(s) < 1.8) return [];
  const [ux, uz] = [(s.bx - s.ax) / s.length, (s.bz - s.az) / s.length];
  const inside = (t: number): boolean => roads.junctionAt(s.ax + (s.bx - s.ax) * t, s.az + (s.bz - s.az) * t) !== undefined;
  if (inside(0) === inside(1)) return [];
  const way = inside(1) ? 1 : -1;
  const [ex, ez] = way > 0 ? [s.bx, s.bz] : [s.ax, s.az];
  if (!within(ex, ez)) return [];
  // the widest of the streets that cross it there
  let widest = 0;
  roads.forEachNear(ex, ez, MEET, (o) => {
    if (o === s || o.line === s.line || o.surface !== 'paved' || o.tunnel || o.carried || kindOf(o) < 1.8 || Math.abs((o.bx - o.ax) * ux + (o.bz - o.az) * uz) > 0.8 * o.length) return;
    if (kindOf(o) > widest && RoadNetwork.project(o, ex, ez).distance < MEET) widest = kindOf(o);
  });
  const sign = !widest ? undefined : widest > kindOf(s) + WIDER ? 'yield' : kindOf(s) > widest + WIDER ? 'priority' : undefined;
  if (!sign) return [];
  // the last place before the junction
  let [out, into] = way > 0 ? [0, 1] : [1, 0];
  for (let k = 0; k < 7; k++) {
    const m = (out + into) / 2;
    if (inside(m)) into = m;
    else out = m;
  }
  const at = place(s, out * s.length - way * SIGN.before, 0);
  return signAt(src, ...at, way * ux, way * uz, s.half, roads.heightOn(s, out), sign);
}

/** Bins beside some of the lamps and beside the benches, and signs on the posts of other lamps, if none may park there. */
export function besideLamps(src: DetailSource, lamps: readonly Standing[], benches: readonly Standing[], within: (x: number, z: number) => boolean, out: StreetDetails): void {
  const { origin = NO_ORIGIN, ground, terrain } = src;
  const bin = (s: Standing, along: number): void => {
    const [x, z] = [s.x - s.dz * along, s.z + s.dx * along];
    const g = ground(x, z);
    if (g && g.clear >= 0.25) out.bins.push({ x, y: terrain(x, z) ?? s.y, z, dx: s.dx, dz: s.dz });
  };
  for (const l of lamps) {
    if (!within(l.x, l.z)) continue;
    const v = placeSeed(origin, l.x, l.z, 1049);
    if (v < BINS) bin(l, 0.62);
    // (its face along the street, and its post in that of the lamp)
    else if (v > 1 - NO_PARKING) out.signs.push({ ...l, dx: -l.dz, dz: l.dx, sign: 'no-parking' });
  }
  for (const b of benches) if (within(b.x, b.z)) bin(b, 1.35);
}

// ------------------------------------------------------------------ what a vehicle runs into

/** Something that was run over: where it stood, the way it went, how far, and when, ms. */
export interface Fall {
  x: number;
  z: number;
  dx: number;
  dz: number;
  far: number;
  at: number;
}
/** How long it takes to fall, ms. */
export const FALL_MS = 420;
/** It stands again when every camera is this far away, m: farther than such things are drawn (`DETAIL`). */
export const STANDS_AGAIN = 200;
/** Half a vehicle's length and width, with half of the thing, m. */
const RAM = { along: 2.3, across: 1.05 } as const;

/** How what stands at `s` falls when a vehicle in the middle of (x, z) goes by (vx, vz) m/s; undefined while they do not meet. */
export function fallOf(s: Standing, x: number, z: number, vx: number, vz: number, at: number): Fall | undefined {
  const speed = Math.hypot(vx, vz);
  // (rolling slowly it is pushed over too; what was put there from elsewhere has no speed)
  if (!(speed > 0.6 && speed < 150)) return undefined;
  const [dx, dz] = [vx / speed, vz / speed];
  const along = (s.x - x) * dx + (s.z - z) * dz;
  const across = (s.z - z) * dx - (s.x - x) * dz;
  if (Math.abs(along) > RAM.along || Math.abs(across) > RAM.across) return undefined;
  // a little to the side where it was hit
  const [fx, fz] = [dx - dz * across * 0.5, dz + dx * across * 0.5];
  const l = Math.hypot(fx, fz);
  return { x: s.x, z: s.z, dx: fx / l, dz: fz / l, far: Math.min(3, speed * 0.13), at };
}

const lean = new Quaternion();
const axis = new Vector3();
const [foot, shift] = [new Matrix4(), new Matrix4()];

/** Turns the place `m` of what stands at `s` to where it is on its way down; `rest`: how high above the ground it lies then, m. */
export function fell(m: Matrix4, s: Standing, f: Fall, now: number, rest: number): Matrix4 {
  const t = Math.min(1, Math.max(0, (now - f.at) / FALL_MS));
  // it starts slowly, and lies a little short of flat
  const down = t * t * (3 - 2 * t);
  lean.setFromAxisAngle(axis.set(f.dz, 0, -f.dx), down * 1.53);
  foot.makeTranslation(-s.x, -s.y, -s.z);
  shift.makeTranslation(s.x + f.dx * f.far * t * (2 - t), s.y + rest * down, s.z + f.dz * f.far * t * (2 - t));
  return m.premultiply(foot).premultiply(foot.makeRotationFromQuaternion(lean)).premultiply(shift);
}

// ------------------------------------------------------------------ shapes and pictures

/** The parts of the picture of what lies in the road: from and to across and down, in shares of it. */
const CELLS = { covers: [0, 0, 0.5, 1], grates: [0.5, 0, 0.75, 1], patches: [0.75, 0, 1, 1] } as const;
export type DecalKind = keyof typeof CELLS;

/** A flat piece 1 m wide and 2 m long along z, with its part of the picture. */
export function decalGeometry(kind: DecalKind): BufferGeometry {
  const g = new PlaneGeometry(1, 2).rotateX(-Math.PI / 2).translate(0, 0.012, 0);
  const uv = g.getAttribute('uv');
  const [u0, v0, u1, v1] = CELLS[kind];
  // (a texel inside, so that no neighbour shows)
  const inset = (a: number, b: number, t: number, px: number): number => a + 1.5 / px + (b - a - 3 / px) * t;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, inset(u0, u1, uv.getX(i), 512), inset(v0, v1, 1 - uv.getY(i), 256));
  return g;
}

const canvasOf = (width: number, height: number): CanvasRenderingContext2D | undefined => {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  return canvas.getContext('2d') ?? undefined;
};

const textureOf = (g: CanvasRenderingContext2D, name: string, anisotropy: number): Texture => {
  const t = new CanvasTexture(g.canvas);
  t.name = name;
  t.colorSpace = SRGBColorSpace;
  t.flipY = false;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  return t;
};

/** A cast iron cover, a grate, and a piece of newer asphalt through which the old one shows. */
function decalPicture(): Texture | undefined {
  const g = canvasOf(512, 256);
  if (!g) return undefined;
  const disc = (r: number, colour: string): void => {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(128, 128, r, 0, 2 * Math.PI);
    g.fill();
  };
  // the frame, the gap, and the lid with its studs
  disc(125, 'rgba(30,29,29,0.55)');
  disc(120, '#6e6a66');
  disc(104, '#1c1b1b');
  disc(100, '#5a5753');
  g.save();
  g.beginPath();
  g.arc(128, 128, 92, 0, 2 * Math.PI);
  g.clip();
  for (let y = -6; y <= 6; y++)
    for (let x = -6; x <= 6; x++) {
      const [px, py] = [128 + (x + (y & 1) / 2) * 17, 128 + y * 15];
      g.fillStyle = '#383634';
      g.fillRect(px - 4, py - 3, 11, 10);
      g.fillStyle = '#7d7974';
      g.fillRect(px - 5, py - 5, 10, 9);
    }
  g.restore();
  disc(17, '#5f5c58');
  for (const x of [58, 198]) {
    g.fillStyle = '#121212';
    g.fillRect(x - 7, 122, 14, 11);
  }
  const rust = g.createRadialGradient(100, 150, 10, 128, 128, 118);
  rust.addColorStop(0, 'rgba(96,62,38,0.34)');
  rust.addColorStop(1, 'rgba(70,52,40,0.08)');
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = rust;
  g.fillRect(0, 0, 256, 256);
  g.globalCompositeOperation = 'source-over';
  // the grate: a frame with slots across
  g.fillStyle = 'rgba(30,29,29,0.6)';
  g.fillRect(258, 2, 124, 252);
  g.fillStyle = '#65615d';
  g.fillRect(262, 6, 116, 244);
  g.fillStyle = '#0c0c0d';
  g.fillRect(273, 17, 94, 222);
  for (let k = 0; k < 10; k++) {
    g.fillStyle = '#6b6762';
    g.fillRect(273, 26 + k * 22, 94, 10);
    g.fillStyle = '#8b867f';
    g.fillRect(273, 26 + k * 22, 94, 2.5);
  }
  g.fillStyle = '#6b6762';
  g.fillRect(317, 17, 7, 222);
  // the newer asphalt: darker, sealed with tar along its edge
  g.fillStyle = 'rgba(30,30,32,0.3)';
  g.fillRect(388, 5, 120, 246);
  let n = 7;
  const next = (): number => (n = (n * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1500; i++) {
    g.fillStyle = next() < 0.5 ? `rgba(0,0,0,${0.06 + 0.14 * next()})` : `rgba(160,160,160,${0.05 + 0.1 * next()})`;
    g.fillRect(389 + 117 * next(), 6 + 243 * next(), 1 + next(), 1 + next());
  }
  g.strokeStyle = 'rgba(16,16,17,0.55)';
  g.lineJoin = 'round';
  g.lineWidth = 5;
  g.beginPath();
  const rim: [number, number][] = [];
  for (let i = 0; i <= 10; i++) rim.push([390 + 11.6 * i, 7]);
  for (let i = 1; i <= 20; i++) rim.push([506, 7 + 12.1 * i]);
  for (let i = 1; i <= 10; i++) rim.push([506 - 11.6 * i, 249]);
  for (let i = 1; i < 20; i++) rim.push([390, 249 - 12.1 * i]);
  rim.forEach(([x, y], i) => (i ? g.lineTo(x + 2.4 * next() - 1.2, y + 2.4 * next() - 1.2) : g.moveTo(x, y)));
  g.closePath();
  g.stroke();
  return textureOf(g, 'street-decals', 8);
}

/** The material of all that lies in the road: it is laid over the asphalt, a little in front of it in depth. */
export function decalMaterial(): Material {
  const map = decalPicture();
  return new MeshLambertMaterial({ map: map ?? null, visible: !!map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, name: 'street-decals' });
}

/** The middle of a sign's face above the ground, m, and its side. */
const FACE = { up: 2.35, size: 0.66 } as const;

/** A sign on its post, looking towards −z: every kind has the same shape, and its own part of the picture. */
export function signGeometry(): BufferGeometry {
  const { up, size } = FACE;
  const cells = (g: BufferGeometry, row: number, at?: number): BufferGeometry => {
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (at ?? uv.getX(i)) / SIGNS.length, (row + (at ?? 1 - uv.getY(i))) / 2);
    return g.toNonIndexed();
  };
  return mergeGeometries([
    cells(new PlaneGeometry(size, size).rotateY(Math.PI).translate(0, up, -0.045), 0),
    cells(new PlaneGeometry(size, size).translate(0, up, -0.035), 1),
    // (the middle of the back of a sign is as grey as its post)
    cells(new CylinderGeometry(0.03, 0.03, up + size / 2 + 0.3, 7, 1, true).translate(0, (up + size / 2 - 0.3) / 2, 0), 1, 0.5),
  ])!;
}

/** The faces of the signs, and below them their backs. */
function signPicture(): Texture | undefined {
  const size = 128;
  const g = canvasOf(size * SIGNS.length, 2 * size);
  if (!g) return undefined;
  const shape = (points: readonly (readonly [number, number])[], colour: string, round = 0): void => {
    g.fillStyle = g.strokeStyle = colour;
    g.lineJoin = 'round';
    g.lineWidth = 2 * round;
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
    if (round) g.stroke();
  };
  const square = (r: number): [number, number][] => [[64 - r, 64 - r], [64 + r, 64 - r], [64 + r, 64 + r], [64 - r, 64 + r]];
  const diamond = (r: number): [number, number][] => [[64, 64 - r], [64 + r, 64], [64, 64 + r], [64 - r, 64]];
  /** Its point down, as far from the middle as `r`. */
  const down = (r: number): [number, number][] => [[64 - r * 0.93, 60 - r * 0.6], [64 + r * 0.93, 60 - r * 0.6], [64, 60 + r]];
  const disc = (r: number, colour: string): void => {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(64, 64, r, 0, 2 * Math.PI);
    g.fill();
  };
  const line = (width: number, colour: string, ...points: (readonly [number, number])[]): void => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  };
  const [blue, red, white, grey] = ['#1552a8', '#c4161c', '#eef0f0', '#85888b'];
  const faces: Record<SignKind, (back: boolean) => void> = {
    crossing: (back) => {
      shape(square(55), back ? grey : white, 7);
      if (back) return;
      shape(square(52), blue, 6);
      shape([[64, 16], [112, 104], [16, 104]], white, 2);
      // someone who walks over the bars
      disc(0, white);
      g.fillStyle = '#15171a';
      g.beginPath();
      g.arc(66, 43, 6, 0, 2 * Math.PI);
      g.fill();
      line(9, '#15171a', [65, 54], [62, 71]);
      line(5, '#15171a', [65, 54], [76, 65]);
      line(5, '#15171a', [64, 55], [53, 65]);
      line(6, '#15171a', [62, 72], [73, 84], [76, 93]);
      line(6, '#15171a', [62, 72], [57, 84], [48, 93]);
      for (const x of [30, 46, 62, 78, 94]) shape([[x, 97], [x + 7, 97], [x + 9, 102], [x - 1, 102]], '#15171a');
    },
    yield: (back) => {
      shape(down(52), back ? grey : red, 7);
      if (!back) shape(down(31), white, 3);
    },
    priority: (back) => {
      shape(diamond(56), back ? grey : white, 5);
      if (back) return;
      shape(diamond(52), '#1c1c1c', 4);
      shape(diamond(50), white, 4);
      shape(diamond(34), '#f2b200', 3);
    },
    'no-parking': (back) => {
      disc(47, back ? grey : red);
      if (back) return;
      disc(38, blue);
      line(9, red, [36, 36], [92, 92]);
    },
  };
  SIGNS.forEach((kind, i) => {
    for (const row of [0, 1]) {
      g.save();
      g.translate(i * size, row * size);
      faces[kind](!!row);
      g.restore();
    }
  });
  return textureOf(g, 'road-signs', 4);
}

/** The material of the signs: the colour of an instance (`signCell`) says which part of the picture it has. */
export function signMaterial(): Material {
  const map = signPicture();
  const m = new MeshLambertMaterial({ map: map ?? null, visible: !!map, alphaTest: 0.5, name: 'road-signs' });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\n#if defined(USE_MAP) && defined(USE_INSTANCING_COLOR)\n  vMapUv.x += floor(instanceColor.r * 8.0 + 0.5) / ${SIGNS.length.toFixed(1)};\n#endif`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '');
  };
  m.customProgramCacheKey = () => 'vt-road-signs';
  return m;
}
/** The red of an instance's colour for a kind of sign. */
export const signCell = (kind: SignKind): number => SIGNS.indexOf(kind) / 8;

/** A bin 1 m high under a small roof, on a post at its back. */
export function binGeometry(): BufferGeometry {
  const [dark, steel] = [[0.035, 0.04, 0.042], [0.2, 0.205, 0.21]] as const;
  const g = mergeGeometries([
    coloured(new CylinderGeometry(0.21, 0.19, 0.6, 12, 1, true).translate(0, 0.48, 0), dark),
    coloured(new CylinderGeometry(0.19, 0.19, 0.02, 12).translate(0, 0.19, 0), dark),
    coloured(new CylinderGeometry(0.217, 0.217, 0.045, 12, 1, true).translate(0, 0.76, 0), steel),
    coloured(new CylinderGeometry(0.19, 0.19, 0.01, 12).translate(0, 0.7, 0), [0.004, 0.004, 0.004]),
    coloured(new CylinderGeometry(0.12, 0.225, 0.07, 12).translate(0, 0.995, 0), dark),
    coloured(new CylinderGeometry(0.028, 0.028, 1.3, 6, 1, true).translate(0, 0.33, 0.2), steel),
  ])!;
  // (its post a little into the roof)
  g.setAttribute('position', new BufferAttribute(Float32Array.from(g.getAttribute('position').array), 3));
  return g;
}
