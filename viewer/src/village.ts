/**
 * Loads the village package (tools/village) served at `./village/`: terrain
 * chunks with their aerial image (unlit, as the imagery has its own shading),
 * road chunks (unlit vertex colours, drawn just in front of the terrain) and
 * building chunks. The buildings of a chunk are merged into one wall and
 * one roof mesh for rendering, after leaving out the buildings a loaded
 * house replaces (same EGID). Two building styles share those meshes, so
 * both cost the same draw calls: "plain" (one wall and one roof colour) and
 * "coloured" (the vertex colours of the package: roof colours from the
 * imagery, plaster walls).
 */
import { Box3, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, type BufferGeometry, type Material, type Object3D } from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingExtras, VillageChunk, VillageManifest } from '../../tools/village/types.ts';
import { VILLAGE_FORMAT } from '../../tools/village/types.ts';
import { Collider, worldGeometries } from './collider.ts';
import { packageUrl } from './manifest.ts';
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

export type BuildingStyle = 'plain' | 'coloured';

/** The plain look: one colour for all walls, one for all roofs (as in tools/village/buildings.ts). */
const PLAIN = { wall: 0xe6e0d3, roof: 0x9a5546 } as const;

export interface LoadedVillage {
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
  /** Terrain height at world (x, z), or undefined outside the village. */
  terrainHeightAt(x: number, z: number): number | undefined;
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
  // one shared material for every road chunk; pulled towards the camera in depth so the ribbons never flicker with the terrain
  const roadMat = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  const roads = new Group();
  roads.name = 'roads';
  root.add(roads);
  const hide = new Set(opts.hideEgids ?? []);
  const hidden: string[] = [];
  let buildings = 0;
  const terrainParts: { chunk: VillageChunk; collider?: Collider; mesh: Object3D }[] = [];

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
    const part = { chunk: c, mesh: ground as Object3D, collider: undefined as Collider | undefined };
    terrainParts.push(part);
    opts.world?.add({
      name: `terrain/${c.id}`,
      box: boxOf(ground),
      make: () => (part.collider ??= Collider.fromObjects([ground])),
    });

    if (road) {
      road.scene.name = `roads/${c.id}`;
      road.scene.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        (m.material as Material).dispose();
        m.material = roadMat;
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
    part.collider ??= Collider.fromObjects([part.mesh]);
    return part.collider.groundAt(x, z, part.chunk.bounds.max[1] + 10, part.chunk.bounds.max[1] - part.chunk.bounds.min[1] + 50);
  };
  const village: LoadedVillage = {
    manifest,
    root,
    roads,
    hidden,
    buildings,
    hasBuildingColours,
    buildingStyle: 'plain',
    setBuildingStyle(style) {
      const coloured = style === 'coloured' && hasBuildingColours;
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
  };
  return village;
}
