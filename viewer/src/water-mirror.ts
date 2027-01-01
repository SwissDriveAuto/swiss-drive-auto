/**
 * What stands at the water, upside down in it: houses, banks, bridges and trees, mirrored in the river or the lake near
 * the camera. The mirrored sky is the ground shader's own (ground-material.ts); this is what hides it.
 *
 * - **A second, small picture:** the scene as an eye as far below the water sees it as the camera is above it. Only what
 *   `WaterWorld.mirrored` names is in it, with the materials and the shadows that it has anyway, so nothing has to be
 *   compiled for it. It is cut off at the water, and empty where nothing stands: there the sky shows.
 * - **Cost:** none without water in view within `REACH`. With some, every second frame (`WAIT`): the shader finds a
 *   spot by where it is in the world, not by where it is on the screen, so a picture of the frame before still fits.
 * - **One level:** the water nearest to the camera gives the height of the mirror. A river that falls, or lies on
 *   uneven ground, is mirrored a little too high or too low further away; its waves hide that.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, PerspectiveCamera, Plane, SRGBColorSpace, Vector3, Vector4, WebGLRenderTarget, type Object3D, type Scene, type Texture, type WebGLRenderer } from 'three';
import type { Quality } from './graphics.ts';
import { boxDistanceXz, type Box3Like } from './tiles.ts';

/** How far from the camera water is looked for, and how far from it things are mirrored, m. */
export const REACH = 160;
const SEEN = 320;
/** Higher above the water than this, nothing is mirrored but the sky, m. */
const HIGHEST = 70;
/** The size of the picture, px, and how many frames each one is kept. */
const SIZE = { medium: [448, 252], high: [640, 360] } as const;
const WAIT = { medium: 3, high: 2 } as const;
/** Frames between two searches for water. */
const SEARCH = 15;

const NONE = new DataTexture(new Uint8Array(4), 1, 1);
NONE.needsUpdate = true;

export interface WaterMirrorUniforms {
  vtMirrorPic: { value: Texture };
  /** From a point of the world to its place in the picture (0 … 1, before the division by w). */
  vtMirrorAt: { value: Matrix4 };
  /** The eye below the water, and whether there is a picture (1) or not (0). */
  vtMirrorEye: { value: Vector4 };
}

/** The values of a material that no game has taken over: nothing is mirrored. */
export const waterMirrorUniforms = (): WaterMirrorUniforms => ({ vtMirrorPic: { value: NONE }, vtMirrorAt: { value: new Matrix4() }, vtMirrorEye: { value: new Vector4() } });

/**
 * `vtMirrored(p, turn, blur)`: what stands behind the water at `p`: its colour as on the screen, times how much of it
 * there is (the fourth number). `turn`: by how much the waves turn the ray that still water would throw back; `blur`:
 * how far the waves too small to see spread it up and down.
 */
export const WATER_MIRROR_GLSL = /* glsl */ `
uniform sampler2D vtMirrorPic;
uniform mat4 vtMirrorAt;
uniform vec4 vtMirrorEye;
vec4 vtMirroredAt(vec3 ray, float far, float level) {
  vec4 q = vtMirrorAt * vec4(vtMirrorEye.xyz + ray * far, 1.0);
  return textureLod(vtMirrorPic, clamp(q.xy / max(q.w, 1e-3), 0.002, 0.998), level);
}
vec4 vtMirrored(vec3 p, vec3 turn, float blur) {
  vec3 ray = p - vtMirrorEye.xyz;
  float far = length(ray);
  ray = ray / far + turn * 0.75;
  float level = clamp(blur * 40.0, 0.0, 3.0);
  vec4 sum = vtMirroredAt(ray, far, level) * 0.4;
  sum += vtMirroredAt(ray + vec3(0.0, blur, 0.0), far, level) * 0.3;
  sum += vtMirroredAt(ray - vec3(0.0, blur, 0.0), far, level) * 0.3;
  return sum;
}`;

export interface WaterWorld {
  /** Whether more than `share` of the ground at (x, z) is water. */
  waterAt(x: number, z: number, share?: number): boolean;
  /** The height of the ground there, as fine as the map has it; undefined while it is not loaded. */
  groundHeight(x: number, z: number): number | undefined;
  /** What can be mirrored less than `reach` m from (x, z), as it is drawn now. */
  mirrored(x: number, z: number, reach: number): Object3D[];
}

/**
 * What of a map is mirrored: the ground, the buildings and the bridges of its tiles, and the `layers` without tiles
 * (trees, landmarks), all of it as far as it is drawn now. (three.js asks only for the ball around a tile, and that of
 * many a tile comes much nearer than the tile.)
 */
export function mirroredOf(tiles: Iterable<{ kind: string; box: Box3Like; object?: Object3D; bridge?: { meshes: Object3D[] } }>, layers: readonly (Object3D | undefined)[], x: number, z: number, reach: number): Object3D[] {
  const out = layers.filter((o): o is Object3D => !!o?.visible);
  for (const { kind, box, object, bridge } of tiles) {
    if (!object?.visible || boxDistanceXz(box, x, z) > reach) continue;
    if (kind === 'terrain' || kind === 'buildings') out.push(object);
    // (of the roads only what stands over the water)
    else if (bridge) out.push(...bridge.meshes);
  }
  return out;
}

/** The level of the water nearest to (x, z) in the half of the world that the camera looks to (`fx`, `fz`: its way in plan); undefined when there is none within `REACH`. */
export function waterLevel(x: number, z: number, fx: number, fz: number, world: Pick<WaterWorld, 'waterAt' | 'groundHeight'>): number | undefined {
  const found: number[] = [];
  const ahead = Math.atan2(fz, fx);
  for (let r = 2; r <= REACH; r *= 1.22) {
    for (let k = -9; k <= 9; k++) {
      const a = ahead + (k * Math.PI) / 18;
      const [px, pz] = [x + r * Math.cos(a), z + r * Math.sin(a)];
      if (!world.waterAt(px, pz, 0.75)) continue;
      const h = world.groundHeight(px, pz);
      if (h !== undefined) found.push(h);
    }
    // the nearest ones only: a river falls, and the lake behind it is another one
    if (found.length >= 9) break;
  }
  if (found.length < 3) return undefined;
  return found.sort((a, b) => a - b)[found.length >> 1];
}

/** The eye below the water, whose picture ends at the water. */
class EyeBelow extends PerspectiveCamera {
  private readonly cut = new Plane();
  level = 0;

  /** Puts it where `camera` is mirrored at the level. */
  follow(camera: PerspectiveCamera): void {
    const e = camera.matrixWorld.elements;
    this.position.set(e[12], 2 * this.level - e[13], e[14]);
    this.up.set(e[4], -e[5], e[6]);
    this.lookAt(this.position.x - e[8], this.position.y + e[9], this.position.z - e[10]);
    // (a little more than the camera sees: waves turn the rays at the edge outwards)
    this.fov = Math.min(140, camera.fov * 1.1);
    this.aspect = camera.aspect;
    this.near = 0.3;
    this.far = SEEN;
    this.updateMatrixWorld();
    this.updateProjectionMatrix();
  }

  /** The nearest depth is not at a distance from the eye but at the water: what lies below it is not drawn. */
  override updateProjectionMatrix(): void {
    super.updateProjectionMatrix();
    // (three.js calls it in its constructor)
    if (!this.cut) return;
    this.cut.set(UP, 0.04 - this.level).applyMatrix4(this.matrixWorldInverse);
    cutProjection(this.projectionMatrix, this.cut, this.reversedDepth);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
const UP = new Vector3(0, 1, 0);

/** Moves the nearest depth of a perspective projection to the plane `cut` (in the camera's own space, its normal to what stays); the furthest stays at the corner that is furthest from it. */
export function cutProjection(projection: Matrix4, cut: Plane, reversed: boolean): void {
  const e = projection.elements;
  const { x, y, z } = cut.normal;
  // the far corner, as an eye sees it (w = 1 there is its distance)
  const far = reversed ? e[14] / e[10] : e[14] / (e[10] + 1);
  const corner = (Math.sign(x) * far * x) / e[0] + (Math.sign(y) * far * y) / e[5] - far * z + cut.constant;
  if (!(corner > 0)) return;
  const by = (reversed ? far : 2 * far) / corner;
  const row = [x * by, y * by, z * by, cut.constant * by];
  // reversed: 1 at the plane and 0 at the corner; else −1 and 1 (three.js's w is −z)
  e[2] = reversed ? -row[0]! : row[0]!;
  e[6] = reversed ? -row[1]! : row[1]!;
  e[10] = reversed ? -1 - row[2]! : row[2]! + 1;
  e[14] = reversed ? -row[3]! : row[3]!;
}

const TO_PICTURE = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 1, 0, 0, 0, 0, 1);

export class WaterMirror {
  /** The player wants it. */
  wanted = false;
  /** The level of the graphics has it, undefined for none. */
  level: 'medium' | 'high' | undefined;
  private readonly eye = new EyeBelow();
  private readonly uniforms: WaterMirrorUniforms;
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;
  /** Two pictures in turn: the ground in the one being drawn shows the other. */
  private pictures: WebGLRenderTarget[] = [];
  private frame = 0;
  private wait = 0;
  private water: number | undefined;

  constructor(renderer: WebGLRenderer, scene: Scene, uniforms: WaterMirrorUniforms) {
    this.renderer = renderer;
    this.scene = scene;
    this.uniforms = uniforms;
  }

  /** Whether something is mirrored now. */
  get shows(): boolean {
    return this.uniforms.vtMirrorEye.value.w > 0;
  }

  /** Nothing is mirrored in what is drawn next (a split screen, a headset). */
  none(): void {
    this.uniforms.vtMirrorEye.value.w = 0;
    this.wait = 0;
  }

  /** The picture for what `camera` sees next. `now`: a new one in any case (for a picture that the player saves). */
  draw(camera: PerspectiveCamera, world: WaterWorld | undefined, now = false): void {
    if (!this.wanted || !this.level) return this.dispose();
    if (!world) return this.none();
    camera.updateWorldMatrix(true, false);
    const e = camera.matrixWorld.elements;
    if (now || this.frame++ % SEARCH === 0) this.search(e[12], e[14], -e[8], -e[10], world);
    const above = this.water === undefined ? 0 : e[13] - this.water;
    if (above < 0.3 || above > HIGHEST) return this.none();
    if (!now && this.shows && --this.wait > 0) return;
    this.wait = WAIT[this.level];
    this.take(camera, world);
  }

  private search(x: number, z: number, fx: number, fz: number, world: WaterWorld): void {
    const found = waterLevel(x, z, fx, fz, world);
    // (it follows a falling river softly, and jumps to another water)
    this.water = found === undefined || this.water === undefined || Math.abs(found - this.water) > 1.5 ? found : this.water + (found - this.water) * 0.25;
  }

  private take(camera: PerspectiveCamera, world: WaterWorld): void {
    const { renderer, scene, eye, uniforms: u } = this;
    eye.level = this.water!;
    eye.follow(camera);
    const [width, height] = SIZE[this.level!];
    const picture = (this.pictures[0] ??= newPicture());
    picture.setSize(width, height);
    const was = { target: renderer.getRenderTarget(), children: scene.children, background: scene.background, moves: scene.matrixWorldAutoUpdate, shadows: renderer.shadowMap.autoUpdate, clear: renderer.getClearAlpha(), info: renderer.info.autoReset };
    try {
      // (the same scene, so that its lights stay the same ones for the materials)
      scene.children = [...was.children.filter((o) => 'isLight' in o), ...world.mirrored(eye.position.x, eye.position.z, SEEN)];
      scene.background = null;
      scene.matrixWorldAutoUpdate = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setClearAlpha(0);
      renderer.setRenderTarget(picture);
      renderer.render(scene, eye);
    } finally {
      scene.children = was.children;
      scene.background = was.background;
      scene.matrixWorldAutoUpdate = was.moves;
      renderer.shadowMap.autoUpdate = was.shadows;
      renderer.setClearAlpha(was.clear);
      renderer.setRenderTarget(was.target);
    }
    u.vtMirrorPic.value = picture.texture;
    u.vtMirrorAt.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse).premultiply(TO_PICTURE);
    u.vtMirrorEye.value.set(eye.position.x, eye.position.y, eye.position.z, 1);
    // the next one goes to the other
    this.pictures = [this.pictures[1] ?? newPicture(), picture];
  }

  /** Gives the memory of the pictures back; the next `draw` makes new ones. */
  dispose(): void {
    this.none();
    this.uniforms.vtMirrorPic.value = NONE;
    for (const p of this.pictures) p.dispose();
    this.pictures = [];
  }
}

/** A picture with the colours of the screen: as `isXRRenderTarget` three.js draws to it with the same shaders as to the canvas (else each one would be compiled twice). */
function newPicture(): WebGLRenderTarget {
  const t = new WebGLRenderTarget(1, 1, { minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, colorSpace: SRGBColorSpace, depthBuffer: true, stencilBuffer: false, samples: 0 });
  (t as WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  // (the shaders write display colours: the card must not turn them into such ones again)
  t.texture.internalFormat = 'RGBA8';
  return t;
}
