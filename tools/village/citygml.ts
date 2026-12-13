/**
 * Streaming reader for swissBUILDINGS3D 3.0 CityGML 2.0 files, zipped as
 * swisstopo publishes them (one `.gml` per map sheet; some sheets are several
 * hundred MB unzipped, so the XML is never held in memory as a whole).
 *
 * Buildings are `bldg:Building` city objects with an LOD2 solid and
 * `bldg:boundedBy` thematic surfaces (WallSurface, RoofSurface,
 * GroundSurface) whose polygons repeat the solid's geometry; the thematic
 * surfaces are used. The EGID is a generic attribute `EGID`.
 */
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { createInflateRaw } from 'node:zlib';
import type { Rect } from '../lib/geometry.ts';

export type SurfaceType = 'wall' | 'roof' | 'ground' | 'other';

export interface Surface {
  type: SurfaceType;
  /** Polygons: exterior ring first, then holes; each ring flat [E, N, H, E, N, H, …], not closed. */
  polygons: number[][][];
}

export interface CityBuilding {
  id: string;
  egids: number[];
  surfaces: Surface[];
}

const SURFACE_TYPES: Record<string, SurfaceType> = {
  WallSurface: 'wall',
  RoofSurface: 'roof',
  GroundSurface: 'ground',
};

const MEMBER_END = '</core:cityObjectMember>';

/** Where the deflate stream of the (first) file in a zip archive starts. */
async function zipDataOffset(file: string): Promise<number> {
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(30);
    await fh.read(head, 0, 30, 0);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`${file}: not a zip file`);
    const method = head.readUInt16LE(8);
    if (method !== 8) throw new Error(`${file}: unsupported zip compression method ${method}`);
    return 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  } finally {
    await fh.close();
  }
}

/** Text of the first file in a zip archive (or of a plain `.gml` file), chunk by chunk. */
async function* gmlText(file: string): AsyncGenerator<string> {
  let stream: Readable;
  if (file.endsWith('.zip')) {
    const start = await zipDataOffset(file);
    stream = createReadStream(file, { start }).pipe(createInflateRaw());
  } else {
    stream = createReadStream(file);
  }
  const decoder = new TextDecoder();
  try {
    for await (const chunk of stream) yield decoder.decode(chunk as Buffer, { stream: true });
  } finally {
    stream.destroy();
  }
}

/** The file's `gml:Envelope` (from the start of the file only), or undefined. */
export async function readEnvelope(file: string): Promise<Rect | undefined> {
  let text = '';
  for await (const chunk of gmlText(file)) {
    text += chunk;
    const m = /<gml:lowerCorner>\s*([\d.\-]+)\s+([\d.\-]+)[^<]*<\/gml:lowerCorner>\s*<gml:upperCorner>\s*([\d.\-]+)\s+([\d.\-]+)/.exec(text);
    if (m) return { minE: Number(m[1]), minN: Number(m[2]), maxE: Number(m[3]), maxN: Number(m[4]) };
    if (text.length > 200_000 || text.includes('<core:cityObjectMember')) return undefined;
  }
  return undefined;
}

const parseRing = (posList: string): number[] => {
  const v = posList.trim().split(/\s+/).map(Number);
  // drop the closing point
  if (v.length >= 6 && v[0] === v[v.length - 3] && v[1] === v[v.length - 2] && v[2] === v[v.length - 1]) v.length -= 3;
  return v;
};

function parsePolygons(xml: string): number[][][] {
  const out: number[][][] = [];
  for (const pm of xml.matchAll(/<gml:Polygon\b[^>]*>([\s\S]*?)<\/gml:Polygon>/g)) {
    const rings: number[][] = [];
    for (const rm of pm[1]!.matchAll(/<gml:(exterior|interior)>[\s\S]*?<gml:posList[^>]*>([^<]*)<\/gml:posList>/g)) {
      const ring = parseRing(rm[2]!);
      if (ring.length >= 9) {
        if (rm[1] === 'exterior') rings.unshift(ring);
        else rings.push(ring);
      }
    }
    if (rings.length) out.push(rings);
  }
  return out;
}

/** Parses one `core:cityObjectMember`; undefined when it is not a building. */
export function parseMember(xml: string): CityBuilding | undefined {
  const head = /<bldg:Building\b[^>]*gml:id="([^"]+)"/.exec(xml);
  if (!head) return undefined;
  const egids = [...new Set([...xml.matchAll(/name="EGID">\s*<gen:value>\s*(\d+)\s*</g)].map((m) => Number(m[1])))];
  const surfaces: Surface[] = [];
  for (const sm of xml.matchAll(/<bldg:(\w+Surface)\b[^>]*>([\s\S]*?)<\/bldg:\1>/g)) {
    const polygons = parsePolygons(sm[2]!);
    if (polygons.length) surfaces.push({ type: SURFACE_TYPES[sm[1]!] ?? 'other', polygons });
  }
  if (surfaces.length === 0) {
    // no thematic surfaces: take the solid's polygons; walls and roofs are told apart when meshing
    const polygons = parsePolygons(xml);
    if (polygons.length) surfaces.push({ type: 'other', polygons });
  }
  return { id: head[1]!, egids, surfaces };
}

/** Horizontal bounding rectangle of a building's geometry. */
export function buildingRect(b: CityBuilding): Rect {
  const r: Rect = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (const s of b.surfaces)
    for (const poly of s.polygons)
      for (const ring of poly)
        for (let i = 0; i < ring.length; i += 3) {
          r.minE = Math.min(r.minE, ring[i]!);
          r.maxE = Math.max(r.maxE, ring[i]!);
          r.minN = Math.min(r.minN, ring[i + 1]!);
          r.maxN = Math.max(r.maxN, ring[i + 1]!);
        }
  return r;
}

/** First coordinate pair in a member, for a cheap "is it anywhere near" test. */
const firstPoint = (xml: string): [number, number] | undefined => {
  const m = /<gml:posList[^>]*>\s*([\d.\-]+)\s+([\d.\-]+)/.exec(xml);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
};

/**
 * Streams the buildings of a CityGML file whose bounding-box centre lies in
 * `area` (half-open: west and south edges included).
 */
export async function* readBuildings(file: string, area: Rect, margin = 500): AsyncGenerator<CityBuilding> {
  let buf = '';
  const near = (p: [number, number] | undefined) =>
    !p || (p[0] >= area.minE - margin && p[0] <= area.maxE + margin && p[1] >= area.minN - margin && p[1] <= area.maxN + margin);
  for await (const chunk of gmlText(file)) {
    buf += chunk;
    const end = buf.lastIndexOf(MEMBER_END);
    if (end < 0) continue;
    const complete = buf.slice(0, end + MEMBER_END.length);
    buf = buf.slice(end + MEMBER_END.length);
    let from = 0;
    for (;;) {
      const start = complete.indexOf('<core:cityObjectMember', from);
      if (start < 0) break;
      const stop = complete.indexOf(MEMBER_END, start);
      const member = complete.slice(start, stop);
      from = stop + MEMBER_END.length;
      if (!near(firstPoint(member))) continue;
      const b = parseMember(member);
      if (!b || b.surfaces.length === 0) continue;
      const r = buildingRect(b);
      const ce = (r.minE + r.maxE) / 2;
      const cn = (r.minN + r.maxN) / 2;
      if (ce >= area.minE && ce < area.maxE && cn >= area.minN && cn < area.maxN) yield b;
    }
  }
}
