/**
 * Driving overlay on the desktop: speed, the checkpoint run or race (timer,
 * best time), the guide to the next gate (a chevron with the distance over
 * the gate while it is on screen, else an arrow at the screen edge pointing
 * towards it; see guide.ts) and the minimap close up (minimap.ts). Shown
 * only while driving.
 */
import { Vector3, type PerspectiveCamera } from 'three';
import type { Driving } from './drive.ts';
import { newPlace, placeGuide, type GuideFrame } from './guide.ts';
import { formatTime } from './race.ts';
import type { Minimap } from './minimap.ts';
import { toneCss, type GateLook } from './race-model.ts';

/** The next gate the guide points at: where it is, its width (m) and how it looks. */
export interface GuideTarget {
  x: number;
  z: number;
  width?: number;
  look?: GateLook;
}

/** Metres from the car to the edge of the minimap. */
export const DRIVE_MAP_RANGE = 260;
const GUIDE_COLOURS: Readonly<Record<GateLook, string>> = { checkpoint: '#ffd23f', start: '#7cff9a', finish: '#ffffff', warning: toneCss('warning'), danger: toneCss('danger') };
/** The guide floats this far above the top of the gate's arch, m (above the checkpoint run's beacons: their width is unknown). */
const GUIDE_LIFT = 2.5;
const BEACON_LIFT = 7;
/** Space the edge arrow keeps from the screen edges, px: clear of the dashboard and the minimap at the bottom. */
const GUIDE_MARGIN = { side: 56, top: 64, bottom: 250 };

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
  private readonly minimap: Minimap;
  /** The minimap is drawn (the `minimap` option). */
  showMap = true;
  /** The route to draw on the minimap: x, z, y per point (route.ts), from the distance `from` on (the part already driven is left out). */
  route: { pts: Float32Array; cum: Float32Array; from: number } | undefined;
  /** A user race (races.ts `hud()`): its text and gates replace the checkpoint run's; race starts show on the minimap. */
  race: { text: string; target?: GuideTarget; gates: { x: number; z: number }[]; starts: { x: number; z: number }[] } | undefined;

  /** The game's container: it carries the `driving` class while the HUD shows (the stylesheet hides other panels then). */
  private readonly state: HTMLElement;

  constructor(root: HTMLElement, minimap: Minimap, state: HTMLElement) {
    this.minimap = minimap;
    this.root = root;
    this.state = state;
    this.speed = root.querySelector('#drive-kmh')!;
    this.run = root.querySelector('#drive-run')!;
    this.guide = root.querySelector('#drive-guide')!;
    this.guideDist = this.guide.querySelector('.guide-dist')!;
    this.guideArrow = this.guide.querySelector('.guide-arrow')!;
  }

  set visible(on: boolean) {
    this.root.hidden = !on;
    this.minimap.visible = on && this.showMap;
    this.state.classList.toggle('driving', on);
  }

  update(d: Driving, now: number, camera: PerspectiveCamera): void {
    const v = d.vehicle;
    this.speed.textContent = Math.round(Math.abs(v.speed) * 3.6).toString();
    const run = d.quiet ? undefined : d.run;
    const best = d.best !== undefined ? `best ${formatTime(d.best)}` : 'no best time yet';
    const target: GuideTarget | undefined = this.race?.text ? this.race.target : run && !run.done ? run.points[run.next] : undefined;
    if (this.race?.text) {
      this.run.textContent = this.race.text;
    } else if (!run) {
      this.run.textContent = d.quiet ? '' : 'N: random checkpoint run';
    } else if (run.points.length === 0) {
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
    this.minimap.visible = this.showMap;
    if (!this.showMap) return;
    this.minimap.draw(
      { x: v.position.x, z: v.position.z, yaw: v.yaw, range: DRIVE_MAP_RANGE },
      {
        roads: d.world.roads,
        ...(this.route ? { route: this.route } : {}),
        starts: this.race?.starts ?? [],
        gates: this.race?.gates ?? [],
        ...(run ? { run } : {}),
        ...(target ? { target: { x: target.x, z: target.z, colour: GUIDE_COLOURS[look] } } : {}),
      },
      now,
    );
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
    if (cls !== this.guideClass) {
      this.guide.className = this.guideClass = cls;
      this.guide.style.setProperty('--guide', GUIDE_COLOURS[look]);
    }
    const dist = Math.hypot(t.x - v.position.x, t.z - v.position.z);
    const text = dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`;
    if (text !== this.guideText) this.guideDist.textContent = this.guideText = text;
  }
}
