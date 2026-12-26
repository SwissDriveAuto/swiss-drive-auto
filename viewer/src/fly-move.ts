/** How the keys and the gamepad of a person turn their view, and where they want to go on foot or in the air. */
import type { Vec2 } from '../../tools/house/types.ts';
import type { Seat } from './game-seat.ts';
import { FAST_FLY } from './game-settings.ts';
import { PAD_PITCH, PAD_TURN, TURN_SPEED } from './game-vehicles.ts';
import { FLY_SPEED_MAX } from './settings.ts';

/** The speed in the air with the speed `set` in the settings, m/s; `fast`: with the key or the button for faster. */
export const flyingSpeed = (set: number, fast: boolean): number => Math.min(set * (fast ? FAST_FLY : 1), Math.max(set, FLY_SPEED_MAX / 3.6));

/** Turns the view for a frame, and returns the way over the ground and up, m, at `speed` m/s. */
export function lookAndWish({ rig, camera, desktop, padIntent: pad }: Pick<Seat, 'rig' | 'camera' | 'desktop' | 'padIntent'>, dt: number, speed: number, fly: boolean): [Vec2, number] {
  // A/D and the left/right arrows turn; Q/E step sideways (default keys, see bindings.ts).
  const turn = desktop.value('turn');
  desktop.yaw -= Math.sign(turn) * TURN_SPEED * dt + pad.look.x * PAD_TURN * dt;
  rig.rotation.y = desktop.yaw;
  // I/K look up and down from the keyboard; the right stick too.
  desktop.tilt(desktop.value('look') * TURN_SPEED * 0.6 * dt + pad.look.y * PAD_PITCH * dt);
  camera.rotation.set(desktop.pitch, 0, 0);
  // keys give full steps, the left stick analogue ones; together at most a full step
  let fwd = Math.sign(desktop.value('forward'));
  let side = desktop.value('strafe');
  const keyLen = Math.hypot(fwd, side) || 1;
  fwd = fwd / keyLen + pad.move.y;
  side = side / keyLen + pad.move.x;
  const len = Math.max(1, Math.hypot(fwd, side));
  fwd /= len;
  side /= len;
  const s = Math.sin(desktop.yaw);
  const c = Math.cos(desktop.yaw);
  // Flying follows the view: looking up or down while moving forward climbs or descends.
  const climb = fly ? fwd * Math.sin(desktop.pitch) + desktop.value('climb') + pad.climb : 0;
  // forward = (-sin, -cos), right = (cos, -sin)
  return [[(-s * fwd + c * side) * speed * dt, (-c * fwd - s * side) * speed * dt], climb * speed * dt];
}
