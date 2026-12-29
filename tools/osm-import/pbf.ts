/**
 * Reads the part of an OpenStreetMap extract (`.osm.pbf`, e.g. a country from
 * Geofabrik) around a bounding box: every way that touches it, whole, the
 * multipolygon relations those ways belong to, and the tagged nodes inside.
 * Also what has no node in the box: a way that crosses it, and an area that
 * holds all of it.
 *
 * The file is read block by block: first the nodes in the box, the ways that
 * use them and the relations that use those; then the relations' other ways;
 * then the nodes still missing. Only what is kept is held in memory, and of
 * the rest on which side of the box it lies.
 */
import { open, type FileHandle } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import type { BboxWgs84 } from '../lib/geometry.ts';

export type Tags = Record<string, string>;

export interface OsmWay {
  id: number;
  tags: Tags;
  /** Node ids. */
  refs: number[];
  /** When it was edited last (`dates`), s since 1970. */
  edited?: number;
}

export interface OsmRelation {
  id: number;
  tags: Tags;
  members: { type: 'node' | 'way' | 'relation'; ref: number; role: string }[];
}

export interface OsmNode {
  id: number;
  tags: Tags;
  lon: number;
  lat: number;
}

export interface OsmExtract {
  /** The extract's own date (ISO), when the file says. */
  date?: string;
  /** Positions of every node used, [lon, lat]. */
  positions: Map<number, [number, number]>;
  /** The tagged nodes in the box. */
  nodes: OsmNode[];
  ways: Map<number, OsmWay>;
  relations: OsmRelation[];
  /** When each node was edited last (`dates`), s since 1970. */
  editedNodes?: Map<number, number>;
}

/** A protobuf message reader over a byte range. */
export class Pbf {
  pos: number;
  readonly end: number;
  readonly buf: Uint8Array;

  constructor(buf: Uint8Array, pos = 0, end = buf.length) {
    this.buf = buf;
    this.pos = pos;
    this.end = end;
  }

  /** An unsigned varint (exact up to 2^53; OSM ids are far below). */
  varint(): number {
    let result = 0;
    let scale = 1;
    // ten bytes hold 64 bits; a number that runs on, or past its message, is a damaged file
    for (let i = 0; i < 10 && this.pos < this.end; i++) {
      const b = this.buf[this.pos++]!;
      result += (b & 0x7f) * scale;
      if (b < 0x80) return result;
      scale *= 128;
    }
    throw new Error('pbf: a number runs past its end (a damaged or cut download?)');
  }

  signed(): number {
    const v = this.varint();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }

  /** The next field's number and wire type, or undefined at the end. */
  field(): { no: number; wire: number } | undefined {
    if (this.pos >= this.end) return undefined;
    const key = this.varint();
    return { no: key >>> 3, wire: key & 7 };
  }

  message(): Pbf {
    const l = this.varint();
    if (l > this.end - this.pos) throw new Error('pbf: a message runs past its end (a damaged or cut download?)');
    const m = new Pbf(this.buf, this.pos, this.pos + l);
    this.pos += l;
    return m;
  }

  bytes(): Uint8Array {
    const m = this.message();
    return this.buf.subarray(m.pos, m.end);
  }

  string(): string {
    return Buffer.from(this.bytes()).toString('utf8');
  }

  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.pos = this.message().end;
    else if (wire === 5) this.pos += 4;
    else throw new Error(`pbf: unsupported wire type ${wire}`);
  }

  list(read: () => number): number[] {
    const m = this.message();
    const save = this.pos;
    this.pos = m.pos;
    const out: number[] = [];
    while (this.pos < m.end) out.push(read());
    this.pos = save;
    return out;
  }
}

interface BlobRef {
  type: string;
  offset: number;
  size: number;
}

async function listBlobs(fh: FileHandle): Promise<BlobRef[]> {
  const { size } = await fh.stat();
  const out: BlobRef[] = [];
  const head = Buffer.alloc(4);
  for (let at = 0; at < size; ) {
    const cut = (): Error => new Error('pbf: the file ends inside a block (a cut download?)');
    if ((await fh.read(head, 0, 4, at)).bytesRead < 4) throw cut();
    const headerSize = head.readUInt32BE(0);
    if (headerSize > 65536) throw new Error('not an OpenStreetMap .osm.pbf file');
    const header = Buffer.alloc(headerSize);
    if ((await fh.read(header, 0, headerSize, at + 4)).bytesRead < headerSize) throw cut();
    const p = new Pbf(header);
    let type = '';
    let dataSize = 0;
    for (let f = p.field(); f; f = p.field()) {
      if (f.no === 1) type = p.string();
      else if (f.no === 3) dataSize = p.varint();
      else p.skip(f.wire);
    }
    if (at + 4 + headerSize + dataSize > size) throw cut();
    out.push({ type, offset: at + 4 + headerSize, size: dataSize });
    at += 4 + headerSize + dataSize;
  }
  return out;
}

async function readBlob(fh: FileHandle, b: BlobRef): Promise<Uint8Array> {
  const raw = Buffer.alloc(b.size);
  await fh.read(raw, 0, b.size, b.offset);
  const p = new Pbf(raw);
  for (let f = p.field(); f; f = p.field()) {
    if (f.no === 1) return p.bytes();
    if (f.no === 3) return inflateSync(p.bytes());
    if (f.no >= 4 && f.no <= 7) throw new Error('pbf: unsupported blob compression (only zlib)');
    p.skip(f.wire);
  }
  throw new Error('pbf: empty blob');
}

interface BlockVisitor {
  node?: (id: number, lon: number, lat: number, tags: () => Tags | undefined, edited: number | undefined) => void;
  way?: (id: number, refs: () => number[], tags: () => Tags, edited: () => number | undefined) => void;
  relation?: (r: () => OsmRelation, id: number) => void;
}

/** The kinds of element in a block, as a bit set (1 nodes, 2 ways, 4 relations). */
function visitBlock(data: Uint8Array, v: BlockVisitor): number {
  const strings: Uint8Array[] = [];
  const groups: Pbf[] = [];
  let granularity = 100;
  let latOffset = 0;
  let lonOffset = 0;
  let dateGranularity = 1000;
  const p = new Pbf(data);
  for (let f = p.field(); f; f = p.field()) {
    if (f.no === 1) {
      const t = p.message();
      p.pos = t.end;
      for (let g = t.field(); g; g = t.field()) g.no === 1 ? strings.push(t.bytes()) : t.skip(g.wire);
    } else if (f.no === 2) {
      const g = p.message();
      p.pos = g.end;
      groups.push(g);
    } else if (f.no === 17) granularity = p.varint();
    else if (f.no === 18) dateGranularity = p.varint();
    else if (f.no === 19) latOffset = p.varint();
    else if (f.no === 20) lonOffset = p.varint();
    else p.skip(f.wire);
  }
  const text: string[] = [];
  const str = (i: number): string => (text[i] ??= Buffer.from(strings[i]!).toString('utf8'));
  const tagsOf = (keys: number[], vals: number[]): Tags => Object.fromEntries(keys.map((k, i) => [str(k), str(vals[i]!)]));
  const deg = (x: number, offset: number): number => (offset + granularity * x) * 1e-9;
  /** The time in the metadata of an element, s; an extract can come without it. */
  const editedAt = (info: Pbf | undefined): number | undefined => {
    for (let q = info?.field(); q; q = info!.field()) {
      if (q.no === 2) return Math.round((info!.varint() * dateGranularity) / 1000);
      info!.skip(q.wire);
    }
    return undefined;
  };
  let kinds = 0;
  for (const g of groups)
    for (let f = g.field(); f; f = g.field()) {
      if (f.no === 1 || f.no === 2) {
        kinds |= 1;
        if (!v.node) {
          g.skip(f.wire);
          continue;
        }
        const m = g.message();
        g.pos = m.end;
        if (f.no === 1) {
          let [id, lat, lon] = [0, 0, 0];
          let keys: number[] = [];
          let vals: number[] = [];
          let info: Pbf | undefined;
          for (let q = m.field(); q; q = m.field()) {
            if (q.no === 1) id = m.signed();
            else if (q.no === 2) keys = m.list(() => m.varint());
            else if (q.no === 3) vals = m.list(() => m.varint());
            else if (q.no === 4) m.pos = (info = m.message()).end;
            else if (q.no === 8) lat = m.signed();
            else if (q.no === 9) lon = m.signed();
            else m.skip(q.wire);
          }
          v.node(id, deg(lon, lonOffset), deg(lat, latOffset), () => (keys.length ? tagsOf(keys, vals) : undefined), editedAt(info));
          continue;
        }
        let [ids, lats, lons, kv, times]: number[][] = [[], [], [], [], []];
        for (let q = m.field(); q; q = m.field()) {
          if (q.no === 1) ids = m.list(() => m.signed());
          else if (q.no === 5) {
            const info = m.message();
            m.pos = info.end;
            for (let x = info.field(); x; x = info.field()) x.no === 2 ? (times = info.list(() => info.signed())) : info.skip(x.wire);
          }
          else if (q.no === 8) lats = m.list(() => m.signed());
          else if (q.no === 9) lons = m.list(() => m.signed());
          else if (q.no === 10) kv = m.list(() => m.varint());
          else m.skip(q.wire);
        }
        let [id, lat, lon, k, time] = [0, 0, 0, 0, 0];
        for (let i = 0; i < ids!.length; i++) {
          id += ids![i]!;
          lat += lats![i]!;
          lon += lons![i]!;
          time += times![i] ?? 0;
          const k0 = k;
          while (k < kv!.length && kv![k] !== 0) k += 2;
          const k1 = k++;
          v.node(id, deg(lon, lonOffset), deg(lat, latOffset), () => {
            if (k1 <= k0) return undefined;
            const t: Tags = {};
            for (let j = k0; j < k1; j += 2) t[str(kv![j]!)] = str(kv![j + 1]!);
            return t;
          }, times!.length ? Math.round((time * dateGranularity) / 1000) : undefined);
        }
      } else if (f.no === 3) {
        kinds |= 2;
        if (!v.way) {
          g.skip(f.wire);
          continue;
        }
        const m = g.message();
        g.pos = m.end;
        let id = 0;
        let keys: number[] = [];
        let vals: number[] = [];
        let deltas: number[] = [];
        let info: Pbf | undefined;
        for (let q = m.field(); q; q = m.field()) {
          if (q.no === 1) id = m.varint();
          else if (q.no === 2) keys = m.list(() => m.varint());
          else if (q.no === 3) vals = m.list(() => m.varint());
          else if (q.no === 4) m.pos = (info = m.message()).end;
          else if (q.no === 8) deltas = m.list(() => m.signed());
          else m.skip(q.wire);
        }
        v.way(id, () => {
          let at = 0;
          return deltas.map((d) => (at += d));
        }, () => tagsOf(keys, vals), () => editedAt(info));
      } else if (f.no === 4) {
        kinds |= 4;
        if (!v.relation) {
          g.skip(f.wire);
          continue;
        }
        const m = g.message();
        g.pos = m.end;
        let id = 0;
        let [keys, vals, roles, refs, types]: number[][] = [[], [], [], [], []];
        for (let q = m.field(); q; q = m.field()) {
          if (q.no === 1) id = m.varint();
          else if (q.no === 2) keys = m.list(() => m.varint());
          else if (q.no === 3) vals = m.list(() => m.varint());
          else if (q.no === 8) roles = m.list(() => m.varint());
          else if (q.no === 9) refs = m.list(() => m.signed());
          else if (q.no === 10) types = m.list(() => m.varint());
          else m.skip(q.wire);
        }
        v.relation(() => {
          let at = 0;
          return { id, tags: tagsOf(keys!, vals!), members: refs!.map((d, i) => ({ type: (['node', 'way', 'relation'] as const)[types![i]!]!, ref: (at += d), role: str(roles![i]!) })) };
        }, id);
      } else g.skip(f.wire);
    }
  return kinds;
}

/** Whether a relation is an area (its ways are completed). */
const isArea = (t: Tags): boolean => t.type === 'multipolygon' || t.type === 'boundary';

/** Whether an area that holds the whole box is read. Of the boundaries only a municipality: that of a country or a canton would bring its rivers and roads from far away, for nothing. A multipolygon of a kind that no tool uses (an island) is read too: which kinds count is decided where they are used, here and in `tools/osm-additions`. */
const isUsedWhole = (t: Tags): boolean => t.type === 'multipolygon' || (t.boundary === 'administrative' && t.admin_level === '8');

/** Whether a way is a road tunnel. One without a node near the box is not read: its height comes from the ground at its mouths, which the import does not have so far out. */
const isRoadTunnel = (t: Tags): boolean => !!t.highway && !!t.tunnel && t.tunnel !== 'no';

/** The ids of a relation's ways. */
const wayRefs = (r: OsmRelation): number[] => r.members.flatMap((m) => (m.type === 'way' ? [m.ref] : []));

/** The date (ISO) in an extract's header block, when it has one. */
function headerDate(block: Uint8Array): string | undefined {
  const p = new Pbf(block);
  let date: string | undefined;
  for (let f = p.field(); f; f = p.field()) f.no === 32 ? (date = new Date(p.varint() * 1000).toISOString()) : p.skip(f.wire);
  return date;
}

/** The extract's own date (ISO), when the file says. */
export async function extractDate(file: string): Promise<string | undefined> {
  const fh = await open(file, 'r');
  try {
    const header = (await listBlobs(fh)).find((b) => b.type === 'OSMHeader');
    return header && headerDate(await readBlob(fh, header));
  } finally {
    await fh.close();
  }
}

/**
 * Extracts of neighbouring areas as one, ordered by id. What several of them
 * hold is kept once, from the newest extract, whatever their order. The date
 * is the oldest.
 */
export function mergeExtracts(parts: readonly OsmExtract[]): OsmExtract {
  if (parts.length === 1) return parts[0]!;
  const out: OsmExtract = { positions: new Map(), nodes: [], ways: new Map(), relations: [] };
  const nodes = new Map<number, OsmNode>();
  const relations = new Map<number, OsmRelation>();
  const byAge = [...parts].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  const oldest = byAge.find((x) => x.date)?.date;
  if (oldest) out.date = oldest;
  for (const x of byAge) {
    for (const [id, p] of x.positions) out.positions.set(id, p);
    for (const [id, w] of x.ways) out.ways.set(id, w);
    for (const n of x.nodes) nodes.set(n.id, n);
    for (const r of x.relations) relations.set(r.id, r);
  }
  out.ways = new Map([...out.ways].sort((a, b) => a[0] - b[0]));
  out.nodes = [...nodes.values()].sort((a, b) => a.id - b.id);
  out.relations = [...relations.values()].sort((a, b) => a.id - b.id);
  return out;
}

type LonLat = readonly [number, number];

/** The sides of the box that a place lies beyond, as a bit set (1 west, 2 east, 4 south, 8 north); 0 in the box. */
const sidesOf = (lon: number, lat: number, box: BboxWgs84): number => (lon < box[0] ? 1 : lon > box[2] ? 2 : 0) | (lat < box[1] ? 4 : lat > box[3] ? 8 : 0);
const ALL_SIDES = 15;

/**
 * The sides of every element of an extract, by id. An extract is ordered by
 * id, and elements with near ids mostly lie near each other: only the ids
 * where the sides change are kept. An id that was not added gets the sides of
 * the one before it.
 */
class SidesById {
  private readonly from: number[] = [];
  private readonly sides: number[] = [];
  private last = 0;

  add(id: number, sides: number): void {
    if (this.sides[this.sides.length - 1] === sides) return;
    this.from.push(id);
    this.sides.push(sides);
  }

  get(id: number): number {
    const { from } = this;
    // mostly the same stretch as the one asked for before
    if (!(from[this.last]! <= id && !(from[this.last + 1]! <= id))) {
      let [low, high] = [0, from.length];
      while (high - low > 1) {
        const mid = (low + high) >> 1;
        if (from[mid]! <= id) low = mid;
        else high = mid;
      }
      this.last = low;
    }
    return this.sides[this.last] ?? 0;
  }
}

/** Whether lines without a node in the box cross it or, as the outline of an area, hold all of it. */
function reaches(lines: readonly (readonly (LonLat | undefined)[])[], box: BboxWgs84, area: boolean): boolean {
  const [w, s, e, n] = box;
  let holds = false;
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      if (!a || !b) continue;
      /** On which side of the line through a and b a place lies. */
      const side = (x: number, y: number): number => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (!(sidesOf(...a, box) & sidesOf(...b, box))) {
        const corners = [side(w, s), side(e, s), side(e, n), side(w, n)];
        if (Math.min(...corners) <= 0 && Math.max(...corners) >= 0) return true;
      }
      // even-odd, by a ray from the south-west corner to the east: without a crossing the whole box is on one side
      if (a[1] > s !== b[1] > s && w < ((b[0] - a[0]) * (s - a[1])) / (b[1] - a[1]) + a[0]) holds = !holds;
    }
  return area && holds;
}

/** Whether ways join into closed outlines: every end meets another. An extract cut at a border lacks some ways of the areas on it. */
function isClosed(ways: readonly OsmWay[]): boolean {
  const loose = new Set<number>();
  for (const { refs } of ways) for (const end of [refs[0]!, refs.at(-1)!]) if (!loose.delete(end)) loose.add(end);
  return !loose.size;
}

/** The part of an extract around a box. `dates`: also when its ways and nodes were edited last. */
export async function readExtract(file: string, bbox: BboxWgs84, log: (line: string) => void = () => {}, { dates = false }: { dates?: boolean } = {}): Promise<OsmExtract> {
  const fh = await open(file, 'r');
  try {
    const blobs = await listBlobs(fh);
    const out: OsmExtract = { positions: new Map(), nodes: [], ways: new Map(), relations: [], ...(dates ? { editedNodes: new Map() } : {}) };
    const at = (id: number, lon: number, lat: number, edited: number | undefined): void => {
      out.positions.set(id, [lon, lat]);
      if (dates && edited) out.editedNodes!.set(id, edited);
    };
    const wayOf = (id: number, refs: number[], tags: Tags, edited: () => number | undefined): OsmWay => {
      const time = dates ? edited() : undefined;
      return { id, refs, tags, ...(time ? { edited: time } : {}) };
    };
    // what has no node in the box but lies on several sides of it: whether it reaches the box shows when its nodes are read
    const [nodeSides, waySides] = [new SidesById(), new SidesById()];
    const maybeWays = new Map<number, OsmWay>();
    const maybeAreas: OsmRelation[] = [];
    const last = { node: -Infinity, way: -Infinity };
    let ordered = true;
    const checkOrder = (kind: 'node' | 'way', id: number): void => {
      if (ordered && id < last[kind]) {
        ordered = false;
        log(`warning: the extract is not ordered by id (${kind} ${id} comes after ${last[kind]}): ways and areas that cross or hold the box without a node in it can be missing; order it with osmium sort`);
      }
      last[kind] = id;
    };
    const kinds: number[] = [];
    for (const b of blobs) {
      if (b.type === 'OSMHeader') {
        const date = headerDate(await readBlob(fh, b));
        if (date) out.date = date;
        kinds.push(0);
        continue;
      }
      if (b.type !== 'OSMData') {
        kinds.push(0);
        continue;
      }
      kinds.push(
        visitBlock(await readBlob(fh, b), {
          node: (id, lon, lat, tags, edited) => {
            checkOrder('node', id);
            const sides = sidesOf(lon, lat, bbox);
            nodeSides.add(id, sides);
            if (sides) return;
            at(id, lon, lat, edited);
            const t = tags();
            if (t) out.nodes.push({ id, tags: t, lon, lat });
          },
          way: (id, refs, tags, edited) => {
            checkOrder('way', id);
            const r = refs();
            if (r.some((x) => out.positions.has(x))) {
              out.ways.set(id, wayOf(id, r, tags(), edited));
              return;
            }
            let [all, before, across] = [0, ALL_SIDES, false];
            for (const x of r) {
              const sides = nodeSides.get(x);
              all |= sides;
              across ||= !(before & sides);
              before = sides;
            }
            waySides.add(id, all);
            if (!across && !(all === ALL_SIDES && r[0] === r.at(-1))) return;
            const t = tags();
            if (!isRoadTunnel(t)) maybeWays.set(id, wayOf(id, r, t, edited));
          },
          relation: (read) => {
            const r = read();
            if (!isArea(r.tags)) return;
            const ways = wayRefs(r);
            if (ways.some((x) => out.ways.has(x))) out.relations.push(r);
            else if (isUsedWhole(r.tags) && (ways.some((x) => maybeWays.has(x)) || ways.reduce((all, x) => all | waySides.get(x), 0) === ALL_SIDES)) maybeAreas.push(r);
          },
        }),
      );
    }
    log(`osm: ${out.positions.size} nodes, ${out.ways.size} ways, ${out.relations.length} area relations around the box`);
    const missingWays = new Set(out.relations.flatMap(wayRefs).filter((x) => !out.ways.has(x)));
    const maybeMissing = new Set(maybeAreas.flatMap(wayRefs).filter((x) => !maybeWays.has(x)));
    if (missingWays.size || maybeMissing.size)
      for (const [i, b] of blobs.entries())
        if (kinds[i]! & 2)
          visitBlock(await readBlob(fh, b), {
            way: (id, refs, tags, edited) => {
              if (missingWays.has(id)) out.ways.set(id, wayOf(id, refs(), tags(), edited));
              if (maybeMissing.has(id)) maybeWays.set(id, wayOf(id, refs(), tags(), edited));
            },
          });
    const missing = new Set<number>();
    for (const x of out.ways.values()) for (const r of x.refs) if (!out.positions.has(r)) missing.add(r);
    const outside = missing.size;
    /** The nodes that only those ways use that may not reach the box. */
    const maybeNodes = new Set<number>();
    for (const x of maybeWays.values()) for (const r of x.refs) if (!out.positions.has(r) && !missing.has(r)) maybeNodes.add(r);
    for (const r of maybeNodes) missing.add(r);
    if (missing.size)
      for (const [i, b] of blobs.entries())
        if (kinds[i]! & 1)
          visitBlock(await readBlob(fh, b), {
            node: (id, lon, lat, _tags, edited) => {
              if (missing.has(id)) at(id, lon, lat, edited);
            },
          });
    /** Whether ways reach the box: a node that the extract lacks leaves a gap, and an outline with a gap holds nothing. */
    const reach = (ways: readonly OsmWay[]): boolean => {
      const lines = ways.map((x) => x.refs.map((r) => out.positions.get(r)));
      return reaches(lines, bbox, isClosed(ways) && lines.every((l) => l.every(Boolean)));
    };
    const keep = (x: OsmWay): void => {
      if (!out.ways.has(x.id)) out.ways.set(x.id, x);
      for (const r of x.refs) maybeNodes.delete(r);
    };
    const before = [out.ways.size, out.relations.length] as const;
    for (const x of maybeWays.values()) if (reach([x])) keep(x);
    for (const r of maybeAreas) {
      const ways = wayRefs(r).flatMap((x) => maybeWays.get(x) ?? []);
      if (!reach(ways)) continue;
      out.relations.push(r);
      ways.forEach(keep);
    }
    for (const r of maybeNodes) {
      out.positions.delete(r);
      out.editedNodes?.delete(r);
    }
    log(`osm: completed with ${missingWays.size} ways and ${outside} nodes from outside the box; ${out.ways.size - before[0]} ways and ${out.relations.length - before[1]} areas cross or hold it without a node inside`);
    return out;
  } finally {
    await fh.close();
  }
}
