/**
 * The race build of a package (`WorldManifest.raceBuild`): a short id for each group of layers that can change how a
 * race drives, so a race result can name the build it was driven on (viewer/src/race-build.ts, tools/map/README.md
 * "Race build").
 *
 * The ids are hashes of what is in the files the build wrote, not of its inputs: a build that makes equal files keeps
 * them. What only changes the picture is left out: the road meshes (the driving surface is in the road lines), the
 * colours and facades of the buildings, the coarse terrain nobody drives on.
 */
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { TILE_FLAG_GROUND, TILE_FLAG_ROADS_FITTED, type RaceBuild, type RaceGroup, type WorldLayer, type WorldManifest } from './types.ts';

interface RaceGroupSpec {
  /** The manifest keys of its layers. A publish without one of them has not this group's id. */
  layers: readonly (keyof WorldManifest)[];
  files(m: WorldManifest): string[];
  /** The parts of a file that count (default: the whole file, unzipped). */
  parts?(file: Uint8Array): Uint8Array[];
}

const CHILDREN = 15;
const fill = (pattern: string, v: Record<string, number>): string => pattern.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));
const tileFiles = (l: WorldLayer | undefined): string[] => (l?.tiles ?? []).map(([x, y]) => fill(l!.files, { x, y }));

/**
 * What each group is made of. A new layer that can change a race joins here: in the group of the layers that count in
 * the same races, or as a group of its own (then also in `RACE_GROUPS` of viewer/src/race-build.ts). A map that gets a
 * group it did not have counts as another build in the races where the group counts.
 */
export const RACE_GROUP_LAYERS: Readonly<Record<RaceGroup, RaceGroupSpec>> = {
  roads: { layers: ['roadLines', 'tunnels'], files: (m) => [...tileFiles(m.roadLines), ...(m.tunnels?.files ?? [])] },
  // the tiles a vehicle drives on: fitted to the roads, or the finest there are
  terrain: {
    layers: ['terrain'],
    files: (m) => m.terrain.tiles.filter(([level, , , , , flags]) => m.levels[level]?.roadsFitted || flags & TILE_FLAG_ROADS_FITTED || !(flags & CHILDREN)).map(([level, x, y]) => fill(m.terrain.files, { level, x, y })),
  },
  buildings: { layers: ['buildings'], files: (m) => tileFiles(m.buildings), parts: glbShape },
  // where the guessed parked cars and street lamps stand
  ground: { layers: ['ground'], files: (m) => (m.ground ? m.terrain.tiles.filter((t) => t[5] & TILE_FLAG_GROUND).map(([level, x, y]) => fill(m.ground!.files, { level, x, y })) : []) },
};

/** The positions and the triangles of a GLB as the build writes it (tools/house/gltf.ts), without normals, colours and other attributes. */
function glbShape(glb: Uint8Array): Uint8Array[] {
  const jsonLength = new DataView(glb.buffer, glb.byteOffset, glb.byteLength).getUint32(12, true);
  const g = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as {
    meshes?: { primitives: { attributes: { POSITION: number }; indices?: number }[] }[];
    accessors: { bufferView: number }[];
    bufferViews: { byteOffset?: number; byteLength: number }[];
  };
  const bin = 20 + jsonLength + 8;
  return (g.meshes ?? []).flatMap((mesh) =>
    mesh.primitives.flatMap((p) =>
      [p.attributes.POSITION, ...(p.indices === undefined ? [] : [p.indices])].map((accessor) => {
        const view = g.bufferViews[g.accessors[accessor]!.bufferView]!;
        const from = bin + (view.byteOffset ?? 0);
        return glb.subarray(from, from + view.byteLength);
      }),
    ),
  );
}

const unzipped = (b: Uint8Array): Uint8Array => (b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b);

/** The id of some files of the package: 8 hex digits of the hash of their names and contents, in any order of the list. */
async function filesId(dir: string, files: readonly string[], parts: NonNullable<RaceGroupSpec['parts']>): Promise<string> {
  const all = createHash('sha256');
  for (const f of [...files].sort()) {
    const h = createHash('sha256');
    for (const p of parts(unzipped(await readFile(path.join(dir, f))))) h.update(p);
    all.update(`${f}\0${h.digest('hex')}\n`);
  }
  return all.digest('hex').slice(0, 8);
}

/** The race build of the package in `dir`, whose manifest is `m`; a group without files has no id. */
export async function raceBuildOf(dir: string, m: WorldManifest): Promise<RaceBuild> {
  const area = { minE: m.origin.e0 + m.area.minX, minN: m.origin.n0 - m.area.maxZ, maxE: m.origin.e0 + m.area.maxX, maxN: m.origin.n0 - m.area.minZ };
  const groups: RaceBuild['groups'] = {};
  for (const [group, spec] of Object.entries(RACE_GROUP_LAYERS)) {
    const files = spec.files(m);
    if (files.length) groups[group] = await filesId(dir, files, spec.parts ?? ((b) => [b]));
  }
  // a block's id for a block (tools/lib/blocks.ts)
  return { id: `${Math.round(area.minE / 1000)}-${Math.round(area.minN / 1000)}`, area, groups };
}

/** Writes the race build into the package's manifest from the files on disk; nothing else changes and nothing is built. */
export async function writeRaceBuild(dir: string): Promise<{ manifest: WorldManifest; changed: boolean }> {
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(await readFile(file, 'utf8')) as WorldManifest;
  const raceBuild = [await raceBuildOf(dir, manifest)];
  if (JSON.stringify(manifest.raceBuild) === JSON.stringify(raceBuild)) return { manifest, changed: false };
  manifest.raceBuild = raceBuild;
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, `${JSON.stringify(manifest)}\n`);
  await rename(tmp, file);
  return { manifest, changed: true };
}

/** The race builds as published: a group whose layers are not all published goes (the published map drives without them). */
export function publishedRaceBuild(m: WorldManifest, published: (layer: keyof WorldManifest) => boolean): RaceBuild[] | undefined {
  return m.raceBuild?.map((b) => ({
    ...b,
    groups: Object.fromEntries(Object.entries(b.groups).filter(([g]) => !Object.hasOwn(RACE_GROUP_LAYERS, g) || RACE_GROUP_LAYERS[g as RaceGroup].layers.every(published))),
  }));
}
