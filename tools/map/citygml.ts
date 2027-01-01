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
import { FACADE_MATERIALS, type FacadeMaterial } from './facade-style.ts';
import type { Readable } from 'node:stream';
import type { Rect } from '../lib/geometry.ts';
import { firstZipEntryStream } from './zip.ts';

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
  /** The roof and wall colours (`#rrggbb`) and the wall material, where the source says them (generic attributes `ROOF_COLOUR`, `WALL_COLOUR`, `FACADE`). */
  roofColour?: string;
  wallColour?: string;
  facade?: FacadeMaterial;
  /** The storeys of a representative building, where the source names it as one (generic attribute `GRAND`). */
  grand?: number;
  /** Height of the ground floor above the sea, m, where the source says it (generic attribute `FLOOR`). */
  floor?: number;
}

const SURFACE_TYPES: Record<string, SurfaceType> = {
  WallSurface: 'wall',
  RoofSurface: 'roof',
  GroundSurface: 'ground',
};

const MEMBER_END = '</core:cityObjectMember>';

/** Text of the first file in a zip archive (or of a plain `.gml` file), chunk by chunk. */
export async function* gmlText(file: string): AsyncGenerator<string> {
  let stream: Readable;
  if (file.endsWith('.zip')) {
    stream = await firstZipEntryStream(file);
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
    // only the document's own envelope, before the first member: a member's envelope is one building's
    const member = text.indexOf('<core:cityObjectMember');
    const head = member < 0 ? text : text.slice(0, member);
    const m = /<gml:lowerCorner>\s*([\d.\-]+)\s+([\d.\-]+)[^<]*<\/gml:lowerCorner>\s*<gml:upperCorner>\s*([\d.\-]+)\s+([\d.\-]+)/.exec(head);
    if (m) return { minE: Number(m[1]), minN: Number(m[2]), maxE: Number(m[3]), maxN: Number(m[4]) };
    if (text.length > 200_000 || member >= 0) return undefined;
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
  const text = (name: string): string | undefined => new RegExp(`name="${name}">\\s*<gen:value>\\s*([^<]*?)\\s*<`).exec(xml)?.[1];
  const hex = (name: string): string | undefined => /^#[\da-f]{6}$/i.exec(text(name) ?? '')?.[0];
  const roofColour = hex('ROOF_COLOUR');
  const wallColour = hex('WALL_COLOUR');
  const facade = FACADE_MATERIALS.find((m) => m === text('FACADE'));
  const grand = Number(text('GRAND'));
  const level = text('FLOOR');
  const floor = level && Number.isFinite(Number(level)) ? Number(level) : undefined;
  return { id: head[1]!, egids, surfaces, ...(floor !== undefined ? { floor } : {}), ...(roofColour ? { roofColour } : {}), ...(wallColour ? { wallColour } : {}), ...(facade ? { facade } : {}), ...(grand >= 1 ? { grand } : {}) };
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
 * `area` (half-open: west and south edges included). With `wanted`, a building
 * whose first point does not pass is skipped before it is parsed.
 */
export async function* readBuildings(file: string, area: Rect, margin = 500, wanted: (p: [number, number]) => boolean = () => true): AsyncGenerator<CityBuilding> {
  // the text since the last whole member, in pieces: joined only when a member ends in it, as a member can span hundreds of pieces
  let pieces: string[] = [];
  let tail = '';
  const near = (p: [number, number] | undefined) =>
    !p || (wanted(p) && p[0] >= area.minE - margin && p[0] <= area.maxE + margin && p[1] >= area.minN - margin && p[1] <= area.maxN + margin);
  for await (const chunk of gmlText(file)) {
    pieces.push(chunk);
    // the end tag may be split between two pieces
    const recent = tail + chunk;
    tail = recent.slice(1 - MEMBER_END.length);
    if (!recent.includes(MEMBER_END)) continue;
    const buf = pieces.join('');
    const end = buf.lastIndexOf(MEMBER_END) + MEMBER_END.length;
    const complete = buf.slice(0, end);
    const rest = buf.slice(end);
    pieces = [rest];
    tail = rest.slice(1 - MEMBER_END.length);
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
