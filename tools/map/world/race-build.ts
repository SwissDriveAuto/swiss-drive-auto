/**
 * The race build of a package (`WorldManifest.raceBuild`): a short id for each group of layers that can change how a
 * race drives, so a race result can name the build it was driven on (viewer/src/race-build.ts, tools/map/README.md
 * "Race build").
 *
 * The ids are hashes of what is in the files the build wrote, not of its inputs: a build that makes equal files keeps
 * them. What only changes the picture is left out: the road meshes (the driving surface is in the road lines), names,
 * the colours and facades of the buildings, the coarse terrain nobody drives on.
 */
import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ballastSegments, checkRails, RailNet } from '../../../viewer/src/rail-paths.ts';
import { withLock } from '../../lib/lock.ts';
import { packageFile } from '../../lib/package-path.ts';
import { CALMING, type CalmingKind, type ObjectKind, type ObjectsFile } from './objects-format.ts';
import { withoutLooks } from './ground-format.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_REFINABLE, TILE_FLAG_ROADS_FITTED, type RaceBuild, type RaceGroup, type WorldLayer, type WorldManifest } from './types.ts';

interface RaceGroupSpec {
  /** The manifest key of its layer. A publish without it has not this group's id. */
  layer: keyof WorldManifest;
  files(m: WorldManifest): string[];
  /** The parts of a file that count (default: the whole file, unzipped); undefined when nothing in it does: as if the file were not there. */
  parts?(file: Uint8Array): Uint8Array[] | undefined;
}

const fill = (pattern: string, v: Record<string, number>): string => pattern.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));
const tileFiles = (l: WorldLayer | undefined): string[] => (l?.tiles ?? []).map(([x, y]) => fill(l!.files, { x, y }));

/**
 * What each group is made of. A new layer that can change a race joins here: in the group of the layers that count in
 * the same races, or as a group of its own (then also in `RACE_GROUPS` of viewer/src/race-build.ts). A map that gets a
 * group it did not have counts as another build in the races where the group counts.
 */
export const RACE_GROUP_LAYERS: Readonly<Record<RaceGroup, RaceGroupSpec>> = {
  roads: { layer: 'roadLines', files: (m) => tileFiles(m.roadLines), parts: jsonParts('lines', 'junctions') },
  tunnels: { layer: 'tunnels', files: (m) => m.tunnels?.files ?? [], parts: jsonParts('portals') },
  // the tiles a vehicle drives on: fitted to the roads, or never replaced by finer ones (the viewer refines a tile only when all below it are built)
  terrain: {
    layer: 'terrain',
    files: (m) => m.terrain.tiles.filter(([level, , , , , flags]) => m.levels[level]?.roadsFitted || flags & TILE_FLAG_ROADS_FITTED || !(flags & TILE_FLAG_REFINABLE)).map(([level, x, y]) => fill(m.terrain.files, { level, x, y })),
  },
  buildings: { layer: 'buildings', files: (m) => tileFiles(m.buildings), parts: glbShape },
  // where squares and car parks are, and where the guessed parked cars and street lamps stand (the lawns of parks and the vineyards are only a look)
  ground: { layer: 'ground', parts: (file) => [withoutLooks(file)], files: (m) => (m.ground ? m.terrain.tiles.filter((t) => t[5] & TILE_FLAG_GROUND).map(([level, x, y]) => fill(m.ground!.files, { level, x, y })) : []) },
  walls: { layer: 'walls', files: (m) => tileFiles(m.walls), parts: glbShape },
  // where the mapped objects stand, and where they and the painted crossings keep the guessed lamps and the parked cars away
  objects: { layer: 'objects', files: (m) => tileFiles(m.objects), parts: standingObjects },
  rails: { layer: 'rails', files: (m) => m.rails?.files ?? [], parts: trackBallast },
};

/** Only the footprint used to keep parked cars and lamps away. Station data and tracks carried off the ballast don't count. */
function trackBallast(file: Uint8Array): Uint8Array[] | undefined {
  const rails = checkRails(JSON.parse(new TextDecoder().decode(file)));
  const { tracks } = new RailNet([{ ...rails, stations: [] }]);
  const segments = new Set<string>();
  for (const track of tracks)
    for (const [ax, az, bx, bz] of ballastSegments(track)) {
      const forward = ax < bx || (ax === bx && az <= bz);
      segments.add(forward ? `${ax},${az} ${bx},${bz}` : `${bx},${bz} ${ax},${az}`);
    }
  return segments.size ? [new TextEncoder().encode([...segments].sort().join('\n'))] : undefined;
}

/** The kinds of street objects that are solid in the viewer (viewer/src/street-life.ts, street-furniture.ts) or lift a vehicle (speed-tables.ts). */
const SOLID: ReadonlySet<string> = new Set<ObjectKind>(['street-lamp', 'traffic-light', 'bench', 'fountain', 'bus-stop', 'parking-space', 'parking-street', ...(Object.keys(CALMING) as CalmingKind[])]);

/**
 * What of the street objects decides where something solid stands: the solid kinds (the places of parked cars and the
 * streets where none is guessed among them), with the shelter and the bench of a bus stop and the size of a speed table, and the crossings that are painted. Places and headings only, in one order: the same map with new
 * OpenStreetMap ids is the same race. A kind that becomes solid joins here; a package without it keeps its id.
 */
function standingObjects(file: Uint8Array): Uint8Array[] | undefined {
  const { objects } = JSON.parse(new TextDecoder().decode(file)) as ObjectsFile;
  // (the paved ground of an airport is no thing that stands, but a car drives there as on a road; its fence stops the car)
  const paving = objects.filter((o) => o.kind === 'paving' || o.kind === 'airport-fence').map((o) => `${o.kind} ${o.x} ${o.z} ${o.height ? `${o.height} ` : ''}${o.paths!.map((p) => p.join()).join(';')}\n`);
  const standing = objects.filter((o) => SOLID.has(o.kind) || (o.kind === 'crossing' && o.marked !== false)).map((o) => `${o.kind} ${o.x} ${o.z} ${o.heading ?? ''}${o.shelter ? ' shelter' : ''}${o.bench ? ' bench' : ''}${o.length ? ` ${o.length}` : ''}${o.height ? ` ${o.width} ${o.height}` : ''}\n`).concat(paving);
  return standing.length ? [new TextEncoder().encode(standing.sort().join(''))] : undefined;
}

/** Keys of a road line or a portal that only say what it is and where that comes from: nothing drives by them. */
const NAMES = new Set(['name', 'kind', 'lanes', 'widthSource', 'source']);

/** The given lists of a JSON file, without names, the same however the file is written (spaces, the order of the keys). */
function jsonParts(...keys: string[]): (file: Uint8Array) => Uint8Array[] {
  const plain = (k: string, v: unknown): unknown => (NAMES.has(k) ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return (file) => {
    const json = JSON.parse(new TextDecoder().decode(file)) as Record<string, unknown>;
    return keys.map((k) => new TextEncoder().encode(`${JSON.stringify(json[k] ?? null, plain)}\n`));
  };
}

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

/** The id of some files of the package: 8 hex digits of the hash of their names and contents, in any order of the list; undefined when nothing in them counts. */
async function filesId(dir: string, files: readonly string[], parts: NonNullable<RaceGroupSpec['parts']>): Promise<string | undefined> {
  const all = createHash('sha256');
  let some = false;
  for (const f of [...files].sort()) {
    const counting = parts(unzipped(await readFile(await packageFile(dir, f))));
    if (!counting) continue;
    some = true;
    const h = createHash('sha256');
    for (const p of counting) h.update(p);
    all.update(`${f}\0${h.digest('hex')}\n`);
  }
  return some ? all.digest('hex').slice(0, 8) : undefined;
}

/** The race build of the package in `dir`, whose manifest is `m`; a group without files has no id. */
export async function raceBuildOf(dir: string, m: WorldManifest): Promise<RaceBuild> {
  const area = { minE: m.origin.e0 + m.area.minX, minN: m.origin.n0 - m.area.maxZ, maxE: m.origin.e0 + m.area.maxX, maxN: m.origin.n0 - m.area.minZ };
  const groups: RaceBuild['groups'] = {};
  for (const [group, spec] of Object.entries(RACE_GROUP_LAYERS)) {
    const id = await filesId(dir, spec.files(m), spec.parts ?? ((b) => [b]));
    if (id) groups[group] = id;
  }
  // a block's id for a block (tools/lib/blocks.ts)
  return { id: `${Math.round(area.minE / 1000)}-${Math.round(area.minN / 1000)}`, area, groups };
}

/** Runs `fn` while nobody else builds the package in `dir` or reads its files for the race build; throws at once when somebody does. */
export const withPackage = <T>(dir: string, fn: () => Promise<T>): Promise<T> => withLock(path.join(dir, 'build.lock'), `the package ${path.basename(dir)}`, fn, { waitMs: 0 });

/** Replaces the manifest that was read as `was`; throws when it is another one by now (a build has written it meanwhile). */
export async function replaceManifest(file: string, was: string, manifest: WorldManifest): Promise<void> {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, `${JSON.stringify(manifest)}\n`);
  if ((await readFile(file, 'utf8')) !== was) {
    await rm(tmp);
    throw new Error('the manifest changed while its files were read: is a build running? Run this again after it');
  }
  await rename(tmp, file);
}

/** Writes the race build into the package's manifest from the files on disk; nothing else changes and nothing is built. */
export async function writeRaceBuild(dir: string): Promise<{ manifest: WorldManifest; changed: boolean }> {
  const file = path.join(dir, 'manifest.json');
  const was = await readFile(file, 'utf8');
  const manifest = JSON.parse(was) as WorldManifest;
  const raceBuild = [await raceBuildOf(dir, manifest)];
  if (JSON.stringify(manifest.raceBuild) === JSON.stringify(raceBuild)) return { manifest, changed: false };
  manifest.raceBuild = raceBuild;
  await replaceManifest(file, was, manifest);
  return { manifest, changed: true };
}

/** Takes the race build out of the package's manifest, if there is one: before the first of its files changes. */
export async function dropRaceBuild(dir: string): Promise<void> {
  const file = path.join(dir, 'manifest.json');
  const was = await readFile(file, 'utf8').catch(() => undefined);
  if (!was?.includes('"raceBuild"')) return;
  let manifest: WorldManifest;
  try {
    manifest = JSON.parse(was) as WorldManifest;
  } catch {
    return; // no manifest: the build writes a new one
  }
  delete manifest.raceBuild;
  await replaceManifest(file, was, manifest);
}

/** The race builds as published: a group whose layer is not published goes (the published map drives without it). */
export function publishedRaceBuild(m: WorldManifest, published: (layer: keyof WorldManifest) => boolean): RaceBuild[] | undefined {
  return m.raceBuild?.map((b) => ({
    ...b,
    groups: Object.fromEntries(Object.entries(b.groups).filter(([g]) => !Object.hasOwn(RACE_GROUP_LAYERS, g) || published(RACE_GROUP_LAYERS[g as RaceGroup].layer))),
  }));
}
