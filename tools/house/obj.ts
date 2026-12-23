/**
 * Reads 3D models in the OBJ format with their materials (MTL): text files that come from strangers, so every number
 * and index is checked and there are limits. Keeps what the furniture of a house needs: triangles with a normal,
 * image coordinates (v = 0 at the bottom, as in the file), a material and the name of their group.
 */
import earcut from 'earcut';
import { cross3, dot3, sub3, type Vec3 } from './geometry.ts';

export const OBJ_LIMITS = { bytes: 64 * 1024 * 1024, vertices: 500_000, triangles: 200_000, line: 100_000, corners: 2000, materials: 1000 } as const;
/** Larger numbers are a mistake. */
const MAX_NUMBER = 1e9;

/** Triangles with the same material and group. */
export interface ObjPart {
  group: string;
  /** Undefined: before the first `usemtl`. */
  material?: string;
  /** Whether all its corners have image coordinates in the file. */
  hasUvs: boolean;
  /** Per corner, three corners to a triangle: 3 numbers in `positions` and `normals`, 2 in `uvs`. */
  positions: number[];
  normals: number[];
  uvs: number[];
}

export interface ObjModel {
  parts: ObjPart[];
  /** The material files that it names, in order: each entry is what stands after one `mtllib`. */
  libraries: string[];
  /** The points of lines: they are not drawn, but count for the size of the model. */
  linePoints: number[];
}

/** The lines of a text without comments and empty ones; `\` at the end joins the next one. */
function* linesOf(text: string): Generator<string> {
  let joined = '';
  for (let at = 0; at < text.length; ) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    if (end - at + joined.length > OBJ_LIMITS.line) throw new Error('a line of its model is too long');
    const line = joined + text.slice(at, end).trim();
    at = end + 1;
    if (line.endsWith('\\')) {
      joined = `${line.slice(0, -1)} `;
      continue;
    }
    joined = '';
    if (line && !line.startsWith('#')) yield line;
  }
  if (joined.trim()) yield joined.trim();
}

/** The keyword of a line and what follows it. */
const split = (line: string): [string, string] => {
  const m = /^(\S+)\s*(.*)$/.exec(line)!;
  return [m[1]!, m[2]!];
};

/** A face without normals of its own that shares them where it meets others. */
interface SmoothFace {
  /** The point of each corner of its triangles. */
  points: number[];
  /** Where its first normal is in the list of the part. */
  at: number;
  normal: Vec3;
}

export function parseObj(text: string): ObjModel {
  const v: number[] = [], vt: number[] = [], vn: number[] = [];
  const parts = new Map<string, { part: ObjPart; smooth: SmoothFace[] }>();
  const libraries: string[] = [];
  const linePoints: number[] = [];
  let group = 'default', material: string | undefined, smooth = false, triangles = 0;

  const numbers = (rest: string, count: number, into: number[]) => {
    const words = rest.split(/\s+/, count);
    for (let k = 0; k < count; k++) {
      const n = Number(words[k] || NaN);
      if (!(Math.abs(n) <= MAX_NUMBER)) throw new Error('a number in its model is not valid');
      into.push(n);
    }
    if (into.length > OBJ_LIMITS.vertices * 3) throw new Error(`its model has more than ${OBJ_LIMITS.vertices} points`);
  };
  /** Counted from 1, or backwards from the end. */
  const index = (word: string | undefined, length: number): number => {
    const n = Number(word);
    const i = n < 0 ? length + n : n - 1;
    if (!Number.isInteger(i) || i < 0 || i >= length) throw new Error('its model names a point that it does not have');
    return i;
  };
  const point = (i: number): Vec3 => [v[i * 3]!, v[i * 3 + 1]!, v[i * 3 + 2]!];

  const addFace = (rest: string) => {
    const corners = rest.split(/\s+/).map((w) => w.split('/'));
    if (corners.length < 3) return;
    if (corners.length > OBJ_LIMITS.corners) throw new Error('a face of its model has too many corners');
    const ring = corners.map((c) => index(c[0], v.length / 3));
    // coordinates and normals count only when every corner has them
    const t = corners.every((c) => c[1]) ? corners.map((c) => index(c[1], vt.length / 2)) : undefined;
    const n = corners.every((c) => c[2]) ? corners.map((c) => index(c[2], vn.length / 3)) : undefined;
    const points = ring.map(point);
    const cut = triangulate(points);
    if (!cut) return;
    triangles += cut.corners.length / 3;
    if (triangles > OBJ_LIMITS.triangles) throw new Error(`its model has more than ${OBJ_LIMITS.triangles} triangles`);
    const key = JSON.stringify([group, material, !!t]);
    let into = parts.get(key);
    if (!into) parts.set(key, (into = { part: { group, material, hasUvs: !!t, positions: [], normals: [], uvs: [] }, smooth: [] }));
    const { part } = into;
    if (!n && smooth) into.smooth.push({ points: cut.corners.map((c) => ring[c]!), at: part.normals.length, normal: cut.normal });
    for (const c of cut.corners) {
      part.positions.push(...points[c]!);
      // (an image without coordinates lies on the model from the front)
      if (t) part.uvs.push(vt[t[c]! * 2]!, vt[t[c]! * 2 + 1]!);
      else part.uvs.push(points[c]![0], points[c]![1]);
      const own = n ? unit([vn[n[c]! * 3]!, vn[n[c]! * 3 + 1]!, vn[n[c]! * 3 + 2]!]) : undefined;
      part.normals.push(...(own ?? cut.normal));
    }
  };

  for (const line of linesOf(text)) {
    const [word, rest] = split(line);
    if (word === 'v') numbers(rest, 3, v);
    else if (word === 'vt') numbers(rest, 2, vt);
    else if (word === 'vn') numbers(rest, 3, vn);
    else if (word === 'f') addFace(rest);
    else if (word === 'l') {
      for (const w of rest.split(/\s+/)) linePoints.push(...point(index(w.split('/')[0], v.length / 3)));
      if (linePoints.length > OBJ_LIMITS.vertices * 3) throw new Error('its model has too many lines');
    } else if (word === 'g' || word === 'o') group = rest.split(/\s+/)[0] || 'default';
    else if (word === 's') smooth = rest !== 'off';
    else if (word === 'usemtl') material = rest;
    else if (word === 'mtllib' && rest && libraries.length < 20) libraries.push(rest);
  }
  for (const { part, smooth: faces } of parts.values()) smoothNormals(part, faces);
  return { parts: [...parts.values()].map((b) => b.part), libraries, linePoints };
}

const unit = (n: Vec3): Vec3 | undefined => {
  const length = Math.hypot(...n);
  return length > 1e-12 ? [n[0] / length, n[1] / length, n[2] / length] : undefined;
};

/** Cuts a polygon into triangles that turn the same way; undefined when it has no area. */
function triangulate(ring: readonly Vec3[]): { corners: number[]; normal: Vec3 } | undefined {
  let sum: Vec3 = [0, 0, 0];
  for (let i = 1; i + 1 < ring.length; i++) {
    const c = cross3(sub3(ring[i]!, ring[0]!), sub3(ring[i + 1]!, ring[0]!));
    sum = [sum[0] + c[0], sum[1] + c[1], sum[2] + c[2]];
  }
  const normal = unit(sum);
  if (!normal) return undefined;
  if (ring.length === 3) return { corners: [0, 1, 2], normal };
  // seen along the axis that it faces most
  const size = normal.map(Math.abs);
  const axis = size.indexOf(Math.max(...size));
  const [a, b] = [(axis + 1) % 3, (axis + 2) % 3] as [number, number];
  const corners = earcut(ring.flatMap((p) => [p[a]!, p[b]!]), [], 2);
  for (let i = 0; i < corners.length; i += 3) {
    const [p, q, r] = [ring[corners[i]!]!, ring[corners[i + 1]!]!, ring[corners[i + 2]!]!];
    if (dot3(cross3(sub3(q, p), sub3(r, p)), normal) < 0) [corners[i + 1], corners[i + 2]] = [corners[i + 2]!, corners[i + 1]!];
  }
  return corners.length ? { corners, normal } : undefined;
}

/** More faces than this at one point: they all count, without looking at the angle between them. */
const MANY = 64;

/** Where smooth faces meet at less than a right angle, they share the mean of their normals. */
function smoothNormals(part: ObjPart, faces: readonly SmoothFace[]): void {
  const around = new Map<number, Vec3[]>();
  for (const f of faces) {
    for (const p of new Set(f.points)) {
      const list = around.get(p);
      if (list) list.push(f.normal);
      else around.set(p, [f.normal]);
    }
  }
  const mean = (normals: readonly Vec3[]): Vec3 | undefined => unit(normals.reduce<Vec3>((s, n) => [s[0] + n[0], s[1] + n[1], s[2] + n[2]], [0, 0, 0]));
  const all = new Map<number, Vec3 | undefined>();
  for (const [p, normals] of around) if (normals.length > MANY) all.set(p, mean(normals));
  for (const f of faces) {
    f.points.forEach((p, i) => {
      const n = (all.has(p) ? all.get(p) : mean(around.get(p)!.filter((o) => dot3(o, f.normal) > 0))) ?? f.normal;
      for (let k = 0; k < 3; k++) part.normals[f.at + i * 3 + k] = n[k]!;
    });
  }
}

export interface MtlMaterial {
  /** Red, green and blue as the file has them, 0 to 1 (the values of a screen colour, not linear). */
  color: Vec3;
  opacity: number;
  /** What stands after `map_Kd`: the image, maybe after options. */
  image?: string;
}

export const DEFAULT_MATERIAL: MtlMaterial = { color: [0.7, 0.7, 0.65], opacity: 1 };

export function parseMtl(text: string, into: Map<string, MtlMaterial>): void {
  let current: MtlMaterial | undefined;
  const part = (word: string | undefined, fallback: number): number => {
    const n = Number(word || NaN);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
  };
  for (const line of linesOf(text)) {
    const [word, rest] = split(line);
    if (word === 'newmtl') {
      if (into.size >= OBJ_LIMITS.materials) throw new Error(`its model has more than ${OBJ_LIMITS.materials} materials`);
      into.set(rest, (current = { ...DEFAULT_MATERIAL }));
    } else if (!current) continue;
    else if (word === 'Kd') {
      const [r, g, b] = rest.split(/\s+/);
      const red = part(r, DEFAULT_MATERIAL.color[0]);
      current.color = [red, part(g, red), part(b, red)];
    } else if (word === 'd') current.opacity = part(rest.split(/\s+/).at(-1), 1);
    else if (word === 'map_Kd' && rest) current.image = rest;
  }
}
