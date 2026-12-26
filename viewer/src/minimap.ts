/**
 * The heading-up minimap at the bottom right: the roads around the player,
 * the national border,
 * the route to the map's destination, race starts and gates and a line to
 * the next gate, with N, E, S and W on the rim. Drawn on a
 * 2D canvas while driving (close up) and flying (zoomed out).
 */
import type { Segment } from './roadnet.ts';
import { t, type EngineKey } from './locale.ts';
import type { BorderLine } from './border-line.ts';
import type { Person } from './people.ts';
import { BORDER_STYLE } from './map-tiles.ts';

/** Where the minimap is centred, which way is up (the yaw: 0 faces north, −z) and how far its edge is, m. */
export interface MinimapView {
  x: number;
  z: number;
  yaw: number;
  range: number;
  /** Of the arrow in the middle; white without it. */
  colour?: string;
}

export interface MinimapLayers {
  roads?: { forEachNear(x: number, z: number, radius: number, fn: (s: Segment) => void): void };
  /** The route: x, z, y per point (route.ts), from the distance `from` on (the part already driven is left out). */
  route?: { pts: Float32Array; cum: Float32Array; from: number };
  /** Race starts (magenta dots). */
  starts?: readonly { x: number; z: number }[];
  /** The race's next gates, the next one first (held at the rim when far). */
  gates?: readonly { x: number; z: number }[];
  /** The next gate: a dashed line to it and a pulsing ring, in `colour`. */
  target?: { x: number; z: number; colour: string };
  /** The others at the screen: a dot in their colour, at the rim when they are farther away. */
  people?: readonly Pick<Person, 'x' | 'z' | 'colour'>[];
}

const ROAD_COLOURS: Record<Segment['surface'], string> = { paved: '#e8e8e8', track: '#d3b98a', path: '#9c8a6c' };
/** Beyond this range paths are left out (too fine to read, and many). */
const PATH_RANGE = 600;
const DASH: number[] = [6, 5];
const NO_DASH: number[] = [];
const COMPASS = [
  { label: 'map.compass.n', x: 0, z: -1, colour: '#ff8a80' },
  { label: 'map.compass.e', x: 1, z: 0, colour: '#e8eef4' },
  { label: 'map.compass.s', x: 0, z: 1, colour: '#e8eef4' },
  { label: 'map.compass.w', x: -1, z: 0, colour: '#e8eef4' },
] as const satisfies readonly { label: EngineKey; x: number; z: number; colour: string }[];

export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  /** The national border, drawn over the roads (a world whose package has it). */
  border: BorderLine | undefined;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  set visible(on: boolean) {
    this.canvas.hidden = !on;
  }

  get visible(): boolean {
    return !this.canvas.hidden;
  }

  draw(view: MinimapView, layers: MinimapLayers, now: number): void {
    const c = this.ctx;
    const map = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const css = map.clientWidth || 200;
    if (map.width !== Math.round(css * dpr)) map.width = map.height = Math.round(css * dpr);
    const size = map.width;
    const half = size / 2;
    const range = view.range;
    const scale = half / range;
    const u = size / 200;
    const fx = -Math.sin(view.yaw);
    const fz = -Math.cos(view.yaw);
    const rx = Math.cos(view.yaw);
    const rz = -Math.sin(view.yaw);
    // heading up: screen right is the player's right, screen up its forward
    const sx = (x: number, z: number) => half + ((x - view.x) * rx + (z - view.z) * rz) * scale;
    const sy = (x: number, z: number) => half - ((x - view.x) * fx + (z - view.z) * fz) * scale;
    /** A point relative to the centre, pulled in to the rim when it is outside (`far` true then). */
    const rim = (x: number, z: number, keep = 8 * u) => {
      let dx = sx(x, z) - half;
      let dy = sy(x, z) - half;
      const r = Math.hypot(dx, dy);
      const far = r > half - keep;
      if (far) {
        dx *= (half - keep) / r;
        dy *= (half - keep) / r;
      }
      return { x: half + dx, y: half + dy, far };
    };
    c.clearRect(0, 0, size, size);
    c.save();
    c.beginPath();
    c.arc(half, half, half - 1, 0, Math.PI * 2);
    c.fillStyle = 'rgba(20, 28, 36, 0.72)';
    c.fill();
    c.clip();
    c.lineCap = 'round';
    const paths = range <= PATH_RANGE;
    layers.roads?.forEachNear(view.x, view.z, range * 1.42, (s) => {
      if (s.surface === 'path' && !paths) return;
      c.strokeStyle = ROAD_COLOURS[s.surface];
      c.lineWidth = Math.max(s.surface === 'path' ? 0.8 : range > PATH_RANGE ? 1 : 1.4, s.half * 2 * scale);
      c.beginPath();
      c.moveTo(sx(s.ax, s.az), sy(s.ax, s.az));
      c.lineTo(sx(s.bx, s.bz), sy(s.bx, s.bz));
      c.stroke();
    });
    // the border: every piece from its own start, so its dashes stay in place while the map moves
    c.beginPath();
    let border = false;
    this.border?.forEachNear(view.x, view.z, range * 1.42, (l) => {
      border = true;
      c.moveTo(sx(l[0]!, l[1]!), sy(l[0]!, l[1]!));
      for (let i = 2; i < l.length; i += 2) c.lineTo(sx(l[i]!, l[i + 1]!), sy(l[i]!, l[i + 1]!));
    });
    if (border) {
      c.lineJoin = 'round';
      c.lineCap = 'butt';
      c.strokeStyle = BORDER_STYLE.band.colour;
      c.lineWidth = BORDER_STYLE.band.px * u;
      c.stroke();
      c.strokeStyle = BORDER_STYLE.colour;
      c.lineWidth = BORDER_STYLE.minPx * u;
      c.setLineDash(BORDER_STYLE.dash.map((d) => d * BORDER_STYLE.minPx * u));
      c.stroke();
      c.setLineDash(NO_DASH);
      c.lineCap = 'round';
    }
    const route = layers.route;
    if (route) {
      c.beginPath();
      let started = false;
      const near = (range * 1.5) ** 2;
      for (let i = 0; i < route.cum.length; i++) {
        if (route.cum[i + 1] !== undefined && route.cum[i + 1]! < route.from) continue;
        const x = route.pts[i * 3]!;
        const z = route.pts[i * 3 + 1]!;
        if ((x - view.x) ** 2 + (z - view.z) ** 2 > near) {
          if (started) break;
          continue;
        }
        if (started) c.lineTo(sx(x, z), sy(x, z));
        else c.moveTo(sx(x, z), sy(x, z));
        started = true;
      }
      c.lineJoin = 'round';
      c.strokeStyle = 'rgba(199, 125, 255, 0.9)';
      c.lineWidth = 5 * u;
      c.stroke();
    }
    for (const st of layers.starts ?? []) {
      const x = sx(st.x, st.z);
      const y = sy(st.x, st.z);
      if (Math.hypot(x - half, y - half) > half - 6) continue;
      c.beginPath();
      c.arc(x, y, 5 * u, 0, Math.PI * 2);
      c.fillStyle = '#ff4fd8';
      c.fill();
    }
    const target = layers.target;
    if (target) {
      const p = rim(target.x, target.z);
      c.setLineDash(DASH);
      c.strokeStyle = target.colour;
      c.globalAlpha = 0.85;
      c.lineWidth = 2 * u;
      c.beginPath();
      c.moveTo(half, half);
      c.lineTo(p.x, p.y);
      c.stroke();
      c.setLineDash(NO_DASH);
      const pulse = 0.5 + 0.5 * Math.sin(now * 5);
      c.beginPath();
      c.arc(p.x, p.y, (9 + 3 * pulse) * u, 0, Math.PI * 2);
      c.globalAlpha = 0.9 - 0.5 * pulse;
      c.lineWidth = 2 * u;
      c.stroke();
      c.globalAlpha = 1;
    }
    const gates = layers.gates ?? [];
    for (let i = gates.length - 1; i >= 0; i--) {
      const p = rim(gates[i]!.x, gates[i]!.z);
      if (p.far && i) continue;
      c.beginPath();
      c.arc(p.x, p.y, (i ? 4 : 6) * u, 0, Math.PI * 2);
      if (i) {
        c.strokeStyle = '#ffd23f';
        c.lineWidth = 2;
        c.stroke();
      } else {
        c.fillStyle = '#ffd23f';
        c.fill();
      }
    }
    c.restore();
    // N, E, S and W on the rim
    c.font = `bold ${Math.round(13 * u)}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 3 * u;
    c.strokeStyle = 'rgba(20, 28, 36, 0.9)';
    const k = half - 11 * u;
    for (const d of COMPASS) {
      const ox = (d.x * rx + d.z * rz) * k;
      const oy = -(d.x * fx + d.z * fz) * k;
      const label = t(d.label);
      c.strokeText(label, half + ox, half + oy);
      c.fillStyle = d.colour;
      c.fillText(label, half + ox, half + oy);
    }
    for (const o of layers.people ?? []) {
      const p = rim(o.x, o.z);
      c.beginPath();
      c.arc(p.x, p.y, 7 * u, 0, Math.PI * 2);
      c.fillStyle = o.colour;
      c.strokeStyle = '#0b1014';
      c.lineWidth = 2 * u;
      c.fill();
      c.stroke();
    }
    // the player
    c.beginPath();
    c.moveTo(half, half - 8 * u);
    c.lineTo(half + 5 * u, half + 6 * u);
    c.lineTo(half, half + 3 * u);
    c.lineTo(half - 5 * u, half + 6 * u);
    c.closePath();
    c.fillStyle = view.colour ?? '#ffffff';
    c.fill();
  }
}
