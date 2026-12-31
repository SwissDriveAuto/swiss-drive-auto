/**
 * The compass while flying: a heading tape at the top centre of the screen,
 * the directions (N, NE, E …) and ticks every 5° sliding under a fixed mark,
 * with the heading in degrees. Drawn on a 2D canvas.
 */
import { headingOf } from './location.ts';
import { t, type EngineKey } from './locale.ts';
import { ShownSize } from './page-writes.ts';

/** Degrees shown across the tape. */
const SPAN = 120;
/** The eight compass points from north, clockwise (their letters differ by language: N, NO, O … in German). */
const POINTS: readonly EngineKey[] = ['map.compass.n', 'map.compass.ne', 'map.compass.e', 'map.compass.se', 'map.compass.s', 'map.compass.sw', 'map.compass.w', 'map.compass.nw'];

/** The compass heading, degrees clockwise from north, of a yaw (0 faces north, −z; positive turns left), unrounded (location.ts `headingOf` rounds). */
export function headingDeg(yaw: number): number {
  const h = (-yaw * 180) / Math.PI;
  return ((h % 360) + 360) % 360;
}

/** The compass point of a heading, degrees from north: "NE". */
export const compassPoint = (heading: number): string => t(POINTS[((Math.round(heading / 45) % 8) + 8) % 8]!);

/** The marks on the tape for a heading: each at its offset from the centre in degrees (−SPAN/2 … SPAN/2), with a label every 45°. */
export function tapeMarks(heading: number, span = SPAN): { offset: number; deg: number; label?: string }[] {
  const marks: { offset: number; deg: number; label?: string }[] = [];
  const first = Math.ceil((heading - span / 2) / 5) * 5;
  for (let d = first; d <= heading + span / 2; d += 5) {
    const deg = ((d % 360) + 360) % 360;
    marks.push({ offset: d - heading, deg, ...(deg % 45 === 0 ? { label: t(POINTS[deg / 45]!) } : {}) });
  }
  return marks;
}

export class Compass {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly shown: ShownSize;
  private last = NaN;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.shown = new ShownSize(canvas);
  }

  set visible(on: boolean) {
    if (this.canvas.hidden === !on) return;
    this.canvas.hidden = !on;
    this.last = NaN;
  }

  draw(yaw: number): void {
    const heading = headingDeg(yaw);
    const cv = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const shown = this.shown.now;
    const w = Math.round((shown.width || 320) * dpr);
    const h = Math.round((shown.height || 40) * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
      this.last = NaN;
    }
    if (Math.abs(heading - this.last) < 0.05) return;
    this.last = heading;
    const c = this.ctx;
    const u = h / 40;
    const px = w / SPAN;
    c.clearRect(0, 0, w, h);
    c.fillStyle = 'rgba(20, 28, 36, 0.72)';
    c.beginPath();
    c.roundRect(0, 0, w, h, 8 * u);
    c.fill();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const m of tapeMarks(heading)) {
      const x = w / 2 + m.offset * px;
      const fade = 1 - Math.min(1, Math.abs(m.offset) / (SPAN / 2)) ** 2;
      c.globalAlpha = 0.25 + 0.75 * fade;
      if (m.label) {
        c.fillStyle = m.deg === 0 ? '#ff8a80' : '#ffffff';
        c.font = `bold ${Math.round((m.label.length === 1 ? 15 : 12) * u)}px system-ui, sans-serif`;
        c.fillText(m.label, x, 16 * u);
      } else {
        c.fillStyle = '#cfd8e0';
        const big = m.deg % 15 === 0;
        c.fillRect(x - 0.5 * u, (big ? 11 : 14) * u, 1 * u, (big ? 10 : 5) * u);
      }
    }
    c.globalAlpha = 1;
    // the fixed mark and the heading
    c.fillStyle = '#ffd23f';
    c.beginPath();
    c.moveTo(w / 2, 4 * u);
    c.lineTo(w / 2 - 5 * u, 0);
    c.lineTo(w / 2 + 5 * u, 0);
    c.closePath();
    c.fill();
    c.font = `${Math.round(11 * u)}px system-ui, sans-serif`;
    c.fillText(`${headingOf(yaw)}°`, w / 2, 32 * u);
  }
}
