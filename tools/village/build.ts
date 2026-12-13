/**
 * Builds the village package for the site square: terrain chunks with draped
 * aerial imagery and building chunks, as GLB files plus `manifest.json`.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Rect } from '../lib/geometry.ts';
import { rectsOverlap } from '../lib/geometry.ts';
import { writeGlb, type SceneNode } from '../house/gltf.ts';
import { buildingNode } from './buildings.ts';
import { buildingRect, readBuildings, readEnvelope } from './citygml.ts';
import { encodeJpeg, resampleRgb } from './imagery.ts';
import { RasterReader, type ReadInfo } from './raster.ts';
import { datasetYear, type BuildingFile, type SwisstopoFiles } from './sources.ts';
import { DEFAULT_LODS, planChunks, terrainMesh, type Lod, type Origin } from './terrain.ts';
import { ATTRIBUTION, VILLAGE_FORMAT, type SourceDataset, type VillageChunk, type VillageManifest } from './types.ts';

export const GENERATOR = 'village-twin village build';

export interface BuildOptions {
  files: SwisstopoFiles;
  /** Site centre, LV95; the origin (E0, N0) is this rounded to whole metres. */
  centre: { e: number; n: number };
  /** Side of the square, m. */
  size: number;
  chunkSize?: number;
  lods?: readonly Lod[];
  out: string;
  log?: (line: string) => void;
  now?: Date;
}

export interface BuildResult {
  manifest: VillageManifest;
  bytes: number;
  warnings: string[];
}

interface BuildingBucket {
  nodes: SceneNode[];
  triangles: number;
}

/** Building files whose envelope overlaps `area`. */
async function buildingFilesFor(files: readonly BuildingFile[], area: Rect): Promise<BuildingFile[]> {
  const out: BuildingFile[] = [];
  for (const f of files) {
    const env = await readEnvelope(f.file);
    if (!env || rectsOverlap(env, area)) out.push(f);
  }
  return out;
}

function sourceOf(dataset: string, collection: string, tiles: Iterable<{ entry: { itemDate: string; item: string } }>): SourceDataset {
  const list = [...tiles];
  return { dataset, collection, dates: [...new Set(list.map((t) => datasetYear(t.entry.itemDate)))].sort(), tiles: new Set(list.map((t) => t.entry.item)).size };
}

export async function buildVillage(opts: BuildOptions): Promise<BuildResult> {
  const log = opts.log ?? (() => {});
  const chunkSize = opts.chunkSize ?? 500;
  const origin: Origin = { e0: Math.round(opts.centre.e), n0: Math.round(opts.centre.n) };
  const h = opts.size / 2;
  const square: Rect = { minE: origin.e0 - h, minN: origin.n0 - h, maxE: origin.e0 + h, maxN: origin.n0 + h };
  const chunks = planChunks(square, { e: origin.e0, n: origin.n0 }, chunkSize, opts.lods ?? DEFAULT_LODS);
  const warnings: string[] = [];
  if (opts.files.terrain.length === 0) throw new Error('no swissALTI3D tiles cover the square; download them first (npm run swisstopo:download)');
  if (opts.files.imagery.length === 0) throw new Error('no SWISSIMAGE tiles cover the square; download them first (npm run swisstopo:download)');

  await mkdir(opts.out, { recursive: true });
  for (const sub of ['terrain', 'buildings']) await rm(path.join(opts.out, sub), { recursive: true, force: true });
  await mkdir(path.join(opts.out, 'terrain'), { recursive: true });
  await mkdir(path.join(opts.out, 'buildings'), { recursive: true });

  // ---- buildings: stream the sheets that overlap the square, bucket by chunk
  const buckets = new Map<string, BuildingBucket>();
  const sheets = await buildingFilesFor(opts.files.buildings, square);
  log(`buildings: ${sheets.length} CityGML sheet(s) overlap the square`);
  let buildingCount = 0;
  let withEgid = 0;
  const seen = new Set<string>();
  for (const sheet of sheets) {
    for await (const b of readBuildings(sheet.file, square)) {
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      const built = buildingNode(b, origin);
      if (!built) continue;
      // the building centre decides the chunk
      const r = buildingRect(b);
      const e = (r.minE + r.maxE) / 2;
      const n = (r.minN + r.maxN) / 2;
      const chunk = chunks.find((c) => e >= c.rect.minE && e <= c.rect.maxE && n >= c.rect.minN && n <= c.rect.maxN);
      if (!chunk) continue;
      const bucket = buckets.get(chunk.id) ?? { nodes: [], triangles: 0 };
      bucket.nodes.push(built.node);
      bucket.triangles += built.triangles;
      buckets.set(chunk.id, bucket);
      buildingCount++;
      if (b.egids.length) withEgid++;
    }
  }
  log(`buildings: ${buildingCount} in the square, ${withEgid} with an EGID`);

  // ---- terrain and imagery per chunk
  const heights = new RasterReader(opts.files.terrain, 'height');
  const imagery = new RasterReader(opts.files.imagery, 'rgb');
  const usedTerrain = new Set<ReadInfo['tiles'][number]>();
  const usedImagery = new Set<ReadInfo['tiles'][number]>();
  const out: VillageChunk[] = [];
  let bytes = 0;
  let terrainTriangles = 0;
  let textureBytes = 0;
  try {
    for (const [k, c] of chunks.entries()) {
      const margin = c.lod.spacing * 2;
      const padded: Rect = { minE: c.rect.minE - margin, minN: c.rect.minN - margin, maxE: c.rect.maxE + margin, maxN: c.rect.maxN + margin };
      const hr = await heights.read(padded, c.lod.spacing);
      hr.info.tiles.forEach((t) => usedTerrain.add(t));
      if (hr.info.missingCells) warnings.push(`chunk ${c.id}: ${hr.info.missingCells} km cell(s) without terrain`);
      const mesh = terrainMesh(c.rect, c.lod.spacing, hr.grid, origin);
      const mpp = (c.rect.maxE - c.rect.minE) / c.lod.texture;
      const ir = await imagery.read(c.rect, mpp);
      ir.info.tiles.forEach((t) => usedImagery.add(t));
      if (ir.info.missingCells) warnings.push(`chunk ${c.id}: ${ir.info.missingCells} km cell(s) without imagery`);
      const jpg = encodeJpeg(resampleRgb(ir.grid, c.rect, c.lod.texture), c.lod.texture);
      const terrainFile = `terrain/${c.id}.glb`;
      const glb = writeGlb([{ name: `terrain/${c.id}`, mesh, texture: { mimeType: 'image/jpeg', data: jpg }, unlit: true, doubleSided: true, extras: { kind: 'terrain', chunk: c.id } }], GENERATOR);
      await writeFile(path.join(opts.out, terrainFile), glb);
      bytes += glb.byteLength;
      const tris = mesh.triangleCount;
      terrainTriangles += tris;
      textureBytes += jpg.byteLength;
      const bounds = mesh.bounds();
      const chunk: VillageChunk = {
        id: c.id,
        minX: c.rect.minE - origin.e0,
        maxX: c.rect.maxE - origin.e0,
        minZ: -(c.rect.maxN - origin.n0),
        maxZ: -(c.rect.minN - origin.n0),
        bounds,
        terrain: { file: terrainFile, spacing: c.lod.spacing, triangles: tris, texture: { width: c.lod.texture, height: c.lod.texture, metresPerPixel: mpp, bytes: jpg.byteLength } },
      };
      const bucket = buckets.get(c.id);
      if (bucket) {
        const file = `buildings/${c.id}.glb`;
        const bglb = writeGlb([{ name: `buildings/${c.id}`, children: bucket.nodes, extras: { kind: 'buildings', chunk: c.id } }], GENERATOR);
        await writeFile(path.join(opts.out, file), bglb);
        bytes += bglb.byteLength;
        chunk.buildings = { file, buildings: bucket.nodes.length, triangles: bucket.triangles };
        for (const n of bucket.nodes)
          for (const child of n.children ?? []) {
            const b = child.mesh!.bounds();
            for (let i = 0; i < 3; i++) {
              chunk.bounds.min[i] = Math.min(chunk.bounds.min[i]!, b.min[i]!);
              chunk.bounds.max[i] = Math.max(chunk.bounds.max[i]!, b.max[i]!);
            }
          }
      }
      out.push(chunk);
      log(
        `chunk ${k + 1}/${chunks.length} ${c.id}: terrain ${c.lod.spacing} m (${tris} triangles), imagery ${c.lod.texture} px at ${mpp.toFixed(2)} m from ${ir.info.res} m, ${bucket?.nodes.length ?? 0} buildings`,
      );
    }
  } finally {
    await heights.close();
    await imagery.close();
  }

  const buildingTriangles = out.reduce((s, c) => s + (c.buildings?.triangles ?? 0), 0);
  const manifest: VillageManifest = {
    format: VILLAGE_FORMAT,
    version: 1,
    generator: GENERATOR,
    created: (opts.now ?? new Date()).toISOString(),
    origin,
    crs: { horizontal: 'EPSG:2056', vertical: 'LN02', frame: 'x = E - E0 (east), y = H (up), z = -(N - N0) (south); metres' },
    size: opts.size,
    chunkSize,
    chunks: out,
    totals: { terrainTriangles, buildingTriangles, buildings: buildingCount, buildingsWithEgid: withEgid, textureBytes },
    sources: [
      sourceOf('swissALTI3D', 'ch.swisstopo.swissalti3d', usedTerrain),
      sourceOf('SWISSIMAGE', 'ch.swisstopo.swissimage-dop10', usedImagery),
      sourceOf('swissBUILDINGS3D 3.0 Beta', 'ch.swisstopo.swissbuildings3d_3_0', sheets),
    ],
    attribution: ATTRIBUTION,
  };
  const json = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(path.join(opts.out, 'manifest.json'), json);
  bytes += json.length;
  return { manifest, bytes, warnings };
}
