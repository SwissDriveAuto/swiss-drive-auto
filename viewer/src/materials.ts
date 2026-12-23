/**
 * Cheap materials for the house: every surface node keeps its own material
 * (P1b paints single wall sides), switched to Lambert shading for the
 * Quest 2. Two colour modes: the finishes from plan.json, or a fixed colour
 * per surface kind so walls, floors, ceilings, stairs and roof are easy to
 * tell apart in a draft.
 */
import { Color, FrontSide, MeshLambertMaterial, type Material, type Mesh, type Object3D } from 'three';

export type ColourMode = 'finish' | 'kind';

/** Colour per node `kind` (see docs/house-schema.md, GLB output). */
export const KIND_COLOURS: Record<string, string> = {
  'wall-side': '#e6dfcf',
  'wall-edges': '#a59c8a',
  floor: '#b07a45',
  'slab-underside': '#8f8f8f',
  'slab-edge': '#7a7a7a',
  ceiling: '#f7f7f4',
  'stair-flight': '#3f7cc0',
  'stair-landing': '#5b93cf',
  railing: '#4a4d50',
  'roof-top': '#9b3b2b',
  'roof-underside': '#c9a070',
  'door-frame': '#8a6a48',
  'door-leaf': '#a37b4f',
  'door-handle': '#8d9094',
  'door-glass': '#a9c3cf',
  'window-frame': '#f4f4f2',
  'window-glass': '#a9c3cf',
  // the viewer's base under the house on sloped ground (not part of the GLB)
  plinth: '#9a968d',
};
export const UNKNOWN_KIND_COLOUR = '#ff00ff';

export const kindColour = (kind: unknown): string => (typeof kind === 'string' ? KIND_COLOURS[kind] : undefined) ?? UNKNOWN_KIND_COLOUR;

interface SurfaceData {
  kind?: string;
  finishColour: Color;
  kindColour: Color;
}

const surfaceOf = (m: Material): SurfaceData | undefined => m.userData.surface as SurfaceData | undefined;

/**
 * Replaces each mesh's material by its own Lambert material with the same
 * colour, and records both colours. `kind` comes from the node `extras`
 * (three.js puts them in `userData`).
 */
export function prepareSurfaces(root: Object3D): number {
  let count = 0;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as Material & { color?: Color };
    const kind = (mesh.userData.kind ?? mesh.parent?.userData.kind) as string | undefined;
    const finish = old.color ? old.color.clone() : new Color(kindColour(kind));
    const mat = new MeshLambertMaterial({ color: finish, side: FrontSide, transparent: old.transparent, opacity: old.opacity, depthWrite: old.depthWrite });
    mat.name = old.name;
    mat.userData.surface = { kind, finishColour: finish.clone(), kindColour: new Color(kindColour(kind)) } satisfies SurfaceData;
    old.dispose();
    mesh.material = mat;
    count++;
  });
  return count;
}

export function setColourMode(root: Object3D, mode: ColourMode): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as MeshLambertMaterial;
    const s = surfaceOf(mat);
    if (s) mat.color.copy(mode === 'kind' ? s.kindColour : s.finishColour);
  });
}
