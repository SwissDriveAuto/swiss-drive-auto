import { t } from './locale.ts';
import { designPath, type NavGraph, type RoutePiece, type Snap } from './route.ts';

/** The surfaces, markings and layouts by index (the stored spans keep the index); names for the player: `edit.road.surface.<id>` and so on. */
export const surfaces = ['freshAsphalt', 'wornAsphalt', 'dirt', 'gravel', 'cobbles', 'setts', 'fanSetts', 'slabs'] as const;
export const markings = ['none', 'dashedCentre', 'centreEdges', 'solidCentreEdges', 'edges', 'twoLanes', 'threeLanes'] as const;
/** A layout: its id, surface and marking. */
export const layouts = [
  ['cantonal', 0, 2],
  ['village', 0, 0],
  ['wornRural', 1, 0],
  ['country', 1, 1],
  ['motorway2', 0, 5],
  ['motorway3', 0, 6],
] as const;
export interface Style {
  layout: number;
  surface: number;
  paint: number;
}
export interface Span extends Style {
  edge: number;
  signature: string;
  lo: number;
  hi: number;
  /** Pattern distance at graph distance zero, and direction along the selected route. */
  offset: number;
  sign: number;
}

export function signature(g: NavGraph, e: number): string {
  // Edge indices alone can be reused on rebuild. Include every quantised point, including height.
  const key = [g.flags[e], g.cls[e], g.length[e]];
  for (let i = g.start[e]!; i < g.start[e + 1]!; i++) key.push(g.px[i], g.pz[i], g.py[i]);
  return key.join(',');
}

export function selection(g: NavGraph, points: Snap[], style: Style): Span[] | undefined {
  const paths: Span[] = [];
  let length = 0;
  const previous: RoutePiece[] = [];
  for (let i = 1; i < points.length; i++) {
    const parts = designPath(g, points[i - 1]!, points[i]!, previous);
    if (!parts?.length) return undefined;
    previous.push(...parts);
    for (const { edge, d0, d1, forward } of parts) {
      const sign = forward ? 1 : -1;
      const lo = Math.min(d0, d1),
        hi = Math.max(d0, d1);
      if (paths.some((p) => p.edge === edge && p.lo < hi && p.hi > lo)) return undefined;
      paths.push({ ...style, edge, signature: signature(g, edge), lo, hi, offset: length - sign * d0, sign });
      length += hi - lo;
    }
  }
  return paths;
}

/** Cut the selected intervals out of prior paint, retaining the phase on both remaining pieces. */
export function edit(previous: Span[], path: Span[], reset = false): Span[] {
  let result = previous;
  for (const p of path)
    result = result.flatMap((s) => {
      if (s.edge !== p.edge || s.signature !== p.signature || p.lo >= s.hi || p.hi <= s.lo) return [s];
      return [...(p.lo > s.lo ? [{ ...s, hi: p.lo }] : []), ...(p.hi < s.hi ? [{ ...s, lo: p.hi }] : [])];
    });
  return reset ? result : result.concat(path);
}

export interface RoadStorage {
  mapId: string;
  storage: Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'setItem'>>;
}

export class DesignLayer {
  readonly key: string;
  readonly storage: RoadStorage['storage'];
  spans: Span[] = [];
  undo: Span[][] = [];
  redo: Span[][] = [];
  error = '';
  /** Another tab or host wrote the layer since it was read: saving would overwrite that. */
  conflict = false;
  /** The stored text as last read or written here. */
  private raw: string | null = null;
  constructor({ mapId, storage }: RoadStorage, origin: { e0: number; n0: number }) {
    this.key = 'yourmap.roads.' + JSON.stringify([mapId, origin.e0, origin.n0]);
    this.storage = storage;
    try {
      const raw = (this.raw = storage.getItem(this.key));
      if (raw === null) return;
      const doc = JSON.parse(raw);
      if (
        doc.version !== 1 ||
        !Array.isArray(doc.spans) ||
        !doc.spans.every(
          (s: Span) =>
            Number.isSafeInteger(s.edge) &&
            s.edge >= 0 &&
            typeof s.signature === 'string' &&
            Number.isFinite(s.lo) &&
            s.lo >= 0 &&
            Number.isFinite(s.hi) &&
            s.hi > s.lo &&
            Number.isFinite(s.offset) &&
            Math.abs(s.sign) === 1 &&
            typeof s.sign === 'number' &&
            [s.surface, s.layout, s.paint].every(Number.isInteger) &&
            surfaces[s.surface] &&
            layouts[s.layout] &&
            markings[s.paint],
        )
      )
        throw Error();
      this.spans = doc.spans;
    } catch {
      this.error = t('edit.road.unreadable');
    }
  }
  get writable() {
    return !!this.storage.setItem && !this.error;
  }
  current(g: NavGraph) {
    return this.spans.filter((s) => s.edge < g.edgeCount && s.hi <= g.planLength[s.edge]! + 0.01 && s.signature === signature(g, s.edge));
  }
  save(next: Span[], action: 'apply' | 'undo' | 'redo' = 'apply') {
    if (!this.writable) return false;
    const text = JSON.stringify({ version: 1, spans: next });
    try {
      if (this.storage.getItem(this.key) !== this.raw) {
        this.conflict = true;
        return false;
      }
      this.storage.setItem!(this.key, text);
    } catch {
      return false;
    }
    this.raw = text;
    if (action === 'undo') this.undo.pop();
    if (action === 'redo') this.redo.pop();
    if (action === 'apply') this.redo = [];
    const history = action === 'undo' ? this.redo : this.undo;
    history.push(this.spans);
    if (history.length > 50) history.shift();
    this.spans = next;
    return true;
  }
}
