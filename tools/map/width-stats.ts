/** How the measured road widths of a package differ from those of the classes: counts and lengths only, no places (road-report.ts prints them). */
import { MEASURED_CLASSES } from '../survey/format.ts';
import { classWidthOf, type RoadLine } from './roads.ts';

export interface WidthStats {
  /** The swissTLM3D class, and the width it has without the survey, m. */
  kind: string;
  width: number;
  /** Lines and their length inside the area, m. */
  lines: number;
  length: number;
  /** Of that length: measured; measured and then held at a limit of the class; taken from the roads beside a bridge, a tunnel or a short piece. The rest keeps the width of the class. */
  measured: number;
  limit: number;
  beside: number;
  /** Drawn width minus class width, m, of the lines that got a width: the 5th, 25th, 50th, 75th and 95th percentile by length. */
  change: number[];
  /** The carriageways of divided roads among them: their length, that with a width of the survey, that of the lines measured themselves, and where the survey is at most 0.5 m wider or narrower there, m. */
  divided?: { length: number; known: number; checked: number; close: number };
}

const SHARES = [0.05, 0.25, 0.5, 0.75, 0.95];

export function widthStats(lines: readonly { line: Pick<RoadLine, 'kind' | 'width' | 'classWidth' | 'widthSource' | 'widthClose' | 'leftEdge'>; length: number }[]): WidthStats[] {
  const stats = new Map<string, WidthStats & { changes: [number, number][] }>();
  for (const { line, length } of lines) {
    if (!MEASURED_CLASSES.has(line.kind)) continue;
    let s = stats.get(line.kind);
    if (!s) stats.set(line.kind, (s = { kind: line.kind, width: classWidthOf(line), lines: 0, length: 0, measured: 0, limit: 0, beside: 0, change: [], changes: [] }));
    s.lines++;
    s.length += length;
    const divided = line.leftEdge ? (s.divided ??= { length: 0, known: 0, checked: 0, close: 0 }) : undefined;
    if (divided) divided.length += length;
    if (!line.widthSource || line.widthSource === 'tagged' || line.widthSource === 'lanes') continue;
    if (divided) {
      divided.known += length;
      if (line.widthClose !== undefined) {
        divided.checked += length;
        divided.close += line.widthClose * length;
      }
    }
    s[line.widthSource === 'measured' ? 'measured' : line.widthSource === 'least' || line.widthSource === 'most' ? 'limit' : 'beside'] += length;
    s.changes.push([line.width - classWidthOf(line), length]);
  }
  return [...stats.values()]
    .sort((a, b) => a.width - b.width)
    .map(({ changes, divided, ...s }) => {
      changes.sort((a, b) => a[0] - b[0]);
      const all = changes.reduce((sum, [, l]) => sum + l, 0);
      const at = (share: number): number => {
        let sum = 0;
        return changes.find(([, l]) => (sum += l) >= share * all)![0];
      };
      return { ...s, length: Math.round(s.length), measured: Math.round(s.measured), limit: Math.round(s.limit), beside: Math.round(s.beside), change: all ? SHARES.map((q) => Math.round(at(q) * 10) / 10) : [], ...(divided ? { divided: { length: Math.round(divided.length), known: Math.round(divided.known), checked: Math.round(divided.checked), close: Math.round(divided.close) } } : {}) };
    });
}

export interface LaneWidthStats {
  /** The swissTLM3D class, and the width it has without OpenStreetMap, m. */
  kind: string;
  width: number;
  /** Length inside the area, m; of it: with lanes that are known, with the tagged width, with a width by the lanes. */
  length: number;
  lanes: number;
  tagged: number;
  byLanes: number;
  /** By the lanes that are painted (forward + backward): the length, m. */
  layouts: Record<string, number>;
}

/** What OpenStreetMap changed on the roads of a package, per class. */
export function laneStats(lines: readonly { line: Pick<RoadLine, 'kind' | 'width' | 'classWidth' | 'widthSource' | 'lanes'>; length: number }[]): LaneWidthStats[] {
  const stats = new Map<string, LaneWidthStats>();
  for (const { line, length } of lines) {
    let s = stats.get(line.kind);
    if (!s) stats.set(line.kind, (s = { kind: line.kind, width: classWidthOf(line), length: 0, lanes: 0, tagged: 0, byLanes: 0, layouts: {} }));
    s.length += length;
    if (line.widthSource === 'tagged') s.tagged += length;
    if (line.widthSource === 'lanes') s.byLanes += length;
    if (!line.lanes) continue;
    s.lanes += length;
    const key = `${line.lanes[0]}+${line.lanes[1]}`;
    s.layouts[key] = (s.layouts[key] ?? 0) + length;
  }
  const whole = (v: number): number => Math.round(v);
  return [...stats.values()]
    .filter((s) => s.lanes || s.tagged || s.byLanes)
    .sort((a, b) => b.width - a.width || (a.kind < b.kind ? -1 : 1))
    .map((s) => ({ ...s, length: whole(s.length), lanes: whole(s.lanes), tagged: whole(s.tagged), byLanes: whole(s.byLanes), layouts: Object.fromEntries(Object.entries(s.layouts).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, whole(v)])) }));
}
