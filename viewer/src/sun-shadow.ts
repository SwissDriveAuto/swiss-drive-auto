/**
 * The sun's two shadow cascades, the far one drawn only when it has to be.
 *
 * three.js draws both cascades again every frame. The sun does not move, and
 * of what casts far away only leaves do, a little; so the far cascade (from
 * about 80 m on) is drawn a little wider than the view needs and kept, with
 * the matrix it was drawn with, until the view leaves it, the shadow distance
 * or the map changes, or it is `FAR_AGE` frames old (the trees' sway, tiles
 * that were loaded). The near cascade, with everything that moves close by,
 * is drawn every frame as before.
 *
 * How: while the far cascade is kept, the shadow map's scissor leaves out its
 * half, so clearing the map does not touch it, and its frustum takes nothing
 * in, so no draw calls are made for it.
 */
import { Frustum, Matrix4, Plane, Quaternion, Vector3, type Camera, type Light, type OrthographicCamera } from 'three';
import { SunLightShadow } from 'three/examples/jsm/lights/SunLightShadow.js';

/** The far cascade is drawn again after this many frames at the latest. */
export const FAR_AGE = 8;
/** How much wider than needed it is drawn. */
export const FAR_PAD = 1.06;

/** What the typings of three.js leave out. */
interface Internals {
  _cascadeData: { x: number; y: number }[];
  _viewports: { x: number; y: number; z: number; w: number }[];
  _updateMatrix(camera: OrthographicCamera, matrix: Matrix4, frustum: Frustum, viewport: unknown): void;
}

const NOTHING = new Frustum(...Array.from({ length: 6 }, () => new Plane(new Vector3(0, 0, 0), -1e30)));

export class CachedSunShadow extends SunLightShadow {
  /** Times the far cascade was drawn, and kept (measurements, tests). */
  readonly drawn = { far: 0, kept: 0 };
  private age = Infinity;
  private keeping = false;
  private map0: unknown;
  private key = '';
  /** The kept cascade: its matrix, its middle in the sun's frame (x, y across the rays, z along them), half its width and its depth range. */
  private readonly kept = { matrix: new Matrix4(), x: 0, y: 0, z: 0, radius: 0, far: 0 };
  private readonly middle = new Vector3();
  private readonly turn = new Quaternion();

  override getFrustum(cascadeIndex = 0): Frustum {
    return cascadeIndex === 1 && this.keeping ? NOTHING : super.getFrustum(cascadeIndex);
  }

  override updateMatrices(light: Light, viewCamera?: Camera): void {
    super.updateMatrices(light, viewCamera);
    if (!viewCamera) return;
    const inner = this as unknown as Internals;
    const cam = this.getCamera(1);
    // what the view needs now, in the sun's frame
    this.turn.copy(cam.quaternion).invert();
    const need = this.middle.copy(cam.position).applyQuaternion(this.turn);
    const radius = cam.right;
    const k = this.kept;
    const split = inner._cascadeData[1]!;
    const key = `${viewCamera.uuid} ${this.mapSize.x} ${this.radius} ${split.x} ${split.y} ${cam.quaternion.x} ${cam.quaternion.y} ${cam.quaternion.z}`;
    const inside =
      Math.abs(need.x - k.x) + radius <= k.radius + 1e-6 &&
      Math.abs(need.y - k.y) + radius <= k.radius + 1e-6 &&
      // along the rays: the ground in view still before the far plane, and no more than a little less room for casters above
      need.z - cam.far >= k.z - k.far &&
      need.z <= k.z + 0.1 * radius;
    this.keeping = this.map !== null && this.map === this.map0 && key === this.key && inside && ++this.age < FAR_AGE;
    if (this.keeping) {
      this.drawn.kept++;
      this.getMatrix(1).copy(k.matrix);
    } else {
      this.drawn.far++;
      this.age = 0;
      this.key = key;
      this.map0 = this.map;
      const view = inner._viewports[1]!;
      k.radius = radius * FAR_PAD;
      // on the texel grid, so the shadows' edges stay put from one drawing to the next
      const texel = { x: (2 * k.radius) / (this.mapSize.x * view.z), y: (2 * k.radius) / (this.mapSize.y * view.w) };
      k.x = Math.round(need.x / texel.x) * texel.x;
      k.y = Math.round(need.y / texel.y) * texel.y;
      // some room above and below for a view that tilts
      k.z = need.z + 0.1 * radius;
      k.far = cam.far + 0.2 * radius;
      cam.position.set(k.x, k.y, k.z).applyQuaternion(cam.quaternion);
      cam.left = cam.bottom = -k.radius;
      cam.right = cam.top = k.radius;
      cam.far = k.far;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      inner._updateMatrix(cam, this.getMatrix(1), super.getFrustum(1), view);
      k.matrix.copy(this.getMatrix(1));
    }
    if (this.map) {
      this.map.scissorTest = this.keeping;
      this.map.scissor.set(0, 0, this.mapSize.x, this.mapSize.y);
    }
  }
}
