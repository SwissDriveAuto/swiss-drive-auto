/**
 * `build`: plan.json → one GLB per level (walls with openings cut out, their
 * doors and windows, floor slab with stair holes, ceiling, stairs with their
 * railings) and roof.glb. Y up, metres,
 * house-local frame. Every wall side, floor, ceiling, stair part and roof
 * surface is its own named node with its own material.
 */
import { distToSegment, dot2, EPS, pointInPolygon, sub2, type Vec3 } from './geometry.ts';
import { Mesh } from './mesh.ts';
import { levelMap, nextLevel, sortedLevels, wallEnds, wallFrame, wallPoint, wallTopAt, wallTopProfile, type WallEnd } from './model.ts';
import { roofFaces, roofShape } from './roof.ts';
import type { SceneNode } from './gltf.ts';
import { finishOf, node, wallSpace } from './nodes.ts';
import { buildOpeningNodes } from './openings.ts';
import { tidyPlan } from './tidy.ts';
import { buildStairRailing, buildStairwellRailings } from './railings.ts';
import type { Level, Opening, Plan, Stair, Vec2, Wall } from './types.ts';

// ---------------------------------------------------------------- walls

const TOP = Infinity;

/** Builds the two sides and the edge faces (top, ends, reveals) of one wall. */
export function buildWall(plan: Plan, wall: Wall, level: Level, openings: readonly Opening[]): { left: Mesh; right: Mesh; edges: Mesh } {
  const f = wallFrame(wall);
  const [start, end] = wallEnds(plan, wall);
  const u0 = Math.min(start.left, start.right, start.middle);
  const u1 = Math.max(end.left, end.right, end.middle);
  const half = wall.thickness / 2;
  const ops = openings.map((o) => ({ a: o.offset - o.width / 2, b: o.offset + o.width / 2, sill: o.sill, head: o.sill + o.height }));
  const extra = ops.flatMap((o) => [o.a, o.b]);
  const us = [...new Set([start.left, start.right, start.middle, end.left, end.right, end.middle, ...[half, -half].flatMap((s) => wallTopProfile(plan, wall, level, s, u0, u1, extra).map((p) => p.u))])]
    .sort((a, b) => a - b)
    .filter((u, i, arr) => i === 0 || u - arr[i - 1]! > 1e-5);
  const topAt = (u: number, s: number) => wallTopAt(plan, wall, level, wallPoint(f, u, s));
  const P = wallSpace(f, level.elevation);
  const dir: Vec3 = [f.dir[0], 0, f.dir[1]];
  const leftN: Vec3 = [f.left[0], 0, f.left[1]];
  const rightN: Vec3 = [-f.left[0], 0, -f.left[1]];

  const between = (from: number, to: number) => us.filter((u) => u > from - 1e-5 && u < to + 1e-5);
  const face = (s: number, from: number, to: number, hint: Vec3): Mesh => {
    const m = new Mesh();
    const own = between(from, to);
    for (let i = 0; i + 1 < own.length; i++) {
      const ua = own[i]!;
      const ub = own[i + 1]!;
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
  const top = (u: number, s: number): Vec3 => P(u, s, topAt(u, s));
  // The top: straight across where the wall has both sides, and a cap over each cut end.
  const from = Math.max(start.left, start.right, start.middle);
  const to = Math.min(end.left, end.right, end.middle);
  if (from < to) {
    const both = between(from, to);
    for (let i = 0; i + 1 < both.length; i++) edges.quad(top(both[i]!, half), top(both[i + 1]!, half), top(both[i + 1]!, -half), top(both[i]!, -half), up);
    edges.cap([...between(start.left, from).map((u) => top(u, half)), ...between(start.right, from).reverse().map((u) => top(u, -half)), top(start.middle, 0)]);
    edges.cap([...between(to, end.left).map((u) => top(u, half)), top(end.middle, 0), ...between(to, end.right).reverse().map((u) => top(u, -half))]);
  } else {
    edges.cap([...between(start.left, end.left).map((u) => top(u, half)), top(end.middle, 0), ...between(start.right, end.right).reverse().map((u) => top(u, -half)), top(start.middle, 0)]);
  }
  // The ends, above the walls that hide them.
  const endFace = (ua: number, sa: number, ub: number, sb: number, joined: Wall | undefined, hint: Vec3) => {
    let behind = joined;
    // the wall behind does not hide it where an opening of that wall reaches into the joint
    if (joined) {
      const g = wallFrame(joined);
      const at = [[ua, sa], [ub, sb]].map(([u, s]) => dot2(sub2(wallPoint(f, u!, s!), g.start), g.dir));
      if (plan.openings.some((o) => o.wall === joined.id && o.offset - o.width / 2 < Math.max(...at) - 1e-4 && o.offset + o.width / 2 > Math.min(...at) + 1e-4)) behind = undefined;
    }
    const hidden = (u: number, s: number) => (behind ? Math.min(topAt(u, s), wallTopAt(plan, behind, level, wallPoint(f, u, s))) : 0);
    const [ha, hb] = [hidden(ua, sa), hidden(ub, sb)];
    if (topAt(ua, sa) - ha < 1e-4 && topAt(ub, sb) - hb < 1e-4) return;
    edges.quad(P(ua, sa, ha), P(ub, sb, hb), top(ub, sb), top(ua, sa), hint);
  };
  for (const [e, hint] of [[start, [-dir[0], 0, -dir[2]]], [end, dir]] as [WallEnd, Vec3][]) {
    endFace(e.left, half, e.middle, 0, e.behindLeft, hint);
    endFace(e.middle, 0, e.right, -half, e.behindRight, hint);
  }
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
  return { left: face(half, start.left, end.left, leftN), right: face(-half, start.right, end.right, rightN), edges };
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

export function buildRoofNodes(plan: Plan): SceneNode[] {
  const roof = plan.roof;
  if (!roof) return [];
  const base = levelMap(plan).get(roof.level)!.elevation;
  const nodes: SceneNode[] = [];
  for (const [n, faces] of roofFaces(roof.parts).entries()) {
    const part = roof.parts[n]!;
    const border = roofShape(part).outline;
    const onBorder = (p: Vec2, q: Vec2) => border.some((a, i) => [p, q].every((v) => distToSegment(v, a, border[(i + 1) % border.length]!).dist < 1e-5));
    const top = new Mesh();
    const under = new Mesh();
    for (const face of faces) {
      const lo = face.outline.map((p): Vec3 => [p[0], base + face.height(p), p[1]]);
      const hi = lo.map((p): Vec3 => [p[0], p[1] + roof.thickness, p[2]]);
      for (let i = 1; i + 1 < lo.length; i++) {
        under.triangle(lo[0]!, lo[i]!, lo[i + 1]!, [0, -1, 0]);
        top.triangle(hi[0]!, hi[i]!, hi[i + 1]!, [0, 1, 0]);
      }
      // the sides, only along the edge of the roof, not at ridges and valleys
      face.outline.forEach((p, i) => {
        const j = (i + 1) % lo.length;
        const q = face.outline[j]!;
        if (onBorder(p, q)) top.quad(lo[i]!, lo[j]!, hi[j]!, hi[i]!, [q[1] - p[1], 0, p[0] - q[0]]);
      });
    }
    nodes.push(node(`roof/${part.id}/top`, top, finishOf(plan, 'roof', roof.finish), { kind: 'roof-top', id: part.id }));
    nodes.push(node(`roof/${part.id}/underside`, under, finishOf(plan, 'roofUnderside', roof.undersideFinish), { kind: 'roof-underside', id: part.id }));
  }
  // a part may lie wholly under another
  return nodes.filter((n) => !n.mesh!.isEmpty);
}

// ---------------------------------------------------------------- house

export interface BuiltLevel {
  level: Level;
  index: number;
  root: SceneNode;
}

/** Joins the frames and panes that do not move into one node per kind and finish (fewer draw calls); door leaves stay. */
function mergeFixed(level: string, nodes: readonly SceneNode[]): SceneNode[] {
  const out: SceneNode[] = [];
  const groups = new Map<string, SceneNode>();
  for (const n of nodes) {
    const kind = n.extras!.kind as string;
    if (kind === 'door-leaf') {
      out.push(n);
      continue;
    }
    const key = `${kind} ${n.color} ${String(n.extras!.material)}`;
    const group = groups.get(key);
    if (group) group.mesh!.append(n.mesh!);
    else {
      const number = [...groups.values()].filter((g) => g.extras!.kind === kind).length + 1;
      const own = { ...n, name: `${kind}/${level}/${number}`, extras: { ...n.extras, id: level } };
      groups.set(key, own);
      out.push(own);
    }
  }
  return out;
}

export function buildLevel(plan: Plan, level: Level, index: number): BuiltLevel {
  const children: SceneNode[] = [];
  const fills: SceneNode[] = [];
  for (const wall of plan.walls.filter((w) => w.level === level.id)) {
    if (wallFrame(wall).length < EPS) continue;
    const ops = plan.openings.filter((o) => o.wall === wall.id);
    const m = buildWall(plan, wall, level, ops);
    const extras = { id: wall.id };
    children.push(node(`wall/${wall.id}/left`, m.left, finishOf(plan, 'wall', wall.left), { ...extras, kind: 'wall-side', side: 'left' }));
    children.push(node(`wall/${wall.id}/right`, m.right, finishOf(plan, 'wall', wall.right), { ...extras, kind: 'wall-side', side: 'right' }));
    children.push(node(`wall/${wall.id}/edges`, m.edges, finishOf(plan, 'wall'), { ...extras, kind: 'wall-edges' }));
    fills.push(...ops.flatMap((o) => buildOpeningNodes(plan, wall, level, o)));
  }
  children.push(...mergeFixed(level.id, fills), ...buildSlabNodes(plan, level));
  const ceiling = buildCeilingNode(plan, level);
  if (ceiling) children.push(ceiling);
  for (const stair of (plan.stairs ?? []).filter((s) => s.fromLevel === level.id)) children.push(...buildStairNodes(plan, stair), ...buildStairRailing(plan, stair));
  children.push(...buildStairwellRailings(plan, level));
  return {
    level,
    index,
    root: { name: `level/${level.id}`, children: children.filter((c) => c.mesh && !c.mesh.isEmpty), extras: { kind: 'level', id: level.id, elevation: level.elevation } },
  };
}

export function buildHouse(source: Plan): { levels: BuiltLevel[]; roof?: SceneNode } {
  const plan = tidyPlan(source);
  const levels = sortedLevels(plan).map((l, i) => buildLevel(plan, l, i));
  const roofNodes = buildRoofNodes(plan);
  return { levels, roof: roofNodes.length ? { name: `roof/${plan.roof!.id}`, children: roofNodes, extras: { kind: 'roof', id: plan.roof!.id } } : undefined };
}
