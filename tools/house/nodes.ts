/** Named scene nodes with the finishes of the plan, and boxes in the frame of a wall. */
import type { Vec3 } from './geometry.ts';
import type { SceneNode } from './gltf.ts';
import { Mesh } from './mesh.ts';
import { wallPoint, type WallFrame } from './model.ts';
import type { Defaults, Finish, Plan } from './types.ts';

export const DEFAULT_FINISHES: Required<Defaults> = {
  wall: { color: '#f2efe8', material: 'plaster' },
  floor: { color: '#b08d64', material: 'wood' },
  ceiling: { color: '#ffffff', material: 'plaster' },
  slab: { color: '#bdbdbd', material: 'concrete' },
  stair: { color: '#8a6a4a', material: 'wood' },
  roof: { color: '#8c4a3a', material: 'tiles' },
  roofUnderside: { color: '#c8a27a', material: 'wood' },
  door: { color: '#9c7a55', material: 'wood' },
  window: { color: '#f4f4f2', material: 'painted' },
  railing: { color: '#4a4d50', material: 'metal' },
};

export const finishOf = (plan: Plan, key: keyof Defaults, own?: Finish): Finish => own ?? plan.defaults?.[key] ?? DEFAULT_FINISHES[key];

export const node = (name: string, mesh: Mesh, finish: Finish, extras?: Record<string, unknown>): SceneNode => ({
  name,
  mesh,
  color: finish.color,
  extras: { ...extras, ...(finish.material ? { material: finish.material } : {}) },
});

/** Maps (u along the wall, s towards its left side, v above the level floor) to house-local coordinates, minus `origin`. */
export type WallSpace = (u: number, s: number, v: number) => Vec3;

export const wallSpace = (f: WallFrame, elevation: number, origin: Vec3 = [0, 0, 0]): WallSpace => (u, s, v) => {
  const p = wallPoint(f, u, s);
  return [p[0] - origin[0], elevation + v - origin[1], p[1] - origin[2]];
};

/** Adds the box between two corners `[u, s, v]` of a wall's space. */
export function addBox(mesh: Mesh, at: WallSpace, a: Vec3, b: Vec3): void {
  const o = at(0, 0, 0);
  for (let axis = 0; axis < 3; axis++) {
    const i = (axis + 1) % 3;
    const j = (axis + 2) % 3;
    for (const side of [a, b]) {
      const corner = (ci: Vec3, cj: Vec3): Vec3 => {
        const c: Vec3 = [0, 0, 0];
        c[axis] = side[axis]!;
        c[i] = ci[i]!;
        c[j] = cj[j]!;
        return at(...c);
      };
      const out: Vec3 = [0, 0, 0];
      out[axis] = side[axis]! >= Math.max(a[axis]!, b[axis]!) ? 1 : -1;
      const n = at(...out);
      mesh.quad(corner(a, a), corner(b, a), corner(b, b), corner(a, b), [n[0] - o[0], n[1] - o[1], n[2] - o[2]]);
    }
  }
}
