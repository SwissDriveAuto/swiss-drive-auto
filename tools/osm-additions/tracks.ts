/**
 * The running tracks of an extract: `leisure=track` for athletics or running, and the narrow strips for athletics that are
 * mapped as `leisure=pitch`. Three ways to map one are read: the paved ground (a ring with a hole, a strip), a closed line
 * along the lanes, and an open line. Trails (of wood chips, along a path) are none. See tools/map/README.md, "Running tracks".
 */
import { boundingRect, pad, rectsOverlap, signedArea, type Rect } from '../lib/geometry.ts';
import { footOn, type P } from '../lib/polyline.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { LANE } from '../map/world/running-track.ts';
import { isInside } from './areas.ts';
import { lengthOf, metresOf } from './fences.ts';
import type { MappedTrack } from './format.ts';

/** The tracks reach over the edge of the area by this, m: more than a stadium. */
export const TRACKS_MARGIN = 250;
const SPORTS = new Set(['athletics', 'running']);
/** What the ground of a track can be; `null`: not tagged. */
const HARD = new Set(['tartan', 'rubber', 'acrylic', 'synthetic', 'plastic', 'hard', 'asphalt', 'concrete', 'paved']);
const SOFT = new Set(['clay', 'sand', 'gravel', 'fine_gravel', 'compacted', 'artificial_turf']);
/** A closed line whose ground is on average narrower than this is the edge of a strip, not a line along the lanes, m. */
const STRIP = 12;
/** A strip for athletics that is mapped as a pitch is a track from this length on, and when it is at least so much longer than wide. */
const PITCH_STRIP = { length: 25, times: 4 } as const;
/** The lanes of an open line that does not say how many. */
const USUAL_LANES = 2;

const lanesOf = (t: Tags): number | null => (/^[1-9]$|^1[0-2]$/.test(t.lanes ?? '') ? Number(t.lanes) : null);

/** The strip `width` m wide along a line. */
function widened(line: readonly P[], width: number): [number, number][] {
  const side = (s: 1 | -1): [number, number][] =>
    line.map((p, i) => {
      const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [p[0] - ((b[1] - a[1]) / l) * s * (width / 2), p[1] + ((b[0] - a[0]) / l) * s * (width / 2)];
    });
  const ring = [...side(1), ...side(-1).reverse()];
  return [...ring, ring[0]!];
}

/** The mean width of a narrow ground inside a ring, m. */
const meanWidth = (ring: readonly P[]): number => (2 * Math.abs(signedArea(ring))) / lengthOf(ring);

const isPlace = (t: Tags): boolean => !isInside(t) && !(Number(t.layer) > 0) && !(Number(t.level) > 0) && !t.building && !t.tunnel && t.covered !== 'yes';
const isRun = (t: Tags): boolean => {
  const sports = (t.sport ?? '').split(';').map((s) => s.trim());
  return sports.every((s) => SPORTS.has(s));
};

const known = (t: Tags): boolean => t.surface === undefined || HARD.has(t.surface) || SOFT.has(t.surface);

/** Whether a place for athletics that is mapped as a pitch is a track: a long strip that is no pit of sand. */
export function isTrackStrip(t: Tags, ring: readonly P[]): boolean {
  if (!t.sport || !isRun(t) || !known(t) || t.surface === 'sand') return false;
  const [width, length] = [meanWidth(ring), lengthOf(ring) / 2];
  return width < STRIP && length >= PITCH_STRIP.length && length >= PITCH_STRIP.times * width;
}

/** The running tracks that reach into `rect` or a margin round it. */
export function tracksOf(map: LocalMap, rect: Rect): MappedTrack[] {
  const wide = pad(rect, TRACKS_MARGIN);
  const out: MappedTrack[] = [];
  const add = (osm: string, t: Tags, shape: MappedTrack['shape'], polygon: MappedTrack['polygon']): void => {
    if (rectsOverlap(boundingRect([polygon]), wide)) out.push({ osm, shape, surface: t.surface ?? null, lanes: lanesOf(t), width: metresOf(t.width, 0.8, 20) ?? null, polygon });
  };
  /** A line says too little on its own: many are trails. */
  const isLine = (t: Tags): boolean => !t.highway && (HARD.has(t.surface ?? '') || (t.surface === undefined && lanesOf(t) !== null));
  for (const { id, tags: t, polygons } of map.areas((x) => (x.leisure === 'track' || x.leisure === 'pitch') && !!x.sport && isRun(x) && isPlace(x))) {
    for (const p of polygons) {
      if (t.leisure === 'pitch') {
        if (p.length === 1 && isTrackStrip(t, p[0]!)) add(id, t, 'area', p);
      } else if (id[0] === 'r' || t.area === 'yes' || (t.area !== 'no' && meanWidth(p[0]!) < STRIP)) {
        if (known(t)) add(id, t, 'area', p);
      } else if (isLine(t)) add(id, t, 'line', p);
    }
  }
  for (const w of map.osm.ways.values()) {
    const t = w.tags;
    if (t.leisure !== 'track' || !t.sport || !isRun(t) || !isPlace(t) || w.refs[0] === w.refs.at(-1) || !isLine(t)) continue;
    // (without the points that lie on a straight line)
    const line = map.points(w.refs).filter((p, i, all) => i === 0 || i === all.length - 1 || footOn(p, all[i - 1]!, all[i + 1]!).d > 0.02);
    if (line.length > 1 && lengthOf(line) > 5) add(`w${w.id}`, t, 'strip', [widened(line, metresOf(t.width, 0.8, 20) ?? (lanesOf(t) ?? USUAL_LANES) * LANE)]);
  }
  return out.sort((a, b) => (a.osm[0]! > b.osm[0]! ? -1 : a.osm[0]! < b.osm[0]! ? 1 : Number(a.osm.slice(1)) - Number(b.osm.slice(1))));
}
