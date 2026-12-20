/**
 * swissBUILDINGS3D buildings as meshes in the world frame: one node per
 * building (EGID in `extras`) with a wall child and a roof child that share
 * two plain materials across the whole chunk, plus vertex colours for the
 * coloured look (see colours.ts).
 */
import earcut from 'earcut';
import type { SceneNode } from '../house/gltf.ts';
import type { Vec3 } from '../house/geometry.ts';
import { Mesh } from '../house/mesh.ts';
import type { CityBuilding } from './citygml.ts';
import { fromHex, paintBuilding, robustColour, roofPixels, toHex, wallColour } from './colours.ts';
import type { Grid } from './raster.ts';
import { toWorld, type Origin } from './terrain.ts';
import type { BuildingExtras } from './types.ts';

export const WALL_COLOUR = '#e6e0d3';
export const ROOF_COLOUR = '#9a5546';

/** Newell normal of a ring of world points (not normalised). */
function newell(points: readonly Vec3[]): Vec3 {
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return n;
}

/**
 * Triangulates a planar polygon (exterior ring, then holes; world points)
 * into `mesh`, facing along the exterior ring's normal. Returns that normal
 * (unit length), or undefined for a degenerate polygon.
 */
export function addPolygon(mesh: Mesh, rings: readonly (readonly Vec3[])[]): Vec3 | undefined {
  const outer = rings[0];
  if (!outer || outer.length < 3) return undefined;
  const n = newell(outer);
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-9) return undefined;
  const unit: Vec3 = [n[0] / len, n[1] / len, n[2] / len];
  if (outer.length === 3 && rings.length === 1) {
    mesh.triangle(outer[0]!, outer[1]!, outer[2]!, unit);
    return unit;
  }
  // project onto the plane of the two axes the normal is least aligned with
  const ax = Math.abs(unit[0]);
  const ay = Math.abs(unit[1]);
  const az = Math.abs(unit[2]);
  const [u, v] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [0, 2] : [0, 1];
  const flat: number[] = [];
  const holes: number[] = [];
  const all: Vec3[] = [];
  for (const [i, ring] of rings.entries()) {
    if (i > 0) holes.push(all.length);
    for (const p of ring) {
      flat.push(p[u]!, p[v]!);
      all.push(p);
    }
  }
  const tri = earcut(flat, holes, 2);
  for (let i = 0; i < tri.length; i += 3) mesh.triangle(all[tri[i]!]!, all[tri[i + 1]!]!, all[tri[i + 2]!]!, unit);
  return unit;
}

export interface BuildingNode {
  node: SceneNode;
  triangles: number;
}

/** The building as a scene node, or undefined when it has no visible faces. Ground surfaces are left out (they lie under the terrain). */
export function buildingNode(b: CityBuilding, origin: Origin): BuildingNode | undefined {
  const walls = new Mesh();
  const roofs = new Mesh();
  for (const s of b.surfaces) {
    if (s.type === 'ground') continue;
    for (const poly of s.polygons) {
      const rings = poly.map((ring) => {
        const pts: Vec3[] = [];
        for (let i = 0; i < ring.length; i += 3) pts.push(toWorld(origin, ring[i]!, ring[i + 1]!, ring[i + 2]!));
        return pts;
      });
      if (s.type === 'wall') addPolygon(walls, rings);
      else if (s.type === 'roof') addPolygon(roofs, rings);
      else {
        // unclassified: sort by the facing of the polygon
        const probe = new Mesh();
        const n = addPolygon(probe, rings);
        if (!n || n[1] < -0.7) continue;
        const target = n[1] > 0.3 ? roofs : walls;
        const base = target.positions.length / 3;
        target.positions.push(...probe.positions);
        target.normals.push(...probe.normals);
        target.indices.push(...probe.indices.map((i) => i + base));
      }
    }
  }
  if (walls.isEmpty && roofs.isEmpty) return undefined;
  const extras: BuildingExtras = { kind: 'building', id: b.id };
  if (b.egids.length) extras.egid = b.egids[0]!;
  if (b.egids.length > 1) extras.egids = b.egids;
  const children: SceneNode[] = [];
  if (!walls.isEmpty) children.push({ name: `building/${b.id}/wall`, mesh: walls, material: 'wall', color: WALL_COLOUR, extras: { kind: 'building-wall' } });
  if (!roofs.isEmpty) children.push({ name: `building/${b.id}/roof`, mesh: roofs, material: 'roof', color: ROOF_COLOUR, extras: { kind: 'building-roof' } });
  return {
    node: { name: `building/${b.id}`, extras: extras as unknown as Record<string, unknown>, children },
    triangles: walls.triangleCount + roofs.triangleCount,
  };
}

/**
 * Gives a building node (from `buildingNode`) its colours: the roof colour
 * `known` from the source, else sampled from `imagery` (the plain roof colour when nothing is under it),
 * a plaster wall colour, as vertex colours and in `extras.colours`. Returns
 * whether the roof colour was sampled.
 */
export function colourBuilding(node: SceneNode, origin: Origin, imagery: Grid, known: { roofColour?: string; wallColour?: string } = {}): boolean {
  const child = (kind: string) => node.children?.find((c) => c.extras?.kind === kind)?.mesh;
  const walls = child('building-wall');
  const roofs = child('building-roof');
  const sampled = known.roofColour ? fromHex(known.roofColour) : roofs ? robustColour(roofPixels(roofs, origin, imagery)) : undefined;
  const roof = sampled ?? fromHex(ROOF_COLOUR);
  const extras = node.extras as unknown as BuildingExtras;
  const wall = known.wallColour ? fromHex(known.wallColour) : wallColour(extras.id, sampled);
  paintBuilding(walls, roofs, wall, roof);
  extras.colours = { wall: toHex(wall), roof: toHex(roof), roofSampled: !!sampled };
  return !!sampled;
}
