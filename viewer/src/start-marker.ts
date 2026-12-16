/**
 * The ground icon and the floating name at every race start (race-scene.ts
 * puts them there): a chequered ring with a flag and an arrow the way the
 * race goes, lying on the road surface, and the race's name over it.
 *
 * - The decal: one texture made in code (no image files) and one material
 *   for all drivable starts (another, grey, for those that cannot be driven
 *   yet), so many races cost one small mesh each. Its mesh is a grid draped
 *   on the road surface or terrain (`drape`), so it follows slope and camber;
 *   lifted a little and drawn with a polygon offset, without depth writes,
 *   so it never flickers against the road. Unlit and out of the haze: it
 *   reads the same in the game look and the imagery looks.
 * - The name: a sprite drawn on a canvas, kept about the same size on the
 *   screen from 10 m to 80 m and more (`labelHeight`), faded out far away.
 */
import { DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshBasicMaterial, SRGBColorSpace, BufferAttribute, BufferGeometry, CanvasTexture, Sprite, SpriteMaterial } from 'three';
import type { Pose } from './race-model.ts';

/** Radius of the ground icon, m (a road and a little of its sides). */
export const DECAL_RADIUS = 5.5;
/** Grid of the draped icon: quads per side. */
const DRAPE = 16;
/** Above the road surface, m (with the polygon offset: no flicker). */
const LIFT = 0.15;
/** The name floats this high over the start, m. */
export const LABEL_LIFT = 5.5;
/** The name is hidden beyond this, m. */
export const LABEL_FAR = 450;

/** The name's height in the world for a distance (m): about 5 % of the distance (some 35 px on a 900 px high view), at least 1.1 m close by, at most 16 m. */
export function labelHeight(distance: number): number {
  return Math.min(16, Math.max(1.1, distance * 0.05));
}

/**
 * The icon as RGBA (sRGB) pixels, `n` × `n`; v (rows) grows the way the race
 * goes, so the flag stands upright for the driver arriving from behind.
 */
export function decalPixels(n = 256): Uint8Array {
  const data = new Uint8Array(n * n * 4);
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      const u = ((col + 0.5) / n) * 2 - 1;
      const v = ((row + 0.5) / n) * 2 - 1;
      const r = Math.hypot(u, v);
      let c: [number, number, number, number] = [0, 0, 0, 0];
      if (r <= 1) {
        if (r >= 0.8) {
          // the chequered ring: 28 squares round, two rows
          const a = (Math.atan2(v, u) + Math.PI) / (2 * Math.PI);
          const dark = (Math.floor(a * 28) + (r >= 0.9 ? 1 : 0)) % 2 === 0;
          c = dark ? [18, 18, 22, 240] : [250, 250, 250, 240];
        } else if (r >= 0.74) c = [255, 79, 216, 245];
        else {
          // the inner disc, dark and see-through, with the flag and the arrow
          c = [40, 6, 36, 150];
          const pole = Math.abs(u + 0.26) < 0.035 && v > -0.55 && v < 0.36;
          const fu = (u + 0.23) / 0.55;
          const fv = (v - 0.0) / 0.36;
          if (fu >= 0 && fu <= 1 && fv >= 0 && fv <= 1) {
            const dark = (Math.floor(fu * 4) + Math.floor(fv * 3)) % 2 === 0;
            c = dark ? [18, 18, 22, 255] : [255, 255, 255, 255];
          }
          if (pole) c = [255, 255, 255, 255];
          // the arrow ahead of the flag: a green chevron pointing forward
          const cv = v - 0.42;
          const chevron = cv > 0 && cv < 0.24 && Math.abs(Math.abs(u) * 0.9 + cv - 0.2) < 0.06;
          if (chevron) c = [93, 255, 134, 255];
        }
      }
      data.set(c, (row * n + col) * 4);
    }
  return data;
}

export function decalTexture(): DataTexture {
  const n = 256;
  const t = new DataTexture(decalPixels(n), n, n);
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** The decals' materials: drivable (pulsing) and not drivable yet (grey). */
export function decalMaterials(map: DataTexture): { live: MeshBasicMaterial; idle: MeshBasicMaterial } {
  const make = (color: number) => new MeshBasicMaterial({ map, color, transparent: true, depthWrite: false, side: DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 });
  return { live: make(0xffffff), idle: make(0x777777) };
}

/** Points of the icon's grid in the world, row by row (forward), each across (right). */
function gridPoint(pose: Pose, i: number, j: number, radius: number): [number, number, number, number] {
  const a = (i / DRAPE) * 2 - 1;
  const b = (j / DRAPE) * 2 - 1;
  const fx = -Math.sin(pose.yaw);
  const fz = -Math.cos(pose.yaw);
  const rx = Math.cos(pose.yaw);
  const rz = -Math.sin(pose.yaw);
  return [pose.x + (rx * a + fx * b) * radius, pose.z + (rz * a + fz * b) * radius, (a + 1) / 2, (b + 1) / 2];
}

/** A grid for the icon at `pose` (world coordinates, heights by `drape`). */
export function decalGeometry(pose: Pose, radius = DECAL_RADIUS): BufferGeometry {
  const n = DRAPE + 1;
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const index: number[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [x, z, u, v] = gridPoint(pose, i, j, radius);
      pos.set([x, 0, z], (j * n + i) * 3);
      uv.set([u, v], (j * n + i) * 2);
      if (i < DRAPE && j < DRAPE) {
        const k = j * n + i;
        index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
      }
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/**
 * Lays the grid on the ground: each point at `groundAt` plus `lift` (a
 * point where the ground is not loaded takes the height at the start).
 * Returns false when the ground at the start is not loaded yet.
 */
export function drape(g: BufferGeometry, pose: Pose, groundAt: (x: number, z: number) => number | undefined, lift = LIFT): boolean {
  const centre = groundAt(pose.x, pose.z);
  if (centre === undefined) return false;
  const pos = g.getAttribute('position') as BufferAttribute;
  for (let k = 0; k < pos.count; k++) {
    const y = groundAt(pos.getX(k), pos.getZ(k)) ?? centre;
    pos.setY(k, y + lift);
  }
  pos.needsUpdate = true;
  g.computeBoundingSphere();
  return true;
}

/** The race's name as a sprite (white on a dark magenta plate), 1 m high; undefined without a DOM (tests). */
export function labelSprite(text: string): Sprite | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  const c = canvas.getContext('2d');
  if (!c) return undefined;
  const h = 96;
  const font = `700 ${h * 0.56}px system-ui, sans-serif`;
  c.font = font;
  const label = `⚑ ${text}`;
  const w = Math.ceil(Math.min(1400, c.measureText(label).width + h * 0.7));
  canvas.width = w;
  canvas.height = h;
  c.font = font;
  c.fillStyle = 'rgba(40, 6, 36, 0.82)';
  c.strokeStyle = '#ff4fd8';
  c.lineWidth = 5;
  c.beginPath();
  c.roundRect(3, 3, w - 6, h - 6, 18);
  c.fill();
  c.stroke();
  c.fillStyle = '#ffffff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(label, w / 2, h / 2 + 2);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  const s = new Sprite(new SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false }));
  s.center.set(0.5, 0);
  s.userData.aspect = w / h;
  s.renderOrder = 7;
  return s;
}
