/**
 * The roads on the minimap. In a town there are tens of thousands of pieces of road within its edge while one flies.
 * Drawn one by one in every frame, they took several times as long as the whole 3D picture. So they are drawn once,
 * with north up, in a square larger than the minimap, and a frame only turns and moves this picture. It is made again
 * when the player comes near its edge, and when more roads have loaded.
 */
import type { Segment } from './roadnet.ts';

export interface MapRoads {
  forEachNear(x: number, z: number, radius: number, fn: (s: Segment) => void): void;
  /** Counts what was added and removed (`RoadNetwork`). */
  readonly changes?: number;
}

const ROAD_COLOURS: Record<Segment['surface'], string> = { paved: '#e8e8e8', track: '#d3b98a', path: '#9c8a6c' };
/** The wide ones last: a street goes over the paths that cross it. */
const ORDER = ['path', 'track', 'paved'] as const satisfies readonly Segment['surface'][];
/** Beyond this distance from the middle to the edge, paths are left out (too fine to read, and many), m. */
const PATH_RANGE = 600;
/** Half the side of the picture, as a multiple of the distance from the middle of the minimap to its edge. */
const REACH = 1.5;
/** Its pixels for each one of the minimap: turned, its lines stay sharp. */
const FINE = 2;
/** While roads load, the picture is made again this often, ms. */
const AGAIN = 700;

/** The lines of one colour and width, drawn in one go: each as x, y of its points, in pixels of the picture. */
export interface RoadStroke {
  surface: Segment['surface'];
  width: number;
  lines: number[][];
}

/** The roads in the square of half side `reach` m around (x, z), in pixels from its north-west corner; `scale`: pixels for a metre; `unit`: those of the picture for one of the minimap. */
export function roadStrokes(roads: MapRoads, { x, z }: { x: number; z: number }, reach: number, scale: number, unit: number, range: number): RoadStroke[] {
  const strokes = new Map<string, RoadStroke>();
  const thin = range > PATH_RANGE ? 1 : 1.4;
  const [west, north] = [x - reach, z - reach];
  roads.forEachNear(x, z, reach, (s) => {
    if (s.surface === 'path' && range > PATH_RANGE) return;
    const least = s.surface === 'path' ? 0.8 : thin;
    // (a few widths only, so that there are few strokes)
    const width = Math.round(Math.max(least * unit, s.half * 2 * scale) * 2) / 2;
    const key = `${s.surface} ${width}`;
    let stroke = strokes.get(key);
    if (!stroke) strokes.set(key, (stroke = { surface: s.surface, width, lines: [] }));
    const [ax, ay, bx, by] = [(s.ax - west) * scale, (s.az - north) * scale, (s.bx - west) * scale, (s.bz - north) * scale];
    const last = stroke.lines.at(-1);
    // the next piece of the same road goes on from the one before
    if (last && last[last.length - 2] === ax && last[last.length - 1] === ay) last.push(bx, by);
    else stroke.lines.push([ax, ay, bx, by]);
  });
  return [...strokes.values()].sort((a, b) => ORDER.indexOf(a.surface) - ORDER.indexOf(b.surface) || a.width - b.width);
}

interface Made {
  roads: MapRoads;
  changes: number | undefined;
  x: number;
  z: number;
  range: number;
  half: number;
  at: number;
}

export class RoadPicture {
  private canvas: HTMLCanvasElement | undefined;
  private made: Made | undefined;

  /** Draws the roads around `view` turned by its yaw. `half`: pixels from the middle of the minimap to its edge; `now`: ms. */
  draw(c: CanvasRenderingContext2D, view: { x: number; z: number; yaw: number; range: number }, roads: MapRoads, half: number, now: number): void {
    if (!this.made || this.isStale(this.made, view, roads, half, now)) this.made = this.make(view, roads, half, now);
    const m = this.made;
    const scale = half / view.range;
    const reach = m.range * REACH;
    c.save();
    c.translate(half, half);
    c.rotate(view.yaw);
    c.imageSmoothingEnabled = true;
    // (not finer: for that Chrome copies the whole picture in every frame, and once a second it waits until the graphics
    // card has nothing to do, to throw the copies away. With twice the pixels each one drawn is the mean of four anyway)
    c.imageSmoothingQuality = 'low';
    c.drawImage(this.canvas!, (m.x - reach - view.x) * scale, (m.z - reach - view.z) * scale, 2 * reach * scale, 2 * reach * scale);
    c.restore();
  }

  private isStale(m: Made, view: { x: number; z: number; range: number }, roads: MapRoads, half: number, now: number): boolean {
    if (m.roads !== roads || m.range !== view.range || m.half !== half) return true;
    const room = (REACH - 1) * m.range;
    return Math.abs(view.x - m.x) > room || Math.abs(view.z - m.z) > room || (m.changes !== roads.changes && now - m.at > AGAIN);
  }

  private make({ x, z, range }: { x: number; z: number; range: number }, roads: MapRoads, half: number, now: number): Made {
    const reach = range * REACH;
    const size = Math.round(2 * REACH * half * FINE);
    const canvas = (this.canvas ??= document.createElement('canvas'));
    // (this also clears it)
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d')!;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const { surface, width, lines } of roadStrokes(roads, { x, z }, reach, size / (2 * reach), FINE, range)) {
      c.beginPath();
      for (const l of lines) {
        c.moveTo(l[0]!, l[1]!);
        for (let i = 2; i < l.length; i += 2) c.lineTo(l[i]!, l[i + 1]!);
      }
      c.strokeStyle = ROAD_COLOURS[surface];
      c.lineWidth = width;
      c.stroke();
    }
    return { roads, changes: roads.changes, x, z, range, half, at: now };
  }
}
