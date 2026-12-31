/**
 * The views that the map is loaded and shown for: one for each person at the screen (world-package.ts `update`). No
 * rendering here, tested under `node:test`.
 */
import { Box3, Frustum, Matrix4, Vector3, WebGLCoordinateSystem, type Camera, type PerspectiveCamera } from 'three';
import type { Box3Like, View } from './tiles.ts';
import { LOOKAHEAD_MAX, LOOKAHEAD_S } from './trees.ts';

/** What one person sees, and where they are. */
export interface WorldView {
  /** Its world matrix is up to date. The same object in every frame: by it the world knows the view again. */
  camera: Camera;
  /** Where the player is (walker or car). */
  focus: Vector3;
  /** The height of their part of the picture, pixels of the drawing buffer (default: all of it). */
  height?: number;
  /** They are in the air: what they need is loaded after what those on the ground need. */
  flies?: boolean;
  /** They drive: road signs and bins fall over where the vehicle runs into them. */
  drives?: boolean;
}

/** A view that moved by more than this, m, or turned by more than this angle (its cosine) may need other tiles. */
const STRAYS = { move: 5, turn: Math.cos((6 * Math.PI) / 180) };

/** A view as the world follows it from frame to frame. */
export class StreamView implements View {
  readonly camera: Camera;
  readonly eye = new Vector3();
  readonly focus = new Vector3();
  focal = 0;
  /** In the air, while somebody else is on the ground: their loads wait for the others'. */
  yields = false;
  drives = false;
  /** Where the camera will be in about `LOOKAHEAD_S`, in plan. */
  readonly ahead = { x: 0, z: 0 };
  /** Where `WorldStreamer.groundOpenings` looked last for this view, and whether it was finished. */
  readonly openings = { done: false, reach: 0, loaded: 0, x: 0, z: 0 };
  /** The camera's smoothed velocity in plan (m/s) and the last position and time it was measured at. */
  private readonly velocity = { x: 0, z: 0, px: NaN, pz: NaN, t: 0 };
  private readonly frustum = new Frustum();
  /** Where it was, and which way it looked, when the tiles were chosen last (`settle`). */
  private readonly settled = { eye: new Vector3(Infinity, 0, 0), way: new Vector3(), focal: 0, yields: false };
  private readonly way = new Vector3();
  private readonly matrix = new Matrix4();
  private readonly box = new Box3();

  constructor(camera: Camera) {
    this.camera = camera;
  }

  get x(): number { return this.eye.x; }
  get y(): number { return this.eye.y; }
  get z(): number { return this.eye.z; }

  readonly inView = (b: Box3Like): boolean => {
    this.box.min.set(b.minX, b.minY - 50, b.minZ);
    this.box.max.set(b.maxX, b.maxY + 50, b.maxZ);
    return this.frustum.intersectsBox(this.box);
  };

  /** The tiles have been chosen for the view as it is now. */
  settle(): void {
    const { settled } = this;
    settled.eye.copy(this.eye);
    this.camera.getWorldDirection(settled.way);
    settled.focal = this.focal;
    settled.yields = this.yields;
  }

  /** Whether it moved, turned or zoomed so far since then that other tiles may be the right ones. */
  get strayed(): boolean {
    const { settled } = this;
    if (settled.yields !== this.yields || Math.abs(settled.focal - this.focal) > 0.02 * this.focal || !(settled.eye.distanceTo(this.eye) < STRAYS.move)) return true;
    return this.camera.getWorldDirection(this.way).dot(settled.way) < STRAYS.turn;
  }

  /** Takes over this frame's camera; `height`: that of the whole picture, pixels. */
  aim({ focus, height, drives }: WorldView, whole: number, now: number): void {
    const cam = this.camera as PerspectiveCamera;
    this.drives = drives ?? false;
    cam.getWorldPosition(this.eye);
    this.focus.copy(focus);
    this.track(now);
    this.focal = (height ?? whole) / 2 / Math.tan(((cam.fov ?? 70) * Math.PI) / 360);
    // (the renderer updates matrixWorldInverse only when it renders)
    this.matrix.copy(cam.matrixWorld).invert().premultiply(cam.projectionMatrix);
    this.frustum.setFromProjectionMatrix(this.matrix, WebGLCoordinateSystem, cam.reversedDepth);
  }

  /** The camera's velocity, smoothed over about 0.3 s; a jump of more than 300 m in a frame (a teleport) starts again from rest. */
  private track(now: number): void {
    const { velocity: v, eye } = this;
    const dt = (now - v.t) / 1000;
    const dx = eye.x - v.px;
    const dz = eye.z - v.pz;
    if (!(dt > 0) || !Number.isFinite(dx) || Math.hypot(dx, dz) > 300 || dt > 0.5) {
      v.x = v.z = 0;
    } else {
      const k = 1 - Math.exp(-dt / 0.3);
      v.x += (dx / dt - v.x) * k;
      v.z += (dz / dt - v.z) * k;
    }
    v.px = eye.x;
    v.pz = eye.z;
    v.t = now;
    const speed = Math.hypot(v.x, v.z);
    const lead = speed > 2 ? Math.min(LOOKAHEAD_MAX, speed * LOOKAHEAD_S) / speed : 0;
    this.ahead.x = eye.x + v.x * lead;
    this.ahead.z = eye.z + v.z * lead;
  }
}

/**
 * Brings `followed` in line with the views of this frame, in their order: a view is known again by its camera, so who
 * joins or leaves changes nothing for the others. Makes nothing new while the cameras stay the same.
 */
export function followViews(followed: StreamView[], views: readonly WorldView[], whole: number, now: number): void {
  for (let i = 0; i < views.length; i++) {
    const { camera } = views[i]!;
    let at = i;
    while (at < followed.length && followed[at]!.camera !== camera) at++;
    if (at === followed.length) followed.splice(i, 0, new StreamView(camera));
    else if (at > i) followed.splice(i, 0, ...followed.splice(at, 1));
    followed[i]!.aim(views[i]!, whole, now);
  }
  followed.length = views.length;
  const ground = views.some((v) => !v.flies);
  for (let i = 0; i < views.length; i++) followed[i]!.yields = ground && !!views[i]!.flies;
}
