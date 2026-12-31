/**
 * The cars that stand beside the streets and in the car parks (street-life.ts
 * places and draws them): five kinds, all as long and as wide, so that each
 * fits every place and stops a vehicle in the same way.
 *
 * - **Shape** (`carGeometry`): one shell, lofted from cross-sections along the
 *   car (`Body`) with the arches of the wheels cut out of it, then the wheels,
 *   the mirrors and a dark floor. For the distance the same shell from a few
 *   sections.
 * - **Picture** (`carSkin`): what a shell does not show (windows, doors, lamps,
 *   grille, rims) is painted once on a canvas, seen from the side, from above,
 *   from the front and from behind. Its alpha says what a point is made of
 *   (`PAINTED`, `DULL`, `GLASS`), so a car is one draw and all share a material
 *   (`carMaterial`): the paint takes the colour of the instance, paint and glass
 *   mirror the sky, and rubber and plastic do not.
 * - The cars have no make: the shapes are our own, and the number plates are blank.
 */
import { BufferAttribute, BufferGeometry, CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshBasicMaterial, MeshPhongMaterial, PlaneGeometry, SRGBColorSpace, type Texture } from 'three';
import { curve } from './car.ts';
import { mirrorSky } from './sky-mirror.ts';

type Knot = readonly [at: number, value: number];
type Line = readonly Knot[];

/** The lines that the shell of a kind follows, by the place along the car (z, m: the nose is at −2.05). */
interface Body {
  /** The outline of the middle, from the bumper over the bonnet, the windscreen and the roof to the back. */
  top: Line;
  /** The lower edge of the side windows, and on the bonnet its edge. */
  belt: Line;
  /** Half the width of the roof, the windscreen and the bonnet, where they turn into the side. */
  roof: Line;
  /** Half the widest part. */
  half: Line;
  /** The height of the lower edge between the wheels, m. */
  sill: number;
  /** The radius of the tyres, m. */
  tyre: number;
  /** What faces up behind this place has the picture of the back. */
  back: number;
  /** The sections of the far shape. */
  far: readonly number[];
  /** The side windows: from and to at the belt, and at the top. */
  windows: readonly (readonly [number, number, number, number])[];
  /** Rails along the roof for a rack, from and to. */
  rails?: readonly [number, number];
  /** Black plastic round the arches and along the sill. */
  clad?: true;
  /** The rims: spokes, or a plain cover. */
  rim: 'spokes' | 'cover';
}

/** Where the wheels are along every car, m. */
const AXLES = [-1.3, 1.28] as const;
/** The bumpers up to here have the picture of the front, and from here on that of the back. */
const NOSE = -1.93;
const TAIL = 1.93;
const LENGTH = 4.1;

const HALF: Line = [[-2.05, 0.6], [-2.0, 0.69], [-1.93, 0.755], [-1.8, 0.805], [-1.5, 0.852], [-1.1, 0.868], [0, 0.875], [1.2, 0.872], [1.7, 0.848], [1.93, 0.805], [2.01, 0.75], [2.05, 0.68]];
const BONNET: Line = [[-2.05, 0.6], [-2.0, 0.68], [-1.93, 0.745], [-1.8, 0.8], [-1.5, 0.87], [-1.2, 0.92], [-1.0, 0.955]];

const BODIES = {
  hatchback: {
    top: [...BONNET, [-0.62, 1.2], [-0.28, 1.385], [0, 1.45], [0.4, 1.48], [0.9, 1.475], [1.35, 1.44], [1.6, 1.4], [1.79, 1.2], [1.93, 1.03], [2.01, 0.93], [2.05, 0.8]],
    belt: [[-2.05, 0.56], [-1.93, 0.69], [-1.5, 0.815], [-1, 0.9], [-0.3, 0.925], [0.9, 0.955], [1.6, 0.985], [1.93, 0.97], [2.05, 0.78]],
    roof: [[-2.05, 0.5], [-1.5, 0.66], [-1, 0.7], [-0.62, 0.655], [-0.28, 0.605], [0.4, 0.585], [1.35, 0.57], [1.6, 0.56], [1.93, 0.66], [2.05, 0.6]],
    half: HALF,
    sill: 0.21,
    tyre: 0.31,
    back: 1.6,
    far: [-2.05, -1.93, -1.5, -1.0, -0.28, 0.4, 1.35, 1.6, 1.93, 2.05],
    windows: [[-1.1, 0.05, -1.1, 0.05], [0.13, 1.0, 0.13, 0.98], [1.07, 1.56, 1.05, 1.32]],
    rim: 'spokes',
  },
  estate: {
    top: [...BONNET, [-0.62, 1.19], [-0.28, 1.37], [0, 1.435], [0.4, 1.465], [0.9, 1.47], [1.35, 1.455], [1.7, 1.425], [1.84, 1.39], [1.93, 1.14], [2.01, 0.95], [2.05, 0.8]],
    belt: [[-2.05, 0.56], [-1.93, 0.69], [-1.5, 0.815], [-1, 0.895], [-0.3, 0.915], [0.9, 0.94], [1.6, 0.96], [1.93, 0.96], [2.05, 0.78]],
    roof: [[-2.05, 0.5], [-1.5, 0.66], [-1, 0.7], [-0.62, 0.655], [-0.28, 0.605], [0.4, 0.59], [1.35, 0.585], [1.84, 0.58], [1.93, 0.64], [2.05, 0.6]],
    half: HALF,
    sill: 0.21,
    tyre: 0.31,
    back: 1.84,
    far: [-2.05, -1.93, -1.5, -1.0, -0.28, 0.4, 1.35, 1.84, 1.93, 2.05],
    windows: [[-1.1, 0.05, -1.1, 0.05], [0.13, 0.98, 0.13, 0.98], [1.06, 1.76, 1.06, 1.66]],
    rails: [-0.05, 1.62],
    rim: 'spokes',
  },
  saloon: {
    top: [...BONNET, [-0.62, 1.185], [-0.27, 1.365], [0, 1.42], [0.35, 1.445], [0.72, 1.425], [0.98, 1.36], [1.24, 1.19], [1.47, 1.045], [1.6, 1.025], [1.93, 1.0], [2.01, 0.93], [2.05, 0.8]],
    belt: [[-2.05, 0.56], [-1.93, 0.69], [-1.5, 0.815], [-1, 0.89], [0, 0.92], [1, 0.95], [1.5, 0.965], [1.93, 0.95], [2.05, 0.78]],
    roof: [[-2.05, 0.5], [-1.5, 0.66], [-1, 0.7], [-0.62, 0.65], [-0.27, 0.6], [0.35, 0.58], [0.98, 0.575], [1.47, 0.64], [1.93, 0.66], [2.05, 0.6]],
    half: HALF,
    sill: 0.21,
    tyre: 0.31,
    back: 1.93,
    far: [-2.05, -1.93, -1.5, -1.0, -0.27, 0.35, 0.98, 1.47, 1.93, 2.05],
    windows: [[-1.1, 0.05, -1.1, 0.05], [0.13, 0.9, 0.13, 0.86], [0.97, 1.28, 0.93, 0.98]],
    rim: 'cover',
  },
  tall: {
    top: [[-2.05, 0.7], [-2.0, 0.81], [-1.93, 0.885], [-1.8, 0.945], [-1.5, 1.0], [-1.15, 1.045], [-0.95, 1.08], [-0.55, 1.35], [-0.22, 1.545], [0.1, 1.62], [0.5, 1.65], [1, 1.64], [1.45, 1.605], [1.7, 1.56], [1.85, 1.33], [1.95, 1.1], [2.01, 1.0], [2.05, 0.86]],
    belt: [[-2.05, 0.66], [-1.93, 0.83], [-1.5, 0.94], [-1, 1.0], [0, 1.03], [1, 1.06], [1.6, 1.09], [1.93, 1.06], [2.05, 0.84]],
    roof: [[-2.05, 0.52], [-1.5, 0.68], [-0.95, 0.715], [-0.55, 0.675], [-0.22, 0.625], [0.5, 0.605], [1.45, 0.595], [1.7, 0.59], [1.93, 0.67], [2.05, 0.62]],
    half: HALF.map(([z, x]): Knot => [z, x + 0.01]),
    sill: 0.27,
    tyre: 0.34,
    back: 1.7,
    far: [-2.05, -1.93, -1.5, -0.95, -0.22, 0.5, 1.45, 1.7, 1.93, 2.05],
    windows: [[-1.1, 0.08, -1.1, 0.08], [0.16, 1.03, 0.16, 1.0], [1.1, 1.62, 1.08, 1.45]],
    rails: [0, 1.5],
    clad: true,
    rim: 'spokes',
  },
  van: {
    top: [[-2.05, 0.66], [-2.0, 0.78], [-1.93, 0.855], [-1.78, 0.915], [-1.5, 0.985], [-1.22, 1.05], [-0.85, 1.35], [-0.5, 1.615], [-0.22, 1.74], [0.1, 1.795], [1, 1.815], [1.7, 1.795], [1.88, 1.765], [1.95, 1.66], [2.01, 1.1], [2.05, 0.9]],
    belt: [[-2.05, 0.62], [-1.93, 0.79], [-1.5, 0.92], [-1.1, 0.985], [0, 1.0], [1.4, 1.0], [1.93, 1.0], [2.05, 0.86]],
    roof: [[-2.05, 0.52], [-1.5, 0.69], [-1.22, 0.735], [-0.85, 0.715], [-0.22, 0.685], [1, 0.69], [1.88, 0.69], [2.05, 0.66]],
    half: HALF.map(([z, x]): Knot => [z, x + (z > 1.5 ? 0.02 : 0.005)]),
    sill: 0.23,
    tyre: 0.31,
    back: 1.88,
    far: [-2.05, -1.93, -1.5, -1.22, -0.22, 1, 1.88, 1.95, 2.01, 2.05],
    windows: [[-1.35, 0.0, -1.35, 0.0]],
    rim: 'cover',
  },
} as const satisfies Record<string, Body>;

export type CarBody = keyof typeof BODIES;
/** The kinds, and how common they are. */
export const CAR_BODIES: readonly (readonly [CarBody, number])[] = [['hatchback', 0.36], ['estate', 0.16], ['tall', 0.24], ['saloon', 0.16], ['van', 0.08]];
const KINDS = Object.keys(BODIES) as CarBody[];

/** The kind for a number of 0 … 1. */
export function bodyOf(v: number): CarBody {
  let left = v;
  for (const [body, share] of CAR_BODIES) if ((left -= share) < 0) return body;
  return 'hatchback';
}

// ------------------------------------------------------------------ the picture

/** What a point of a car is made of: the alpha of the picture. Half way between paint and glass it is dull, as the rubber round a window is. */
const PAINTED = 0.5;
const DULL = 0.75;
const GLASS = 1;

/** The views of a kind, and what all share; places in the picture, m. */
const ROW = 1.86;
const VIEW = { side: 0.02, top: 4.18, front: 8.36, back: 9.36 } as const;
const TOP_ROW = 0.98;
/** The views from above, from the front and from behind show one half of the car, and this much beyond its middle, m. */
const MIDDLE = -0.045;
const WHEEL = { x: 4.2, y: 5.0, size: 1.32 } as const;
/** A piece of plain paint, and one of black. */
const PLAIN = { x: 7.4, y: 5.4, size: 0.5 } as const;
const BLACK = { x: 7.4, y: 6.2, size: 0.5 } as const;
const PICTURE = { width: 10.32, height: 5 * ROW } as const;
/** How high the side views reach, m. */
const HEAD = 1.84;

type View = 'side' | 'top' | 'front' | 'back';
/** The place in the picture for a point of a car, m; the views of one half have the right one. */
function onSkin(kind: CarBody, view: View, x: number, y: number, z: number): [number, number] {
  const k = KINDS.indexOf(kind);
  const row = k * ROW;
  if (view === 'side') return [VIEW.side + z + LENGTH / 2, row + HEAD - y];
  if (view === 'top') return [VIEW.top + z + LENGTH / 2, k * TOP_ROW - MIDDLE + x];
  return [VIEW[view] - MIDDLE + x, row + HEAD - y];
}

type Rgb = readonly [number, number, number];
const INK: Rgb = [13, 13, 14];
const PANE: Rgb = [27, 33, 37];

/** Paints on one of the views, in metres of the car. */
class Brush {
  private readonly g: CanvasRenderingContext2D;
  private readonly at: (a: number, b: number) => [number, number];

  constructor(g: CanvasRenderingContext2D, at: (a: number, b: number) => [number, number]) {
    this.g = g;
    this.at = at;
  }

  path(points: Line, closed = true): Path2D {
    const p = new Path2D();
    points.forEach(([a, b], i) => (i ? p.lineTo(...this.at(a, b)) : p.moveTo(...this.at(a, b))));
    if (closed) p.closePath();
    return p;
  }

  /** Puts something of another stuff there. `round`: the radius of the corners of glass, by which it grows. */
  put(points: Line, [r, g, b]: Rgb, stuff: number, round = 0): void {
    const path = this.path(points);
    const draw = (): void => {
      this.g.fill(path);
      // (what is not opaque would be laid twice where the two overlap)
      if (!round || stuff < GLASS) return;
      this.g.lineWidth = 2 * round;
      this.g.lineJoin = 'round';
      this.g.stroke(path);
    };
    // (cut out, then laid in: the alpha is that of the new stuff, whatever was there)
    this.g.globalCompositeOperation = 'destination-out';
    this.g.fillStyle = this.g.strokeStyle = '#000';
    draw();
    this.g.globalCompositeOperation = 'destination-over';
    this.g.fillStyle = this.g.strokeStyle = `rgba(${r},${g},${b},${stuff})`;
    draw();
    this.g.globalCompositeOperation = 'source-over';
  }

  disc(a: number, b: number, radius: number, rgb: Rgb, stuff: number): void {
    this.put(Array.from({ length: 24 }, (_, i): Knot => [a + radius * Math.cos((i / 12) * Math.PI), b + radius * Math.sin((i / 12) * Math.PI)]), rgb, stuff);
  }

  /** A line that only darkens or lightens what is there. */
  line(points: Line, width: number, colour: string): void {
    this.g.globalCompositeOperation = 'source-atop';
    this.g.strokeStyle = colour;
    this.g.lineWidth = width;
    this.g.lineJoin = this.g.lineCap = 'round';
    this.g.stroke(this.path(points, false));
    this.g.globalCompositeOperation = 'source-over';
  }

  /** Shades from one place to another; everything there. */
  shade(from: Knot, to: Knot, stops: readonly (readonly [number, string])[], area: Line): void {
    const s = this.g.createLinearGradient(...this.at(...from), ...this.at(...to));
    for (const [o, c] of stops) s.addColorStop(o, c);
    this.g.globalCompositeOperation = 'source-atop';
    this.g.fillStyle = s;
    this.g.fill(this.path(area));
    this.g.globalCompositeOperation = 'source-over';
  }

  /** What `paint` puts there stays inside an area. */
  within(area: Line, paint: () => void): void {
    this.g.save();
    this.g.clip(this.path(area));
    paint();
    this.g.restore();
  }
}

const GAP = 'rgba(0,0,0,0.72)';
const steps = (from: number, to: number, n = 24): number[] => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);

/** The lines of a body as functions of z. */
const lines = (b: Body): Record<'top' | 'belt' | 'roof' | 'half', (z: number) => number> => ({ top: curve([...b.top]), belt: curve([...b.belt]), roof: curve([...b.roof]), half: curve([...b.half]) });

/** The edge of the roof: where the side ends, as high as this. */
const EDGE = { crown: 0.045, drop: 0.032 } as const;

function paintSide(g: CanvasRenderingContext2D, kind: CarBody): void {
  const b: Body = BODIES[kind];
  const on = lines(b);
  const p = new Brush(g, (z, y) => onSkin(kind, 'side', 0, y, z));
  const all: Line = [[-2.05, 0], [2.05, 0], [2.05, HEAD], [-2.05, HEAD]];
  // dirt and shade towards the ground, light on the shoulder
  p.shade([0, 0.95], [0, 0.2], [[0, 'rgba(40,34,26,0)'], [0.55, 'rgba(40,34,26,0.05)'], [1, 'rgba(40,34,26,0.42)']], all);
  const edge = (z: number): number => on.top(z) - EDGE.crown - EDGE.drop;
  // the glass: up to a frame of even width under the roof, black between the panes
  const [first, last] = [b.windows[0]!, b.windows[b.windows.length - 1]!];
  const frame = (gap: number): Line => [...steps(-1.35, 1.9, 60).map((z): Knot => [z, edge(z) - gap]), [1.9, 0], [-1.35, 0]];
  p.within(frame(0.022), () => p.put([...steps(first[0], last[1] + 0.03).map((z): Knot => [z, on.belt(z) + 0.012]), [last[3] + 0.03, HEAD], [first[2], HEAD]], INK, GLASS));
  for (const [z0, z1, t0, t1] of b.windows) {
    p.within(frame(0.042), () => {
      const pane: Line = [...steps(z0, z1).map((z): Knot => [z, on.belt(z) + 0.032]), [t1, HEAD], [t0, HEAD]];
      p.put(pane, PANE, GLASS);
      // the seats behind it
      p.within(pane, () => {
        for (const s of [-0.12, 0.82]) if (s > z0 && s < z1 + 0.1) p.put([[s - 0.09, 0.8], [s - 0.06, on.belt(s) + 0.17], [s - 0.03, on.belt(s) + 0.2], [s - 0.02, on.belt(s) + 0.33], [s + 0.09, on.belt(s) + 0.33], [s + 0.11, on.belt(s) + 0.17], [s + 0.13, 0.8]], [15, 17, 18], GLASS, 0.015);
      });
      p.shade([0, on.belt(0)], [0, on.top(0)], [[0, 'rgba(120,140,150,0)'], [1, 'rgba(120,140,150,0.16)']], pane);
    });
  }
  // the doors, their handles, the flap of the tank
  const gap = (l: Line): void => {
    p.line(l, 0.012, GAP);
    p.line(l.map(([z, y]): Knot => [z + 0.012, y - 0.004]), 0.008, 'rgba(255,255,255,0.35)');
  };
  const foot = b.sill + 0.085;
  const van = kind === 'van';
  const front = kind === 'van' ? -0.92 : -0.8;
  const mid = van ? 0.05 : b.windows[0]![1] + 0.04;
  gap([[front + 0.03, on.belt(front)], [front, 0.74], [front + 0.05, foot + 0.05], [front + 0.1, foot], [mid - 0.02, foot], [mid, foot + 0.04], [mid, on.belt(mid)]]);
  if (van) {
    // the sliding door and its rail
    gap([[mid + 0.03, foot], [0.9, foot], [0.9, 1.66], [mid + 0.03, 1.66]]);
    p.line([[0.9, 0.98], [1.8, 0.98]], 0.03, 'rgba(0,0,0,0.6)');
    p.line([[0.98, 1.1], [1.82, 1.1], [1.82, 1.6], [0.98, 1.6], [0.98, 1.1]], 0.014, 'rgba(0,0,0,0.22)');
    p.line([[mid + 0.12, 1.1], [0.8, 1.1], [0.8, 1.6], [mid + 0.12, 1.6], [mid + 0.12, 1.1]], 0.014, 'rgba(0,0,0,0.22)');
  } else gap([[mid, foot + 0.03], [mid + 0.03, foot], [0.84, foot], [0.89, foot + 0.1], [0.95, 0.62], [1.03, 0.76], [1.04, on.belt(1.04)]]);
  for (const z of [mid - 0.13, van ? mid + 0.15 : 0.9]) {
    const y = on.belt(z) - 0.125;
    p.line([[z - 0.09, y - 0.012], [z + 0.07, y - 0.012]], 0.04, 'rgba(0,0,0,0.35)');
    p.line([[z - 0.09, y], [z + 0.07, y]], 0.024, 'rgba(255,255,255,0.85)');
  }
  if (!van) p.line([[1.5, 0.79], [1.66, 0.79], [1.66, 0.92], [1.5, 0.92], [1.5, 0.79]], 0.007, 'rgba(0,0,0,0.5)');
  // the crease along the side
  const crease = steps(-1.6, 1.88).map((z): Knot => [z, on.belt(z) - 0.185]);
  p.line(crease, 0.022, 'rgba(0,0,0,0.17)');
  p.line(crease.map(([z, y]): Knot => [z, y + 0.02]), 0.018, 'rgba(255,255,255,0.4)');
  // the joints of the bumpers
  gap([[-1.62, on.belt(-1.62) - 0.02], [-1.7, 0.62], [-1.68, 0.5]]);
  gap([[1.84, on.belt(1.84) - 0.24], [1.72, 0.6], [1.67, 0.5]]);
  if (b.clad) {
    p.put([[-2.05, 0.1], [2.05, 0.1], [2.05, b.sill + 0.16], [1.9, b.sill + 0.12], [-1.9, b.sill + 0.12], [-2.05, b.sill + 0.16]], [30, 31, 32], DULL);
    for (const a of AXLES) p.disc(a, b.tyre, b.tyre + 0.11, [30, 31, 32], DULL);
  } else p.put([[-1.9, 0.1], [1.9, 0.1], [1.9, b.sill + 0.045], [-1.9, b.sill + 0.045]], [26, 26, 27], DULL);
  // the lamps go round the corners
  const n = on.belt(NOSE);
  p.put([[-2.05, n - 0.09], [-1.93, n - 0.055], [-1.7, n + 0.02], [-1.63, n + 0.06], [-1.8, n + 0.05], [-1.93, n + 0.015], [-2.05, n]], [120, 126, 130], GLASS, 0.006);
  p.put([[-1.9, n - 0.03], [-1.72, n + 0.03], [-1.8, n + 0.038], [-1.9, n + 0.012]], [212, 218, 222], GLASS);
  const m = on.belt(TAIL);
  const [low, high] = tailLamp(kind, m);
  p.put([[2.05, low], [2.05, high], [1.86, high - 0.01], [1.79, (high + low) / 2 + 0.03], [1.84, low + 0.02]], [122, 10, 9], GLASS, 0.006);
  // the arches with the wheels (what the far shape shows; near, the shell is cut out there)
  for (const a of AXLES) {
    p.within([[-2.05, 0.02], [2.05, 0.02], [2.05, b.tyre], [-2.05, b.tyre]], () => p.put([[a - b.tyre - 0.05, 0], [a + b.tyre + 0.05, 0], [a + b.tyre + 0.05, b.tyre], [a - b.tyre - 0.05, b.tyre]], [6, 6, 7], DULL));
    p.disc(a, b.tyre, b.tyre + 0.05, [6, 6, 7], DULL);
    p.disc(a, b.tyre, b.tyre, [24, 24, 25], DULL);
    p.disc(a, b.tyre, b.tyre * 0.68, [118, 121, 125], DULL);
    p.disc(a, b.tyre, b.tyre * 0.2, [60, 62, 64], DULL);
  }
}

/** How low and how high the lamps at the back are. */
const tailLamp = (kind: CarBody, m: number): [number, number] => (kind === 'saloon' ? [m - 0.17, m - 0.01] : kind === 'hatchback' ? [m - 0.2, m - 0.005] : [m - 0.24, m + (kind === 'van' ? 0.12 : 0.05)]);

function paintTop(g: CanvasRenderingContext2D, kind: CarBody): void {
  const b: Body = BODIES[kind];
  const on = lines(b);
  const p = new Brush(g, (z, x) => onSkin(kind, 'top', x, 0, z));
  const base = b.top.find(([z, y], i) => z > -1.3 && b.top[i + 1]![1] - y > 0.15)![0];
  const brow = b.top.find(([z]) => z > base + 0.6)![0];
  // the bonnet
  p.line([[NOSE + 0.02, MIDDLE], [NOSE + 0.03, on.roof(NOSE) - 0.08], [-1.7, on.roof(-1.7) - 0.02], [base - 0.06, on.roof(base) - 0.04]], 0.013, GAP);
  p.line([[NOSE + 0.12, 0.26], [base - 0.12, 0.4]], 0.03, 'rgba(0,0,0,0.07)');
  p.line([[NOSE + 0.12, 0.23], [base - 0.12, 0.37]], 0.03, 'rgba(255,255,255,0.25)');
  // the windscreen, black where it meets the bonnet, with the wipers
  const screen = (gap: number): Line => [...steps(base - 0.02 + gap * 0.5, brow - gap * 1.4).map((z): Knot => [z, on.roof(z) - 0.03 - gap]), [brow - gap * 1.4, MIDDLE], [base - 0.02 + gap * 0.5, MIDDLE]];
  p.put([[base - 0.07, MIDDLE], [base - 0.07, on.roof(base) - 0.02], [base, on.roof(base) - 0.02], [base, MIDDLE]], [20, 20, 21], DULL);
  p.put(screen(0.006), INK, GLASS);
  p.put(screen(0.03), PANE, GLASS);
  p.shade([base, 0], [brow, 0], [[0, 'rgba(130,150,160,0.02)'], [1, 'rgba(130,150,160,0.2)']], screen(0.03));
  p.line([[base + 0.02, 0.08], [base + 0.09, 0.52]], 0.014, 'rgba(0,0,0,0.85)');
  // the roof
  const end = Math.min(b.back, 1.6);
  p.line([[brow + 0.03, on.roof(0.4) - 0.055], [end, on.roof(end) - 0.05]], 0.012, 'rgba(0,0,0,0.3)');
  if (kind === 'saloon') {
    const glass = (gap: number): Line => [...steps(0.985 + gap, 1.47 - gap).map((z): Knot => [z, on.roof(z) - 0.035 - gap]), [1.47 - gap, MIDDLE], [0.985 + gap, MIDDLE]];
    p.put(glass(0), INK, GLASS);
    p.put(glass(0.035), PANE, GLASS);
    p.line([[1.52, MIDDLE], [1.52, 0.55], [1.9, 0.56]], 0.012, GAP);
  } else if (kind === 'tall') p.put([[0.02, MIDDLE], [0.02, 0.38], [0.86, 0.38], [0.86, MIDDLE]], [16, 18, 20], GLASS, 0.02);
  // the rails for a rack
  if (b.rails) {
    const [from, to] = b.rails;
    const rail = steps(from, to, 8).map((z): Knot => [z, on.roof(z) - 0.03]);
    p.line(rail.map(([z, x]): Knot => [z, x - 0.012]), 0.05, 'rgba(0,0,0,0.4)');
    p.line(rail, 0.026, 'rgba(18,18,19,0.95)');
  }
}

function paintFront(g: CanvasRenderingContext2D, kind: CarBody): void {
  const b: Body = BODIES[kind];
  const on = lines(b);
  const p = new Brush(g, (x, y) => onSkin(kind, 'front', x, y, 0));
  const n = on.belt(NOSE);
  p.shade([0, 0.6], [0, 0.2], [[0, 'rgba(40,34,26,0)'], [1, 'rgba(40,34,26,0.4)']], [[MIDDLE, 0], [0.92, 0], [0.92, HEAD], [MIDDLE, HEAD]]);
  // the bonnet's edge
  p.line([[MIDDLE, n + 0.02], [0.4, n + 0.012], [0.58, n + 0.03]], 0.012, GAP);
  // grille, with a bright frame below the bonnet
  p.put([[MIDDLE, n - 0.145], [0.33, n - 0.13], [0.4, n - 0.05], [0.36, n - 0.025], [MIDDLE, n - 0.02]], [14, 14, 15], DULL);
  for (const k of [0, 1, 2]) p.line([[MIDDLE, n - 0.05 - k * 0.034], [0.35, n - 0.05 - k * 0.032]], 0.009, 'rgba(150,153,157,0.6)');
  p.line([[MIDDLE, n - 0.02], [0.36, n - 0.026]], 0.012, 'rgba(225,228,232,0.9)');
  // the lamps
  p.put([[0.44, n - 0.11], [0.64, n - 0.095], [0.8, n - 0.06], [0.8, n + 0.02], [0.62, n], [0.46, n - 0.03]], [58, 62, 66], GLASS, 0.008);
  p.disc(0.535, n - 0.062, 0.036, [236, 240, 243], GLASS);
  p.disc(0.645, n - 0.048, 0.033, [214, 219, 224], GLASS);
  p.line([[0.47, n - 0.035], [0.62, n - 0.006], [0.76, n + 0.012]], 0.014, 'rgba(255,255,255,0.8)');
  // the bumper: air below, fog lamps, a blank plate
  const low = b.sill + 0.05;
  p.put([[MIDDLE, low], [0.52, low + 0.01], [0.46, low + 0.125], [MIDDLE, low + 0.135]], [17, 17, 18], DULL);
  for (const k of [1, 2]) p.line([[MIDDLE, low + k * 0.045], [0.47, low + k * 0.045]], 0.008, 'rgba(120,122,125,0.35)');
  p.put([[0.58, low + 0.02], [0.71, low + 0.05], [0.69, low + 0.13], [0.58, low + 0.115]], [17, 17, 18], DULL);
  p.disc(0.635, low + 0.075, 0.03, [168, 173, 178], GLASS);
  if (b.clad) p.put([[MIDDLE, 0.1], [0.92, 0.1], [0.92, low + 0.02], [MIDDLE, low + 0.01]], [30, 31, 32], DULL);
  else p.put([[MIDDLE, 0.1], [0.92, 0.1], [0.92, low - 0.015], [MIDDLE, low - 0.025]], [22, 22, 23], DULL);
  p.put([[MIDDLE, n - 0.27], [0.255, n - 0.27], [0.255, n - 0.165], [MIDDLE, n - 0.165]], [206, 207, 201], GLASS, 0.004);
  p.line([[0.03, n - 0.217], [0.19, n - 0.217]], 0.05, 'rgba(60,62,66,0.28)');
}

function paintBack(g: CanvasRenderingContext2D, kind: CarBody): void {
  const b: Body = BODIES[kind];
  const on = lines(b);
  const p = new Brush(g, (x, y) => onSkin(kind, 'back', x, y, 0));
  const m = on.belt(TAIL);
  p.shade([0, 0.7], [0, 0.2], [[0, 'rgba(40,34,26,0)'], [1, 'rgba(40,34,26,0.45)']], [[MIDDLE, 0], [0.92, 0], [0.92, HEAD], [MIDDLE, HEAD]]);
  const roof = on.top(b.back);
  if (kind === 'van') {
    p.put([[0.06, 1.17], [0.55, 1.17], [0.53, roof - 0.14], [0.06, roof - 0.14]], PANE, GLASS, 0.02);
    p.line([[0, 0.5], [0, roof - 0.05]], 0.03, GAP);
    p.line([[0.62, 0.5], [0.64, 1.1], [0.61, roof - 0.07], [MIDDLE, roof - 0.06]], 0.013, GAP);
  } else if (kind !== 'saloon') {
    const [w0, w1] = [on.roof(TAIL) - 0.06, on.roof(b.back) - 0.06];
    p.put([[MIDDLE, m + 0.055], [w0, m + 0.07], [w1, roof - 0.085], [MIDDLE, roof - 0.07]], INK, GLASS, 0.01);
    p.put([[MIDDLE, m + 0.085], [w0 - 0.05, m + 0.1], [w1 - 0.045, roof - 0.115], [MIDDLE, roof - 0.1]], PANE, GLASS, 0.01);
    p.shade([0, m], [0, roof], [[0, 'rgba(130,150,160,0)'], [1, 'rgba(130,150,160,0.2)']], [[MIDDLE, m + 0.085], [w0 - 0.05, m + 0.1], [w1 - 0.045, roof - 0.115], [MIDDLE, roof - 0.1]]);
    p.line([[MIDDLE, m + 0.075], [0.3, m + 0.13]], 0.014, 'rgba(0,0,0,0.8)');
    p.line([[0.05, roof - 0.05], [MIDDLE, roof - 0.05]], 0.02, 'rgba(120,12,10,0.9)');
    p.line([[w0 + 0.02, m + 0.06], [0.63, m - 0.22], [0.6, 0.6], [MIDDLE, 0.585]], 0.013, GAP);
  } else p.line([[0.6, m - 0.02], [0.57, 0.68], [MIDDLE, 0.66]], 0.013, GAP);
  // the lamps: red, with a pale band
  const [low, high] = tailLamp(kind, m);
  const slim = kind === 'hatchback' || kind === 'saloon';
  p.put(slim ? [[0.5, low + 0.03], [0.86, low], [0.86, high], [0.56, high - 0.02]] : [[0.66, low], [0.88, low], [0.88, high], [0.7, high]], [128, 10, 9], GLASS, 0.008);
  p.put(slim ? [[0.55, low + 0.045], [0.86, low + 0.03], [0.86, low + 0.07], [0.56, low + 0.08]] : [[0.68, low + 0.05], [0.88, low + 0.05], [0.88, low + 0.11], [0.69, low + 0.11]], [214, 202, 196], GLASS);
  p.disc(slim ? 0.67 : 0.77, high - 0.055, 0.034, [226, 34, 22], GLASS);
  // the bumper, its reflectors, the blank plate
  p.line([[MIDDLE, 0.555], [0.9, 0.575]], 0.012, GAP);
  p.put([[MIDDLE, 0.1], [0.92, 0.1], [0.92, b.sill + (b.clad ? 0.19 : 0.1)], [0.6, b.sill + (b.clad ? 0.21 : 0.13)], [MIDDLE, b.sill + (b.clad ? 0.21 : 0.13)]], [24, 24, 25], DULL);
  p.put([[0.6, 0.44], [0.73, 0.445], [0.73, 0.47], [0.6, 0.465]], [120, 12, 10], GLASS);
  const plate = kind === 'van' ? 0.42 : m - 0.31;
  p.put([[MIDDLE, plate], [0.255, plate], [0.255, plate + 0.105], [MIDDLE, plate + 0.105]], [206, 207, 201], GLASS, 0.004);
  p.line([[0.03, plate + 0.053], [0.19, plate + 0.053]], 0.05, 'rgba(60,62,66,0.28)');
  p.line([[MIDDLE, plate + 0.135], [0.2, plate + 0.135]], 0.025, 'rgba(225,228,232,0.8)');
}

/** The two rims, twice as large as they are, beside each other. */
function paintWheels(g: CanvasRenderingContext2D): void {
  for (const [k, rim] of (['spokes', 'cover'] as const).entries()) {
    // (1 is the edge of the tyre)
    const [cx, cy, r] = [WHEEL.x + (k + 0.5) * WHEEL.size, WHEEL.y + WHEEL.size / 2, WHEEL.size / 2 - 0.02];
    const p = new Brush(g, (a, b) => [cx + a * r, cy + b * r]);
    const ring = (radius: number, rgb: Rgb): void => p.disc(0, 0, radius, rgb, DULL);
    p.put([[-1.03, -1.03], [1.03, -1.03], [1.03, 1.03], [-1.03, 1.03]], [21, 21, 22], DULL);
    ring(0.93, [30, 30, 31]);
    ring(0.78, [23, 23, 24]);
    ring(0.7, [152, 156, 161]);
    ring(0.63, rim === 'cover' ? [139, 143, 148] : [9, 9, 10]);
    // the brake behind the spokes
    if (rim === 'spokes') ring(0.4, [52, 53, 55]);
    const spokes = rim === 'spokes' ? 5 : 9;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * 2 * Math.PI - Math.PI / 2;
      const at = (radius: number, turn: number): Knot => [radius * Math.cos(a + turn), radius * Math.sin(a + turn)];
      if (rim === 'spokes') {
        p.put([at(0.12, -0.9), at(0.66, -0.2), at(0.66, 0.2), at(0.12, 0.9)], [168, 172, 177], DULL);
        p.put([at(0.3, -0.12), at(0.62, -0.07), at(0.62, 0.07), at(0.3, 0.12)], [92, 95, 99], DULL);
      } else p.put([at(0.34, -0.16), at(0.56, -0.17), at(0.56, 0.17), at(0.34, 0.16)], [26, 27, 28], DULL, 0.02);
    }
    ring(0.15, [126, 130, 135]);
    ring(0.09, [58, 60, 63]);
  }
}

let skin: Texture | undefined;

/** The picture of all cars, painted at the first call; undefined where there is no canvas (the tests): they are then of one colour. */
export function carSkin(scale = 144): Texture | undefined {
  if (skin || typeof document === 'undefined') return skin;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(PICTURE.width * scale);
  canvas.height = Math.round(PICTURE.height * scale);
  const g = canvas.getContext('2d');
  if (!g) return undefined;
  g.scale(canvas.width / PICTURE.width, canvas.height / PICTURE.height);
  g.fillStyle = `rgba(255,255,255,${PAINTED})`;
  g.fillRect(0, 0, PICTURE.width, PICTURE.height);
  for (const kind of KINDS) {
    paintSide(g, kind);
    paintTop(g, kind);
    paintFront(g, kind);
    paintBack(g, kind);
  }
  paintWheels(g);
  new Brush(g, (a, b) => [a, b]).put([[BLACK.x, BLACK.y], [BLACK.x + BLACK.size, BLACK.y], [BLACK.x + BLACK.size, BLACK.y + BLACK.size], [BLACK.x, BLACK.y + BLACK.size]], [10, 10, 11], DULL);
  skin = new CanvasTexture(canvas);
  skin.name = 'car-skin';
  skin.colorSpace = SRGBColorSpace;
  skin.flipY = false;
  skin.magFilter = LinearFilter;
  skin.minFilter = LinearMipmapLinearFilter;
  skin.anisotropy = 4;
  return skin;
}

/** The one material of the parked cars; the instances have the colour of the paint. */
export function carMaterial(map = carSkin()): MeshPhongMaterial {
  const m = new MeshPhongMaterial({ map: map ?? null, specular: 0x3c3c3e, shininess: 200, name: 'parked-cars' });
  if (map) {
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        // (alpha: 0.5 paint, 0.75 dull, 1 glass; in between, by its share)
        .replace('#include <map_fragment>', `vec4 vtSkin = texture2D(map, vMapUv);\n  diffuseColor.rgb *= vtSkin.rgb;\n  float vtPaint = clamp((${DULL.toFixed(2)} - vtSkin.a) * 4.0, 0.0, 1.0);\n  float vtGloss = min(1.0, abs(vtSkin.a - ${DULL.toFixed(2)}) * 4.0);`)
        .replace('#include <color_fragment>', `#if defined(USE_COLOR) || defined(USE_INSTANCING_COLOR)\n  diffuseColor.rgb *= mix(vec3(1.0), vColor.rgb, vtPaint);\n#endif`)
        // (the sun on varnish, a sharper one on glass, and hardly any on rubber)
        .replace('#include <lights_phong_fragment>', '#include <lights_phong_fragment>\n  material.specularShininess = mix(mix(600.0, 200.0, vtPaint), 14.0, 1.0 - vtGloss);');
    };
    m.customProgramCacheKey = () => 'vt-parked-cars';
  }
  mirrorSky(m, 0.055, 0.75, map ? 'vtGloss' : undefined);
  return m;
}

/** How far the shade under a car goes out, m from its middle to the side and along it, and how dark it is. */
const SHADE = { across: [0.66, 1.2], along: [1.8, 2.4], dark: 0.78 } as const;

/** The ground under a car, where hardly any light of the sky comes: a flat piece, dark in its middle, with the material for it. The sun's shadow alone leaves the car hovering, above all where a house shades it. */
export function carShade(): { geometry: BufferGeometry; material: MeshBasicMaterial } {
  const [w, h] = [32, 64];
  const px = new Uint8Array(4 * w * h);
  const [half, long] = [SHADE.across[1], SHADE.along[1]];
  const soft = (d: number, [from, to]: readonly [number, number]): number => {
    const t = Math.min(1, Math.max(0, (to - Math.abs(d)) / (to - from)));
    return t * t * (3 - 2 * t);
  };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px[4 * (j * w + i) + 3] = 255 * SHADE.dark * soft((((i + 0.5) / w) * 2 - 1) * half, SHADE.across) * soft((((j + 0.5) / h) * 2 - 1) * long, SHADE.along);
  const map = new DataTexture(px, w, h);
  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.needsUpdate = true;
  const material = new MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -10, name: 'car-shade' });
  return { geometry: new PlaneGeometry(2 * half, 2 * long).rotateX(-Math.PI / 2).translate(0, 0.03, 0), material };
}

// ------------------------------------------------------------------ the shape

/** The points of a half cross-section, from the lower edge over the side, the windows and the edge of the roof to the middle. */
const RING = 11;
/** The segment from which on what is there faces up. */
const UPPER = 7;

function section(b: Body, on: ReturnType<typeof lines>, z: number, foot: number): [number, number][] {
  const [w, belt, top] = [on.half(z), on.belt(z), on.top(z)];
  const r = Math.min(on.roof(z), w * 0.93);
  const edge = Math.max(top - EDGE.crown, belt + (top - belt) * 0.45);
  const shoulder = w * 0.945;
  const low = b.sill + 0.26;
  const mid = b.sill + 0.47;
  return [
    [w * 0.9, foot],
    [w * 0.978, foot + 0.03],
    [w, Math.max(low, foot + 0.05)],
    [w * 0.998, Math.min(Math.max(mid, foot + 0.09), belt - 0.06)],
    [w * 0.982, belt - 0.04],
    [shoulder, belt],
    [(shoulder + r) / 2 + 0.014, (belt + edge) / 2],
    [r + 0.012, Math.max(edge - EDGE.drop, belt + (edge - belt) * 0.8)],
    [r - 0.04, edge],
    [r * 0.55, edge + (top - edge) * 0.72],
    [0, top],
  ];
}

/** Corners with their normal and their place in the picture, and the triangles. */
class Shape {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly index: number[] = [];

  corner(p: readonly number[], n: readonly number[], [u, v]: readonly [number, number]): number {
    this.position.push(p[0]!, p[1]!, p[2]!);
    const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    this.normal.push(n[0]! / l, n[1]! / l, n[2]! / l);
    this.uv.push(u / PICTURE.width, v / PICTURE.height);
    return this.position.length / 3 - 1;
  }

  /** The mirror beside a front window: a rounded case, its foot at (x, y, z), out to the side of `x`. */
  mirror(x: number, y: number, z: number): void {
    const s = Math.sign(x);
    const uv: [number, number] = [PLAIN.x + PLAIN.size / 2, PLAIN.y + PLAIN.size / 2];
    const dark: [number, number] = [BLACK.x + BLACK.size / 2, BLACK.y + BLACK.size / 2];
    // rings of six corners from the foot outwards: how far out, half the height and the depth, how high its middle is
    const rows = [[0, 0.022, 0.02, 0], [0.045, 0.03, 0.03, 0.02], [0.055, 0.062, 0.052, 0.055], [0.15, 0.06, 0.05, 0.062], [0.186, 0.034, 0.028, 0.064]].map(([out, h, d, up], k) =>
      Array.from({ length: 8 }, (_, i) => {
        const a = ((i + 0.5) / 8) * 2 * Math.PI;
        const [c, n] = [Math.cos(a), Math.sin(a)];
        // (flat at the back, where its glass is)
        return this.corner([x + s * out!, y + up! + h! * n * 1.08, z + d! * Math.max(-1.25, Math.min(0.75, 1.15 * c)) - 0.01 * k], [s * (k > 3 ? 0.7 : k < 2 ? 0 : 0.1), n * 0.9, c * 0.9], k < 2 ? dark : uv);
      }),
    );
    const face = (p: number, q: number, o: number): void => void (s > 0 ? this.index.push(p, q, o) : this.index.push(p, o, q));
    for (let k = 0; k + 1 < rows.length; k++)
      for (let i = 0; i < 8; i++) {
        const j = (i + 1) % 8;
        face(rows[k]![i]!, rows[k + 1]![i]!, rows[k]![j]!);
        face(rows[k + 1]![i]!, rows[k + 1]![j]!, rows[k]![j]!);
      }
    const end = rows[rows.length - 1]!;
    for (let i = 1; i < 7; i++) face(end[0]!, end[i + 1]!, end[i]!);
  }

  /** A box between two corners, all of one place in the picture. */
  box([x0, y0, z0]: readonly number[], [x1, y1, z1]: readonly number[], at: { x: number; y: number; size: number }): void {
    const uv: [number, number] = [at.x + at.size / 2, at.y + at.size / 2];
    for (const axis of [0, 1, 2])
      for (const sign of [-1, 1]) {
        const n = [0, 0, 0];
        n[axis] = sign;
        const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
        const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, t]) => {
          const p = [0, 0, 0];
          p[axis] = sign;
          p[a] = s! * sign;
          p[b] = t!;
          return this.corner([p[0]! < 0 ? x0! : x1!, p[1]! < 0 ? y0! : y1!, p[2]! < 0 ? z0! : z1!], n, uv);
        });
        this.index.push(c[0]!, c[1]!, c[2]!, c[0]!, c[2]!, c[3]!);
      }
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setIndex(this.index);
    return g;
  }
}

/** The shell of a kind from sections at these places, with these points of the ring, in their order. */
function shell(out: Shape, kind: CarBody, stations: readonly { z: number; foot: number }[], points: readonly number[]): void {
  const b: Body = BODIES[kind];
  const on = lines(b);
  // the right half up, then the left one down
  const ring = [...points, ...points.slice(0, -1).reverse()];
  const n = ring.length;
  const grid = stations.flatMap(({ z, foot }) => {
    const half = section(b, on, z, foot);
    return ring.map((i, k): [number, number, number] => [half[i]![0] * (k < points.length ? 1 : -1), half[i]![1], z]);
  });
  const last = (stations.length - 1) * n;
  const middle = (k: number): [number, number, number] => [0, (grid[k]![1] + grid[k + points.length - 1]![1]) / 2, grid[k]![2]];
  const caps = [grid.push(middle(0)) - 1, grid.push(middle(last)) - 1] as const;
  const faces: { c: [number, number, number]; view: View }[] = [];
  for (let j = 0; j + 1 < stations.length; j++) {
    const at = (stations[j]!.z + stations[j + 1]!.z) / 2;
    for (let k = 0; k + 1 < n; k++) {
      const upper = Math.min(ring[k]!, ring[k + 1]!) >= UPPER;
      const view: View = at < NOSE ? 'front' : at > TAIL || (upper && at > b.back) ? 'back' : upper ? 'top' : 'side';
      const [p, q] = [j * n + k, j * n + k + 1];
      faces.push({ c: [p, q, p + n], view }, { c: [q, q + n, p + n], view });
    }
  }
  for (let k = 0; k < n; k++) {
    const l = (k + 1) % n;
    faces.push({ c: [caps[0], l, k], view: 'front' }, { c: [caps[1], last + k, last + l], view: 'back' });
  }
  // smooth normals, also where two sections are at the same place
  const key = ([x, y, z]: readonly [number, number, number]): string => `${Math.round(x * 1e4)} ${Math.round(y * 1e4)} ${Math.round(z * 1e4)}`;
  const normals = new Map<string, [number, number, number]>();
  for (const { c } of faces) {
    const [p, q, r] = [grid[c[0]]!, grid[c[1]]!, grid[c[2]]!];
    const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const f = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    for (const i of c) {
      const k = key(grid[i]!);
      const m = normals.get(k) ?? [0, 0, 0];
      normals.set(k, [m[0] + f[0], m[1] + f[1], m[2] + f[2]]);
    }
  }
  const made = new Map<string, number>();
  for (const { c, view } of faces) {
    const [p, q, r] = [grid[c[0]]!, grid[c[1]]!, grid[c[2]]!];
    // (two sections at one place have nothing between them)
    const area = Math.hypot((q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]), (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]), (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    if (area < 1e-7) continue;
    for (const i of c) {
      const id = `${i} ${view}`;
      let v = made.get(id);
      if (v === undefined) {
        const [x, y, z] = grid[i]!;
        made.set(id, (v = out.corner([x, y, z], normals.get(key(grid[i]!))!, onSkin(kind, view, Math.abs(x), y, z))));
      }
      out.index.push(v);
    }
  }
}

/** A wheel at (x, z), its outside to the side of `x`. */
function wheel(out: Shape, b: Body, x: number, z: number, sides: number, far: boolean): void {
  const s = Math.sign(x);
  const r = b.tyre;
  const [inner, outer] = [x - s * 0.1, x + s * 0.1];
  const c = WHEEL.x + ((b.rim === 'spokes' ? 0 : 1) + 0.5) * WHEEL.size;
  const on = (share: number, a: number): [number, number] => [c + share * (WHEEL.size / 2 - 0.02) * Math.cos(a), WHEEL.y + WHEEL.size / 2 + share * (WHEEL.size / 2 - 0.02) * Math.sin(a)];
  const at = (share: number, a: number, px: number): number[] => [px, r + share * r * Math.sin(a), z + share * r * Math.cos(a)];
  /** From one circle to the next: its place, its share of the radius, and the way it faces. */
  const rings: [px: number, share: number, side: number][] = far ? [[inner, 1, 0], [outer, 1, 0]] : [[inner, 0.97, 0], [outer - s * 0.02, 1, 0.25], [outer, 0.93, 1], [outer, 0.7, 1], [outer - s * 0.025, 0.62, 1]];
  const rows = rings.map(([px, share, side]) =>
    Array.from({ length: sides + 1 }, (_, i) => {
      const a = (i / sides) * 2 * Math.PI;
      return out.corner(at(share, a, px), [s * side, (1 - side) * Math.sin(a), (1 - side) * Math.cos(a)], on(share, a));
    }),
  );
  const face = (p: number, q: number, o: number): void => void (s > 0 ? out.index.push(p, q, o) : out.index.push(p, o, q));
  for (let k = 0; k + 1 < rows.length; k++)
    for (let i = 0; i < sides; i++) {
      face(rows[k]![i]!, rows[k + 1]![i]!, rows[k]![i + 1]!);
      face(rows[k + 1]![i]!, rows[k + 1]![i + 1]!, rows[k]![i + 1]!);
    }
  const [px, share] = rings[rings.length - 1]!;
  const hub = out.corner(at(0, 0, px), [s, 0, 0], on(0, 0));
  const edge = Array.from({ length: sides + 1 }, (_, i) => out.corner(at(share, (i / sides) * 2 * Math.PI, px), [s, 0, 0], on(share, (i / sides) * 2 * Math.PI)));
  for (let i = 0; i < sides; i++) face(hub, edge[i + 1]!, edge[i]!);
}

/** A parked car, its nose towards −z, its wheels on y = 0. `far`: in a fifth of the triangles. */
export function carGeometry(kind: CarBody, far = false): BufferGeometry {
  const b: Body = BODIES[kind];
  const out = new Shape();
  const x = curve([...b.half])(0) - 0.108;
  if (far) {
    shell(out, kind, b.far.map((z) => ({ z, foot: b.sill })), [0, 2, 5, 7, 10]);
    for (const z of AXLES) for (const s of [-1, 1]) wheel(out, b, s * x, z, 7, true);
    return out.geometry();
  }
  // where the outline bends, and round the arches
  const arch = b.tyre + 0.052;
  const stations = b.top.filter(([z]) => AXLES.every((a) => Math.abs(z - a) > arch + 0.03)).map(([z]) => ({ z, foot: b.sill }));
  for (const a of AXLES) {
    for (const s of [-1, 1]) stations.push({ z: a + s * arch, foot: b.sill });
    for (let i = 0; i <= 8; i++) {
      const t = (i / 8) * Math.PI;
      stations.push({ z: a - arch * Math.cos(t), foot: b.tyre + arch * Math.sin(t) });
    }
  }
  // (at one place the full side is outside of the arch)
  const outside = (s: { z: number; foot: number }): number => (AXLES.some((a) => Math.abs(s.z - (a - arch)) < 1e-6) ? (s.foot === b.sill ? 0 : 1) : s.foot === b.sill ? 1 : 0);
  stations.sort((p, q) => (Math.abs(p.z - q.z) > 1e-6 ? p.z - q.z : outside(p) - outside(q)));
  shell(out, kind, stations, Array.from({ length: RING }, (_, i) => i));
  for (const z of AXLES) for (const s of [-1, 1]) wheel(out, b, s * x, z, 18, false);
  // the floor and the dark behind the wheels
  out.box([-0.655, b.sill - 0.02, -1.94], [0.655, b.tyre + 0.4, 1.94], BLACK);
  const belt = curve([...b.belt]);
  const m = kind === 'van' ? -0.98 : -0.76;
  for (const s of [-1, 1]) out.mirror(s * 0.8, belt(m) + 0.02, m);
  return out.geometry();
}
