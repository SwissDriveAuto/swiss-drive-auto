/**
 * Which walls of the buildings belong to an airport, and how they look (../airport-style.ts): the shapes are those of
 * swissBUILDINGS3D, and the outlines of the terminals, hangars and control towers in OpenStreetMap say what they are
 * (tools/map/README.md, "Airports"). The meshes stay as they are.
 */
import { pointInPolygon } from '../../house/geometry.ts';
import { boundingRect, pad, rectsOverlap, type Polygon, type Rect } from '../../lib/geometry.ts';
import { footOf, type P } from '../../lib/polyline.ts';
import type { MappedAirport } from '../../osm-additions/format.ts';
import { BRIDGE_STEP, TOWER_STEP, type AirportLook, type AirportStyle } from '../airport-style.ts';
import type { CityBuilding } from '../citygml.ts';
import type { Facade, FacadeLook } from '../facades.ts';

/** The kinds of the additions that this needs. */
const KINDS: ReadonlySet<MappedAirport['kind']> = new Set(['terminal', 'hangar', 'tower', 'gate']);
/** How far around a tile they are read, m: a building belongs to the tile of its middle, and a terminal is long. */
export const BUILDINGS_REACH = 400;
/** The two sources have a wall at most this far apart, m. */
const BESIDE = 2;
/** From this share of its roof in the outline on, a building is all of that kind. */
const WHOLE = 0.85;
/** A boarding bridge: its roof at most, m², its height at most, m, and at most this far from its gate, m. */
const BRIDGE = { roof: 700, height: 18, gate: 8 } as const;
/** From the floor to the roof of its lowest part, m. */
const CORRIDOR = 2.8;
/** A wall of doors: at least this long and high (from the lowest point, which is under the ground), and paved so far in front of it, m; and this long beside the longest one. */
const DOORS = { length: 15, height: 7, paved: [10, 25], share: 0.6 } as const;
/** The cabin of a tower: the part near its top that is this high, m; else so much of the walls that go up to the top. */
const CABIN = { near: 8, least: 2.5, most: 8, else: 4 } as const;
/** What is lower than this is no tower, m. */
const TOWER = 15;

/** What the additions have of the buildings of airports, for the tiles around them. */
export const buildingParts = (parts: readonly MappedAirport[], rect: Rect): MappedAirport[] =>
  parts.filter((p) => KINDS.has(p.kind) && rectsOverlap(rectOf(p.line), pad(rect, BUILDINGS_REACH)));

const rectOf = (line: readonly P[]): Rect => boundingRect([[line.map(([e, n]): [number, number] => [e, n])]]);
const within = ({ minE, minN, maxE, maxN }: Rect, [e, n]: P): boolean => e >= minE && e <= maxE && n >= minN && n <= maxN;

interface Outline {
  ring: [number, number][];
  rect: Rect;
}
const has = ({ ring, rect }: Outline, p: P, beside = 0): boolean => within(pad(rect, beside), p) && (pointInPolygon([p[0], p[1]], ring) || (beside > 0 && footOf(ring, p).d <= beside));

export class AirportBuildings {
  private readonly outlines: Readonly<Record<'terminal' | 'hangar' | 'tower', Outline[]>>;
  private readonly gates: P[];
  private readonly paving: { polygon: Polygon; rect: Rect }[];

  /** `paving`: the paved ground of the airport around the hangars. */
  constructor(parts: readonly MappedAirport[], paving: readonly Polygon[] = []) {
    const of = (kind: MappedAirport['kind']): Outline[] => parts.filter((p) => p.kind === kind).map((p) => ({ ring: p.line.map(([e, n]): [number, number] => [e, n]), rect: rectOf(p.line) }));
    this.outlines = { terminal: of('terminal'), hangar: of('hangar'), tower: of('tower') };
    this.gates = parts.filter((p) => p.kind === 'gate').map((p) => p.line[0]!);
    this.paving = paving.map((polygon) => ({ polygon, rect: boundingRect([polygon]) }));
  }

  /** The look of the walls of a building; undefined when it has nothing to do with an airport. `rect` is that of its geometry. */
  lookOf(b: CityBuilding, rect: Rect): FacadeLook | undefined {
    const near = (list: readonly Outline[]): Outline[] => list.filter((o) => rectsOverlap(pad(o.rect, BESIDE), rect));
    const [terminals, hangars, towers] = [near(this.outlines.terminal), near(this.outlines.hangar), near(this.outlines.tower)];
    if (!terminals.length && !hangars.length && !towers.length) return undefined;
    const roofs = b.surfaces.filter((s) => s.type === 'roof').flatMap((s) => s.polygons.map((p) => shapeOf(p[0]!)));
    const roof = roofs.reduce((s, r) => s + r.area, 0);
    if (!roof) return undefined;
    if (terminals.length && this.isBridge(b, roofs, roof, terminals)) return ({ facades }) => {
      const low = Math.min(...facades.filter((f) => f.length >= 3 && f.eave > 0).map((f) => f.eave));
      const style: AirportStyle = { look: 'bridge', more: Number.isFinite(low) ? Math.max(0, low - CORRIDOR) / BRIDGE_STEP : 0 };
      return () => style;
    };
    const share = (list: readonly Outline[]): number => roofs.reduce((s, r) => (list.some((o) => has(o, r.middle)) ? s + r.area : s), 0) / roof;
    const whole: AirportLook | undefined = share(terminals) >= WHOLE ? 'terminal' : share(hangars) >= WHOLE ? 'hangar' : undefined;
    return ({ facades, middleOf }) => {
      const looks = new Map<Facade, AirportLook>();
      for (const f of facades) {
        const at = middleOf(f);
        const look = towers.some((o) => has(o, at, BESIDE)) ? 'tower' : hangars.some((o) => has(o, at, BESIDE)) ? 'hangar' : terminals.some((o) => has(o, at, BESIDE)) ? 'terminal' : whole;
        if (look) looks.set(f, look);
      }
      const styles = new Map<Facade, AirportStyle>([...looks].map(([f, look]) => [f, { look }]));
      const of = (look: AirportLook): Facade[] => facades.filter((f) => looks.get(f) === look && f.length > 0 && f.eave > 0);
      for (const f of this.doorsOf(of('hangar'), middleOf, roofs)) styles.set(f, { look: 'hangar', more: 1 });
      const tower = of('tower');
      if (tower.length) {
        const cabin = cabinOf(tower);
        // (an outline around a low part of a terminal is no tower)
        if (cabin) for (const [f, high] of cabin) styles.set(f, { look: 'tower', more: high / TOWER_STEP });
        else for (const [f, look] of looks) if (look === 'tower') styles.set(f, { look: 'terminal' });
      }
      return (f) => styles.get(f);
    };
  }

  /** A small building of its own that touches a terminal, at a gate. */
  private isBridge(b: CityBuilding, roofs: readonly RoofShape[], roof: number, terminals: readonly Outline[]): boolean {
    if (roof > BRIDGE.roof) return false;
    const heights = b.surfaces.flatMap((s) => s.polygons.flatMap((p) => p[0]!.filter((_, i) => i % 3 === 2)));
    if (Math.max(...heights) - Math.min(...heights) > BRIDGE.height) return false;
    return this.gates.some((g) => roofs.some((r) => pointInPolygon([g[0], g[1]], r.ring) || footOf(r.ring, g).d <= BRIDGE.gate)) && terminals.some((o) => roofs.some((r) => r.ring.some((p) => has(o, p, BESIDE))));
  }

  /** The walls of the hangars that look over the apron: there are their doors. */
  private doorsOf(walls: readonly Facade[], middleOf: (f: Facade) => P, roofs: readonly RoofShape[]): Facade[] {
    const paved = (p: P): boolean => this.paving.some(({ polygon: [outer, ...holes], rect }) => within(rect, p) && pointInPolygon([p[0], p[1]], outer!) && !holes.some((h) => pointInPolygon([p[0], p[1]], h))) && !roofs.some((r) => pointInPolygon([p[0], p[1]], r.ring));
    const found = walls.filter((f) => {
      if (f.length < DOORS.length || f.eave - Math.max(...f.bottom) < DOORS.height) return false;
      const [e, n] = middleOf(f);
      // (out of the wall, whose direction is in the frame of the world: there z goes south)
      return DOORS.paved.every((s) => paved([e + f.dir[1] * s, n + f.dir[0] * s]));
    });
    const longest = Math.max(0, ...found.map((f) => f.length));
    return found.filter((f) => f.length >= DOORS.share * longest);
  }
}

interface RoofShape {
  ring: [number, number][];
  middle: P;
  area: number;
}

function shapeOf(points: readonly number[]): RoofShape {
  const ring: [number, number][] = [];
  for (let i = 0; i < points.length; i += 3) ring.push([points[i]!, points[i + 1]!]);
  const middle: P = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const [e0, n0] = ring[0]!;
  const area = Math.abs(ring.reduce((s, p, i) => ((q) => s + (p[0] - e0) * (q[1] - n0) - (q[0] - e0) * (p[1] - n0))(ring[(i + 1) % ring.length]!), 0)) / 2;
  return { ring: [...ring, ring[0]!], middle, area };
}

/** How high the glass is on the walls of a tower, m; undefined when it is no tower. */
function cabinOf(walls: readonly Facade[]): [Facade, number][] | undefined {
  const top = Math.max(...walls.map((f) => f.eave));
  if (top < TOWER) return undefined;
  const high = (f: Facade): number => f.eave - Math.max(...f.bottom);
  const cabin = walls.filter((f) => f.eave >= top - CABIN.near && high(f) >= CABIN.least && high(f) <= CABIN.most);
  return cabin.length ? cabin.map((f) => [f, high(f)]) : walls.filter((f) => f.eave >= top - 1).map((f) => [f, Math.min(CABIN.else, high(f))]);
}
