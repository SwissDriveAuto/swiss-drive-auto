/**
 * Speed tables, humps, bumps and cushions (the layer `objects`, tools/map/README.md "Speed tables and humps"): how high
 * each lifts the road (`liftOf`, pure), which are loaded (`SpeedTables`) and how they look (`SpeedTableLayer`).
 *
 * - **The road does not know them.** Their height is added to the ground under the wheels (`RoadNetwork.lift`), so
 *   everything that asks for it stands on them: the vehicles, a walker, the camera, the bars of a zebra crossing. When
 *   they are off (obstacles.ts `speedTables`) the flat road is there at once.
 * - **Shape:** a flat top with ramps that begin and end level, so no wheel meets an edge. A hump and a bump are ramps
 *   only. Beside the kerb and at the sides of a cushion the height goes down too. Where several lie on each other (the
 *   pieces of a raised junction) the highest counts.
 * - **What lifts depends only on the map**, never on the graphics quality, and is there as soon as the file and the
 *   road are loaded.
 * - **Drawing:** asphalt laid over the road with the road's own material, and white triangles on the ramps, on the right
 *   of each direction, as the Swiss rules for the marks say. Two draws for all of them.
 */
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshLambertMaterial, type Material } from 'three';
import { ROAD_STYLE_CODES } from '../../tools/map/types.ts';
import { CALMING, isCalming, type MapObject } from '../../tools/map/world/objects-format.ts';
import { LastEyes, nearestEye, type Eye } from './eyes.ts';
import { RoadNetwork } from './roadnet.ts';
import { facing } from './street-objects.ts';
import { still } from './still.ts';

/** One that is loaded: a rectangle on the road. */
export interface SpeedTable {
  readonly x: number;
  readonly z: number;
  /** The unit vector along the road. */
  readonly ux: number;
  readonly uz: number;
  /** Half its length and half its width, m. */
  readonly along: number;
  readonly across: number;
  readonly ramp: number;
  readonly height: number;
  /** The height of the road under its middle, once that road is loaded. */
  road?: number;
  /** What is drawn of it, and the heights of the road that this fits. */
  drawn?: { fits: string; asphalt: Piece; marks: Piece };
}

/** Triangles of a part of the picture: positions, and for the asphalt where on its road a point lies. */
interface Piece {
  points: number[];
  index: number[];
}

/** The slope at the sides, m: to the gutter beside the kerb, and beside a cushion. */
const SIDE = 0.3;
/** Something higher or lower than this is not on the road of a table: a bridge over it, m. */
const SAME_LEVEL = 1.5;
const CELL = 16;

export function tableOf(o: MapObject): SpeedTable | undefined {
  if (!isCalming(o.kind) || o.heading === undefined || !(o.length! > 0) || !(o.width! > 0) || !(o.height! > 0)) return undefined;
  const [ux, uz] = facing(o.heading);
  const along = o.length! / 2;
  const round = o.kind === 'speed-hump' || o.kind === 'speed-bump';
  return { x: o.x, z: o.z, ux, uz, along, across: o.width! / 2, ramp: round ? along : Math.min(CALMING[o.kind].ramp, along), height: o.height! };
}

/** From 0 to 1 over `length`, level at both ends. */
const rise = (d: number, length: number): number => (d <= 0 ? 0 : d >= length ? 1 : (1 - Math.cos((Math.PI * d) / length)) / 2);

/** How much a table lifts the road at (x, z), m. */
export function liftOf(t: SpeedTable, x: number, z: number): number {
  const [dx, dz] = [x - t.x, z - t.z];
  const along = Math.abs(dx * t.ux + dz * t.uz);
  if (along >= t.along) return 0;
  const across = Math.abs(dx * t.uz - dz * t.ux);
  if (across >= t.across) return 0;
  return t.height * rise(t.along - along, t.ramp) * rise(t.across - across, SIDE);
}

const cellKey = (cx: number, cz: number): number => (cx + 0x8000) * 0x10000 + cz + 0x8000;

export class SpeedTables {
  /** They are there: drawn, and under the wheels. */
  on = false;
  private readonly roads: RoadNetwork;
  private readonly tiles = new Map<string, SpeedTable[]>();
  private readonly grid = new Map<number, SpeedTable[]>();

  constructor(roads: RoadNetwork) {
    this.roads = roads;
    roads.lift = (x, z, y) => this.liftAt(x, z, y);
  }

  private forCells(t: SpeedTable, fn: (key: number) => void): void {
    const r = Math.hypot(t.along, t.across);
    for (let cx = Math.floor((t.x - r) / CELL); cx <= Math.floor((t.x + r) / CELL); cx++) for (let cz = Math.floor((t.z - r) / CELL); cz <= Math.floor((t.z + r) / CELL); cz++) fn(cellKey(cx, cz));
  }

  addTile(id: string, objects: readonly MapObject[]): void {
    this.removeTile(id);
    const list = objects.flatMap((o) => tableOf(o) ?? []);
    if (!list.length) return;
    this.tiles.set(id, list);
    for (const t of list)
      this.forCells(t, (k) => {
        const cell = this.grid.get(k);
        if (cell) cell.push(t);
        else this.grid.set(k, [t]);
      });
  }

  removeTile(id: string): void {
    for (const t of this.tiles.get(id) ?? [])
      this.forCells(t, (k) => {
        const cell = this.grid.get(k)!.filter((q) => q !== t);
        if (cell.length) this.grid.set(k, cell);
        else this.grid.delete(k);
      });
    this.tiles.delete(id);
  }

  /** How much the ground at (x, z), whose height without them is `y`, is lifted, m. */
  liftAt(x: number, z: number, y: number): number {
    if (!this.on) return 0;
    let best = 0;
    for (const t of this.grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      const lift = liftOf(t, x, z);
      if (lift <= best) continue;
      const road = this.roadUnder(t);
      if (road !== undefined && Math.abs(road - y) < SAME_LEVEL) best = lift;
    }
    return best;
  }

  /** The height of the road that a table lies on: the nearest one that runs its way, not in a tunnel. */
  private roadUnder(t: SpeedTable): number | undefined {
    if (t.road !== undefined) return t.road;
    let near = Infinity;
    this.roads.forEachNear(t.x, t.z, 1, (s) => {
      if (s.surface !== 'paved' || s.tunnel || Math.abs((s.bx - s.ax) * t.ux + (s.bz - s.az) * t.uz) < 0.9 * s.length) return;
      const hit = RoadNetwork.project(s, t.x, t.z);
      if (hit.distance >= Math.min(near, s.half)) return;
      near = hit.distance;
      t.road = this.roads.heightOn(s, hit.t);
    });
    return t.road;
  }

  /** Those within `r` m of one of the eyes whose road is loaded, the nearest first. */
  near(eyes: readonly Eye[], r: number): SpeedTable[] {
    const far = (t: SpeedTable): number => nearestEye(eyes, t.x, t.z);
    return [...this.tiles.values()].flat().filter((t) => far(t) < r && this.roadUnder(t) !== undefined).sort((a, b) => far(a) - far(b));
  }
}

// ------------------------------------------------------------------ drawing

/** The asphalt is drawn this far above what the wheels roll on, m, as the road is; the marks a little higher. */
const ASPHALT = 0.036;
const PAINT = 0.05;
/** Between the points of the surface: at most this far apart, m, and so many on a ramp. */
const STEP = 1.5;
const RAMP_STEPS = 6;
/** The marks: three triangles, each at most this wide, m, on so much of the ramp. */
const MARK = { count: 3, width: 0.55, from: 0.12, to: 0.88 } as const;
/** So many are laid on the road in one frame. */
const LAID_PER_FRAME = 3;
const REFRESH = 25;

/** Places from −half to half: steps on the slopes at both ends, and at most `STEP` m between them. */
function places(half: number, slope: number, steps: number): number[] {
  const up = Array.from({ length: steps + 1 }, (_, i) => -half + (slope * i) / steps);
  const flat = 2 * (half - slope);
  const n = Math.ceil(flat / STEP);
  const between = Array.from({ length: Math.max(0, n - 1) }, (_, i) => -half + slope + (flat * (i + 1)) / n);
  const down = up.map((v) => -v).reverse();
  return [...up, ...between, ...(flat < 1e-6 ? down.slice(1) : down)];
}

/** Lays a table on the road as it is now. */
function lay(t: SpeedTable, tables: SpeedTables, ground: (x: number, z: number, y: number) => number | undefined): { asphalt: Piece; marks: Piece } {
  const at = (e: number, u: number): [number, number] => [t.x + t.ux * e + t.uz * u, t.z + t.uz * e - t.ux * u];
  const height = (x: number, z: number): number => ground(x, z, t.road!) ?? t.road! + liftOf(t, x, z);
  /** Another one is higher there: that one is drawn. */
  const under = (x: number, z: number): boolean => tables.liftAt(x, z, t.road!) > liftOf(t, x, z) + 1e-3;
  const asphalt: Piece = { points: [], index: [] };
  const rows = places(t.along, t.ramp, RAMP_STEPS);
  const columns = places(t.across, Math.min(SIDE, t.across), 3);
  const hidden: boolean[] = [];
  for (const e of rows)
    for (const u of columns) {
      const [x, z] = at(e, u);
      asphalt.points.push(x, height(x, z) + ASPHALT, z);
      hidden.push(under(x, z));
    }
  const n = columns.length;
  for (let i = 0; i + 1 < rows.length; i++)
    for (let j = 0; j + 1 < n; j++) {
      const [a, b, c, d] = [i * n + j, i * n + j + 1, (i + 1) * n + j, (i + 1) * n + j + 1];
      if (![a, b, c, d].every((k) => hidden[k])) asphalt.index.push(a, c, b, b, c, d);
    }
  const marks: Piece = { points: [], index: [] };
  for (const way of [1, -1]) {
    // seen by who drives over it `way`: up this ramp, on the right half, in the middle where the road has one lane
    const lane = t.across > 2 ? t.across / 2 : 0;
    const width = Math.min(MARK.width, (2 * (lane ? lane : t.across) - 2 * SIDE - 0.2) / MARK.count);
    if (width < 0.15) continue;
    const e = (f: number): number => way * (-t.along + t.ramp * f);
    if (under(...at(e(0.7), -way * lane))) continue;
    for (let k = 0; k < MARK.count; k++) {
      const middle = -way * lane + (k - (MARK.count - 1) / 2) * width;
      const steps = 4;
      const first = marks.points.length / 3;
      for (let i = 0; i <= steps; i++) {
        const f = MARK.from + ((MARK.to - MARK.from) * i) / steps;
        const half = 0.46 * width * (1 - i / steps);
        for (const u of [middle - half, middle + half]) {
          const [x, z] = at(e(f), u);
          marks.points.push(x, height(x, z) + PAINT, z);
        }
        if (!i) continue;
        const [a, b, c, d] = [2 * i - 2, 2 * i - 1, 2 * i, 2 * i + 1].map((v) => first + v) as [number, number, number, number];
        // (facing up, whichever way it points)
        marks.index.push(...(way > 0 ? [a, c, b] : [a, b, c]));
        // (at the tip both points are one)
        if (i < steps) marks.index.push(...(way > 0 ? [b, c, d] : [b, d, c]));
      }
    }
  }
  return { asphalt, marks };
}

/** Some pieces as one geometry. */
function joined(pieces: readonly Piece[]): BufferGeometry {
  const points = new Float32Array(pieces.reduce((s, p) => s + p.points.length, 0));
  const index = new Uint32Array(pieces.reduce((s, p) => s + p.index.length, 0));
  let [v, i] = [0, 0];
  for (const p of pieces) {
    points.set(p.points, v * 3);
    for (const k of p.index) index[i++] = v + k;
    v += p.points.length / 3;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(points, 3));
  g.setIndex(new BufferAttribute(index, 1));
  g.computeVertexNormals();
  return g;
}

export class SpeedTableLayer {
  readonly root = new Group();
  private readonly tables: SpeedTables;
  private readonly roads: RoadNetwork;
  private readonly asphalt: Mesh;
  private readonly marks: Mesh;
  private shown: SpeedTable[] = [];
  private readonly last = { eyes: new LastEyes(), reach: 0, version: -1 };

  /** `road`: the material of the roads; `adopt` patches the marks' own like the rest of the world (lighting.ts). */
  constructor(tables: SpeedTables, roads: RoadNetwork, road: Material, adopt?: (m: Material) => void) {
    this.tables = tables;
    this.roads = roads;
    this.root.name = 'speed-tables';
    still(this.root);
    const paint = new MeshLambertMaterial({ color: 0xc8c8c2, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, name: 'speed-table-marks' });
    adopt?.(paint);
    this.asphalt = new Mesh(new BufferGeometry(), road);
    // after the roads, which it lies on; both are drawn without writing depth
    this.asphalt.renderOrder = 0.5;
    this.marks = new Mesh(new BufferGeometry(), paint);
    for (const [name, m] of [['asphalt', this.asphalt], ['marks', this.marks]] as const) {
      m.name = `speed-table-${name}`;
      m.matrixAutoUpdate = false;
      m.receiveShadow = true;
      this.root.add(m);
    }
    this.root.visible = false;
  }

  /** How many are drawn. */
  get count(): number {
    return this.root.visible ? this.shown.length : 0;
  }

  /** Draws those around the cameras; a few are laid each time, the nearest first. `version` changes when roads or tables are loaded. */
  update(eyes: readonly Eye[], reach: number, version: number): void {
    if (!this.tables.on) {
      this.root.visible = false;
      this.last.version = -1;
      return;
    }
    const { last } = this;
    if (version === last.version && reach === last.reach && !last.eyes.moved(eyes, REFRESH)) return;
    const near = this.tables.near(eyes, reach);
    let left = LAID_PER_FRAME;
    let waits = false;
    for (const t of near) {
      // (the roads around it can still come, or go)
      const fits = [-1, 0, 1].map((k) => this.heightAt(t.x + t.ux * k * t.along, t.z + t.uz * k * t.along, t.road!)?.toFixed(3)).join();
      if (t.drawn?.fits === fits) continue;
      if (left-- > 0) t.drawn = { fits, ...lay(t, this.tables, (x, z, y) => this.heightAt(x, z, y)) };
      else waits = true;
    }
    if (!waits) {
      last.eyes.take(eyes);
      Object.assign(last, { reach, version });
    }
    this.shown = near.filter((t) => t.drawn);
    this.root.visible = this.shown.length > 0;
    for (const m of [this.asphalt, this.marks]) m.geometry.dispose();
    const ground = joined(this.shown.map((t) => t.drawn!.asphalt));
    const count = ground.getAttribute('position').count;
    // the plain asphalt of a junction: no lines, and no verge as it ends at the road's own
    ground.setAttribute('vtRoadUv', new BufferAttribute(new Float32Array(count * 2), 2));
    const style = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) style.set([9, ROAD_STYLE_CODES.junction * 4], i * 4);
    ground.setAttribute('vtRoadStyle', new BufferAttribute(style, 4));
    this.asphalt.geometry = ground;
    this.marks.geometry = joined(this.shown.map((t) => t.drawn!.marks));
  }

  private heightAt(x: number, z: number, y: number): number | undefined {
    return this.roads.groundAt(x, z, y, y);
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const m of [this.asphalt, this.marks]) m.geometry.dispose();
    (this.marks.material as Material).dispose();
  }
}
