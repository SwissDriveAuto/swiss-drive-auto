/** Test fixtures: the fictional sample house only (never data/personal). */
import { BufferAttribute, BufferGeometry } from 'three';
import { buildHouse } from '../../tools/house/build.ts';
import type { SceneNode } from '../../tools/house/gltf.ts';
import { loadSamplePlan } from '../../tools/house/test-helpers.ts';
import type { Plan } from '../../tools/house/types.ts';
import { Collider } from './collider.ts';

const flatten = (n: SceneNode): SceneNode[] => [n, ...(n.children ?? []).flatMap(flatten)];

/** World-space geometries of every surface of `plan`, built in memory like `house build` does. */
export function houseGeometries(plan: Plan): BufferGeometry[] {
  const house = buildHouse(plan);
  const roots = [...house.levels.map((l) => l.root), ...(house.roof ? [house.roof] : [])];
  return roots.flatMap(flatten).flatMap((n) => {
    if (!n.mesh || n.mesh.isEmpty || n.extras?.solid === false) return [];
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(n.mesh.positions), 3));
    g.setIndex(new BufferAttribute(new Uint32Array(n.mesh.indices), 1));
    return [g];
  });
}

export const samplePlan = loadSamplePlan;
export const sampleCollider = (plan: Plan = loadSamplePlan()): Collider => new Collider(houseGeometries(plan));
