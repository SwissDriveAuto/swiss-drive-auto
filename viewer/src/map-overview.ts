/**
 * The country outline under the full-screen map (map-screen.ts): canton outlines, lakes, motorways and main roads
 * from the overview map file (`yourmap-overview`, the block picker's `ch-overview.json`, tools/blocks/overview.ts),
 * drawn wherever the world's own map tiles do not reach, so the map shows the whole country before its blocks are
 * loaded. The decoding is pure (tested under `node:test`); drawing needs a canvas.
 */
import { GRID_EXTENT } from '../../tools/lib/blocks.ts';
import { decodeLine, OVERVIEW_FORMAT, type Overview } from '../../tools/blocks/overview-format.ts';

/** World-frame lines, flat [x0, z0, x1, z1, …]. */
export interface OutlineShapes {
  cantons: number[][];
  lakes: number[][];
  motorways: number[][];
  mainRoads: number[][];
  /** The grid's extent in the world frame: what the map may show. */
  extent: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export const OUTLINE_COLOURS = {
  abroad: '#161d22',
  land: '#202b32',
  border: '#46586a',
  lake: '#244e72',
  motorway: '#b8783f',
  main: '#7d8a93',
} as const;

/** Checks an overview map file; throws with a reason. */
export function checkOverview(json: unknown): Overview {
  const o = json as Partial<Overview> | undefined;
  if (!o || o.format !== OVERVIEW_FORMAT || o.version !== 1 || !Array.isArray(o.cantons) || typeof o.unit !== 'number' || !o.anchor) throw new Error(`not a ${OVERVIEW_FORMAT} file`);
  return o as Overview;
}

/** The overview's lines in the world frame of `origin` (LV95 of the world's x = z = 0; x east, z south). */
export function outlineShapes(ov: Overview, origin: { e0: number; n0: number }): OutlineShapes {
  const toWorld = (enc: readonly number[]): number[] => {
    const l = decodeLine(enc);
    const out = new Array<number>(l.length);
    for (let i = 0; i < l.length; i += 2) {
      out[i] = ov.anchor.e + l[i]! * ov.unit - origin.e0;
      out[i + 1] = origin.n0 - (ov.anchor.n + l[i + 1]! * ov.unit);
    }
    return out;
  };
  return {
    cantons: ov.cantons.flatMap((c) => c.rings.map(toWorld)),
    lakes: ov.lakes.map(toWorld),
    motorways: ov.motorways.map(toWorld),
    mainRoads: ov.mainRoads.map(toWorld),
    extent: { minX: GRID_EXTENT.minE - origin.e0, maxX: GRID_EXTENT.maxE - origin.e0, minZ: origin.n0 - GRID_EXTENT.maxN, maxZ: origin.n0 - GRID_EXTENT.minN },
  };
}

/** LV95 rectangles (the loaded areas) as world-frame squares [minX, minZ, maxX, maxZ] for `origin`. */
export function areasInFrame(areas: readonly { minE: number; minN: number; maxE: number; maxN: number }[], origin: { e0: number; n0: number }): [number, number, number, number][] {
  return areas.map((r) => [r.minE - origin.e0, origin.n0 - r.maxN, r.maxE - origin.e0, origin.n0 - r.minN]);
}

/** The country outline, drawn outside the loaded squares. */
export class OutlineLayer {
  readonly shapes: OutlineShapes;
  /** The squares of the world loaded now (world frame [minX, minZ, maxX, maxZ]): the outline is drawn elsewhere. */
  private readonly covered: () => readonly [number, number, number, number][];
  private readonly paths: { cantons: Path2D; lakes: Path2D; motorways: Path2D; mainRoads: Path2D };

  constructor(shapes: OutlineShapes, covered: () => readonly [number, number, number, number][]) {
    this.shapes = shapes;
    this.covered = covered;
    const path = (lines: number[][], close: boolean) => {
      const p = new Path2D();
      for (const l of lines) {
        p.moveTo(l[0]!, l[1]!);
        for (let i = 2; i < l.length; i += 2) p.lineTo(l[i]!, l[i + 1]!);
        if (close) p.closePath();
      }
      return p;
    };
    this.paths = { cantons: path(shapes.cantons, true), lakes: path(shapes.lakes, true), motorways: path(shapes.motorways, false), mainRoads: path(shapes.mainRoads, false) };
  }

  /** Draws the outline on `ctx` (device pixels) for a view, outside the loaded squares. */
  draw(ctx: CanvasRenderingContext2D, view: { cx: number; cz: number; mpp: number; width: number; height: number; dpr: number }): void {
    const covered = this.covered();
    const k = view.dpr;
    const W = view.width * k;
    const H = view.height * k;
    const s = k / view.mpp;
    const tx = W / 2 - view.cx * s;
    const tz = H / 2 - view.cz * s;
    ctx.save();
    // everything but the covered squares
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    for (const [a, b, c, d] of covered) ctx.rect(a * s + tx, b * s + tz, (c - a) * s, (d - b) * s);
    ctx.clip('evenodd');
    ctx.fillStyle = OUTLINE_COLOURS.abroad;
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(s, 0, 0, s, tx, tz);
    const px = 1 / s;
    ctx.fillStyle = OUTLINE_COLOURS.land;
    ctx.fill(this.paths.cantons, 'nonzero');
    ctx.fillStyle = OUTLINE_COLOURS.lake;
    ctx.fill(this.paths.lakes, 'nonzero');
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = OUTLINE_COLOURS.border;
    ctx.lineWidth = 1 * k * px;
    ctx.stroke(this.paths.cantons);
    ctx.strokeStyle = OUTLINE_COLOURS.main;
    ctx.lineWidth = Math.max(1, Math.min(3, 12 / view.mpp)) * k * px;
    ctx.stroke(this.paths.mainRoads);
    ctx.strokeStyle = OUTLINE_COLOURS.motorway;
    ctx.lineWidth = Math.max(1.5, Math.min(4, 16 / view.mpp)) * k * px;
    ctx.stroke(this.paths.motorways);
    ctx.restore();
  }
}
