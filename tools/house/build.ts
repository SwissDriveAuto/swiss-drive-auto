/**
 * `build`: plan.json → one GLB per level (walls with openings cut out, floor
 * slab with stair holes, ceiling, stairs) and roof.glb. Y up, metres,
 * house-local frame. Every wall side, floor, ceiling, stair part and roof
 * surface is its own named node with its own material.
 */
import { EPS, pointInPolygon, type Vec3 } from './geometry.ts';
import { Mesh } from './mesh.ts';
import { levelMap, nextLevel, roofPartHeight, roofPartRect, sortedLevels, wallEnds, wallFrame, wallPoint, wallTopAt, wallTopProfile } from './model.ts';
import type { SceneNode } from './gltf.ts';
import type { Defaults, Finish, Level, Opening, Plan, RoofPart, Stair, Vec2, Wall } from './types.ts';

export const DEFAULT_FINISHES: Required<Defaults> = {
  wall: { color: '#f2efe8', material: 'plaster' },
  floor: { color: '#b08d64', material: 'wood' },
  ceiling: { color: '#ffffff', material: 'plaster' },
  slab: { color: '#bdbdbd', material: 'concrete' },
  stair: { color: '#8a6a4a', material: 'wood' },
  roof: { color: '#8c4a3a', material: 'tiles' },
  roofUnderside: { color: '#c8a27a', material: 'wood' },
};

const finishOf = (plan: Plan, key: keyof Defaults, own?: Finish): Finish => own ?? plan.defaults?.[key] ?? DEFAULT_FINISHES[key];

const node = (name: string, mesh: Mesh, finish: Finish, extras?: Record<string, unknown>): SceneNode => ({
  name,
  mesh,
  color: finish.color,
  extras: { ...extras, ...(finish.material ? { material: finish.material } : {}) },
});

// ---------------------------------------------------------------- walls

const TOP = Infinity;

/** Builds the two sides and the edge faces (top, ends, reveals) of one wall. */
export function buildWall(plan: Plan, wall: Wall, level: Level, openings: readonly Opening[]): { left: Mesh; right: Mesh; edges: Mesh } {
  const f = wallFrame(wall);
  const [startEnd, endEnd] = wallEnds(plan, wall);
  const u0 = -startEnd.extend;
  const u1 = f.length + endEnd.extend;
  const half = wall.thickness / 2;
  const y0 = level.elevation;
  const ops = openings.map((o) => ({ a: o.offset - o.width / 2, b: o.offset + o.width / 2, sill: o.sill, head: o.sill + o.height }));
  const extra = ops.flatMap((o) => [o.a, o.b]);
  const us = [...new Set([...wallTopProfile(plan, wall, level, half, u0, u1, extra), ...wallTopProfile(plan, wall, level, -half, u0, u1, extra)].map((s) => s.u))]
    .sort((a, b) => a - b)
    .filter((u, i, arr) => i === 0 || u - arr[i - 1]! > 1e-5);
  const topAt = (u: number, s: number) => wallTopAt(plan, wall, level, wallPoint(f, u, s));
  const P = (u: number, s: number, v: number): Vec3 => {
    const p = wallPoint(f, u, s);
    return [p[0], y0 + v, p[1]];
  };
  const dir: Vec3 = [f.dir[0], 0, f.dir[1]];
  const leftN: Vec3 = [f.left[0], 0, f.left[1]];
  const rightN: Vec3 = [-f.left[0], 0, -f.left[1]];

  const face = (s: number, hint: Vec3): Mesh => {
    const m = new Mesh();
    for (let i = 0; i + 1 < us.length; i++) {
      const ua = us[i]!;
      const ub = us[i + 1]!;
      const ta = topAt(ua, s);
      const tb = topAt(ub, s);
      const mid = (ua + ub) / 2;
      let intervals: [number, number][] = [[0, TOP]];
      for (const o of ops) {
        if (mid <= o.a || mid >= o.b) continue;
        intervals = intervals.flatMap(([lo, hi]): [number, number][] => {
          const out: [number, number][] = [];
          if (Math.min(hi, o.sill) > lo + EPS) out.push([lo, Math.min(hi, o.sill)]);
          if (hi > Math.max(lo, o.head) + EPS) out.push([Math.max(lo, o.head), hi]);
          return out;
        });
      }
      for (const [lo, hi] of intervals) {
        const ha = hi === TOP ? Math.max(lo, ta) : Math.min(hi, Math.max(lo, ta));
        const hb = hi === TOP ? Math.max(lo, tb) : Math.min(hi, Math.max(lo, tb));
        m.quad(P(ua, s, lo), P(ub, s, lo), P(ub, s, hb), P(ua, s, ha), hint);
      }
    }
    return m;
  };

  const edges = new Mesh();
  const up: Vec3 = [0, 1, 0];
  for (let i = 0; i + 1 < us.length; i++) {
    const ua = us[i]!;
    const ub = us[i + 1]!;
    edges.quad(P(ua, half, topAt(ua, half)), P(ub, half, topAt(ub, half)), P(ub, -half, topAt(ub, -half)), P(ua, -half, topAt(ua, -half)), up);
  }
  const endFace = (u: number, hint: Vec3) => edges.quad(P(u, half, 0), P(u, -half, 0), P(u, -half, topAt(u, -half)), P(u, half, topAt(u, half)), hint);
  if (!startEnd.covered) endFace(u0, [-dir[0], 0, -dir[2]]);
  if (!endEnd.covered) endFace(u1, dir);
  for (const o of ops) {
    // Reveals follow each face's own top, so a head that runs into a sloped roof is clipped per face.
    const span = [o.a, o.b, ...us.filter((u) => u > o.a && u < o.b)];
    const topL = Math.min(...span.map((u) => topAt(u, half)));
    const topR = Math.min(...span.map((u) => topAt(u, -half)));
    const hL = Math.min(o.head, topL);
    const hR = Math.min(o.head, topR);
    if (Math.max(hL, hR) <= o.sill + EPS) continue;
    edges.quad(P(o.a, half, o.sill), P(o.a, -half, o.sill), P(o.a, -half, hR), P(o.a, half, hL), dir);
    edges.quad(P(o.b, half, o.sill), P(o.b, -half, o.sill), P(o.b, -half, hR), P(o.b, half, hL), [-dir[0], 0, -dir[2]]);
    if (o.sill > EPS) edges.quad(P(o.a, half, o.sill), P(o.b, half, o.sill), P(o.b, -half, o.sill), P(o.a, -half, o.sill), up);
    if (o.head < Math.max(topL, topR) - EPS) edges.quad(P(o.a, half, hL), P(o.b, half, hL), P(o.b, -half, hR), P(o.a, -half, hR), [0, -1, 0]);
  }
  return { left: face(half, leftN), right: face(-half, rightN), edges };
}

// ---------------------------------------------------------------- slabs, ceilings

function holesInside(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[]): Vec2[][] {
  return holes.filter((h) => h.every((p) => pointInPolygon(p, outline))).map((h) => [...h]);
}

export function buildSlabNodes(plan: Plan, level: Level): SceneNode[] {
  const nodes: SceneNode[] = [];
  for (const slab of plan.slabs.filter((s) => s.level === level.id)) {
    const holes = holesInside(slab.outline, (slab.holes ?? []).map((h) => h.outline));
    const top = level.elevation;
    const bottom = level.elevation - level.slabThickness;
    const floor = new Mesh();
    floor.horizontalPolygon(slab.outline, holes, top, true);
    nodes.push(node(`floor/${slab.id}`, floor, finishOf(plan, 'floor', slab.floor), { kind: 'floor', id: slab.id }));
    if (level.slabThickness > EPS) {
      const under = new Mesh();
      under.horizontalPolygon(slab.outline, holes, bottom, false);
      nodes.push(node(`slab/${slab.id}/underside`, under, finishOf(plan, 'slab', slab.underside), { kind: 'slab-underside', id: slab.id }));
      const edge = new Mesh();
      edge.polygonSides(slab.outline, holes, bottom, top);
      nodes.push(node(`slab/${slab.id}/edge`, edge, finishOf(plan, 'slab'), { kind: 'slab-edge', id: slab.id }));
    }
  }
  return nodes;
}

export function buildCeilingNode(plan: Plan, level: Level): SceneNode | undefined {
  if (level.hasCeiling === false) return undefined;
  const next = nextLevel(plan, level);
  const above = next ? plan.slabs.filter((s) => s.level === next.id).flatMap((s) => (s.holes ?? []).map((h) => h.outline)) : [];
  const mesh = new Mesh();
  for (const slab of plan.slabs.filter((s) => s.level === level.id)) {
    mesh.horizontalPolygon(slab.outline, holesInside(slab.outline, above), level.elevation + level.ceilingHeight, false);
  }
  if (mesh.isEmpty) return undefined;
  return node(`ceiling/${level.id}`, mesh, finishOf(plan, 'ceiling', level.ceilingFinish), { kind: 'ceiling', id: level.id });
}

// ---------------------------------------------------------------- stairs

/** Side profile (u along the flight, v up) of a flight: steps on top, a sloped underside. */
export function flightProfile(risers: number, riserHeight: number, tread: number): Vec2[] {
  const pts: Vec2[] = [[0, 0]];
  for (let i = 0; i < risers; i++) pts.push([i * tread, (i + 1) * riserHeight], [(i + 1) * tread, (i + 1) * riserHeight]);
  if (risers === 1) pts.push([tread, 0]);
  else pts.push([risers * tread, (risers - 1) * riserHeight], [tread, 0]);
  return pts;
}

export function buildStairNodes(plan: Plan, stair: Stair): SceneNode[] {
  const from = levelMap(plan).get(stair.fromLevel)!;
  const finish = finishOf(plan, 'stair', stair.finish);
  const thickness = stair.thickness ?? 0.2;
  const nodes: SceneNode[] = [];
  let height = from.elevation;
  for (const part of stair.parts) {
    const mesh = new Mesh();
    if (part.type === 'flight') {
      const dx = part.to[0] - part.from[0];
      const dz = part.to[1] - part.from[1];
      const len = Math.hypot(dx, dz);
      const d: Vec3 = [dx / len, 0, dz / len];
      const across: Vec3 = [d[2], 0, -d[0]];
      mesh.profileExtrusion(flightProfile(part.risers, stair.riserHeight, len / part.risers), [part.from[0], height, part.from[1]], d, across, part.width ?? stair.width);
      height += part.risers * stair.riserHeight;
    } else {
      mesh.horizontalPolygon(part.outline, [], height, true);
      mesh.horizontalPolygon(part.outline, [], height - thickness, false);
      mesh.polygonSides(part.outline, [], height - thickness, height);
    }
    nodes.push(node(`stair/${stair.id}/${part.id}`, mesh, finish, { kind: `stair-${part.type}`, id: part.id, stair: stair.id }));
  }
  return nodes;
}

// ---------------------------------------------------------------- roof

interface RoofPlane {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Plane edges that are internal (the ridge) and get no edge face. */
  inner: ('x0' | 'x1' | 'z0' | 'z1')[];
}

function roofPlanes(part: RoofPart): RoofPlane[] {
  const r = roofPartRect(part);
  const all: RoofPlane = { x0: r.min[0], x1: r.max[0], z0: r.min[1], z1: r.max[1], inner: [] };
  if (part.type !== 'gable') return [all];
  if (part.ridgeAxis === 'x') {
    const c = (part.min[1] + part.max[1]) / 2;
    return [
      { ...all, z1: c, inner: ['z1'] },
      { ...all, z0: c, inner: ['z0'] },
    ];
  }
  const c = (part.min[0] + part.max[0]) / 2;
  return [
    { ...all, x1: c, inner: ['x1'] },
    { ...all, x0: c, inner: ['x0'] },
  ];
}

export function buildRoofNodes(plan: Plan): SceneNode[] {
  const roof = plan.roof;
  if (!roof) return [];
  const base = levelMap(plan).get(roof.level)!.elevation;
  const t = roof.thickness;
  const nodes: SceneNode[] = [];
  for (const part of roof.parts) {
    const top = new Mesh();
    const under = new Mesh();
    for (const pl of roofPlanes(part)) {
      const h = (x: number, z: number) => base + roofPartHeight(part, x, z);
      const corners: Vec2[] = [
        [pl.x0, pl.z0],
        [pl.x1, pl.z0],
        [pl.x1, pl.z1],
        [pl.x0, pl.z1],
      ];
      const lo = corners.map((c): Vec3 => [c[0], h(c[0], c[1]), c[1]]);
      const hi = lo.map((p): Vec3 => [p[0], p[1] + t, p[2]]);
      under.quad(lo[0]!, lo[1]!, lo[2]!, lo[3]!, [0, -1, 0]);
      top.quad(hi[0]!, hi[1]!, hi[2]!, hi[3]!, [0, 1, 0]);
      const sides: [number, number, Vec3, RoofPlane['inner'][number]][] = [
        [0, 1, [0, 0, -1], 'z0'],
        [1, 2, [1, 0, 0], 'x1'],
        [2, 3, [0, 0, 1], 'z1'],
        [3, 0, [-1, 0, 0], 'x0'],
      ];
      for (const [a, b, hint, key] of sides) {
        if (!pl.inner.includes(key)) top.quad(lo[a]!, lo[b]!, hi[b]!, hi[a]!, hint);
      }
    }
    nodes.push(node(`roof/${part.id}/top`, top, finishOf(plan, 'roof', roof.finish), { kind: 'roof-top', id: part.id }));
    nodes.push(node(`roof/${part.id}/underside`, under, finishOf(plan, 'roofUnderside', roof.undersideFinish), { kind: 'roof-underside', id: part.id }));
  }
  return nodes;
}

// ---------------------------------------------------------------- house

export interface BuiltLevel {
  level: Level;
  index: number;
  root: SceneNode;
}

export function buildLevel(plan: Plan, level: Level, index: number): BuiltLevel {
  const children: SceneNode[] = [];
  for (const wall of plan.walls.filter((w) => w.level === level.id)) {
    if (wallFrame(wall).length < EPS) continue;
    const ops = plan.openings.filter((o) => o.wall === wall.id);
    const m = buildWall(plan, wall, level, ops);
    const extras = { id: wall.id };
    children.push(node(`wall/${wall.id}/left`, m.left, finishOf(plan, 'wall', wall.left), { ...extras, kind: 'wall-side', side: 'left' }));
    children.push(node(`wall/${wall.id}/right`, m.right, finishOf(plan, 'wall', wall.right), { ...extras, kind: 'wall-side', side: 'right' }));
    children.push(node(`wall/${wall.id}/edges`, m.edges, finishOf(plan, 'wall'), { ...extras, kind: 'wall-edges' }));
  }
  children.push(...buildSlabNodes(plan, level));
  const ceiling = buildCeilingNode(plan, level);
  if (ceiling) children.push(ceiling);
  for (const stair of (plan.stairs ?? []).filter((s) => s.fromLevel === level.id)) children.push(...buildStairNodes(plan, stair));
  return {
    level,
    index,
    root: { name: `level/${level.id}`, children: children.filter((c) => c.mesh && !c.mesh.isEmpty), extras: { kind: 'level', id: level.id, elevation: level.elevation } },
  };
}

export function buildHouse(plan: Plan): { levels: BuiltLevel[]; roof?: SceneNode } {
  const levels = sortedLevels(plan).map((l, i) => buildLevel(plan, l, i));
  const roofNodes = buildRoofNodes(plan);
  return { levels, roof: roofNodes.length ? { name: `roof/${plan.roof!.id}`, children: roofNodes, extras: { kind: 'roof', id: plan.roof!.id } } : undefined };
}
