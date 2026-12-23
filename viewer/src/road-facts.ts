/**
 * What the map knows about the road at a point (pure, no DOM), for the box of the road tool (road-editor.ts): the road
 * graph gives the class, the name and the flags at once, the road line of the tile there the width, the lanes, the
 * surface and the source. What the map does not say is left out, never guessed.
 */
import { CLASS_OF, NAV_CLASSES, NAV_FLAG, type NavClass } from '../../tools/map/world/nav-format.ts';
import type { RoadCentreline, RoadLinesFile } from '../../tools/map/types.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { activeLocale, t } from './locale.ts';
import type { NavGraph, Snap } from './route.ts';

/** Where a road comes from; the names of the sources are the same in every language. */
export type RoadSource = 'swisstopo' | 'osm';
const SOURCES: Readonly<Record<RoadSource, string>> = { swisstopo: 'swisstopo (swissTLM3D)', osm: 'OpenStreetMap' };

/** A road line and the source of its file's lines. */
export interface FoundLine {
  line: RoadCentreline;
  source?: RoadSource;
}

export interface RoadFact {
  id: 'type' | 'width' | 'lanes' | 'surface' | 'structure' | 'traffic' | 'source';
  label: string;
  value: string;
}

/** The graph lines are simplified by up to 1 m, both are rounded, m. */
const SIDE = 1.5;
/** The ground under a road line and the height of its graph line differ by less than this; more is a road over or under it, m. */
const HEIGHT = 6;
/** The graph line of a separated carriageway runs this far inside its left edge (tools/map/road-shift.ts), m. */
const INNER_EDGE = 0.5;
/** Two lines this near to the graph line are as good as each other, m. */
const TIE = 0.3;

const CLASS_KEYS = {
  motorway: 'map.location.motorway',
  expressway: 'map.location.expressway',
  ramp: 'edit.road.class.ramp',
  road10: 'edit.road.class.main',
  road8: 'edit.road.class.main',
  road6: 'edit.road.class.road',
  road4: 'edit.road.class.street',
  link: 'edit.road.class.link',
  road3: 'edit.road.class.narrow',
  access: 'edit.road.class.access',
  square: 'edit.road.class.square',
  path2: 'edit.road.class.track',
  path1: 'edit.road.class.path',
  trail: 'edit.road.class.trail',
} as const satisfies Record<NavClass, string>;

/** The player's name of a road class ('' for one this engine does not know). */
export const className = (cls: string | undefined): string => (cls !== undefined && cls in CLASS_KEYS ? t(CLASS_KEYS[cls as NavClass]) : '');

/** The one source of all roads of a world, or undefined where there are two or it is not known. */
export function roadSourceOf(m: Pick<WorldManifest, 'sources' | 'osm'>): RoadSource | undefined {
  const swiss = m.sources.some((s) => s.dataset === 'swissTLM3D');
  const open = m.sources.some((s) => s.collection === 'open-data' && s.dataset.startsWith('OpenStreetMap'));
  // (`map`: single roads of OpenStreetMap instead of old ones of swissTLM3D)
  if (swiss === open || m.osm?.map) return undefined;
  return swiss ? 'swisstopo' : 'osm';
}

const saysSame = (a: FoundLine, b: FoundLine): boolean => (['kind', 'surface', 'width', 'widthSource', 'lanes', 'source'] as const).every((k) => String(a.line[k]) === String(b.line[k])) && !a.line.tunnel === !b.line.tunnel;

/** The road line drawn for a point of the graph; undefined when none fits, or two that say other things. */
export function lineAt(g: NavGraph, snap: Pick<Snap, 'edge' | 'along'>, files: readonly RoadLinesFile[]): FoundLine | undefined {
  const { edge } = snap;
  const length = g.planLength[edge]!;
  // not at the end of the edge, where the next road is as near
  const inset = Math.min(2, length / 2);
  const along = Math.max(inset, Math.min(length - inset, snap.along));
  const [x, z, y] = g.pointAt(edge, along);
  const [a, b] = [g.pointAt(edge, Math.max(0, along - 1)), g.pointAt(edge, Math.min(length, along + 1))];
  const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!run) return undefined;
  const [ux, uz] = [(b[0] - a[0]) / run, (b[1] - a[1]) / run];
  const cls = NAV_CLASSES[g.cls[edge]!]!;
  const oneway = !!(g.flags[edge]! & NAV_FLAG.oneway);
  // how far inside its left edge the line of a separated carriageway runs: a divided street and a ramp have it on the edge
  const inside = !oneway || g.flags[edge]! & NAV_FLAG.roundabout ? undefined : cls === 'motorway' || cls === 'expressway' ? INNER_EDGE : 0;
  const found: (FoundLine & { off: number })[] = [];
  for (const file of files)
    for (const line of file.lines) {
      // (the access road of a motorway is a road6 of the graph)
      if (CLASS_OF[line.kind] !== cls && !(cls === 'road6' && line.kind === 'Zufahrt')) continue;
      const p = line.points;
      let off = Infinity;
      for (let i = 3; i < p.length; i += 3) {
        const [ax, az, dx, dz] = [p[i - 3]!, p[i - 1]!, p[i]! - p[i - 3]!, p[i + 2]! - p[i - 1]!];
        const len = Math.hypot(dx, dz);
        if (!len) continue;
        const cos = (dx * ux + dz * uz) / len;
        if ((oneway ? cos : Math.abs(cos)) < 0.8) continue;
        const f = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len)));
        const [ox, oz] = [ax + f * dx - x, az + f * dz - z];
        if (Math.abs(p[i - 2]! + f * (p[i + 1]! - p[i - 2]!) - y) > HEIGHT) continue;
        // it is drawn to the right of its graph line, less far where it comes back to it, or not at all in an older package
        const right = oz * ux - ox * uz;
        const reach = inside === undefined ? 0 : Math.max(0, Math.min(right, line.width / 2 - inside));
        off = Math.min(off, Math.hypot(ox + uz * reach, oz - ux * reach));
      }
      if (off > SIDE) continue;
      const source = line.source ?? file.source;
      found.push({ line, ...(source ? { source } : {}), off });
    }
  found.sort((l, m) => l.off - m.off);
  const best = found[0];
  if (!best || found.some((o) => o.off < best.off + TIE && !saysSame(o, best))) return undefined;
  const { off: _, ...line } = best;
  return line;
}

const metres = (v: number): string => new Intl.NumberFormat(activeLocale(), { maximumFractionDigits: 1 }).format(v);

function widthText(line: RoadCentreline): string {
  const width = metres(line.width);
  if (line.widthSource === 'survey') return t('edit.road.width.survey', { width });
  if (line.widthSource === 'osm') return `${width} m (${SOURCES.osm})`;
  // (another width than that of its class, in a package that does not say from where)
  return line.classWidth === undefined ? t('edit.road.width.class', { width }) : `${width} m`;
}

/** The name of the road, '' without one. */
export const roadName = (g: NavGraph, edge: number): string => g.names[g.name[edge]!] ?? '';

/** The facts of a road, in the order of the box: of the graph alone, and of its line once that is there. `source`: that of all roads of the world (`roadSourceOf`). */
export function roadFacts(g: NavGraph, edge: number, found?: FoundLine, source?: RoadSource): RoadFact[] {
  const flags = g.flags[edge]!;
  const line = found?.line;
  const out: RoadFact[] = [{ id: 'type', label: t('edit.road.fact.type'), value: className(NAV_CLASSES[g.cls[edge]!]) }];
  const add = (id: RoadFact['id'], label: string, value: string): void => void out.push({ id, label, value });
  if (line) {
    add('width', t('edit.road.fact.width'), widthText(line));
    if (line.lanes) {
      const [there, back] = line.lanes;
      add('lanes', t('edit.road.fact.lanes'), there && back ? `${there + back} (${there} + ${back})` : String(there + back));
    }
    add('surface', t('edit.road.fact.surface'), t(line.surface === 'paved' ? 'edit.road.ground.paved' : 'edit.road.ground.unpaved'));
  }
  if (flags & NAV_FLAG.tunnel || line?.tunnel) add('structure', t('edit.road.fact.structure'), line?.tunnel?.name ? t('edit.road.structure.tunnelNamed', { name: line.tunnel.name }) : t('edit.road.structure.tunnel'));
  else if (flags & NAV_FLAG.bridge) add('structure', t('edit.road.fact.structure'), t('edit.road.structure.bridge'));
  // (a road without the flag is not said to have two ways: swissTLM3D marks separated carriageways and roundabouts only)
  if (flags & NAV_FLAG.roundabout) add('traffic', t('edit.road.fact.traffic'), t('edit.road.traffic.roundabout'));
  else if (flags & NAV_FLAG.oneway) add('traffic', t('edit.road.fact.traffic'), t('edit.road.traffic.oneway'));
  const from = found?.source ?? source;
  if (from) add('source', t('edit.road.fact.source'), SOURCES[from]);
  return out;
}
