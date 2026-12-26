/** What every map with north up draws over its tiles: names, the route, the destination, the house, the cross. The large map (map-screen.ts) and the maps of the split screen (half-map.ts) use it. */
import { MAP_COLOURS, type MapView } from './map-tiles.ts';
import { pointFallback } from './place-label.ts';
import type { PlaceHit, PlaceIndex } from './places.ts';
import type { Route } from './route.ts';
import { t } from './locale.ts';

/** From the world to the pixels of the canvas. */
export function onMap(v: MapView): { sx(x: number): number; sy(z: number): number } {
  return {
    sx: (x) => ((x - v.cx) / v.mpp + v.width / 2) * v.dpr,
    sy: (z) => ((z - v.cz) / v.mpp + v.height / 2) * v.dpr,
  };
}

/** The route: a bright line with a dark edge, and a dashed line where the road ends before the destination. `p`: the player. */
export function drawRoute(c: CanvasRenderingContext2D, v: MapView, route: Route, p: { x: number; z: number }): void {
  if (route.cum.length < 2) return;
  const { sx, sy } = onMap(v);
  const k = v.dpr;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.beginPath();
  const pts = route.pts;
  // skip points closer than a pixel
  let lx = Infinity;
  let ly = Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const x = sx(pts[i]!);
    const y = sy(pts[i + 1]!);
    if (i > 0 && i < pts.length - 3 && Math.abs(x - lx) + Math.abs(y - ly) < 1.5) continue;
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
    lx = x;
    ly = y;
  }
  const w = Math.max(4, Math.min(12, 8 / v.mpp)) * k;
  c.strokeStyle = MAP_COLOURS.routeCasing;
  c.lineWidth = w + 3 * k;
  c.stroke();
  c.strokeStyle = MAP_COLOURS.route;
  c.lineWidth = w;
  c.stroke();
  const end = pts.length - 3;
  if (route.dest.gap > 2) dashed(c, k, sx(pts[end]!), sy(pts[end + 1]!), sx(route.dest.x), sy(route.dest.z));
  if (Math.hypot(p.x - pts[0]!, p.z - pts[1]!) > 3) dashed(c, k, sx(p.x), sy(p.z), sx(pts[0]!), sy(pts[1]!));
}

/** The cross in the middle, at which a gamepad or the keys choose. */
export function drawCross(c: CanvasRenderingContext2D, v: MapView): void {
  const k = v.dpr;
  const cx = (v.width / 2) * k;
  const cy = (v.height / 2) * k;
  c.strokeStyle = '#ffffff';
  c.lineWidth = 2 * k;
  c.beginPath();
  c.moveTo(cx - 12 * k, cy);
  c.lineTo(cx + 12 * k, cy);
  c.moveTo(cx, cy - 12 * k);
  c.lineTo(cx, cy + 12 * k);
  c.stroke();
}

/** The name of a chosen point: after a place within 40 pixels, else "Point on the map". */
export function nameOf(index: PlaceIndex | undefined, x: number, z: number, mpp: number): string {
  let label = pointFallback();
  let best = (40 * mpp) ** 2;
  for (const p of index?.places ?? []) {
    if (p.kind === 'street') continue;
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < best) {
      best = d;
      label = t('map.near', { place: p.name });
    }
  }
  return label;
}

function dashed(c: CanvasRenderingContext2D, k: number, x0: number, y0: number, x1: number, y1: number): void {
  c.save();
  c.setLineDash([6 * k, 6 * k]);
  c.strokeStyle = MAP_COLOURS.route;
  c.lineWidth = 3 * k;
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1, y1);
  c.stroke();
  c.restore();
}

/** The destination: a pin with its tip at (x, y) of the canvas. */
export function drawPin(c: CanvasRenderingContext2D, x: number, y: number, k: number): void {
  c.save();
  c.translate(x, y);
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-4 * k, -8 * k, -10 * k, -12 * k, -10 * k, -20 * k);
  c.arc(0, -20 * k, 10 * k, Math.PI, 0);
  c.bezierCurveTo(10 * k, -12 * k, 4 * k, -8 * k, 0, 0);
  c.fillStyle = '#ffd23f';
  c.strokeStyle = '#1a1300';
  c.lineWidth = 2 * k;
  c.fill();
  c.stroke();
  c.beginPath();
  c.arc(0, -20 * k, 4 * k, 0, Math.PI * 2);
  c.fillStyle = '#1a1300';
  c.fill();
  c.restore();
}

export function drawHouse(c: CanvasRenderingContext2D, x: number, y: number, k: number): void {
  c.save();
  c.translate(x, y);
  c.beginPath();
  c.moveTo(0, -11 * k);
  c.lineTo(10 * k, -2 * k);
  c.lineTo(7 * k, -2 * k);
  c.lineTo(7 * k, 8 * k);
  c.lineTo(-7 * k, 8 * k);
  c.lineTo(-7 * k, -2 * k);
  c.lineTo(-10 * k, -2 * k);
  c.closePath();
  c.fillStyle = '#7cff9a';
  c.strokeStyle = '#06210e';
  c.lineWidth = 2 * k;
  c.fill();
  c.stroke();
  c.restore();
}

/** Settlement, station and stop names by zoom, without overlaps (the bigger first). */
export function drawLabels(c: CanvasRenderingContext2D, v: MapView, index: PlaceIndex): void {
  const { sx, sy } = onMap(v);
  const k = v.dpr;
  const W = v.width * k;
  const H = v.height * k;
  const wanted: { p: PlaceHit; size: number; prio: number }[] = [];
  for (const p of index.places) {
    let size = 0;
    let prio = 0;
    if (p.kind === 'town') {
      // bigger places from farther out
      const shown = p.rank >= 8 ? 800 : p.rank >= 7 ? 400 : p.rank >= 6 ? 200 : p.rank >= 5 ? 80 : p.rank >= 4 ? 40 : p.rank >= 3 ? 18 : p.rank >= 1 ? 7 : 3.5;
      if (v.mpp > shown) continue;
      size = 12 + Math.min(6, p.rank);
      prio = 10 + p.rank;
    } else if (p.kind === 'locality') {
      if (v.mpp > 2.5) continue;
      size = 11;
      prio = 5;
    } else if (p.kind === 'station') {
      if (v.mpp > 8) continue;
      size = 11;
      prio = 8;
    } else if (p.kind === 'stop' || p.kind === 'pier' || p.kind === 'lift') {
      if (v.mpp > 1.2) continue;
      size = 10;
      prio = 2;
    } else continue;
    const x = sx(p.x);
    const y = sy(p.z);
    if (x < -200 || y < -50 || x > W + 200 || y > H + 50) continue;
    wanted.push({ p, size, prio });
  }
  wanted.sort((a, b) => b.prio - a.prio);
  const boxes: [number, number, number, number][] = [];
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  for (const { p, size } of wanted) {
    const x = sx(p.x);
    const y = sy(p.z);
    const stop = p.kind !== 'town' && p.kind !== 'locality';
    c.font = `${p.kind === 'town' ? 600 : 500} ${size * k}px system-ui, sans-serif`;
    const w = c.measureText(p.name).width;
    const ty = stop ? y - 10 * k : y;
    const box: [number, number, number, number] = [x - w / 2 - 3 * k, ty - size * 0.7 * k, x + w / 2 + 3 * k, ty + size * 0.7 * k];
    if (boxes.some((b) => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1])) continue;
    boxes.push(box);
    if (stop) {
      c.beginPath();
      c.arc(x, y, (p.kind === 'station' ? 4.5 : 3) * k, 0, Math.PI * 2);
      c.fillStyle = p.kind === 'station' ? '#ff6b6b' : p.kind === 'pier' ? '#6bc5ff' : '#ffffff';
      c.strokeStyle = '#0b1014';
      c.lineWidth = 1.5 * k;
      c.fill();
      c.stroke();
    }
    c.strokeStyle = 'rgba(10, 14, 18, 0.85)';
    c.lineWidth = 3.5 * k;
    c.strokeText(p.name, x, ty);
    c.fillStyle = p.kind === 'town' ? '#ffffff' : stop ? '#e6e6e6' : '#cfd8de';
    c.fillText(p.name, x, ty);
  }
}
