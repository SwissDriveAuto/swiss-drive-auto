/**
 * The sun's two shadow cascades, drawn only as far as something has changed.
 *
 * three.js draws both cascades again in every frame, with all that throws a shadow into them. But the sun stands still,
 * and nearly all of the world too: houses, trees, lamps, parked cars. So what stands is drawn once and kept, and only
 * what moves (the player's vehicle, others, trains, doors) is drawn over it in every frame.
 *
 * - **Kept** are both cascades in a second depth texture (`Store`), with the matrix each was drawn with. A cascade covers
 *   the ground all around the camera, so nothing is drawn again because one looks around, and it is `PAD` wider than
 *   needed, so that the camera can move on for a while.
 * - **Renewed** in small steps, one in a frame (`STEPS`), into a second place of the store, while the first one is still
 *   shown: no frame takes much longer than the others. It begins when the camera has come some way, when something that
 *   stands was moved (`renew`), or after `AGE` frames (houses that were loaded, trees that got another shape).
 * - **In a frame:** what is kept is copied into the map when something moved over it, then what moves is drawn. At the
 *   first frame, after a jump, or for a second person at the screen who is somewhere else, everything is drawn at once.
 * - **What stands** is what `still` (still.ts) marks, with all that it is in. Every mesh that throws a shadow must be
 *   `frustumCulled`: only then three.js asks whether it is wanted.
 */
import { DepthFormat, DepthTexture, Frustum, Matrix4, NearestFilter, OrthographicCamera, Quaternion, RedFormat, Sphere, UnsignedByteType, UnsignedIntType, Vector3, WebGLRenderTarget, type Camera, type InstancedBufferGeometry, type Light, type Mesh, type Object3D, type PerspectiveCamera, type Vector4, type WebGLRenderer } from 'three';
import { SunLightShadow } from 'three/examples/jsm/lights/SunLightShadow.js';

/** What stands is drawn in so many steps, one in a frame. */
export const STEPS = 4;
/** The near and the far cascade are renewed after this many frames at the latest. */
export const AGE = [24, 45] as const;
/** They are drawn at least so much wider than needed. */
export const PAD = 1.06;
/** They are renewed when the camera has used this share of what they are wider. */
const USED = 0.4;
/** So many frames of its way ahead of the camera their middle is. */
const AHEAD = 12;
/** A camera that moves farther than this from one frame to the next has jumped, m. */
const JUMP = 20;
/** After so many drawings for others than its camera, what is kept goes to another one. */
const PATIENCE = 6;

/** What the typings of three.js leave out. */
interface Internals {
  _cascadeData: { x: number; y: number; z: number }[];
  _viewports: Vector4[];
  _updateMatrix(camera: OrthographicCamera, matrix: Matrix4, frustum: Frustum, viewport: Vector4): void;
}

/** Whether something stays where it is: itself, and all that it is in (the scene does not count). */
export function standsStill(o: Object3D): boolean {
  for (let p: Object3D | null = o; p?.parent; p = p.parent) if (p.matrixAutoUpdate) return false;
  return true;
}

/** One drawing of a cascade: with what camera, half its width and how far from the player's camera the shadows reached, m, and its middle in the sun's frame (x and y across the rays, z along them). */
interface Drawing {
  readonly camera: OrthographicCamera;
  readonly matrix: Matrix4;
  readonly frustum: Frustum;
  readonly middle: Vector3;
  wide: number;
  reach: number;
}
const drawing = (): Drawing => ({ camera: new OrthographicCamera(), matrix: new Matrix4(), frustum: new Frustum(), middle: new Vector3(), wide: 0, reach: 0 });

/** About how long a caster takes: its triangles, and something for the call. */
function weightOf(o: Mesh): number {
  const g = o.geometry as Mesh['geometry'] & Partial<InstancedBufferGeometry>;
  const corners = g.index?.count ?? g.getAttribute('position')?.count ?? 0;
  const times = (o as Mesh & { count?: number }).count ?? (g.isInstancedBufferGeometry ? g.instanceCount! : 1);
  return (corners / 3) * times + 300;
}

/** The near or the far part of the shadows. */
class Cascade {
  /** How far around the camera it is needed, whichever way that looks, and how far the shadows of that camera reach, m. */
  need = 0;
  reach = 0;
  /** What is kept, and what is being drawn to follow it. */
  front = drawing();
  back = drawing();
  /** What is drawn at once, for a camera outside what is kept. */
  readonly now = drawing();
  /** `front` is whole. */
  kept = false;
  /** Where `front` is in the store; `back` is in the other one of its two places. */
  slot: number;
  /** What the map shows of it in this frame. */
  shown = this.now;
  /** Frames since `front` was begun. */
  age = 0;
  /** Something in it has moved since. */
  stale = false;
  /** The map does not hold just what is kept: something that moves is drawn over it, or something else was drawn. */
  dirty = true;
  /** In which step each caster is drawn, how much was drawn in each step last time, and so far this time. */
  private steps = new WeakMap<Object3D, number>();
  private loads = new Array<number>(STEPS).fill(0);
  private counted = new Array<number>(STEPS).fill(0);

  constructor(slot: number) {
    this.slot = slot;
  }

  /** What `eye` (in the sun's frame) has used of the room that a drawing has around what is needed: up to 1, it sees nothing outside. One for a camera at another height, whose shadows reach farther or less far, suits it nowhere. */
  used({ middle, wide, reach }: Drawing, eye: Vector3): number {
    const away = Math.max(Math.abs(eye.x - middle.x), Math.abs(eye.y - middle.y), Math.abs(eye.z - middle.z));
    return reach === this.reach && wide > this.need ? away / (wide - this.need) : Infinity;
  }

  /** Whether a caster is drawn in `step`: always in the same one, and in each step about as much. */
  takes(o: Mesh, step: number): boolean {
    const weight = weightOf(o);
    let at = this.steps.get(o);
    if (at === undefined) {
      // (a new one: into the emptiest of the steps still to come)
      at = step;
      for (let s = step + 1; s < STEPS; s++) if (this.loads[s]! < this.loads[at]!) at = s;
      this.steps.set(o, at);
      this.loads[at]! += weight;
    }
    if (at !== step) return false;
    this.counted[step]! += weight;
    return true;
  }

  begin(): void {
    this.counted.fill(0);
  }

  /** All steps are drawn: what followed is what is kept. */
  finish(): void {
    [this.front, this.back] = [this.back, this.front];
    this.slot ^= 1;
    this.kept = this.dirty = true;
    this.age = STEPS;
    [this.loads, this.counted] = [this.counted, this.loads];
    // (one step has far more to do than the others: they are dealt out again)
    if (Math.max(...this.loads) < (1.7 * this.loads.reduce((sum, l) => sum + l, 0)) / STEPS) return;
    this.steps = new WeakMap();
    this.loads.fill(0);
  }

  forget(): void {
    this.kept = false;
    this.dirty = true;
    this.age = 0;
  }
}

const ball = new Sphere();

/** Whether all of a mesh is less than `within` m away from `eye`. */
function allNear(o: Mesh, eye: Vector3, within: number): boolean {
  const own = (o as Mesh & { boundingSphere?: Sphere | null }).boundingSphere ?? o.geometry.boundingSphere;
  return !!own && ball.copy(own).applyMatrix4(o.matrixWorld).center.distanceTo(eye) + ball.radius < within;
}

/** Chooses which casters are drawn: three.js asks for each whether the sun's camera sees it. */
class Casters extends Frustum {
  private wants: 'all' | 'moving' | 'step' | 'none' = 'none';
  private cascade: Cascade | undefined;
  private step = 0;
  /** What moves and is all nearer than this to the eye is left out, m. */
  private beyond = 0;
  readonly eye = new Vector3();

  none(): this {
    this.wants = 'none';
    return this;
  }

  /** All that throws a shadow. */
  all(d: Drawing): this {
    this.wants = 'all';
    return this.copy(d.frustum);
  }

  /** What moves, over what `c` keeps. */
  moving(c: Cascade, beyond: number): this {
    this.wants = 'moving';
    this.cascade = c;
    this.beyond = beyond;
    return this.copy(c.front.frustum);
  }

  /** What stands and belongs to a step. */
  standing(c: Cascade, step: number): this {
    this.wants = 'step';
    this.cascade = c;
    this.step = step;
    return this.copy(c.back.frustum);
  }

  override intersectsObject(o: Object3D): boolean {
    const { wants, cascade } = this;
    if (wants === 'none') return false;
    if (wants === 'all') return super.intersectsObject(o);
    if (standsStill(o) !== (wants === 'step') || !super.intersectsObject(o)) return false;
    if (wants === 'step') return cascade!.takes(o as Mesh, this.step);
    if (this.beyond && allNear(o as Mesh, this.eye, this.beyond)) return false;
    cascade!.dirty = true;
    return true;
  }
}

/** What is kept, on the graphics card: a depth texture with two places for each cascade. */
class Store {
  private readonly renderer: WebGLRenderer;
  private target: WebGLRenderTarget | undefined;
  private framebuffer: WebGLFramebuffer | undefined;
  private size = 0;
  private tried = false;

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
  }

  private get there(): WebGLFramebuffer | undefined {
    return this.target && (this.renderer.properties.get(this.target) as { __webglFramebuffer?: WebGLFramebuffer }).__webglFramebuffer;
  }

  /** Makes room for cascades of `size` px. True when nothing is in it (any more: the browser took the graphics card away for a while). */
  fit(size: number): boolean {
    if (this.framebuffer && this.there === this.framebuffer && size === this.size) return false;
    this.dispose();
    this.target = new WebGLRenderTarget(2 * size, 2 * size, { format: RedFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
    this.target.texture.name = 'sun.kept';
    // (made as three.js makes that of the shadow map: a copy needs the same format)
    this.target.depthTexture = new DepthTexture(2 * size, 2 * size, UnsignedIntType);
    this.target.depthTexture.format = DepthFormat;
    this.target.scissorTest = true;
    this.renderer.initRenderTarget(this.target);
    this.framebuffer = this.there;
    this.size = size;
    return true;
  }

  /** What is drawn next goes into the place `slot`, with the viewport `view` that its cascade has in the map (0 … 1). */
  open(slot: number, view: Vector4, empty: boolean): void {
    const { size } = this;
    const target = this.target!;
    const [x, y] = [(slot & 1) * size, (slot >> 1) * size];
    target.viewport.set(x + (view.x % 1) * size, y + view.y * size, view.z * size, view.w * size);
    target.scissor.set(x, y, size, size);
    this.renderer.setRenderTarget(target);
    if (empty) this.renderer.clear();
  }

  /** Copies the place `slot` into a half of the map, which is bound. False: this graphics card cannot do it. */
  copy(slot: number, half: number): boolean {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const { state } = this.renderer;
    const { size } = this;
    const [x, y] = [(slot & 1) * size, (slot >> 1) * size];
    if (!this.tried) while (gl.getError());
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, this.framebuffer!);
    gl.blitFramebuffer(x, y, x + size, y + size, half * size, 0, (half + 1) * size, size, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    if (this.tried) return true;
    this.tried = true;
    return !gl.getError();
  }

  dispose(): void {
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.target = this.framebuffer = undefined;
  }
}

const corner = new Vector3();

/** How far the farthest corner of what a camera sees at the depth `d` is from it, m. */
function reachOf(camera: Camera, d: number): number {
  const flat = !(camera as PerspectiveCamera).isPerspectiveCamera;
  let far = 0;
  for (const x of [-1, 1])
    for (const y of [-1, 1]) {
      corner.set(x, y, camera.reversedDepth ? 1 : -1).applyMatrix4(camera.projectionMatrixInverse);
      far = Math.max(far, flat ? Math.hypot(corner.x, corner.y, d) : (corner.length() / Math.abs(corner.z)) * d);
    }
  return far;
}

const place = new Vector3();

export class CachedSunShadow extends SunLightShadow {
  /** How often a cascade was drawn at once, copied from what is kept, and left as it was, and how many steps were drawn (measurements, tests). */
  readonly drawn = { whole: 0, copied: 0, left: 0, steps: 0 };
  private readonly renderer: WebGLRenderer | undefined;
  /** Undefined: nothing is kept. */
  private store: Store | undefined;
  private readonly cascades = [new Cascade(0), new Cascade(2)] as const;
  private readonly casters = new Casters();
  /** The cascade that is being renewed, the step of this frame, and whether it was drawn. */
  private job: { cascade: 0 | 1; step: number; drawn: boolean } | undefined;
  /** The camera that what is kept belongs to, and how often others were drawn since. */
  private owner = '';
  private others = 0;
  private mine = false;
  private map0: unknown;
  private key = '';
  /** What moves and is nearer than this throws no shadow as far away as the far cascade begins, m. */
  private beyond = 0;
  // in the sun's frame: the camera now, in the last frame, and how far it goes in a frame
  private readonly eye = new Vector3();
  private readonly last = new Vector3(Infinity, 0, 0);
  private readonly pace = new Vector3();
  private readonly turn = new Quaternion();

  /** Without `renderer` nothing is kept: everything is drawn in every frame. */
  constructor(renderer?: WebGLRenderer) {
    super();
    this.renderer = renderer;
    if (renderer) this.store = new Store(renderer);
  }

  // the third pass draws a step of what is kept next (the shaders know of two cascades and do not look at a third)
  override getViewportCount(): number {
    return this.store ? 3 : 2;
  }

  override getViewport(pass: number): Vector4 {
    return super.getViewport(pass % 2);
  }

  override getCamera(pass = 0): OrthographicCamera {
    return pass === 2 ? this.cascades[this.job?.cascade ?? 0].back.camera : this.cascades[pass]!.shown.camera;
  }

  override getMatrix(cascade = 0): Matrix4 {
    return this.cascades[cascade % 2]!.shown.matrix;
  }

  /** three.js asks for it right before it draws a pass: also the moment to copy what is kept, and to change over to the store. */
  override getFrustum(pass = 0): Frustum {
    const { casters, job, store } = this;
    if (pass === 2) {
      if (!job || !this.mine) return casters.none();
      const c = this.cascades[job.cascade];
      store!.open(c.slot ^ 1, super.getViewport(job.cascade), job.step === 0);
      if (job.step === 0) c.begin();
      job.drawn = true;
      this.drawn.steps++;
      return casters.standing(c, job.step);
    }
    const c = this.cascades[pass]!;
    if (pass === 0) this.renderer?.state.setScissorTest(false);
    if (c.shown === c.now) {
      this.drawn.whole++;
      return casters.all(c.now);
    }
    if (c.dirty) {
      this.drawn.copied++;
      c.dirty = false;
      if (!store!.copy(c.slot, pass)) {
        // (not met so far: from now on as three.js does it)
        this.stop();
        return casters.all(c.front);
      }
    } else this.drawn.left++;
    return casters.moving(c, pass === 1 ? this.beyond : 0);
  }

  override updateMatrices(light: Light, viewCamera?: Camera): void {
    super.updateMatrices(light, viewCamera);
    if (!viewCamera) return;
    const { cascades, eye, job, store, mapSize } = this;
    const { _cascadeData: depths } = this as unknown as Internals;
    if (job?.drawn) {
      job.drawn = false;
      if (++job.step === STEPS) {
        cascades[job.cascade].finish();
        this.job = undefined;
      }
    }
    const sunward = super.getCamera(0).quaternion;
    this.casters.eye.setFromMatrixPosition(viewCamera.matrixWorld);
    eye.copy(this.casters.eye).applyQuaternion(this.turn.copy(sunward).invert());
    this.beyond = 0.65 * depths[0]!.z;

    const key = `${mapSize.x} ${this.radius} ${sunward.x} ${sunward.y} ${sunward.z}`;
    const empty = store?.fit(mapSize.x);
    if (empty || key !== this.key || this.map !== this.map0) {
      this.renew(true);
      this.key = key;
      this.map0 = this.map;
    }

    cascades.forEach((c, i) => {
      c.need = reachOf(viewCamera, depths[i]!.y);
      c.reach = this.camera.far;
      const keeps = store && c.kept && c.used(c.front, eye) <= 1;
      c.shown = keeps ? c.front : c.now;
      if (keeps) return;
      this.place(c.now, i, eye, sunward);
      c.dirty = true;
    });
    this.mine = !!store && this.owns(viewCamera.uuid);
    if (this.mine) this.plan(sunward);
    if (!this.map) return;
    // what is drawn at once begins empty, and nothing else is touched
    const [near, far] = cascades.map((c) => c.shown === c.now);
    this.map.scissorTest = !(near && far);
    this.map.scissor.set(near || !far ? 0 : mapSize.x, 0, near && far ? 2 * mapSize.x : near || far ? mapSize.x : 0, near || far ? mapSize.y : 0);
  }

  /** Whether what is kept belongs to this camera. Another one gets it when the first one draws no more (a second person at the screen is only drawn in between). */
  private owns(camera: string): boolean {
    if (camera !== this.owner) {
      if (this.owner && ++this.others < PATIENCE) return false;
      this.owner = camera;
      this.job = undefined;
      this.last.x = Infinity;
    }
    this.others = 0;
    return true;
  }

  /** Begins to renew the cascade that needs it most, if one does. */
  private plan(sunward: Quaternion): void {
    const { cascades, eye, last, pace } = this;
    if (eye.distanceTo(last) < JUMP) pace.multiplyScalar(0.8).addScaledVector(eye, 0.2).addScaledVector(last, -0.2);
    else pace.set(0, 0, 0);
    last.copy(eye);
    for (const c of cascades) c.age++;
    if (this.job) {
      const c = cascades[this.job.cascade];
      if (c.used(c.back, eye) <= 1) return;
      this.job = undefined;
    }
    const wants = cascades.map((c, i) => (c.kept ? Math.max(c.used(c.front, eye) / USED, c.age / AGE[i]!, Number(c.stale)) : 100 - i));
    const next = wants[1]! > wants[0]! ? 1 : 0;
    if (wants[next]! < 1) return;
    const c = cascades[next];
    this.place(c.back, next, place.copy(pace).multiplyScalar(AHEAD).clampLength(0, 0.6 * (PAD - 1) * c.need).add(eye), sunward);
    c.stale = false;
    this.job = { cascade: next, step: 0, drawn: false };
  }

  /** Puts a drawing of a cascade around `eye` (in the sun's frame). */
  private place(d: Drawing, cascade: number, eye: Vector3, sunward: Quaternion): void {
    // (in steps of 3 %: a field of view that changes a little, as it does with the speed, needs no other grid)
    const wide = (d.wide = 2 ** (Math.ceil(Math.log2(this.cascades[cascade]!.need * PAD) * 24) / 24));
    const inner = this as unknown as Internals;
    const view = inner._viewports[cascade]!;
    const { camera, middle } = d;
    // on the grid of its texels, so that the edges of the shadows stay put from one drawing to the next
    const [across, up] = [(2 * wide) / (this.mapSize.x * view.z), (2 * wide) / (this.mapSize.y * view.w)];
    middle.set(Math.round(eye.x / across) * across, Math.round(eye.y / up) * up, eye.z);
    // what stands higher throws its shadow down from as far away as there are shadows
    const above = (d.reach = this.camera.far);
    camera.quaternion.copy(sunward);
    camera.position.set(middle.x, middle.y, middle.z + wide + above).applyQuaternion(sunward);
    camera.left = camera.bottom = -wide;
    camera.right = camera.top = wide;
    camera.near = 0;
    camera.far = 2 * wide + above;
    camera.coordinateSystem = this.camera.coordinateSystem;
    (camera as { _reversedDepth?: boolean })._reversedDepth = this.camera.reversedDepth;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    inner._updateMatrix(camera, d.matrix, d.frustum, view);
  }

  /** For something that stands and was moved: its shadow is drawn again within some frames, or in the next one. */
  renew(atOnce = false): void {
    if (atOnce) this.job = undefined;
    for (const c of this.cascades) {
      if (atOnce) c.forget();
      else c.stale = true;
    }
  }

  /** Gives the memory back, for as long as there are no shadows. */
  free(): void {
    this.map?.dispose();
    this.map = null;
    this.store?.dispose();
    this.renew(true);
  }

  /** Keeps nothing any more. */
  private stop(): void {
    this.store?.dispose();
    this.store = undefined;
    this.renew(true);
  }

  override dispose(): void {
    this.stop();
    super.dispose();
  }
}
