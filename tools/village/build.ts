/**
 * Builds the village package for the site square: terrain chunks with draped
 * aerial imagery and building chunks, as GLB files plus `manifest.json`.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Rect } from '../lib/geometry.ts';
import { rectsOverlap } from '../lib/geometry.ts';
import { writeGlb, type SceneNode } from '../house/gltf.ts';
import { buildingNode, colourBuilding } from './buildings.ts';
import { buildingRect, readBuildings, readEnvelope } from './citygml.ts';
import { encodeJpeg, resampleRgb } from './imagery.ts';
import { RasterReader, sample, type ReadInfo } from './raster.ts';
import { roadCentrelines, roadMesh } from './road-mesh.ts';
import { buildRoadNetwork, fitTerrainToRoads, type RoadNetwork } from './road-network.ts';
import { clipPolyline, readRoads, ROAD_WIDTHS } from './roads.ts';
import { datasetYear, ROADS_COLLECTION, type SourceFile, type SwisstopoFiles } from './sources.ts';
import { DEFAULT_LODS, planChunks, TerrainPosts, terrainMesh, type Lod, type Origin } from './terrain.ts';
import { ATTRIBUTION, VILLAGE_FORMAT, type RoadSummary, type SourceDataset, type VillageChunk, type VillageManifest, type WorldBounds } from './types.ts';
import { extractFirstEntry } from './zip.ts';

export const GENERATOR = 'your-map-your-rules village build';
/** Pixel size of the imagery the roof colours are sampled from, m. */
const ROOF_SAMPLE_M = 0.25;
/** The road centrelines, relative to the package folder. */
export const ROAD_LINES_FILE = 'roads/lines.json';
/** The road network reaches this far beyond the square, so the profiles near its edge see the roads beyond, m. */
const ROAD_NETWORK_MARGIN = 60;
/** Spacing of the height grid the road profiles are sampled from, m (the canton's swissALTI3D tiles). */
const ROAD_PROFILE_GRID = 2;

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

const pad = (r: Rect, m: number): Rect => ({ minE: r.minE - m, minN: r.minN - m, maxE: r.maxE + m, maxN: r.maxN + m });

function expandBounds(bounds: WorldBounds, b: { min: number[]; max: number[] }): void {
  for (let i = 0; i < 3; i++) {
    bounds.min[i] = Math.min(bounds.min[i]!, b.min[i]!);
    bounds.max[i] = Math.max(bounds.max[i]!, b.max[i]!);
  }
}

/** Building files whose envelope overlaps `area`. */
async function buildingFilesFor(files: readonly SourceFile[], area: Rect): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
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
  let bytes = 0;
  if (opts.files.terrain.length === 0) throw new Error('no swissALTI3D tiles cover the square; download them first (npm run swisstopo:download)');
  if (opts.files.imagery.length === 0) throw new Error('no SWISSIMAGE tiles cover the square; download them first (npm run swisstopo:download)');

  await mkdir(opts.out, { recursive: true });
  for (const sub of ['terrain', 'buildings', 'roads']) await rm(path.join(opts.out, sub), { recursive: true, force: true });
  await mkdir(path.join(opts.out, 'terrain'), { recursive: true });
  await mkdir(path.join(opts.out, 'buildings'), { recursive: true });
  await mkdir(path.join(opts.out, 'roads'), { recursive: true });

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

  const heights = new RasterReader(opts.files.terrain, 'height');
  const imagery = new RasterReader(opts.files.imagery, 'rgb');

  // ---- roads and paths: the swissTLM3D lines that meet the square, as a network with driving profiles
  const tlm = opts.files.roads[0];
  let roads: RoadNetwork | undefined;
  let roadSummary: RoadSummary | undefined;
  if (tlm) {
    const gpkg = await extractFirstEntry(tlm.file, log);
    const area = pad(square, ROAD_NETWORK_MARGIN);
    const read = readRoads(gpkg, area);
    const profileGrid = (await heights.read(pad(area, 30), ROAD_PROFILE_GRID)).grid;
    roads = buildRoadNetwork(read.lines, area, { heightAt: (e, n) => sample(profileGrid, e, n), portals: read.portals });
    const classes = new Map<string, { kind: string; width: number; segments: number; length: number }>();
    for (const l of read.lines) {
      let length = 0;
      for (const piece of clipPolyline(l.points, square))
        for (let i = 3; i < piece.points.length; i += 3) length += Math.hypot(piece.points[i]! - piece.points[i - 3]!, piece.points[i + 1]! - piece.points[i - 2]!);
      if (length === 0) continue;
      const c = classes.get(l.kind) ?? { kind: l.kind, width: ROAD_WIDTHS[l.kind]!, segments: 0, length: 0 };
      c.segments++;
      c.length += length;
      classes.set(l.kind, c);
    }
    const centrelines = roadCentrelines(roads, square, origin);
    const linesJson = JSON.stringify(centrelines.file);
    await writeFile(path.join(opts.out, ROAD_LINES_FILE), linesJson);
    bytes += linesJson.length;
    roadSummary = {
      classes: [...classes.values()].sort((a, b) => b.width - a.width || a.kind.localeCompare(b.kind)).map((c) => ({ ...c, length: Math.round(c.length) })),
      skipped: read.skipped,
      triangles: 0,
      lines: { file: ROAD_LINES_FILE, count: centrelines.file.lines.length, length: Math.round(centrelines.length) },
    };
    const junctions = roads.nodes.filter((n) => n.patch).length;
    log(`roads: ${read.features} swissTLM3D line(s) meet the square (and its margin), ${read.skipped.tunnel} tunnel(s) and ${read.skipped.other} other(s) left out; ${roads.lines.length} network line(s), ${junctions} junction patch(es)`);
  } else {
    warnings.push('no swissTLM3D GeoPackage downloaded: the package has no roads');
  }

  // ---- terrain, imagery and roads per chunk
  const usedTerrain = new Set<ReadInfo['tiles'][number]>();
  const usedImagery = new Set<ReadInfo['tiles'][number]>();
  const out: VillageChunk[] = [];
  let terrainTriangles = 0;
  let textureBytes = 0;
  let withRoofColour = 0;
  try {
    for (const [k, c] of chunks.entries()) {
      const hr = await heights.read(pad(c.rect, c.lod.spacing * 2), c.lod.spacing);
      hr.info.tiles.forEach((t) => usedTerrain.add(t));
      if (hr.info.missingCells) warnings.push(`chunk ${c.id}: ${hr.info.missingCells} km cell(s) without terrain`);
      const posts = new TerrainPosts(c.rect, c.lod.spacing, hr.grid);
      // the terrain is fitted just below the roads, so it never pokes through them
      const fitted = roads ? fitTerrainToRoads(posts, roads) : 0;
      const mesh = terrainMesh(posts, origin);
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
        minZ: origin.n0 - c.rect.maxN,
        maxZ: origin.n0 - c.rect.minN,
        bounds,
        terrain: { file: terrainFile, spacing: c.lod.spacing, triangles: tris, texture: { width: c.lod.texture, height: c.lod.texture, metresPerPixel: mpp, bytes: jpg.byteLength } },
      };
      const bucket = buckets.get(c.id);
      if (bucket) {
        // roof colours from the imagery at about 25 cm (finer than the chunk texture far out), over the buildings' extent
        const area: Rect = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
        for (const n of bucket.nodes)
          for (const child of n.children ?? []) {
            const b = child.mesh!.bounds();
            area.minE = Math.min(area.minE, b.min[0] + origin.e0);
            area.maxE = Math.max(area.maxE, b.max[0] + origin.e0);
            area.minN = Math.min(area.minN, origin.n0 - b.max[2]);
            area.maxN = Math.max(area.maxN, origin.n0 - b.min[2]);
          }
        const roofImage = await imagery.read(pad(area, 2), ROOF_SAMPLE_M);
        for (const n of bucket.nodes) if (colourBuilding(n, origin, roofImage.grid)) withRoofColour++;
        const file = `buildings/${c.id}.glb`;
        const bglb = writeGlb([{ name: `buildings/${c.id}`, children: bucket.nodes, extras: { kind: 'buildings', chunk: c.id } }], GENERATOR);
        await writeFile(path.join(opts.out, file), bglb);
        bytes += bglb.byteLength;
        chunk.buildings = { file, buildings: bucket.nodes.length, triangles: bucket.triangles };
        for (const n of bucket.nodes) for (const child of n.children ?? []) expandBounds(chunk.bounds, child.mesh!.bounds());
      }
      let roadTris = 0;
      if (roads) {
        const r = roadMesh(roads, c.rect, origin);
        if (!r.mesh.isEmpty) {
          const file = `roads/${c.id}.glb`;
          const rglb = writeGlb([{ name: `roads/${c.id}`, mesh: r.mesh, material: 'road', color: '#ffffff', unlit: true, doubleSided: true, extras: { kind: 'roads', chunk: c.id } }], GENERATOR);
          await writeFile(path.join(opts.out, file), rglb);
          bytes += rglb.byteLength;
          roadTris = r.mesh.triangleCount;
          chunk.roads = { file, triangles: roadTris, length: Math.round([...r.length.values()].reduce((a, b) => a + b, 0)) };
          expandBounds(chunk.bounds, r.mesh.bounds());
        }
      }
      out.push(chunk);
      log(
        `chunk ${k + 1}/${chunks.length} ${c.id}: terrain ${c.lod.spacing} m (${tris} triangles), imagery ${c.lod.texture} px at ${mpp.toFixed(2)} m from ${ir.info.res} m, ${bucket?.nodes.length ?? 0} buildings, roads ${roadTris} triangles (${fitted} terrain posts fitted to them)`,
      );
    }
  } finally {
    await heights.close();
    await imagery.close();
  }

  const buildingTriangles = out.reduce((s, c) => s + (c.buildings?.triangles ?? 0), 0);
  if (roadSummary) roadSummary.triangles = out.reduce((s, c) => s + (c.roads?.triangles ?? 0), 0);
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
    totals: { terrainTriangles, buildingTriangles, buildings: buildingCount, buildingsWithEgid: withEgid, buildingsWithRoofColour: withRoofColour, textureBytes },
    sources: [
      sourceOf('swissALTI3D', 'ch.swisstopo.swissalti3d', usedTerrain),
      sourceOf('SWISSIMAGE', 'ch.swisstopo.swissimage-dop10', usedImagery),
      sourceOf('swissBUILDINGS3D 3.0 Beta', 'ch.swisstopo.swissbuildings3d_3_0', sheets),
      ...(tlm ? [sourceOf('swissTLM3D', ROADS_COLLECTION, [tlm])] : []),
    ],
    ...(roadSummary ? { roads: roadSummary } : {}),
    attribution: ATTRIBUTION,
  };
  const json = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(path.join(opts.out, 'manifest.json'), json);
  bytes += json.length;
  return { manifest, bytes, warnings };
}
