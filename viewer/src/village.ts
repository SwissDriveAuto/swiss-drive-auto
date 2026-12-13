/**
 * Loads the village package (tools/village) served at `./village/`: terrain
 * chunks with their aerial image (unlit, as the imagery has its own shading),
 * road chunks (textured, marked and lit, see road-material.ts) and
 * building chunks. The buildings of a chunk are merged into one wall and
 * one roof mesh for rendering, after leaving out the buildings a loaded
 * house replaces (same EGID). Two building styles share those meshes, so
 * both cost the same draw calls: "plain" (one wall and one roof colour) and
 * "coloured" (the vertex colours of the package: roof colours from the
 * imagery, plaster walls).
 *
 * Where the house stands, the terrain inside its footprint is cut away
 * (`cutTerrain`): not drawn (a fragment test in the terrain material) and
 * not collided with, so a slope never pokes through the ground floor.
 */
import { Box3, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, Vector2, type BufferGeometry, type Material, type Object3D } from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec2 } from '../../tools/house/types.ts';
import type { BuildingExtras, VillageChunk, VillageManifest } from '../../tools/village/types.ts';
import { VILLAGE_FORMAT } from '../../tools/village/types.ts';
import { Collider, worldGeometries, type CollisionWorld } from './collider.ts';
import { cutGeometry } from './footprint.ts';
import { packageUrl } from './manifest.ts';
import { createRoadMaterials, prepareRoadMesh } from './road-material.ts';
import { checkRoadLines, RoadNetwork } from './roadnet.ts';
import type { BuildingStyle, Scenery } from './scenery.ts';
import type { CompositeWorld } from './world.ts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks the parts of the manifest the viewer uses. */
export function checkVillage(manifest: unknown): VillageManifest {
  if (!isObject(manifest) || manifest.format !== VILLAGE_FORMAT) throw new Error('village: not a village manifest');
  if (manifest.version !== 1) throw new Error(`village: unsupported version ${String(manifest.version)}`);
  const m = manifest as unknown as VillageManifest;
  if (!isObject(m.origin) || !Array.isArray(m.chunks) || m.chunks.length === 0) throw new Error('village: "origin" or "chunks" is missing');
  for (const c of m.chunks) {
    if (!isObject(c) || !isObject(c.terrain) || typeof c.terrain.file !== 'string') throw new Error('village: a chunk has no terrain file');
    packageUrl('/', c.terrain.file);
    if (c.buildings) packageUrl('/', c.buildings.file);
    if (c.roads) packageUrl('/', c.roads.file);
  }
  return m;
}

/** EGIDs of a building node's `extras`. */
export function buildingEgids(extras: Partial<BuildingExtras>): number[] {
  if (Array.isArray(extras.egids)) return extras.egids;
  return typeof extras.egid === 'number' ? [extras.egid] : [];
}

export type { BuildingStyle } from './scenery.ts';

/** The plain look: one colour for all walls, one for all roofs (as in tools/village/buildings.ts). */
const PLAIN = { wall: 0xe6e0d3, roof: 0x9a5546 } as const;

export interface LoadedVillage extends Scenery {
  manifest: VillageManifest;
  root: Group;
  /** All road chunks (empty when the package has none); toggle its `visible`. */
  roads: Group;
  /** swisstopo buildings left out because the house replaces them. */
  hidden: string[];
  buildings: number;
  /** Whether the package has building colours (vertex colours); without them the style stays plain. */
  hasBuildingColours: boolean;
  buildingStyle: BuildingStyle;
  setBuildingStyle(style: BuildingStyle): BuildingStyle;
  /** Terrain height at world (x, z), or undefined outside the village; under the house it is the terrain before the cut. */
  terrainHeightAt(x: number, z: number): number | undefined;
  /** Removes the terrain inside the convex ring `outline` (world [x, z], positive signed area) from view and from collision. */
  cutTerrain(outline: readonly Vec2[]): void;
}

/** Most corners of a terrain cut outline (the fragment test has a fixed size). */
export const MAX_CUT_CORNERS = 32;

/** Makes `material` discard the fragments inside the convex ring `outline` (world x, z). */
export function discardInside(material: Material, outline: readonly Vec2[]): void {
  const corners = Array.from({ length: MAX_CUT_CORNERS }, (_, i) => new Vector2(...(outline[Math.min(i, outline.length - 1)] ?? [0, 0])));
  // after any earlier patch of the material (the game look's ground)
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.vtCut = { value: corners };
    shader.uniforms.vtCutCount = { value: outline.length };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vtCutXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvtCutXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vtCutXZ;
uniform vec2 vtCut[${MAX_CUT_CORNERS}];
uniform int vtCutCount;
bool vtInsideCut(vec2 p) {
  for (int i = 0; i < ${MAX_CUT_CORNERS}; i++) {
    if (i >= vtCutCount) break;
    vec2 a = vtCut[i];
    vec2 b = vtCut[i + 1 < vtCutCount ? i + 1 : 0];
    if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < 0.0) return false;
  }
  return true;
}`,
      )
      .replace('void main() {', 'void main() {\n  if (vtInsideCut(vtCutXZ)) discard;');
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-terrain-cut`;
  material.needsUpdate = true;
}

export interface VillageOptions {
  /** EGIDs of the buildings to leave out. */
  hideEgids?: readonly number[];
  anisotropy?: number;
  /** Collision parts are added here, one per terrain chunk and one per building chunk. */
  world?: CompositeWorld;
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

const boxOf = (o: Object3D) => new Box3().setFromObject(o);

/** Loads every chunk listed by `manifestJson` (the package's manifest.json, already fetched from `baseUrl`). */
export async function loadVillage(manifestJson: unknown, baseUrl: string, loader: GLTFLoader, opts: VillageOptions = {}): Promise<LoadedVillage> {
  const manifest = checkVillage(manifestJson);
  const root = new Group();
  root.name = 'village';
  const wallMat = new MeshLambertMaterial({ color: PLAIN.wall, side: DoubleSide });
  const roofMat = new MeshLambertMaterial({ color: PLAIN.roof, side: DoubleSide });
  let hasBuildingColours = false;
  // one shared material for every road chunk
  const roadMats = createRoadMaterials(opts.anisotropy);
  const roads = new Group();
  roads.name = 'roads';
  root.add(roads);
  const hide = new Set(opts.hideEgids ?? []);
  const hidden: string[] = [];
  let buildings = 0;
  /** Per terrain chunk: the whole terrain (heights), and for the chunks under the house the terrain with the footprint cut out (collision). */
  const terrainParts: { chunk: VillageChunk; mesh: Object3D; full?: Collider; cut?: Collider; isCut?: boolean }[] = [];
  /** The house footprint cut out of the terrain (world [x, z]), once known. */
  let cut: readonly Vec2[] | undefined;
  const fullOf = (part: (typeof terrainParts)[number]): Collider => (part.full ??= Collider.fromObjects([part.mesh]));
  const colliderOf = (part: (typeof terrainParts)[number]): Collider =>
    part.isCut && cut ? (part.cut ??= new Collider(worldGeometries([part.mesh]).map((g) => cutGeometry(g, cut!)))) : fullOf(part);

  const loadChunk = async (c: VillageChunk): Promise<void> => {
    const [terrain, built, road] = await Promise.all([
      loader.loadAsync(packageUrl(baseUrl, c.terrain.file)),
      c.buildings ? loader.loadAsync(packageUrl(baseUrl, c.buildings.file)) : undefined,
      c.roads ? loader.loadAsync(packageUrl(baseUrl, c.roads.file)) : undefined,
    ]);
    const ground = terrain.scene;
    ground.name = `terrain/${c.id}`;
    ground.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      const mat = m.material as MeshBasicMaterial;
      if (mat.map && opts.anisotropy) mat.map.anisotropy = opts.anisotropy;
    });
    root.add(ground);
    const part: (typeof terrainParts)[number] = { chunk: c, mesh: ground };
    terrainParts.push(part);
    // the part's collider is rebuilt when the terrain is cut, so the world asks for the current one each time
    const current: CollisionWorld = {
      groundAt: (x, z, fromY, depth) => colliderOf(part).groundAt(x, z, fromY, depth),
      pushOut: (...args) => colliderOf(part).pushOut(...args),
    };
    opts.world?.add({ name: `terrain/${c.id}`, box: boxOf(ground), make: () => current });

    if (road) {
      road.scene.name = `roads/${c.id}`;
      road.scene.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh) prepareRoadMesh(m, roadMats);
      });
      roads.add(road.scene);
    }

    if (!built) return;
    built.scene.updateMatrixWorld(true);
    const walls: BufferGeometry[] = [];
    const roofs: BufferGeometry[] = [];
    built.scene.traverse((o) => {
      const extras = o.userData as Partial<BuildingExtras>;
      if (extras.kind !== 'building') return;
      if (buildingEgids(extras).some((e) => hide.has(e))) {
        hidden.push(extras.id ?? o.name);
        return;
      }
      buildings++;
      for (const child of o.children) {
        const m = child as Mesh;
        if (!m.isMesh) continue;
        const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
        (child.userData.kind === 'building-roof' ? roofs : walls).push(g);
      }
    });
    const group = new Group();
    group.name = `buildings/${c.id}`;
    for (const [list, mat, name] of [
      [walls, wallMat, 'walls'],
      [roofs, roofMat, 'roofs'],
    ] as const) {
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      if (merged.getAttribute('color')) hasBuildingColours = true;
      const mesh = new Mesh(merged, mat);
      mesh.name = name;
      group.add(mesh);
    }
    built.scene.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as Material).dispose();
      }
    });
    root.add(group);
    if (group.children.length) {
      opts.world?.add({ name: `buildings/${c.id}`, box: boxOf(group), make: () => new Collider(worldGeometries([group])) });
    }
  };

  let done = 0;
  const queue = [...manifest.chunks];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      await loadChunk(c);
      opts.onProgress?.(++done, manifest.chunks.length);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 6 }, worker));

  root.updateMatrixWorld(true);
  root.traverse((o) => (o.matrixAutoUpdate = false));

  const terrainHeightAt = (x: number, z: number): number | undefined => {
    const part = terrainParts.find((p) => x >= p.chunk.minX && x <= p.chunk.maxX && z >= p.chunk.minZ && z <= p.chunk.maxZ);
    if (!part) return undefined;
    // the whole terrain, also under the house: spawn points, the car and the beacons stand on it
    return fullOf(part).groundAt(x, z, part.chunk.bounds.max[1] + 10, part.chunk.bounds.max[1] - part.chunk.bounds.min[1] + 50);
  };
  const extent = {
    minX: Math.min(...manifest.chunks.map((c) => c.minX)),
    maxX: Math.max(...manifest.chunks.map((c) => c.maxX)),
    minZ: Math.min(...manifest.chunks.map((c) => c.minZ)),
    maxZ: Math.max(...manifest.chunks.map((c) => c.maxZ)),
  };
  const village: LoadedVillage = {
    kind: 'village',
    manifest,
    root,
    roads,
    hasRoads: roads.children.length > 0,
    origin: manifest.origin,
    extent,
    lowest: Math.min(...manifest.chunks.map((c) => c.bounds.min[1])),
    attribution: `Geodata ${manifest.attribution} (${manifest.sources.map((s) => `${s.dataset} ${s.dates.join('/')}`).join(', ')})`,
    hidden,
    buildings,
    hasBuildingColours,
    hasFacades: false,
    buildingStyle: 'plain',
    setBuildingStyle(style) {
      // no facades in a village package: they show coloured
      const coloured = style !== 'plain' && hasBuildingColours;
      for (const [mat, plain] of [
        [wallMat, PLAIN.wall],
        [roofMat, PLAIN.roof],
      ] as const) {
        mat.vertexColors = coloured;
        mat.color.set(coloured ? 0xffffff : plain);
        mat.needsUpdate = true;
      }
      village.buildingStyle = coloured ? 'coloured' : 'plain';
      return village.buildingStyle;
    },
    terrainHeightAt,
    groundBelow(x, z) {
      const c = manifest.chunks.find((k) => x >= k.minX && x <= k.maxX && z >= k.minZ && z <= k.maxZ);
      return c?.bounds.min[1];
    },
    async driveRoads() {
      const lines = manifest.roads?.lines;
      if (!lines) return 'This village package has no road centrelines: rebuild it with npm run village:build to drive';
      const res = await fetch(packageUrl(baseUrl, lines.file), { cache: 'no-store' });
      if (!res.ok) throw new Error(`${lines.file}: HTTP ${res.status}`);
      const half = manifest.size / 2;
      return { roads: RoadNetwork.fromFile(checkRoadLines(await res.json())), bounds: { minX: -half, maxX: half, minZ: -half, maxZ: half } };
    },
    cutTerrain(outline) {
      if (outline.length < 3 || outline.length > MAX_CUT_CORNERS) throw new Error(`village: a terrain cut needs 3 to ${MAX_CUT_CORNERS} corners`);
      cut = outline.map((p): Vec2 => [p[0], p[1]]);
      const xs = cut.map((p) => p[0]);
      const zs = cut.map((p) => p[1]);
      for (const part of terrainParts) {
        const c = part.chunk;
        if (Math.max(...xs) < c.minX - 30 || Math.min(...xs) > c.maxX + 30 || Math.max(...zs) < c.minZ - 30 || Math.min(...zs) > c.maxZ + 30) continue;
        part.isCut = true;
        part.cut = undefined;
        part.mesh.traverse((o) => {
          const m = o as Mesh;
          if (m.isMesh) discardInside(m.material as Material, cut!);
        });
      }
    },
  };
  return village;
}
