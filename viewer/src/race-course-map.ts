/**
 * A race's course on the 2D map: the line along the roads from gate to gate,
 * the numbered checkpoints, start and finish, and the ramps. The race designer
 * draws the race being edited with it (with its selection and the drag), and
 * the race list the picked race, which cannot be changed there.
 */
import { t } from './locale.ts';
import { itemPose, raceItems, sameSelection, type Selection } from './race-editor.ts';
import { gateWidth, toneCss, type Pose, type RaceDoc } from './race-model.ts';
import type { Route } from './route.ts';

/** The map's view while it draws: world to canvas, canvas pixels per CSS pixel and metres per CSS pixel. */
export interface CourseView {
  sx(x: number): number;
  sy(z: number): number;
  k: number;
  mpp: number;
}

/** The way along the roads from one gate to the next; undefined without one (a straight dashed line then). */
export type RouteBetween = (a: Pose, b: Pose) => Pick<Route, 'pts'> | undefined;

/** The race's legs from gate to gate; a circuit goes back to its start. */
function courseLegs(r: RaceDoc): [Selection, Selection][] {
  const gates: Selection[] = raceItems(r).filter((s) => s.kind !== 'ramp' && !(s.kind === 'finish' && r.kind === 'circuit'));
  if (r.kind === 'circuit' && r.start && r.checkpoints.length) gates.push({ kind: 'start' });
  return gates.slice(1).map((s, i) => [gates[i]!, s]);
}

/** The box of the map that holds the whole course: gates, ramps and the way between them; undefined for a race without any. */
export function courseBox(r: RaceDoc, route: RouteBetween): { minX: number; minZ: number; maxX: number; maxZ: number } | undefined {
  const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  const add = (x: number, z: number) => {
    box.minX = Math.min(box.minX, x);
    box.minZ = Math.min(box.minZ, z);
    box.maxX = Math.max(box.maxX, x);
    box.maxZ = Math.max(box.maxZ, z);
  };
  for (const s of raceItems(r)) {
    const p = itemPose(r, s)!;
    add(p.x, p.z);
  }
  for (const [a, b] of courseLegs(r)) {
    const pts = route(itemPose(r, a)!, itemPose(r, b)!)?.pts ?? [];
    for (let i = 0; i + 1 < pts.length; i += 3) add(pts[i]!, pts[i + 1]!);
  }
  return box.minX <= box.maxX ? box : undefined;
}

/** Draws the course. `poseOf`: where an item is while it is dragged; `selection`: the item being edited, in its own colour. */
export function drawCourse(c: CanvasRenderingContext2D, { sx, sy, k, mpp }: CourseView, r: RaceDoc, opts: { route: RouteBetween; poseOf?(s: Selection): Pose; selection?: Selection }): void {
  const poseOf = opts.poseOf ?? ((s: Selection): Pose => itemPose(r, s)!);
  // the line along the roads from gate to gate
  const legs = courseLegs(r).map(([a, b]) => [poseOf(a), poseOf(b)] as const);
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  for (const [a, b] of legs) {
    const route = opts.route(a, b);
    c.beginPath();
    if (route) {
      const pts = route.pts;
      c.moveTo(sx(a.x), sy(a.z));
      for (let j = 0; j < pts.length; j += 3) c.lineTo(sx(pts[j]!), sy(pts[j + 1]!));
      c.lineTo(sx(b.x), sy(b.z));
      c.setLineDash([]);
    } else {
      c.moveTo(sx(a.x), sy(a.z));
      c.lineTo(sx(b.x), sy(b.z));
      c.setLineDash([6 * k, 6 * k]);
    }
    c.strokeStyle = 'rgba(255, 210, 26, 0.55)';
    c.lineWidth = 4 * k;
    c.stroke();
  }
  c.setLineDash([]);
  // ramps
  r.ramps.forEach((ramp, index) => {
    const s: Selection = { kind: 'ramp', index };
    const p = poseOf(s);
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const hw = ramp.width / 2;
    const corners = [
      [p.x - rx * hw, p.z - rz * hw],
      [p.x + rx * hw, p.z + rz * hw],
      [p.x + rx * hw + fx * ramp.length, p.z + rz * hw + fz * ramp.length],
      [p.x - rx * hw + fx * ramp.length, p.z - rz * hw + fz * ramp.length],
    ];
    c.beginPath();
    corners.forEach(([x, z], i) => (i ? c.lineTo(sx(x!), sy(z!)) : c.moveTo(sx(x!), sy(z!))));
    c.closePath();
    const selected = sameSelection(s, opts.selection);
    c.fillStyle = selected ? 'rgba(79, 227, 255, 0.55)' : 'rgba(255, 196, 32, 0.55)';
    c.strokeStyle = selected ? '#4fe3ff' : '#ffc420';
    c.lineWidth = 2 * k;
    c.fill();
    c.stroke();
    label(c, sx(p.x), sy(p.z), t('races.map.rampMark', { n: index + 1 }), k, selected ? '#4fe3ff' : '#ffc420', ramp.boost.mode !== 'off' ? '#ff6b6b' : '#1a1300');
    arrow(c, sx(p.x), sy(p.z), p.yaw, Math.max(14, ramp.length / mpp) * k, selected ? '#4fe3ff' : '#ffc420', k);
  });
  // gates: a bar across, an arrow along, a number
  for (const s of raceItems(r)) {
    if (s.kind === 'ramp') continue;
    const p = poseOf(s);
    const w = s.kind === 'start' ? r.gateWidth : s.kind === 'finish' ? gateWidth(r, r.finish!) : gateWidth(r, r.checkpoints[s.index]!);
    const selected = sameSelection(s, opts.selection);
    const tone = s.kind === 'checkpoint' ? r.checkpoints[s.index]!.tone : undefined;
    const colour = selected ? '#4fe3ff' : s.kind === 'start' ? '#5dff86' : s.kind === 'finish' ? '#ffffff' : tone ? toneCss(tone) : '#ffd21a';
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const half = Math.max(w / 2, 6 * mpp);
    c.beginPath();
    c.moveTo(sx(p.x - rx * half), sy(p.z - rz * half));
    c.lineTo(sx(p.x + rx * half), sy(p.z + rz * half));
    c.strokeStyle = '#0b1014';
    c.lineWidth = 7 * k;
    c.stroke();
    c.strokeStyle = colour;
    c.lineWidth = 4 * k;
    if (s.kind === 'finish') c.setLineDash([4 * k, 4 * k]);
    c.stroke();
    c.setLineDash([]);
    arrow(c, sx(p.x), sy(p.z), p.yaw, (selected ? 34 : 18) * k, colour, k);
    const custom = s.kind === 'checkpoint' ? r.checkpoints[s.index]!.width !== undefined : s.kind === 'finish' ? r.finish?.width !== undefined : false;
    const text = s.kind === 'start' ? t('races.map.startMark') : s.kind === 'finish' ? t('races.map.finishMark') : String(s.index + 1);
    label(c, sx(p.x + rx * (half + 8 * mpp)), sy(p.z + rz * (half + 8 * mpp)), selected ? `${text} · ${w} m${custom ? '*' : ''}` : text, k, colour, '#0b1014');
  }
  c.restore();
}

function arrow(c: CanvasRenderingContext2D, x: number, y: number, yaw: number, len: number, colour: string, k: number): void {
  c.save();
  c.translate(x, y);
  c.rotate(-yaw);
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(0, -len);
  c.moveTo(-5 * k, -len + 7 * k);
  c.lineTo(0, -len);
  c.lineTo(5 * k, -len + 7 * k);
  c.strokeStyle = colour;
  c.lineWidth = 2.5 * k;
  c.stroke();
  c.restore();
}

function label(c: CanvasRenderingContext2D, x: number, y: number, text: string, k: number, fill: string, edge: string): void {
  c.save();
  c.font = `700 ${12 * k}px system-ui, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = 3.5 * k;
  c.strokeStyle = edge;
  c.strokeText(text, x, y);
  c.fillStyle = fill;
  c.fillText(text, x, y);
  c.restore();
}
