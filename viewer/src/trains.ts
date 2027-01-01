/**
 * The trains of a world package: a regional train that waits at the station nearest the player, a long one at the
 * nearest station with room for it, and those on their way. A train is a place on its route and a run (train-motion.ts):
 * out of sight it costs a few sums a frame. All cars of one shape are one instanced draw call for each level of detail.
 */
import { DynamicDrawUsage, Group, InstancedMesh, Matrix4, Sphere, Vector3, type Material } from 'three';
import type { CollisionWorld } from './collider.ts';
import { placeOn, RAIL_TOP, sinkAt, type Place, type RailNet } from './rail-paths.ts';
import { besideWay, extended, inTunnel, routeThrough, turnedRoute, speedLimit, standAt, type Route } from './rail-routes.ts';
import { brakeAt, motionAt, runOver, type MotionRules, type Run } from './train-motion.ts';
import { buildTrainModel, disposeTrainModels, trainMaterial, trainModel, type TrainKind, type TrainModel } from './train-models.ts';

/** Mean speeding up and braking, m/s², top speed, m/s, and the wait at a stop, s. */
const RULES: Record<TrainKind, Omit<MotionRules, 'limit'> & { top: number }> = {
  regional: { speedUp: 0.8, brake: 0.7, wait: 20, top: 140 / 3.6 },
  'long-distance': { speedUp: 0.5, brake: 0.55, wait: 30, top: 160 / 3.6 },
};
/** What a train does when it has to stop now, m/s². */
const STOP_NOW = 1.2;
/** Trains wait at stations within this of the player, and go again beyond a little more, m. */
const PARK_WITHIN = 3000;
/** No train goes away while somebody is this near, m: not only the one whom the trains wait for. */
const STAYS_WITHIN = 1000;
/** The nearest stations are looked for again after the player moved this far, m. */
const LOOK_AGAIN = 150;
/** The simple shape stands beyond this, and nothing beyond the second, m. */
const FAR = 220;
const GONE = 4500;
/** Half the width of a car and its height, m. */
const HALF_WIDTH = 1.45;
export const TRAIN_HEIGHT = 4.3;
/** A train this near to the middle of a way stands in it, m. */
const WAY = 2 * HALF_WIDTH + 0.3;
/** A train goes on only to a place that is further away than this, m. */
const NEXT = 60;
/** The instances are placed relative to a corner of a grid this wide (single floats are too coarse far from the origin), m. */
const CELL = 2048;

interface Car {
  x: number;
  y: number;
  z: number;
  /** Unit, to the front of the train, in space. */
  dx: number;
  dy: number;
  dz: number;
  half: number;
  hidden: boolean;
}

export class Train {
  readonly kind: TrainKind;
  readonly model: TrainModel;
  route: Route;
  /** The middle of the train on the way. */
  s: number;
  /** m/s, along the way. */
  v = 0;
  run: Run | undefined;
  /** When the run began. */
  since = 0;
  /** The way it goes, or went last. */
  dir: 1 | -1 = 1;
  /** Turns round at the end of its way, stops nowhere else, and looks out for no other train (the test trains). */
  readonly shuttle: boolean;
  /** It has been started once: it stays where it stops. */
  used = false;
  /** It stops as soon as it can: the run ends there, whatever comes. */
  braking = false;
  /** When somebody last went with it: it stays, also far from the one whom the trains wait for. */
  riddenAt = -Infinity;
  /** From front to back: the front is towards growing `s`. */
  readonly cars: Car[];
  placed = NaN;

  constructor(kind: TrainKind, route: Route, s: number, shuttle = false) {
    this.kind = kind;
    this.model = trainModel(kind);
    this.route = route;
    this.s = s;
    this.shuttle = shuttle;
    this.cars = this.model.cars.map((c) => ({ x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0, half: c.length / 2, hidden: false }));
  }

  get moving(): boolean {
    return !!this.run;
  }

  /** The place of the end in the direction `dir`, on the rails. */
  end(dir: 1 | -1, out?: Place): Place {
    return placeOn(this.route, this.s + (dir * this.model.length) / 2, out);
  }

  /** Puts the cars on the rails: each stands with both ends on its own place of the way. */
  place(): void {
    if (this.placed === this.s) return;
    this.placed = this.s;
    let at = this.s + this.model.length / 2;
    placeOn(this.route, at, a);
    a.y -= sinkAt(this.route.spans, at);
    let dark = inTunnel(this.route, at);
    for (const c of this.cars) {
      at -= c.half * 2;
      placeOn(this.route, at, b);
      b.y -= sinkAt(this.route.spans, at);
      const darkBack = inTunnel(this.route, at);
      const l = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) || 1;
      c.x = (a.x + b.x) / 2;
      c.y = (a.y + b.y) / 2 + RAIL_TOP;
      c.z = (a.z + b.z) / 2;
      c.dx = (a.x - b.x) / l;
      c.dy = (a.y - b.y) / l;
      c.dz = (a.z - b.z) / l;
      c.hidden = dark && darkBack;
      dark = darkBack;
      Object.assign(a, b);
    }
  }
}

const a: Place = { x: 0, y: 0, z: 0, dx: 1, dz: 0, slope: 0 };
const b: Place = { ...a };
const probe: Place = { ...a };
const matrix = new Matrix4();

/** A train of a picture that is opened: its middle on the rails and the way its front looks (a unit vector in plan). */
export interface TrainPlace {
  kind: TrainKind;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  /** m/s. */
  speed: number;
}
/** A train of a picture is put on rails that are this near, m. */
const ON_RAILS = 4;

export class Trains implements CollisionWorld {
  readonly root = new Group();
  readonly list: Train[] = [];
  /** Off: no trains, and no work. */
  enabled = true;
  private net: RailNet | undefined;
  private readonly material: Material;
  private readonly meshes = new Map<string, InstancedMesh>();
  private readonly looked = { x: Infinity, z: Infinity };
  /** The cameras when the trains were last drawn, and whether something moved since. */
  private readonly drawn = { eyes: [] as Vector3[], moved: true };
  /** The kinds whose shapes are all built. */
  private readonly ready = new Set<TrainKind>();
  /** While a picture is opened: the trains of the game, and those of the picture that have no rails yet. */
  private picture: { own: Train[]; waiting: TrainPlace[] } | undefined;
  private now = 0;
  private lastGuard = 0;

  constructor(prepare: (m: Material) => void) {
    this.root.name = 'trains';
    this.material = trainMaterial();
    prepare(this.material);
  }

  /** New tracks (the first, or a neighbouring block joined): the trains keep their places, their ways may go on further. */
  setNet(net: RailNet): void {
    this.net = net;
    this.looked.x = Infinity;
    for (const t of [...this.list, ...(this.picture?.own ?? [])]) this.reroute(t, net);
    this.placePicture();
  }

  /** The trains of a picture that is opened, in place of those of the game, which stay as they are; undefined: the game's own again. */
  showPicture(places: readonly TrainPlace[] | undefined): void {
    const own = this.picture?.own ?? [...this.list];
    this.picture = places && { own, waiting: [...places] };
    this.list.splice(0, Infinity, ...(places ? [] : own));
    this.drawn.moved = true;
    this.placePicture();
  }

  /** How many trains of the picture have no rails at their place. */
  get pictureMissing(): number {
    return this.picture?.waiting.length ?? 0;
  }

  private placePicture(): void {
    const { net, picture } = this;
    if (!net || !picture) return;
    picture.waiting = picture.waiting.filter((p) => {
      let best: { track: number; s: number; d: number } | undefined;
      for (const [track, { x, y, z, s }] of net.tracks.entries())
        for (let i = 0; i < x.length - 1; i++) {
          const [ax, ay, az] = [x[i]!, y[i]!, z[i]!];
          const [bx, by, bz] = [x[i + 1]! - ax, y[i + 1]! - ay, z[i + 1]! - az];
          const k = Math.max(0, Math.min(1, ((p.x - ax) * bx + (p.z - az) * bz) / (bx * bx + bz * bz || 1)));
          const d = Math.hypot(ax + bx * k - p.x, ay + by * k - p.y, az + bz * k - p.z);
          if (d < (best?.d ?? ON_RAILS)) best = { track, s: s[i]! + (s[i + 1]! - s[i]!) * k, d };
        }
      if (!best) return true;
      let route = routeThrough(net, best.track, best.s);
      placeOn(route, route.start, probe);
      if (probe.dx * p.dx + probe.dz * p.dz < 0) route = turnedRoute(net, route);
      const t = new Train(p.kind, route, route.start);
      t.v = p.speed;
      this.list.push(t);
      this.drawn.moved = true;
      return false;
    });
  }

  /** Its way stays, and goes on where new tracks lie at its ends. */
  private reroute(t: Train, net: RailNet): void {
    const more = extended(net, t.route);
    if (!more) return;
    const { route, shift } = more;
    const last = t.run?.legs[motionAt(t.run, this.now - t.since).leg];
    if (t.run && last) {
      const legs = t.run.legs.slice(0, t.run.legs.indexOf(last) + 1).map((l) => ({ ...l, from: l.from + shift, to: l.to + shift }));
      const after = last.t + last.speedUp + last.even + last.brake + RULES[t.kind].wait;
      // (one that brakes stands then)
      const rest = t.braking ? [] : this.runFrom(t, last.to + shift, t.dir, route).legs;
      t.run = { legs: [...legs, ...rest.map((l) => ({ ...l, t: l.t + after }))] };
    }
    t.route = route;
    t.s += shift;
    t.placed = NaN;
  }

  /** The stations with room for a train on its way from a place, in their order, and where it stands there. */
  private stopsFrom(t: Train, from: number, dir: 1 | -1, route: Route): { name: string; at: number }[] {
    const stops: { name: string; at: number }[] = [];
    for (const stop of dir > 0 ? route.stops : [...route.stops].reverse()) {
      const at = standAt(route, stop, t.model.length);
      if (at !== undefined && (at - (stops.at(-1)?.at ?? from)) * dir > NEXT) stops.push({ name: stop.name, at });
    }
    return stops;
  }

  private runFrom(t: Train, s: number, dir: 1 | -1, route = t.route): Run {
    const stops = t.shuttle ? [] : this.stopsFrom(t, s, dir, route).map(({ at }) => at);
    const end = lastPlace(route, dir, t.model.length);
    if ((end - (stops.at(-1) ?? s)) * dir > NEXT) stops.push(end);
    const rules = RULES[t.kind];
    return runOver(s, stops, { ...rules, limit: (from, to) => speedLimit(route, from, to, rules.top) });
  }

  /** Lets a train go in a direction; false where its way ends here. */
  start(t: Train, dir: 1 | -1): boolean {
    const run = this.runFrom(t, t.s, dir);
    if (!run.legs.length) return false;
    t.run = run;
    t.since = this.now;
    t.dir = dir;
    t.used = true;
    t.braking = false;
    if (!t.shuttle) this.clearWay();
    return true;
  }

  /** Lets a train that stands go on; at the end of its way back again. False where it can do neither. */
  goOn(t: Train): boolean {
    return this.start(t, t.dir) || this.start(t, -t.dir as 1 | -1);
  }

  stop(t: Train): void {
    // (once: a brake that begins again and again is weak first and hard at last)
    if (!t.run || t.braking) return;
    t.braking = true;
    t.run = brakeAt(t.run, this.now - t.since, STOP_NOW);
    t.since = this.now;
  }

  /** Whether a train has a way to go in a direction. */
  canGo(t: Train, dir: 1 | -1): boolean {
    return (lastPlace(t.route, dir, t.model.length) - t.s) * dir > NEXT;
  }

  /** The station where a train that stands would stop next in a direction; undefined: none on its way. */
  nextStop(t: Train, dir: 1 | -1): string | undefined {
    return this.stopsFrom(t, t.s, dir, t.route)[0]?.name;
  }

  /** The station where a train on its way stops next, or would when it goes on; undefined: none before the end of its line. */
  destination(t: Train): string | undefined {
    if (!t.run || t.braking) return this.nextStop(t, t.dir);
    const m = motionAt(t.run, this.now - t.since);
    const leg = t.run.legs[m.leg];
    // (it waits after a leg)
    const to = (leg && m.standing && m.s === leg.to ? (t.run.legs[m.leg + 1] ?? leg) : leg)?.to;
    return to === undefined ? undefined : t.route.stops.find((stop) => Math.abs((standAt(t.route, stop, t.model.length) ?? Infinity) - to) < 1)?.name;
  }

  /** `now` in s; `eyes`: the cameras; `player`: whom the waiting trains are for. */
  update(now: number, eyes: readonly Vector3[], player: { x: number; z: number }): void {
    this.now = now;
    this.root.visible = this.enabled;
    if (!this.enabled || !this.net) return;
    if (this.picture) return this.draw(eyes);
    if (Math.hypot(player.x - this.looked.x, player.z - this.looked.z) > LOOK_AGAIN) {
      Object.assign(this.looked, { x: player.x, z: player.z });
      this.park(player, eyes);
    }
    for (const t of this.list) {
      if (!t.run) continue;
      const m = motionAt(t.run, now - t.since);
      if (t.run.legs.length) t.s = m.s;
      t.v = m.v;
      this.drawn.moved = true;
      if (!m.done) continue;
      t.run = undefined;
      if (t.shuttle) this.start(t, -t.dir as 1 | -1);
    }
    if (now - this.lastGuard > 0.5) {
      this.lastGuard = now;
      for (const t of this.list) if (t.run && !t.shuttle && Math.abs(t.v) > 1 && this.blocked(t)) this.stop(t);
    }
    this.draw(eyes);
  }

  /** Whether another train stands or goes on the way within the distance to stop. */
  private blocked(t: Train): boolean {
    const dir = Math.sign(t.v);
    const reach = (t.v * t.v) / (2 * STOP_NOW) + 40;
    const front = t.s + (dir * t.model.length) / 2;
    const others = this.list.filter((o) => o !== t && Math.hypot(o.cars[0]!.x - t.cars[0]!.x, o.cars[0]!.z - t.cars[0]!.z) < reach + 800);
    if (!others.length) return false;
    for (let d = 5; d < reach; d += 8) {
      placeOn(t.route, front + dir * d, probe);
      for (const o of others) for (const c of o.cars) if (Math.abs(c.y - probe.y) < 4 && beside(c, probe.x, probe.z, 5, 1.4)) return true;
    }
    return false;
  }

  /** Whether a waiting train stands in the way of one that has been started: on the way ahead of it, or on both sides of it while it stands. */
  private inTheWay(t: Train): boolean {
    t.place();
    const places = t.cars.flatMap((c) => [-1, -0.5, 0, 0.5, 1].map((k) => ({ x: c.x + c.dx * c.half * k, y: c.y - RAIL_TOP + c.dy * c.half * k, z: c.z + c.dz * c.half * k })));
    return this.list.some((o) => o !== t && !o.shuttle && o.used && besideWay(o.route, o.moving && o.dir > 0 ? o.s : -Infinity, o.moving && o.dir < 0 ? o.s : Infinity, places, WAY));
  }

  /** Takes away the waiting trains that stand in the way of others: a ride would end there for good. */
  private clearWay(): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i]!;
      if (t.used || t.shuttle || !this.inTheWay(t)) continue;
      this.list.splice(i, 1);
      this.drawn.moved = true;
    }
  }

  /** Puts the waiting trains at the stations nearest the player, and takes away those left behind. */
  private park(player: { x: number; z: number }, eyes: readonly { x: number; z: number }[]): void {
    const net = this.net!;
    const far = (t: Train, d: number): boolean => {
      placeOn(t.route, t.s, probe);
      const from = (p: { x: number; z: number }): number => Math.hypot(probe.x - p.x, probe.z - p.z);
      return from(player) > d && eyes.every((e) => from(e) > STAYS_WITHIN);
    };
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i]!;
      if (!t.moving && !t.shuttle && this.now - t.riddenAt > 2 && far(t, PARK_WITHIN * (t.used ? 2 : 1.3))) this.list.splice(i, 1);
    }
    this.clearWay();
    const near = net.stations
      .map((station) => {
        const at = placeOn(net.tracks[station.stops[0]!.track]!, station.stops[0]!.at);
        return { station, d: Math.hypot(at.x - player.x, at.z - player.z) };
      })
      .filter((s) => s.d < PARK_WITHIN)
      .sort((p, q) => p.d - q.d);
    for (const kind of ['long-distance', 'regional'] as const) {
      // one that waits, and none that is on its way, holds the place of its kind
      if (this.list.some((t) => t.kind === kind && !t.shuttle && !t.used)) continue;
      const { length } = trainModel(kind);
      const found = (() => {
        for (const { station } of near) {
          const stops = station.stops.filter((s) => net.tracks[s.track]!.kind === 'main' && !net.tracks[s.track]!.narrow);
          // the regional train takes the shortest platform, and leaves the long ones
          stops.sort((p, q) => (p.platform ? p.platform[1] - p.platform[0] : 1e4) - (q.platform ? q.platform[1] - q.platform[0] : 1e4));
          for (const s of stops) {
            // (first only the way around the station)
            const route = routeThrough(net, s.track, s.at, 1000);
            const stop = route.stops.find((q) => q.name === station.name && Math.abs(q.at - route.start) < 500);
            // (measured on the way: at the border of two blocks each has a part of the platform)
            if (kind === 'long-distance' && !(stop?.platform && stop.platform[1] - stop.platform[0] >= length)) continue;
            const at = stop && standAt(route, stop, length);
            if (at === undefined || inTunnel(route, at - length / 2) || inTunnel(route, at + length / 2)) continue;
            // it would close the road at a level crossing
            if (route.spans.some(([from, to, on]) => on === 'street' && to > at - length / 2 - 5 && from < at + length / 2 + 5)) continue;
            const whole = routeThrough(net, s.track, s.at);
            const t = new Train(kind, whole, whole.start + at - route.start);
            t.place();
            if (!this.touches(t) && !this.inTheWay(t)) return t;
          }
        }
        return undefined;
      })();
      if (found) this.list.push(found);
    }
    this.drawn.moved = true;
  }

  private touches(t: Train): boolean {
    return this.list.some((o) => o.cars.some((c) => t.cars.some((d) => Math.abs(c.y - d.y) < 4 && beside(c, d.x, d.z, d.half + 15, 1.6))));
  }

  /** Puts `count` trains on the tracks nearest a place, all under way (performance tests; 0 takes them away). */
  test(count: number, at: { x: number; z: number }): number {
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i]!.shuttle || count) this.list.splice(i, 1);
    this.drawn.moved = true;
    if (!count) this.looked.x = Infinity;
    if (!count || !this.net) return 0;
    const net = this.net;
    const places: { track: number; s: number; d: number }[] = [];
    for (const [track, t] of net.tracks.entries()) {
      if (t.kind !== 'main' || t.narrow) continue;
      for (let s = 100; s < t.length - 100; s += 60) {
        placeOn(t, s, probe);
        const d = Math.hypot(probe.x - at.x, probe.z - at.z);
        if (d < 4000 && !inTunnel(t, s)) places.push({ track, s, d });
      }
    }
    places.sort((p, q) => p.d - q.d);
    for (const p of places) {
      if (this.list.length >= count) break;
      const kind: TrainKind = this.list.length % 2 ? 'regional' : 'long-distance';
      const route = routeThrough(net, p.track, p.s);
      const { length } = trainModel(kind);
      if (route.start < length || route.length - route.start < length) continue;
      const t = new Train(kind, route, route.start, true);
      t.place();
      if (this.touches(t)) continue;
      this.list.push(t);
      this.start(t, route.length > 2 * route.start ? 1 : -1);
    }
    return this.list.length;
  }

  private draw(eyes: readonly Vector3[]): void {
    const d = this.drawn;
    // the shapes are built one a frame, and a train shows when its own are there
    const next = this.list.find((t) => !this.ready.has(t.kind))?.kind;
    if (next && buildTrainModel(next)) {
      this.ready.add(next);
      d.moved = true;
    }
    // nothing moved, and the cameras hardly: the instances are right as they are
    if (!d.moved && eyes.length === d.eyes.length && eyes.every((eye, i) => eye.distanceTo(d.eyes[i]!) < 10)) return;
    d.moved = false;
    d.eyes.length = Math.min(d.eyes.length, eyes.length);
    eyes.forEach((eye, i) => (d.eyes[i] ??= new Vector3()).copy(eye));
    // (near a camera, so the numbers stay small and exact)
    const eye = eyes[0]!;
    this.root.position.set(Math.round(eye.x / CELL) * CELL, 0, Math.round(eye.z / CELL) * CELL);
    const { x: ox, z: oz } = this.root.position;
    const counts = new Map<InstancedMesh, number>();
    for (const t of this.list) {
      t.place();
      if (!this.ready.has(t.kind)) continue;
      for (const [i, c] of t.cars.entries()) {
        let dist = Infinity;
        for (const e of eyes) dist = Math.min(dist, Math.hypot(c.x - e.x, c.y - e.y, c.z - e.z));
        if (c.hidden || dist > GONE) continue;
        const { shape, reversed } = t.model.cars[i]!;
        const mesh = this.mesh(t, shape, dist < FAR ? 'near' : 'far');
        const n = counts.get(mesh) ?? 0;
        if (n >= mesh.instanceMatrix.count) continue;
        counts.set(mesh, n + 1);
        const f = reversed ? -1 : 1;
        const [dx, dy, dz] = [c.dx * f, c.dy * f, c.dz * f];
        const h = Math.hypot(dx, dz) || 1;
        // x forward, z to the right and level, y = z × x
        matrix.set(dx, (-dx * dy) / h, -dz / h, c.x - ox, dy, h, 0, c.y, dz, (-dz * dy) / h, dx / h, c.z - oz, 0, 0, 0, 1);
        mesh.setMatrixAt(n, matrix);
      }
    }
    for (const mesh of this.meshes.values()) {
      mesh.count = counts.get(mesh) ?? 0;
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private mesh(t: Train, shape: number, level: 'near' | 'far'): InstancedMesh {
    const key = `${t.kind}/${shape}/${level}`;
    let m = this.meshes.get(key);
    if (!m) {
      m = new InstancedMesh(t.model.shapes[shape]![level], this.material, 128);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.name = key;
      // (the trains spread over kilometres: always in view)
      m.boundingSphere = new Sphere(undefined, 1e9);
      m.castShadow = level === 'near';
      m.receiveShadow = true;
      this.meshes.set(key, m);
      this.root.add(m);
    }
    return m;
  }

  groundAt(): number | undefined {
    return undefined;
  }

  /** Out of the side or the end of the car a capsule is in, whichever is nearer. */
  pushOut(bottom: Vector3, top: Vector3, radius: number): { x: number; z: number } | undefined {
    if (!this.enabled) return undefined;
    const [cx, cz] = [(bottom.x + top.x) / 2, (bottom.z + top.z) / 2];
    for (const t of this.list) {
      for (const [i, c] of t.cars.entries()) {
        if (c.hidden || Math.abs(c.x - cx) > 30 || Math.abs(c.z - cz) > 30) continue;
        if (Math.max(bottom.y, top.y) + radius < c.y || Math.min(bottom.y, top.y) - radius > c.y + TRAIN_HEIGHT) continue;
        const h = Math.hypot(c.dx, c.dz) || 1;
        const [ux, uz] = [c.dx / h, c.dz / h];
        const along = (cx - c.x) * ux + (cz - c.z) * uz;
        const side = (cz - c.z) * ux - (cx - c.x) * uz;
        const outEnd = c.half + radius - Math.abs(along);
        const outSide = HALF_WIDTH + radius - Math.abs(side);
        if (outEnd <= 0 || outSide <= 0) continue;
        // between two cars there is no way out
        const atEnd = (i === 0 && along > 0) || (i === t.cars.length - 1 && along < 0);
        if (atEnd && outEnd < outSide) return { x: ux * Math.sign(along) * outEnd, z: uz * Math.sign(along) * outEnd };
        const k = side < 0 ? -outSide : outSide;
        return { x: -uz * k, z: ux * k };
      }
    }
    return undefined;
  }

  dispose(): void {
    for (const m of this.meshes.values()) m.removeFromParent().dispose();
    this.meshes.clear();
    this.material.dispose();
    disposeTrainModels();
    this.list.length = 0;
    this.picture = undefined;
  }
}

/** The last place where the middle of a train can stand in a direction. */
const lastPlace = (route: Route, dir: 1 | -1, length: number): number => (dir > 0 ? route.length - length / 2 - 5 : length / 2 + 5);

/** Whether (x, z) lies within `ends` m of a car's ends and `side` m of its middle line. */
function beside(c: Car, x: number, z: number, ends: number, side: number): boolean {
  const h = Math.hypot(c.dx, c.dz) || 1;
  const along = ((x - c.x) * c.dx + (z - c.z) * c.dz) / h;
  return Math.abs(along) < c.half + ends && Math.abs(((z - c.z) * c.dx - (x - c.x) * c.dz) / h) < side;
}
