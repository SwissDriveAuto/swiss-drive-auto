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
}

const SHARES = [0.05, 0.25, 0.5, 0.75, 0.95];

export function widthStats(lines: readonly { line: Pick<RoadLine, 'kind' | 'width' | 'classWidth' | 'widthSource'>; length: number }[]): WidthStats[] {
  const stats = new Map<string, WidthStats & { changes: [number, number][] }>();
  for (const { line, length } of lines) {
    if (!MEASURED_CLASSES.has(line.kind)) continue;
    let s = stats.get(line.kind);
    if (!s) stats.set(line.kind, (s = { kind: line.kind, width: classWidthOf(line), lines: 0, length: 0, measured: 0, limit: 0, beside: 0, change: [], changes: [] }));
    s.lines++;
    s.length += length;
    if (!line.widthSource) continue;
    s[line.widthSource === 'measured' ? 'measured' : line.widthSource === 'least' || line.widthSource === 'most' ? 'limit' : 'beside'] += length;
    s.changes.push([line.width - classWidthOf(line), length]);
  }
  return [...stats.values()]
    .sort((a, b) => a.width - b.width)
    .map(({ changes, ...s }) => {
      changes.sort((a, b) => a[0] - b[0]);
      const all = changes.reduce((sum, [, l]) => sum + l, 0);
      const at = (share: number): number => {
        let sum = 0;
        return changes.find(([, l]) => (sum += l) >= share * all)![0];
      };
      return { ...s, length: Math.round(s.length), measured: Math.round(s.measured), limit: Math.round(s.limit), beside: Math.round(s.beside), change: all ? SHARES.map((q) => Math.round(at(q) * 10) / 10) : [] };
    });
}
