/**
 * Driving overlay on the desktop: speed, the checkpoint run or race (timer,
 * best time), the guide to the next gate (a chevron with the distance over
 * the gate while it is on screen, else an arrow at the screen edge pointing
 * towards it; see guide.ts) and a heading-up minimap of the roads, with the
 * route to the map's destination and a line to the next gate, drawn on a 2D
 * canvas. Shown only while driving.
 */
import { Vector3, type PerspectiveCamera } from 'three';
import type { Driving } from './drive.ts';
import { newPlace, placeGuide, type GuideFrame } from './guide.ts';
import { formatTime } from './race.ts';
import type { Segment } from './roadnet.ts';

/** The next gate the guide points at: where it is, its width (m) and how it looks. */
export interface GuideTarget {
  x: number;
  z: number;
  width?: number;
  look?: 'checkpoint' | 'start' | 'finish';
}

/** Metres from the car to the edge of the minimap. */
const MAP_RANGE = 260;
const ROAD_COLOURS: Record<Segment['surface'], string> = { paved: '#e8e8e8', track: '#d3b98a', path: '#9c8a6c' };
const GUIDE_COLOURS = { checkpoint: '#ffd23f', start: '#7cff9a', finish: '#ffffff' } as const;
/** The guide floats this far above the top of the gate's arch, m (above the checkpoint run's beacons: their width is unknown). */
const GUIDE_LIFT = 2.5;
const BEACON_LIFT = 7;
/** Space the edge arrow keeps from the screen edges, px: clear of the dashboard and the minimap at the bottom. */
const GUIDE_MARGIN = { side: 56, top: 64, bottom: 250 };
const DASH: number[] = [6, 5];
const NO_DASH: number[] = [];

export class DriveHud {
  private readonly root: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly run: HTMLElement;
  private readonly guide: HTMLElement;
  private readonly guideDist: HTMLElement;
  private readonly guideArrow: SVGElement;
  private readonly place = newPlace();
  private readonly frame: GuideFrame = { left: 0, right: 1, top: 0, bottom: 1 };
  private readonly anchor = new Vector3();
  private guideText = '';
  private guideClass = '';
  private readonly map: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  /** The route to draw on the minimap: x, z, y per point (route.ts), from the distance `from` on (the part already driven is left out). */
  route: { pts: Float32Array; cum: Float32Array; from: number } | undefined;
  /** A user race (races.ts `hud()`): its text and gates replace the checkpoint run's; race starts show on the minimap. */
  race: { text: string; target?: GuideTarget; gates: { x: number; z: number }[]; starts: { x: number; z: number }[] } | undefined;

  constructor(root: HTMLElement) {
    this.root = root;
    this.speed = root.querySelector('#drive-kmh')!;
    this.run = root.querySelector('#drive-run')!;
    this.guide = root.querySelector('#drive-guide')!;
    this.guideDist = this.guide.querySelector('.guide-dist')!;
    this.guideArrow = this.guide.querySelector('.guide-arrow')!;
    this.map = root.querySelector('#drive-map')!;
    this.ctx = this.map.getContext('2d')!;
  }

  set visible(on: boolean) {
    this.root.hidden = !on;
    document.body.classList.toggle('driving', on);
  }

  update(d: Driving, now: number, camera: PerspectiveCamera): void {
    const v = d.vehicle;
    this.speed.textContent = Math.round(Math.abs(v.speed) * 3.6).toString();
    const run = d.quiet ? undefined : d.run;
    const best = d.best !== undefined ? `best ${formatTime(d.best)}` : 'no best time yet';
    const target: GuideTarget | undefined = this.race?.text ? this.race.target : run && !run.done ? run.points[run.next] : undefined;
    if (this.race?.text) {
      this.run.textContent = this.race.text;
    } else if (!run || run.points.length === 0) {
      this.run.textContent = 'No checkpoint run: no drivable roads';
    } else if (run.done) {
      this.run.textContent = `Finished in ${formatTime(run.finishedIn ?? 0)} (${best}). N: new run`;
    } else {
      const dist = target ? Math.hypot(target.x - v.position.x, target.z - v.position.z) : 0;
      const t = run.elapsed(now);
      const label = run.next === 0 ? 'Drive to the green start gate' : `Checkpoint ${run.next}/${run.points.length - 1}`;
      this.run.textContent = `${label} · ${dist < 1000 ? `${dist.toFixed(0)} m` : `${(dist / 1000).toFixed(1)} km`}\n${t === undefined ? '–:––.–' : formatTime(t)}  ·  ${best}`;
    }
    this.guide.hidden = !target;
    const look = run && !this.race?.text && run.next === 0 ? 'start' : (target?.look ?? 'checkpoint');
    if (target) this.placeGuide(d, target, look, camera);
    this.drawMap(d, target, look, now);
  }

  /** The chevron over the next gate, or the arrow at the screen edge towards it, with the distance. */
  private placeGuide(d: Driving, t: GuideTarget, look: NonNullable<GuideTarget['look']>, camera: PerspectiveCamera): void {
    const v = d.vehicle;
    const ground = d.groundAt(t.x, t.z, v.position.y) ?? v.position.y;
    const lift = t.width !== undefined ? t.width / 2 + GUIDE_LIFT : BEACON_LIFT;
    camera.updateWorldMatrix(true, false);
    const a = this.anchor.set(t.x, ground + lift, t.z).applyMatrix4(camera.matrixWorldInverse);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const f = this.frame;
    f.left = GUIDE_MARGIN.side / w;
    f.right = 1 - f.left;
    f.top = GUIDE_MARGIN.top / h;
    f.bottom = Math.max(f.top + 0.2, 1 - GUIDE_MARGIN.bottom / h);
    const p = placeGuide(a.x, a.y, a.z, Math.tan((camera.fov * Math.PI) / 360), camera.aspect, f, this.place);
    this.guide.style.transform = `translate(${(p.x * w).toFixed(1)}px, ${(p.y * h).toFixed(1)}px)`;
    if (!p.on) this.guideArrow.style.transform = `rotate(${p.angle.toFixed(3)}rad)`;
    const cls = `${p.on ? '' : 'edge '}look-${look}`;
    if (cls !== this.guideClass) this.guide.className = this.guideClass = cls;
    const dist = Math.hypot(t.x - v.position.x, t.z - v.position.z);
    const text = dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`;
    if (text !== this.guideText) this.guideDist.textContent = this.guideText = text;
  }

  private drawMap(d: Driving, target: GuideTarget | undefined, look: NonNullable<GuideTarget['look']>, now: number): void {
    const c = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const css = this.map.clientWidth || 200;
    if (this.map.width !== Math.round(css * dpr)) {
      this.map.width = this.map.height = Math.round(css * dpr);
    }
    const size = this.map.width;
    const half = size / 2;
    const scale = half / MAP_RANGE;
    const v = d.vehicle;
    const fx = -Math.sin(v.yaw);
    const fz = -Math.cos(v.yaw);
    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);
    // heading up: screen right is the car's right, screen up its forward
    const sx = (x: number, z: number) => half + ((x - v.position.x) * rx + (z - v.position.z) * rz) * scale;
    const sy = (x: number, z: number) => half - ((x - v.position.x) * fx + (z - v.position.z) * fz) * scale;
    c.clearRect(0, 0, size, size);
    c.save();
    c.beginPath();
    c.arc(half, half, half - 1, 0, Math.PI * 2);
    c.fillStyle = 'rgba(20, 28, 36, 0.72)';
    c.fill();
    c.clip();
    c.lineCap = 'round';
    d.world.roads.forEachNear(v.position.x, v.position.z, MAP_RANGE * 1.42, (s) => {
      c.strokeStyle = ROAD_COLOURS[s.surface];
      c.lineWidth = Math.max(s.surface === 'path' ? 0.8 : 1.4, s.half * 2 * scale);
      c.beginPath();
      c.moveTo(sx(s.ax, s.az), sy(s.ax, s.az));
      c.lineTo(sx(s.bx, s.bz), sy(s.bx, s.bz));
      c.stroke();
    });
    const route = this.route;
    if (route) {
      c.beginPath();
      let started = false;
      const near = (MAP_RANGE * 1.5) ** 2;
      for (let i = 0; i < route.cum.length; i++) {
        if (route.cum[i + 1] !== undefined && route.cum[i + 1]! < route.from) continue;
        const x = route.pts[i * 3]!;
        const z = route.pts[i * 3 + 1]!;
        if ((x - v.position.x) ** 2 + (z - v.position.z) ** 2 > near) {
          if (started) break;
          continue;
        }
        if (started) c.lineTo(sx(x, z), sy(x, z));
        else c.moveTo(sx(x, z), sy(x, z));
        started = true;
      }
      c.lineJoin = 'round';
      c.strokeStyle = 'rgba(199, 125, 255, 0.9)';
      c.lineWidth = 5 * (size / 200);
      c.stroke();
    }
    // race starts (magenta) and the race's gates: the next one held at the rim when far
    const u0 = size / 200;
    for (const st of this.race?.starts ?? []) {
      const x = sx(st.x, st.z);
      const y = sy(st.x, st.z);
      if (Math.hypot(x - half, y - half) > half - 6) continue;
      c.beginPath();
      c.arc(x, y, 5 * u0, 0, Math.PI * 2);
      c.fillStyle = '#ff4fd8';
      c.fill();
    }
    // a dashed line from the car to the next gate (to the rim when it is far)
    if (target) {
      let x = sx(target.x, target.z) - half;
      let y = sy(target.x, target.z) - half;
      const r = Math.hypot(x, y);
      if (r > half - 8) {
        x *= (half - 8) / r;
        y *= (half - 8) / r;
      }
      c.setLineDash(DASH);
      c.strokeStyle = GUIDE_COLOURS[look];
      c.globalAlpha = 0.85;
      c.lineWidth = 2 * u0;
      c.beginPath();
      c.moveTo(half, half);
      c.lineTo(half + x, half + y);
      c.stroke();
      c.setLineDash(NO_DASH);
      // a pulsing ring around it
      const pulse = 0.5 + 0.5 * Math.sin(now * 5);
      c.beginPath();
      c.arc(half + x, half + y, (9 + 3 * pulse) * u0, 0, Math.PI * 2);
      c.globalAlpha = 0.9 - 0.5 * pulse;
      c.lineWidth = 2 * u0;
      c.stroke();
      c.globalAlpha = 1;
    }
    const gates = this.race?.gates ?? [];
    for (let i = gates.length - 1; i >= 0; i--) {
      const p = gates[i]!;
      let x = sx(p.x, p.z) - half;
      let y = sy(p.x, p.z) - half;
      const r = Math.hypot(x, y);
      if (r > half - 8) {
        if (i) continue;
        x *= (half - 8) / r;
        y *= (half - 8) / r;
      }
      c.beginPath();
      c.arc(half + x, half + y, (i ? 4 : 6) * u0, 0, Math.PI * 2);
      if (i) {
        c.strokeStyle = '#ffd23f';
        c.lineWidth = 2;
        c.stroke();
      } else {
        c.fillStyle = '#ffd23f';
        c.fill();
      }
    }
    // checkpoints: the next one filled (held at the rim when far), later ones as rings
    const run = d.quiet ? undefined : d.run;
    if (run) {
      for (let i = run.points.length - 1; i >= run.next; i--) {
        const p = run.points[i]!;
        let x = sx(p.x, p.z) - half;
        let y = sy(p.x, p.z) - half;
        const r = Math.hypot(x, y);
        const next = i === run.next;
        if (r > half - 8) {
          if (!next) continue;
          x *= (half - 8) / r;
          y *= (half - 8) / r;
        }
        c.beginPath();
        c.arc(half + x, half + y, next ? 6 * (size / 200) : 4 * (size / 200), 0, Math.PI * 2);
        if (next) {
          c.fillStyle = i === 0 ? '#7cff9a' : '#ffd23f';
          c.fill();
        } else {
          c.strokeStyle = '#9fd8ff';
          c.lineWidth = 2;
          c.stroke();
        }
      }
    }
    c.restore();
    // north on the rim
    const nx = sx(v.position.x, v.position.z - MAP_RANGE) - half;
    const ny = sy(v.position.x, v.position.z - MAP_RANGE) - half;
    const k = (half - 11 * (size / 200)) / Math.hypot(nx, ny);
    c.fillStyle = '#ff8a80';
    c.font = `bold ${Math.round(13 * (size / 200))}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', half + nx * k, half + ny * k);
    // the car
    const u = size / 200;
    c.beginPath();
    c.moveTo(half, half - 8 * u);
    c.lineTo(half + 5 * u, half + 6 * u);
    c.lineTo(half, half + 3 * u);
    c.lineTo(half - 5 * u, half + 6 * u);
    c.closePath();
    c.fillStyle = '#ffffff';
    c.fill();
  }
}
