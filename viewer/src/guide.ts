/**
 * Where the driving guide to the next gate goes on the screen (pure, no DOM,
 * no three.js): over the gate while the gate is on screen, else an arrow
 * pinned to the edge of a safe frame (clear of the dashboard and the
 * minimap) pointing towards it, on the left or right edge when it is beside
 * or behind the car and at the bottom when it is straight behind.
 */

/** The frame the edge arrow stays in: fractions of the screen from the left and the top. */
export interface GuideFrame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface GuidePlace {
  /** The gate is on screen: (x, y) is where it is. */
  on: boolean;
  /** Fractions of the screen from the left and the top. */
  x: number;
  y: number;
  /** The edge arrow's direction: 0 up, clockwise positive (as a CSS rotation), rad. */
  angle: number;
}

/** Beyond this angle from straight ahead the target counts as straight behind (the arrow at the bottom, pointing down), rad. */
export const BEHIND = (160 * Math.PI) / 180;

export const newPlace = (): GuidePlace => ({ on: false, x: 0.5, y: 0.5, angle: 0 });

/**
 * Places the guide for a target at (vx, vy, vz) in the camera's frame (x
 * right, y up, looking along −z), for a vertical field of view whose half
 * angle has tangent `tanHalf` and a screen `aspect` (width / height). Writes
 * into `out` (no allocation) and returns it. The target is on screen when it
 * projects inside the screen less `inset` (a fraction) on each side.
 */
export function placeGuide(vx: number, vy: number, vz: number, tanHalf: number, aspect: number, frame: GuideFrame, out: GuidePlace, inset = 0.03): GuidePlace {
  const cx = (frame.left + frame.right) / 2;
  const cy = (frame.top + frame.bottom) / 2;
  if (vz < -1e-3) {
    // in front: its place on the screen
    const sx = 0.5 + (vx / (-vz * tanHalf * aspect)) * 0.5;
    const sy = 0.5 - (vy / (-vz * tanHalf)) * 0.5;
    if (sx >= inset && sx <= 1 - inset && sy >= inset && sy <= 1 - inset) {
      out.on = true;
      out.x = sx;
      out.y = sy;
      out.angle = 0;
      return out;
    }
    return toEdge(sx - cx, sy - cy, aspect, frame, cx, cy, out);
  }
  out.on = false;
  // behind (or level with the camera): straight behind at the bottom, else on the side it is on, pointing back
  const h = Math.abs(Math.atan2(vx, -vz));
  if (h > BEHIND) {
    out.x = cx;
    out.y = frame.bottom;
    out.angle = Math.PI;
    return out;
  }
  const side = vx >= 0 ? 1 : -1;
  out.x = side > 0 ? frame.right : frame.left;
  out.y = cy + (frame.bottom - cy) * Math.min(1, Math.max(0, (h - Math.PI / 2) / (BEHIND - Math.PI / 2)));
  // sideways at 90°, turning down towards straight behind
  out.angle = side * (Math.PI / 2 + Math.max(0, h - Math.PI / 2) * 0.6);
  return out;
}

/** The point where the ray from the frame's centre along (dx, dy) leaves the frame; the angle in screen terms (aspect-corrected). */
function toEdge(dx: number, dy: number, aspect: number, frame: GuideFrame, cx: number, cy: number, out: GuidePlace): GuidePlace {
  const hx = (frame.right - frame.left) / 2;
  const hy = (frame.bottom - frame.top) / 2;
  const k = 1 / Math.max(Math.abs(dx) / hx, Math.abs(dy) / hy, 1e-9);
  out.on = false;
  out.x = cx + dx * k;
  out.y = cy + dy * k;
  out.angle = Math.atan2(dx * aspect, -dy);
  return out;
}
