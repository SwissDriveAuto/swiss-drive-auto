/**
 * Roads and paths of swissTLM3D (`tlm_strassen_strasse`): reading the lines
 * that meet the square and classifying them: drawn width from the road class
 * (`objektart`), surface from `belagsart`, the painted markings from the
 * class, `richtungsgetrennt` (one carriageway per line), `kreisel`
 * (roundabout) and `verkehrsbedeutung`, the line's own heights on bridges;
 * tunnels left out, or (world packages, `tunnels: true`) kept as tunnel lines
 * at their own heights with their name. The network, the driving profile and
 * the meshes are built from these lines in road-network.ts and road-mesh.ts.
 */
import type { LaneRuns, RoadAttributes as OsmAttributes } from '../osm-additions/format.ts';
import type { PavedReach, RoadWidth, WidthSource } from '../survey/format.ts';
import { DatabaseSync } from 'node:sqlite';
import type { Rect } from '../lib/geometry.ts';
import { featuresInRect, parseGpkgLines, type Polyline3 } from './geopackage.ts';
import { isNewRoad } from './newer-roads.ts';
import { laneMarkings, lanesThatFit, laneWidth, type Lanes, type LaneWidthSource } from './road-lanes.ts';
import type { Gore, Slip } from './slip-lanes.ts';
import type { RoadSurface } from './types.ts';

export const ROADS_TABLE = 'tlm_strassen_strasse';

export type { RoadSurface };

/**
 * Drawn width per road class, m. swissTLM3D classes are width ranges
 * (e.g. "4m Strasse" is 4–6 m, "2m Weg" 1.8–2.8 m); this is a typical width
 * inside each range. Motorways are one line per carriageway.
 */
export const ROAD_WIDTHS: Readonly<Record<string, number>> = {
  Autobahn: 11,
  Autostrasse: 9,
  '10m Strasse': 11,
  '8m Strasse': 9,
  '6m Strasse': 7,
  '4m Strasse': 5,
  '3m Strasse': 3.4,
  '2m Weg': 2.2,
  '2m Wegfragment': 2.2,
  '1m Weg': 1.2,
  '1m Wegfragment': 1.2,
  'Markierte Spur': 0.8,
  Ausfahrt: 6,
  Einfahrt: 6,
  Verbindung: 5,
  Zufahrt: 4,
  Dienstzufahrt: 4,
  Platz: 6,
  Raststaette: 6,
};

/** Drawn width of a motorway access road (`isMotorwayAccess`), m: one carriageway, or both directions on one. */
export const ACCESS_ROAD_WIDTHS = { oneWay: 7, twoWay: 9 } as const;

/**
 * Whether a line is a motorway access road: between the ramps of a junction
 * and the normal network. swissTLM3D has the class `Zufahrt` only for those,
 * but the service roads of an OpenStreetMap import have it too, without the
 * importance (tools/osm-import/roads.ts).
 */
export const isMotorwayAccess = (a: Pick<RoadAttributes, 'objektart' | 'verkehrsbedeutung'>): boolean => a.objektart === 'Zufahrt' && a.verkehrsbedeutung === 'Hochleistungsstrasse';

/** The drawn width of a road, m, or undefined for what is not drawn as one (ferries, car trains, via ferratas). */
export function roadWidth(a: Pick<RoadAttributes, 'objektart' | 'verkehrsbedeutung' | 'richtungsgetrennt'>): number | undefined {
  if (isMotorwayAccess(a)) return a.richtungsgetrennt === 'Wahr' ? ACCESS_ROAD_WIDTHS.oneWay : ACCESS_ROAD_WIDTHS.twoWay;
  return ROAD_WIDTHS[a.objektart];
}

/** Classes of motorways, expressways and their ramps. */
const MOTORWAY = new Set(['Autobahn', 'Autostrasse', 'Einfahrt', 'Ausfahrt', 'Zufahrt']);

/**
 * Whether a line belongs to a motorway or an expressway and has surveyed
 * heights, which are trusted where they leave the terrain (road-off-terrain.ts).
 * An OpenStreetMap import has the same classes, but estimates its heights and
 * never gives this importance (tools/osm-import/roads.ts); swissTLM3D gives it
 * to all of them but the service areas, a class that the import does not have.
 */
const isSurveyedMotorway = (a: Pick<RoadAttributes, 'objektart' | 'verkehrsbedeutung'>): boolean => a.objektart === 'Raststaette' || (MOTORWAY.has(a.objektart) && a.verkehrsbedeutung === 'Hochleistungsstrasse');

/** Plain colours (sRGB) per surface, close to the tones of the aerial imagery. */
export const SURFACE_COLOURS: Readonly<Record<RoadSurface, string>> = {
  paved: '#77777a',
  track: '#b4a68a',
  path: '#9c8a6c',
};

/** `kunstbaute` values on which the road is carried by a structure: the line's own heights are used. */
const CARRIED = new Set(['Bruecke', 'Bruecke mit Galerie', 'Bruecke mit Treppe', 'Gedeckte Bruecke', 'Steg', 'Staudamm', 'Staumauer, Wehr']);
/** `kunstbaute` value of a road under ground: left out, or a tunnel line where tunnels are built. */
const TUNNEL = 'Tunnel';
/** `kunstbaute` values of a road under a structure or in a roofed one: open roads, or tunnel lines where the ground lies over them (`coverBuried`). */
const COVERED: Readonly<Record<string, 'gallery' | 'underpass'>> = { Galerie: 'gallery', Unterfuehrung: 'underpass' };
/** Ground above a gallery's or underpass's own heights that makes it a tunnel line, m (less is a bridge or a light roof the terrain model does not hold). */
export const BURIED_COVER = 3;
/** `kunstbaute` values inside a building: not drawn. */
const HIDDEN = new Set(['in/auf Gebaeude']);

/**
 * Painted markings of a paved road (none on tracks and paths): a centre line
 * dashed or solid, with or without edge lines; the lane line of a one-way
 * carriageway; a motorway carriageway (edge line, lane line, hard-shoulder
 * line); edge lines only.
 */
export type MarkingStyle = 'none' | 'centre-dashed' | 'centre-dashed-edges' | 'centre-solid-edges' | 'lanes-edges' | 'motorway' | 'edges';

/** Classes whose separated carriageways have their line on the inner edge (`RoadLine.axisOffset`): the two lines lie 1 to 5 m apart. */
const INNER_EDGE = new Set(['Autobahn', 'Autostrasse']);
/** Classes of streets and ramps whose separated carriageways have theirs there too (`RoadLine.leftEdge`). */
const DIVIDED_STREETS = new Set(['3m Strasse', '4m Strasse', '6m Strasse', '8m Strasse', '10m Strasse', 'Ausfahrt', 'Einfahrt', 'Zufahrt', 'Raststaette']);

export interface RoadLine {
  /** The swissTLM3D class (`objektart`). */
  kind: string;
  surface: RoadSurface;
  width: number;
  /** The width of its class, where `width` was measured in the cadastral survey, comes from OpenStreetMap or is that of a tunnel with two lanes (tunnel-lanes.ts); it still says the road's markings, surface and rank. */
  classWidth?: number;
  /** How `width` was found, where it was measured or comes from OpenStreetMap. */
  widthSource?: WidthSource | LaneWidthSource;
  /** Share of the line where the survey is at most 0.5 m wider or narrower than `width`, where it was measured. */
  widthClose?: number;
  /** The lanes that are painted, where OpenStreetMap counts them (road-lanes.ts). */
  lanes?: Lanes;
  /** On a bridge, dam or footbridge: drawn at the line's own heights. */
  carried: boolean;
  /** In a tunnel (only where tunnels are built, `tunnels: true`): drawn at the line's own heights, under the terrain. */
  tunnel?: boolean;
  /** The tunnel's name (`name`), where the data has one. */
  name?: string;
  /** A gallery or an underpass (swissTLM3D `kunstbaute`): a tunnel line where the ground lies over it (`coverBuried`). */
  covered?: 'gallery' | 'underpass';
  markings: MarkingStyle;
  /** One carriageway of a road with separated carriageways, or a one-way road. */
  oneWay?: boolean;
  /** In a tunnel: the room between the verge and the wall, m, where it is not TUBE_WALKWAY (tunnel-lanes.ts). */
  walkway?: number;
  /** Part of a motorway or an expressway with surveyed heights: a carriageway, a ramp, an access road, a service area. */
  motorway?: boolean;
  /** A swissTLM3D connector: no road, only ties the lines at its ends together (road-connectors.ts merges it into them). */
  connector?: boolean;
  /** A road of the OpenStreetMap import, which gives the roads near a bridge a grade of their own (road-heights.ts). */
  open?: boolean;
  /** A road that comes from OpenStreetMap: of the import, or a newer one than the road of swissTLM3D. */
  osm?: boolean;
  /**
   * How far the drawn road's centre lies to the right of the line, m. The
   * swissTLM3D line of a motorway's or an expressway's carriageway runs along
   * its inner (left) edge (checked against the imagery), so the carriageway is
   * drawn to its right (road-shift.ts).
   */
  axisOffset: number;
  /**
   * One carriageway of a divided street: its line runs along its inner (left)
   * edge too (measured in the cadastral survey of three cantons), and
   * street-shift.ts puts it in the middle.
   */
  leftEdge?: boolean;
  /** A piece of a roundabout. */
  ring?: boolean;
  /** One carriageway of a motorway: its lanes where they change along the line, as OpenStreetMap has them. */
  laneRuns?: LaneRuns;
  /** And how far the survey has paved ground beside its line (hard-shoulders.ts). */
  paved?: PavedReach;
  /** Its last lanes are slip lanes (slip-lanes.ts). */
  slip?: Slip;
  /** Where the width changes at its start, for a slip lane: past the node or before it. */
  change?: 1 | -1;
  /** A ramp: the gores at its start and its end (slip-lanes.ts). */
  gore?: readonly [Gore | undefined, Gore | undefined];
  points: Polyline3;
}

/** The width of a road's class: what it ranks by. */
export const classWidthOf = (l: { width: number; classWidth?: number }): number => l.classWidth ?? l.width;

/** Whether its width was measured in the cadastral survey. */
export const isSurveyed = (l: { widthSource?: WidthSource | LaneWidthSource }): boolean => !!l.widthSource && l.widthSource !== 'tagged' && l.widthSource !== 'lanes';

export interface RoadAttributes {
  /** The line's id; read only with measured widths or with lanes. */
  uuid?: string | null;
  objektart: string;
  belagsart: string | null;
  kunstbaute: string | null;
  /** `Wahr` when the line is one carriageway of a road with separated carriageways (one-way, in the line's direction). */
  richtungsgetrennt?: string | null;
  /** `Wahr` on a roundabout. */
  kreisel?: string | null;
  /** Durchgangsstrasse, Verbindungsstrasse, Hochleistungsstrasse, or unknown. */
  verkehrsbedeutung?: string | null;
  /** The one width of the roundabout that the line is a piece of, where that is not the piece's own (road-rows.ts). */
  ring_width?: number;
  /** The object's name (a tunnel's, e.g.); read only where tunnels are built. */
  name?: string | null;
}

export interface ClassifyOptions {
  /** Keep tunnel lines (as `tunnel: true`) instead of leaving them out (world packages). */
  tunnels?: boolean;
  /** The widths measured in the cadastral survey, by `uuid` (tools/survey): used instead of those of the classes. */
  widths?: ReadonlyMap<string, RoadWidth>;
  /** What OpenStreetMap says about the lines, by `uuid` (tools/osm-additions): widths where the survey has none, and lanes. */
  lanes?: ReadonlyMap<string, OsmAttributes>;
}

/** Roads of through or connecting traffic: a 4–6 m road of this kind gets a dashed centre line. */
const MAIN_ROADS = new Set(['Durchgangsstrasse', 'Verbindungsstrasse', 'Hochleistungsstrasse']);

/**
 * The markings of a road: none on tracks, paths, roundabouts and roads under
 * 5 m; motorway carriageways get the motorway lines; separated carriageways
 * of 7 m and more a lane line and edge lines; two-way roads of 7 m and more
 * a dashed centre line and edge lines (solid on an Autostrasse); 5–7 m roads
 * of through or connecting traffic a dashed centre line; slip roads and
 * one-way motorway access roads (whose lanes the data does not count) edge lines.
 */
export function markingStyle(a: RoadAttributes, surface: RoadSurface, width: number): MarkingStyle {
  if (surface !== 'paved' || a.kreisel === 'Wahr') return 'none';
  const oneWay = a.richtungsgetrennt === 'Wahr';
  if (a.objektart === 'Autobahn') return oneWay ? 'motorway' : 'centre-solid-edges';
  if (a.objektart === 'Autostrasse') return oneWay ? 'lanes-edges' : 'centre-solid-edges';
  if (a.objektart === 'Einfahrt' || a.objektart === 'Ausfahrt' || (oneWay && isMotorwayAccess(a))) return 'edges';
  if (width >= 7) return oneWay ? 'lanes-edges' : 'centre-dashed-edges';
  if (width >= 5 && !oneWay && a.verkehrsbedeutung && MAIN_ROADS.has(a.verkehrsbedeutung)) return 'centre-dashed';
  return 'none';
}

/** The surface a road is drawn with: hard surfaces are paved; natural ones are tracks, or paths when narrow. */
export function roadSurface(belagsart: string | null, width: number): RoadSurface {
  if (belagsart === 'Hart') return 'paved';
  if (belagsart === 'Natur') return width >= 2 ? 'track' : 'path';
  return width >= 3 ? 'paved' : 'path';
}

/**
 * Whether a line is a swissTLM3D connector. Those have no value (`k_W`) for
 * their surface; the link roads of an OpenStreetMap import have the same
 * class but are real roads, with a surface.
 */
export const isConnector = (a: { objektart: string; belagsart?: string | null }): boolean => a.objektart === 'Verbindung' && a.belagsart === 'k_W';

export type RoadSkip = 'tunnel' | 'other';

/** How a road is drawn, or why it is not (tunnels unless kept; lines in buildings; ferries, car trains and via ferratas, which have no road class width). */
export function classifyRoad(a: RoadAttributes, opts: ClassifyOptions = {}): Omit<RoadLine, 'points'> | RoadSkip {
  const tunnel = a.kunstbaute === TUNNEL;
  if ((tunnel && !opts.tunnels) || (a.kunstbaute && HIDDEN.has(a.kunstbaute))) return 'tunnel';
  const width = roadWidth(a);
  if (width === undefined) return 'other';
  const surface = roadSurface(a.belagsart, width);
  // (the ring of a roundabout is in the middle of its road when it gets here: road-rows.ts)
  const carriageway = INNER_EDGE.has(a.objektart) && a.richtungsgetrennt === 'Wahr' && a.kreisel !== 'Wahr';
  const axisOffset = carriageway ? width / 2 - 0.5 : 0;
  const line: Omit<RoadLine, 'points'> = { kind: a.objektart, surface, width, carried: !!a.kunstbaute && CARRIED.has(a.kunstbaute), markings: markingStyle(a, surface, width), axisOffset };
  const measured = a.uuid ? opts.widths?.get(a.uuid) : undefined;
  if (measured) Object.assign(line, { width: measured.width, classWidth: width, widthSource: measured.source, ...(measured.close === undefined ? {} : { widthClose: measured.close }) });
  // (a ring is one road with one width, and its line was moved by half of it)
  if (a.ring_width && a.ring_width !== line.width) Object.assign(line, { width: a.ring_width, classWidth: width });
  const mapped = a.uuid && surface === 'paved' && a.kreisel !== 'Wahr' ? opts.lanes?.get(a.uuid) : undefined;
  if (mapped) {
    const wide = measured ? undefined : laneWidth(a.objektart, width, mapped, carriageway);
    if (wide) Object.assign(line, { width: wide.width, classWidth: width, widthSource: wide.source });
    // the inner edge stays where it is
    if (carriageway) line.axisOffset = line.width / 2 - 0.5;
    const lanes = lanesThatFit(mapped, line.width, line.markings);
    if (lanes) line.lanes = lanes;
    if (mapped.runs && line.markings === 'motorway') line.laneRuns = mapped.runs;
    if (mapped.paved && line.markings === 'motorway') line.paved = mapped.paved;
    line.markings = laneMarkings(line.markings, mapped, lanes, line.width);
  }
  if (a.kreisel === 'Wahr') line.ring = true;
  else if (surface === 'paved' && a.richtungsgetrennt === 'Wahr' && DIVIDED_STREETS.has(a.objektart)) line.leftEdge = true;
  if (tunnel) line.tunnel = true;
  if ((tunnel || (a.kunstbaute && COVERED[a.kunstbaute])) && a.richtungsgetrennt === 'Wahr') line.oneWay = true;
  if (isSurveyedMotorway(a)) line.motorway = true;
  if (isConnector(a)) line.connector = true;
  const covered = a.kunstbaute ? COVERED[a.kunstbaute] : undefined;
  if (covered && opts.tunnels) line.covered = covered;
  if ((tunnel || line.covered) && typeof a.name === 'string' && a.name.trim()) line.name = a.name.trim();
  return line;
}

/**
 * Makes tunnel lines of the galleries and underpasses that the terrain model
 * covers: where the ground lies more than `minCover` m above
 * the line's own heights anywhere along it (sampled every 5 m), the line is
 * built as a tunnel at its own heights, with portals and the terrain opened
 * at its ends, instead of draped over the embankment or the slope above it.
 * Returns how many lines it changed. Lines without terrain heights stay.
 */
export function coverBuried(lines: RoadLine[], heightAt: (e: number, n: number) => number, minCover = BURIED_COVER): { galleries: number; underpasses: number } {
  const out = { galleries: 0, underpasses: 0 };
  for (const l of lines) {
    if (!l.covered || l.tunnel) continue;
    const p = l.points;
    let cover = -Infinity;
    for (let i = 3; i < p.length && cover <= minCover; i += 3) {
      const len = Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
      const steps = Math.max(1, Math.ceil(len / 5));
      for (let k = i === 3 ? 0 : 1; k <= steps; k++) {
        const f = k / steps;
        const e = p[i - 3]! + f * (p[i]! - p[i - 3]!);
        const n = p[i - 2]! + f * (p[i + 1]! - p[i - 2]!);
        const h = heightAt(e, n);
        if (Number.isFinite(h)) cover = Math.max(cover, h - (p[i - 1]! + f * (p[i + 2]! - p[i - 1]!)));
      }
    }
    if (cover <= minCover) continue;
    l.tunnel = true;
    if (l.covered === 'gallery') out.galleries++;
    else out.underpasses++;
  }
  return out;
}

export interface RoadsRead {
  lines: RoadLine[];
  /** End points (E, N) of the tunnels left out: a road ending at one ends square, not round. */
  portals: [number, number][];
  /** Line features met by the rectangle (all of them, drawn or not). */
  features: number;
  skipped: Record<RoadSkip, number>;
  /** Tunnel line features kept (`tunnels: true`). */
  tunnels: number;
}

/** The columns `roadsOf` reads. */
export const ROAD_COLUMNS = ['objektart', 'belagsart', 'kunstbaute', 'richtungsgetrennt', 'kreisel', 'verkehrsbedeutung'] as const;
/** The columns `roadsOf` reads where tunnels are kept: also the name (of the tunnel), and the id, which tells an imported road. */
export const TUNNEL_COLUMNS = [...ROAD_COLUMNS, 'name', 'uuid'] as const;

/**
 * How the OpenStreetMap import places its motorway lines, as the GeoPackage's
 * `user_version`: 1 = beside the carriageway by what the build moves it back
 * (road-shift.ts), 0 (never written) = 5 m beside it everywhere.
 */
export const IMPORT_LINES_VERSION = 1;

/** Whether an imported GeoPackage has motorways placed for an earlier build, which this one would draw up to 5 m beside their place. */
export function hasOldImportLines(gpkg: string): boolean {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version >= IMPORT_LINES_VERSION || !db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(ROADS_TABLE)) return false;
    return !!db.prepare(`SELECT 1 FROM ${ROADS_TABLE} WHERE objektart = 'Autobahn' AND richtungsgetrennt = 'Wahr' LIMIT 1`).get();
  } finally {
    db.close();
  }
}

/** Whether a road is one of the OpenStreetMap import, which names its roads by their way. */
export const isImported = (uuid: unknown): boolean => typeof uuid === 'string' && /^w\d/.test(uuid);

/** What a road's id says about where it comes from: `osm<way>` is one that a build with additions takes from OpenStreetMap instead of swissTLM3D (newer-roads.ts). */
export function sourceOf(uuid: unknown): Pick<RoadLine, 'open' | 'osm'> {
  if (isImported(uuid)) return { open: true, osm: true };
  return typeof uuid === 'string' && isNewRoad(uuid) ? { osm: true } : {};
}

/** The drawn lines of road rows (with at least `ROAD_COLUMNS` and `geom`), the tunnel mouths and what was left out. */
export function roadsOf(rows: readonly Record<string, unknown>[], opts: ClassifyOptions = {}): RoadsRead {
  const out: RoadsRead = { lines: [], portals: [], features: rows.length, skipped: { tunnel: 0, other: 0 }, tunnels: 0 };
  for (const row of rows) {
    const c = classifyRoad(row as unknown as RoadAttributes, opts);
    if (typeof c === 'string') {
      out.skipped[c]++;
      if (c === 'tunnel' && row.geom instanceof Uint8Array)
        for (const p of parseGpkgLines(row.geom)) if (p.length >= 6) out.portals.push([p[0]!, p[1]!], [p[p.length - 3]!, p[p.length - 2]!]);
      continue;
    }
    if (!(row.geom instanceof Uint8Array)) continue;
    if (c.tunnel) out.tunnels++;
    const source = sourceOf(row.uuid);
    for (const points of parseGpkgLines(row.geom)) out.lines.push({ ...c, ...source, points });
  }
  return out;
}

/** A polyline (flat E, N, H) cut to a rectangle; `cutStart` / `cutEnd` say whether an end lies on the rectangle's edge rather than at the line's own end. */
export interface ClippedLine {
  points: Polyline3;
  cutStart: boolean;
  cutEnd: boolean;
  /** How far its first and its last segment go on beyond the cut, m. */
  beyond: [number, number];
}

/** The parts of a polyline inside `rect` (Liang–Barsky per segment), heights interpolated. */
export function clipPolyline(points: Polyline3, rect: Rect): ClippedLine[] {
  const out: ClippedLine[] = [];
  let cur: ClippedLine | undefined;
  const n = points.length / 3;
  const at = (i: number, t: number, j: number): number[] => [0, 1, 2].map((k) => points[i * 3 + k]! + (points[j * 3 + k]! - points[i * 3 + k]!) * t);
  for (let i = 0; i + 1 < n; i++) {
    const x0 = points[i * 3]!;
    const y0 = points[i * 3 + 1]!;
    const dx = points[(i + 1) * 3]! - x0;
    const dy = points[(i + 1) * 3 + 1]! - y0;
    let t0 = 0;
    let t1 = 1;
    let inside = true;
    for (const [p, q] of [
      [-dx, x0 - rect.minE],
      [dx, rect.maxE - x0],
      [-dy, y0 - rect.minN],
      [dy, rect.maxN - y0],
    ] as const) {
      if (p === 0) {
        if (q < 0) inside = false;
      } else {
        const r = q / p;
        if (p < 0) t0 = Math.max(t0, r);
        else t1 = Math.min(t1, r);
      }
    }
    if (!inside || t0 >= t1) {
      if (cur) out.push(cur);
      cur = undefined;
      continue;
    }
    const length = Math.hypot(dx, dy);
    if (!cur || t0 > 0) {
      if (cur) out.push(cur);
      cur = { points: at(i, t0, i + 1), cutStart: t0 > 0 || (i > 0 && !cur), cutEnd: false, beyond: [t0 * length, 0] };
    }
    cur.points.push(...at(i, t1, i + 1));
    if (t1 < 1) {
      cur.cutEnd = true;
      cur.beyond[1] = (1 - t1) * length;
      out.push(cur);
      cur = undefined;
    }
  }
  if (cur) out.push(cur);
  return out;
}
