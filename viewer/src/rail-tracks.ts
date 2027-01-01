/**
 * The railway tracks in 3D, drawn from the rail paths (rail-paths.ts): a ballast bed whose texture has the sleepers,
 * two rails near the camera, and a concrete deck on bridges. Tracks in tunnels are not drawn.
 *
 * The tracks are cut into square tiles. A tile within `REACH.bed` has one mesh for its beds (and one for its decks), and
 * within `REACH.rails` one more for the rails: about 10 to 20 draw calls on an open line. Tiles are made at most one per
 * frame, and nothing is looked at while the camera stays within `REFRESH` m.
 */
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshLambertMaterial, MeshPhongMaterial, SRGBColorSpace, type DataTexture, type Material } from 'three';
import { LastEyes, type Eye } from './eyes.ts';
import type { Quality } from './graphics.ts';
import { tilingTexture } from './procedural.ts';
import { bedRow, REPEAT } from './rail-bed.ts';
import { partsOf, placeOn, RAIL_TOP, sinkAt, spanAt, type Place, type RailNet, type Track } from './rail-paths.ts';
import { mirrorSky } from './sky-mirror.ts';
import { still } from './still.ts';

/** The top of the ballast over the path (the ground at the track), m; the rails' is `RAIL_TOP`. Before a street both come down. */
export const BALLAST_TOP = 0.2;

/** The side of a tile, m. */
export const TILE = 256;
const REFRESH = 16;
/** The side of the texture of the beds, and the time in one frame for drawing it, ms. */
const BED_TEXELS = 512;
const TEXTURE_MS = 3;
/** How far the beds and the rails are drawn, m. */
const REACH: Record<Quality, { bed: number; rails: number }> = {
  lowest: { bed: 500, rails: 80 },
  low: { bed: 900, rails: 120 },
  medium: { bed: 1600, rails: 200 },
  high: { bed: 2200, rails: 300 },
};
/** Longest part of a bed, m, so that each lies in one tile. */
const PART = 32;

/** The bed: half its width at the top and at the foot, and the depth of its foot under the path (into the ground), m. */
const BED = { top: 1.65, foot: 2.6, depth: 0.45 } as const;
/** The deck of a bridge: half its width, and its underside under the path, m. */
const DECK = { half: 2.3, depth: 1.1 } as const;
/** No grass this near to the middle of a track, m: beyond it the ballast is under the ground. */
export const BALLAST_HALF = 2.4;
/** A rail: half the width of its head, its web and its foot, and how high its foot is over the ballast and its head down from the top, m. */
const RAIL = { half: 0.036, web: 0.014, foot: 0.07, rise: 0.035, head: 0.04 } as const;
/** The trains keep the top of a rail bright; the rest is brown with rust, darker under the head. Linear. */
const STEEL = { top: [0.4, 0.41, 0.42], side: [0.14, 0.088, 0.06], web: [0.075, 0.045, 0.031], foot: [0.16, 0.1, 0.068] } as const;
/** In a street each rail lies in a strip of concrete, a groove for the wheels beside it: how wide the groove, the flat part and the edge that goes down into the ground are, and how far that goes down from the top, m. */
const STRIP = { groove: 0.045, flat: 0.1, edge: 0.34, under: 0.006, depth: 0.12 } as const;
const CONCRETE = { flat: [0.215, 0.207, 0.19], groove: [0.018, 0.017, 0.016] } as const;
const GAUGE = 1.435;
const NARROW_GAUGE = 1;

interface Part {
  track: Track;
  from: number;
  to: number;
  on: 'bridge' | 'street' | undefined;
}

export interface TrackTile {
  x: number;
  z: number;
  parts: Part[];
  bed?: Group;
  rails?: Mesh;
  /** It got more tracks since its meshes were made. */
  stale?: boolean;
}

/** The parts of the tracks outside the tunnels, by tile; `first`: only of the tracks from this one on, added to `tiles`. */
export function trackTiles(net: Pick<RailNet, 'tracks'>, tiles = new Map<string, TrackTile>(), first = 0): Map<string, TrackTile> {
  const p: Place = { x: 0, y: 0, z: 0, dx: 0, dz: 0, slope: 0 };
  for (const track of net.tracks.slice(first)) {
    for (const [a, b] of partsOf(track)) {
      const on = spanAt(track.spans, (a + b) / 2);
      if (on === 'tunnel') continue;
      const n = Math.ceil((b - a) / PART);
      for (let k = 0; k < n; k++) {
        const [from, to] = [a + ((b - a) * k) / n, a + ((b - a) * (k + 1)) / n];
        placeOn(track, (from + to) / 2, p);
        const [x, z] = [Math.floor(p.x / TILE), Math.floor(p.z / TILE)];
        const key = `${x},${z}`;
        let t = tiles.get(key);
        if (!t) tiles.set(key, (t = { x, z, parts: [] }));
        t.parts.push({ track, from, to, on });
        t.stale = true;
      }
    }
  }
  return tiles;
}

/** Collects quads along the tracks; positions from the corner of the tile. */
class Strip {
  readonly pos: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly color: number[] = [];
  readonly index: number[] = [];
  private readonly x: number;
  private readonly z: number;

  constructor(x: number, z: number) {
    this.x = x;
    this.z = z;
  }

  /** The face from (o0, h0) to (o1, h1) of the cross-section (`o` to the right of the track, `h` over the path), from `a` to `b`; seen from its left side when it is walked from 0 to 1. */
  quad(a: Place, b: Place, o0: number, h0: number, o1: number, h1: number, uv?: { u0: number; u1: number; v0: number; v1: number }, rgb?: readonly [number, number, number]): void {
    const n = this.pos.length / 3;
    const len = Math.hypot(o1 - o0, h1 - h0) || 1;
    const [no, nh] = [-(h1 - h0) / len, (o1 - o0) / len];
    for (const [p, v] of [[a, uv?.v0], [b, uv?.v1]] as const)
      for (const [o, h, u] of [[o0, h0, uv?.u0], [o1, h1, uv?.u1]] as const) {
        this.pos.push(p.x - p.dz * o - this.x, p.y + h, p.z + p.dx * o - this.z);
        this.normal.push(-p.dz * no, nh, p.dx * no);
        this.uv.push(u ?? 0, v ?? 0);
        if (rgb) this.color.push(...rgb);
      }
    this.index.push(n, n + 1, n + 3, n, n + 3, n + 2);
  }

  geometry(withUv: boolean): BufferGeometry | undefined {
    if (!this.index.length) return undefined;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
    if (withUv) g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    if (this.color.length) g.setAttribute('color', new BufferAttribute(new Float32Array(this.color), 3));
    g.setIndex(this.index);
    return g;
  }
}

/** The place of the track at `d`, as low as it lies there, but at most `most` m. */
function trackAt(track: Track, d: number, most = Infinity): Place {
  const p = placeOn(track, d);
  p.y -= Math.min(most, sinkAt(track.spans, d));
  return p;
}

/** The beds and the decks of a tile. */
export function bedGeometry(t: TrackTile): { bed?: BufferGeometry; deck?: BufferGeometry } {
  const bed = new Strip(t.x * TILE, t.z * TILE);
  const deck = new Strip(t.x * TILE, t.z * TILE);
  for (const { track, from, to, on } of t.parts) {
    if (on === 'street') continue;
    // (the ballast shows up to the road)
    const low = BALLAST_TOP - 0.03;
    const [a, b] = [trackAt(track, from, low), trackAt(track, to, low)];
    // (the texture starts again at each part, by whole repeats less: large numbers would lose their fractions)
    const v0 = (from / REPEAT) % 1;
    const v = { v0, v1: v0 + (to - from) / REPEAT };
    // the texture across: the shoulders, and the top between them; the sleepers of a narrow track are shorter, their plates nearer
    const edge = 0.5 - BED.top / (2 * BED.foot) / (track.narrow ? NARROW_GAUGE / GAUGE : 1);
    bed.quad(a, b, -BED.top, BALLAST_TOP, BED.top, BALLAST_TOP, { u0: edge, u1: 1 - edge, ...v });
    if (on === 'bridge') {
      const { half, depth } = DECK;
      const top = BALLAST_TOP + 0.12;
      for (const s of [-1, 1]) {
        const [i, o] = [s * BED.top, s * half];
        if (s < 0) deck.quad(a, b, o, top, i, top);
        else deck.quad(a, b, i, top, o, top);
        if (s < 0) deck.quad(a, b, o, -depth, o, top);
        else deck.quad(a, b, o, top, o, -depth);
      }
      deck.quad(a, b, half, -depth, -half, -depth);
    } else {
      bed.quad(a, b, -BED.foot, -BED.depth, -BED.top, BALLAST_TOP, { u0: 0, u1: edge, ...v });
      bed.quad(a, b, BED.top, BALLAST_TOP, BED.foot, -BED.depth, { u0: 1 - edge, u1: 1, ...v });
    }
  }
  const out: { bed?: BufferGeometry; deck?: BufferGeometry } = {};
  const [g, d] = [bed.geometry(true), deck.geometry(false)];
  if (g) out.bed = g;
  if (d) out.deck = d;
  return out;
}

/** The rails of a tile. */
export function railGeometry(t: TrackTile): BufferGeometry | undefined {
  const s = new Strip(t.x * TILE, t.z * TILE);
  for (const { track, from, to, on } of t.parts) {
    const [a, b] = [trackAt(track, from), trackAt(track, to)];
    const [top, foot] = [RAIL_TOP, BALLAST_TOP - 0.02];
    const { half, web, rise, head } = RAIL;
    for (const side of [-1, 1]) {
      const o = (side * ((track.narrow ? NARROW_GAUGE : GAUGE) + 2 * half)) / 2;
      if (on === 'street') {
        // from left to right; the groove lies towards the middle of the track
        const level = top - STRIP.under;
        for (const [dir, gap] of [[-1, side > 0 ? STRIP.groove : 0], [1, side < 0 ? STRIP.groove : 0]] as const) {
          const at = [half, half + gap, half + gap + STRIP.flat, half + gap + STRIP.flat + STRIP.edge].map((d) => o + dir * d);
          const faces = [
            [at[0]!, level - 0.02, at[1]!, level - 0.02, CONCRETE.groove],
            [at[1]!, level, at[2]!, level, CONCRETE.flat],
            [at[2]!, level, at[3]!, top - STRIP.depth, CONCRETE.flat],
          ] as const;
          for (const [o0, h0, o1, h1, rgb] of gap ? faces : faces.slice(1))
            if (dir > 0) s.quad(a, b, o0, h0, o1, h1, undefined, rgb);
            else s.quad(a, b, o1, h1, o0, h0, undefined, rgb);
        }
        s.quad(a, b, o - half, top, o + half, top, undefined, STEEL.top);
        continue;
      }
      s.quad(a, b, o - RAIL.foot, foot, o - web, foot + rise, undefined, STEEL.foot);
      s.quad(a, b, o - web, foot + rise, o - web, top - head, undefined, STEEL.web);
      s.quad(a, b, o - half, top - head, o - half, top, undefined, STEEL.side);
      s.quad(a, b, o - half, top, o + half, top, undefined, STEEL.top);
      s.quad(a, b, o + half, top, o + half, top - head, undefined, STEEL.side);
      s.quad(a, b, o + web, top - head, o + web, foot + rise, undefined, STEEL.web);
      s.quad(a, b, o + web, foot + rise, o + RAIL.foot, foot, undefined, STEEL.foot);
    }
  }
  return s.geometry(false);
}

/** The picture of the bed (rail-bed.ts), still empty: `REPEAT` m along the track (v) and twice `BED.foot` across (u). */
function bedTexture(anisotropy: number): DataTexture {
  const t = tilingTexture(new Uint8Array(BED_TEXELS * BED_TEXELS * 4), BED_TEXELS, anisotropy);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Distance in plan from a point to a tile. */
const distanceTo = (t: TrackTile, x: number, z: number): number => Math.hypot(Math.max(t.x * TILE - x, 0, x - (t.x + 1) * TILE), Math.max(t.z * TILE - z, 0, z - (t.z + 1) * TILE));
/** The same from the nearest eye. */
export const nearestTo = (t: TrackTile, eyes: readonly Eye[]): number => {
  let d = Infinity;
  for (let i = 0; i < eyes.length; i++) d = Math.min(d, distanceTo(t, eyes[i]!.x, eyes[i]!.z));
  return d;
};

export class RailTracks {
  readonly root = new Group();
  private readonly tiles = new Map<string, TrackTile>();
  /** How many tracks of the net the tiles have. */
  private known = 0;
  private readonly shown = new Set<TrackTile>();
  private readonly bedMat: MeshLambertMaterial;
  private readonly deckMat = new MeshLambertMaterial({ color: 0x9c978d, name: 'rail-decks' });
  private readonly railMat = new MeshPhongMaterial({ vertexColors: true, specular: 0x2a2a2a, shininess: 60, name: 'rails' });
  private readonly last = new LastEyes();
  private lastQuality = '';
  private pending = false;
  /** The rows of the texture drawn so far: a few in each frame, all of it takes over a tenth of a second. */
  private rows = 0;

  /** `adopt` gives a material the light, the haze and the snow of the world. */
  constructor(adopt: (m: Material) => void, anisotropy = 1) {
    this.root.name = 'rail-tracks';
    still(this.root);
    this.bedMat = new MeshLambertMaterial({ map: bedTexture(anisotropy), name: 'rail-beds' });
    // (only the bright top mirrors the sky)
    mirrorSky(this.railMat, 0.3, 0.8, 'step(0.3, vColor.g)');
    for (const m of [this.bedMat, this.deckMat, this.railMat]) adopt(m);
  }

  /** Takes the tracks that came to the net since the last call: only the tiles they lie in are made again. */
  grow(net: RailNet): void {
    trackTiles(net, this.tiles, this.known);
    this.known = net.tracks.length;
    this.last.forget();
  }

  get count(): { tiles: number; shown: number; rails: number } {
    return { tiles: this.tiles.size, shown: this.shown.size, rails: [...this.shown].filter((t) => t.rails).length };
  }

  /** Tracks near the camera are still to be laid. */
  get laying(): boolean {
    return this.tiles.size > 0 && (this.pending || this.rows < BED_TEXELS);
  }

  /** Makes and drops tiles around the cameras, at most one made per call. */
  update(eyes: readonly Eye[], quality: Quality): void {
    if (!this.drawTexture()) return;
    if (!this.pending && this.lastQuality === quality && !this.last.moved(eyes, REFRESH)) return;
    this.last.take(eyes);
    this.lastQuality = quality;
    const reach = REACH[quality];
    for (const t of [...this.shown]) {
      const d = nearestTo(t, eyes);
      if (d > reach.bed * 1.15) this.drop(t);
      else if (t.rails && d > reach.rails + 40) this.dropRails(t);
    }
    let next: { t: TrackTile; d: number } | undefined;
    const r = Math.ceil(reach.bed / TILE);
    for (const eye of eyes) {
      const [cx, cz] = [Math.floor(eye.x / TILE), Math.floor(eye.z / TILE)];
      for (let x = cx - r; x <= cx + r; x++)
        for (let z = cz - r; z <= cz + r; z++) {
          const t = this.tiles.get(`${x},${z}`);
          if (!t) continue;
          const d = nearestTo(t, eyes);
          if (d <= reach.bed && (!t.bed || t.stale || (!t.rails && d <= reach.rails)) && (!next || d < next.d)) next = { t, d };
        }
    }
    this.pending = !!next;
    if (!next) return;
    const { t, d } = next;
    // (the old meshes stay until now, so nothing goes for a moment)
    if (t.stale) this.drop(t);
    delete t.stale;
    if (!t.bed) this.make(t);
    if (d <= reach.rails && !t.rails) {
      const g = railGeometry(t);
      t.rails = this.mesh(t, g ?? new BufferGeometry(), this.railMat);
      this.root.add(t.rails);
    }
  }

  /** Draws the texture of the beds for up to `TEXTURE_MS`; whether it is ready (there are no tiles before). */
  private drawTexture(): boolean {
    if (this.rows === BED_TEXELS) return true;
    const map = this.bedMat.map as DataTexture;
    const end = performance.now() + TEXTURE_MS;
    do bedRow(map.image.data as Uint8Array, BED_TEXELS, this.rows++, 2 * BED.foot);
    while (this.rows < BED_TEXELS && performance.now() < end);
    map.needsUpdate = true;
    return this.rows === BED_TEXELS;
  }

  private mesh(t: TrackTile, g: BufferGeometry, m: Material): Mesh {
    const mesh = new Mesh(g, m);
    mesh.position.set(t.x * TILE, 0, t.z * TILE);
    mesh.receiveShadow = true;
    return still(mesh);
  }

  private make(t: TrackTile): void {
    t.bed = still(new Group());
    const { bed, deck } = bedGeometry(t);
    if (bed) t.bed.add(this.mesh(t, bed, this.bedMat));
    if (deck) {
      const m = this.mesh(t, deck, this.deckMat);
      m.castShadow = true;
      t.bed.add(m);
    }
    this.root.add(t.bed);
    this.shown.add(t);
  }

  private dropRails(t: TrackTile): void {
    if (!t.rails) return;
    this.root.remove(t.rails);
    t.rails.geometry.dispose();
    delete t.rails;
  }

  private drop(t: TrackTile): void {
    this.dropRails(t);
    if (t.bed) {
      this.root.remove(t.bed);
      for (const m of t.bed.children) (m as Mesh).geometry.dispose();
      delete t.bed;
    }
    this.shown.delete(t);
  }

  private clear(): void {
    for (const t of [...this.shown]) this.drop(t);
  }

  dispose(): void {
    this.clear();
    this.bedMat.map?.dispose();
    for (const m of [this.bedMat, this.deckMat, this.railMat]) m.dispose();
  }
}
