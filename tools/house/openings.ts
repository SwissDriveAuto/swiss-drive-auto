/**
 * What stands in the openings of the walls: frames, glass and door leaves.
 * A door leaf hangs on a node of its own at its hinge; the `door` extras of
 * that node make the viewer open it when somebody comes near (the format of
 * `interior.glb`, see docs/house-schema.md).
 */
import { EPS, pointInPolygon, type Vec3 } from './geometry.ts';
import type { SceneNode } from './gltf.ts';
import { Mesh } from './mesh.ts';
import { wallFrame, wallPoint, wallTopProfile } from './model.ts';
import { addBox, finishOf, node, wallSpace } from './nodes.ts';
import type { Finish, Level, Opening, Plan, Wall } from './types.ts';

/** Seen width of a frame and of the frame of a window sash or glass door leaf, m. */
const FRAME = 0.05;
const SASH = 0.06;
/** Depth of a window frame, and the greatest depth of a door frame, m. */
const WINDOW_DEPTH = 0.08;
const DOOR_DEPTH = 0.2;
const LEAF_THICKNESS = 0.04;
/** From this width on an opening gets two leaves when the plan does not say how many, m. */
const TWO_LEAVES_FROM = 1.3;
/** Openings lower than this (cut by a slanting roof) stay empty, m. */
const MIN_HEIGHT = 0.3;
/** How far a leaf turns, and how far beyond the opening one stands when it does. */
const OPEN_ANGLE = 1.5;
const OPEN_REACH = 1.1;
const GLASS: Finish = { color: '#a9c3cf', material: 'glass' };
const GLASS_OPACITY = 0.3;
const HANDLE: Finish = { color: '#8d9094', material: 'metal' };

/** A window that starts at the floor or a step above it, and is high enough to walk through, is a glass door. */
export const isGlassDoor = (o: Opening): boolean => o.type === 'window' && o.sill <= 0.25 + EPS && o.sill + o.height >= 1.7 - EPS;

/** The side of the wall its door opens to: the plan's, or the inside of the house, or left. */
export function openingSide(plan: Plan, wall: Wall, o: Opening): 'left' | 'right' {
  if (o.opensTo) return o.opensTo;
  const f = wallFrame(wall);
  const inside = (s: number) => plan.slabs.some((slab) => slab.level === wall.level && pointInPolygon(wallPoint(f, o.offset, s), slab.outline));
  const probe = wall.thickness / 2 + 0.3;
  return !inside(probe) && inside(-probe) ? 'right' : 'left';
}

/** A pane seen from both sides. */
function addPane(mesh: Mesh, corners: [Vec3, Vec3, Vec3, Vec3], n: Vec3): void {
  mesh.quad(...corners, n);
  mesh.quad(...corners, [-n[0], -n[1], -n[2]]);
}

export function buildOpeningNodes(plan: Plan, wall: Wall, level: Level, o: Opening): SceneNode[] {
  if (o.type === 'opening' || plan.fillOpenings === false) return [];
  const f = wallFrame(wall);
  const at = wallSpace(f, level.elevation);
  const half = wall.thickness / 2;
  const isDoor = o.type === 'door' || isGlassDoor(o);
  const side = openingSide(plan, wall, o);
  const sign = side === 'left' ? 1 : -1;
  const depth = Math.min(wall.thickness, isDoor ? DOOR_DEPTH : WINDOW_DEPTH);
  // a door stands on the side it opens to, so that its leaf turns free of the wall; a window stands in the middle
  const s0 = isDoor ? sign * half : depth / 2;
  const s1 = isDoor ? sign * (half - depth) : -depth / 2;
  const a = o.offset - o.width / 2;
  const b = o.offset + o.width / 2;
  const roofAt = (s: number) => Math.min(...wallTopProfile(plan, wall, level, s, a, b).map((p) => p.top));
  const head = Math.min(o.sill + o.height, roofAt(s0), roofAt(s1));
  const frame = Math.min(FRAME, o.width * 0.06);
  if (head - o.sill < MIN_HEIGHT) return [];

  const finish = finishOf(plan, o.type === 'door' ? 'door' : 'window', o.finish);
  const kind = isDoor ? 'door' : 'window';
  const extras = { id: o.id, ...(isDoor ? { solid: false } : {}) };
  const frameMesh = new Mesh();
  const box = (u0: number, u1: number, v0: number, v1: number) => addBox(frameMesh, at, [u0, s0, v0], [u1, s1, v1]);
  box(a, a + frame, o.sill, head);
  box(b - frame, b, o.sill, head);
  box(a + frame, b - frame, head - frame, head);
  if (!isDoor) box(a + frame, b - frame, o.sill, o.sill + frame);
  const nodes: SceneNode[] = [node(`${kind}/${o.id}/frame`, frameMesh, finish, { ...extras, kind: `${kind}-frame` })];

  const leaves = o.leaves ?? (o.width >= TWO_LEAVES_FROM ? 2 : 1);
  const u0 = a + frame;
  const u1 = b - frame;
  if (!isDoor) {
    const v0 = o.sill + frame;
    const v1 = head - frame;
    const n = Math.max(1, leaves);
    const w = (u1 - u0) / n;
    const glass = new Mesh();
    for (let i = 0; i < n; i++) {
      const p0 = u0 + i * w;
      // no sash around a fixed pane
      const sash = leaves === 0 ? 0 : Math.min(SASH, w / 5);
      if (sash) {
        const s = WINDOW_DEPTH / 4;
        for (const [ua, ub, va, vb] of [[p0, p0 + sash, v0, v1], [p0 + w - sash, p0 + w, v0, v1], [p0 + sash, p0 + w - sash, v0, v0 + sash], [p0 + sash, p0 + w - sash, v1 - sash, v1]] as const) {
          addBox(frameMesh, at, [ua, s, va], [ub, -s, vb]);
        }
      }
      const [ga, gb, ha, hb] = [p0 + sash, p0 + w - sash, v0 + sash, v1 - sash];
      addPane(glass, [at(ga, 0, ha), at(gb, 0, ha), at(gb, 0, hb), at(ga, 0, hb)], [f.left[0], 0, f.left[1]]);
    }
    nodes.push({ ...node(`window/${o.id}/glass`, glass, GLASS, { ...extras, kind: 'window-glass' }), opacity: GLASS_OPACITY });
    return nodes;
  }

  const n = Math.min(2, leaves);
  const width = (u1 - u0) / Math.max(1, n);
  const centre = at(o.offset, 0, 0);
  for (let i = 0; i < n; i++) {
    // two leaves hang on the two sides
    const hinge = n === 2 ? (i === 0 ? 'start' : 'end') : (o.hinge ?? 'start');
    const along = hinge === 'start' ? 1 : -1;
    const pivot = at(hinge === 'start' ? u0 : u1, sign * half, o.sill);
    // the leaf in its own frame: d from the hinge, s behind the wall face, v above the sill
    const own = wallSpace(f, level.elevation, pivot);
    const leafAt = (d: number, s: number, v: number): Vec3 => own((hinge === 'start' ? u0 : u1) + along * d, sign * (half - s), o.sill + v);
    const top = head - frame - o.sill - 0.003;
    const bottom = 0.008;
    const leaf = new Mesh();
    const children: SceneNode[] = [];
    const name = `door/${o.id}/leaf-${i + 1}`;
    if (o.type === 'door') addBox(leaf, leafAt, [0.002, 0, bottom], [width - 0.002, LEAF_THICKNESS, top]);
    else {
      const w = width - 0.002;
      const rail = Math.min(0.09, w / 5);
      for (const [d0, d1, v0, v1] of [[0.002, rail, bottom, top], [w - rail, w, bottom, top], [rail, w - rail, bottom, 0.14], [rail, w - rail, top - rail, top]] as const) {
        addBox(leaf, leafAt, [d0, 0, v0], [d1, LEAF_THICKNESS, v1]);
      }
      const glass = new Mesh();
      const m = LEAF_THICKNESS / 2;
      addPane(glass, [leafAt(rail, m, 0.14), leafAt(w - rail, m, 0.14), leafAt(w - rail, m, top - rail), leafAt(rail, m, top - rail)], [f.left[0], 0, f.left[1]]);
      children.push({ ...node(`${name}/glass`, glass, GLASS, { ...extras, kind: 'door-glass' }), opacity: GLASS_OPACITY });
    }
    if (top > 1.2) {
      const handle = new Mesh();
      const d = width - 0.06;
      for (const [near, far] of [[-0.05, 0], [LEAF_THICKNESS, LEAF_THICKNESS + 0.05]] as const) {
        const grip = near < 0 ? [near, near + 0.018] : [far - 0.018, far];
        addBox(handle, leafAt, [d - 0.02, near, 1.03], [d, far, 1.05]);
        addBox(handle, leafAt, [d - 0.13, grip[0]!, 1.03], [d - 0.02, grip[1]!, 1.05]);
      }
      children.push(node(`${name}/handle`, handle, HANDLE, { ...extras, kind: 'door-handle' }));
    }
    nodes.push({
      ...node(name, leaf, finish, {
        ...extras,
        kind: 'door-leaf',
        door: { center: centre, radius: o.width / 2 + OPEN_REACH, angle: along * sign * OPEN_ANGLE },
      }),
      translation: pivot,
      children,
    });
  }
  return nodes.filter((x) => (x.mesh?.triangleCount ?? 0) > EPS);
}
