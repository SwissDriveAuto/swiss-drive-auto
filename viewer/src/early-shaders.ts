/**
 * Shaders made before they are needed. On a computer that has not seen this version of the game yet (the browser keeps
 * the shaders for the next visit), the first picture that asks for a shader waits until it is compiled: from a tenth of
 * a second to some seconds, one shader after another, and the game stands still. The browser compiles several at once,
 * and beside the game, when it hears of them early.
 */
import { Object3D, type Camera, type Material, type Mesh, type Scene, type WebGLRenderer } from 'three';

export class EarlyShaders {
  private readonly renderer: Pick<WebGLRenderer, 'compileAsync'>;
  /** The meshes that were looked at, and the kinds of mesh that each material was asked for with (each needs a shader of its own). */
  private readonly seen = new WeakSet<Object3D>();
  private readonly asked = new WeakMap<Material, Set<string>>();
  /** Calls whose shaders are not all there yet. */
  private open = 0;

  constructor(renderer: Pick<WebGLRenderer, 'compileAsync'>) {
    this.renderer = renderer;
  }

  /**
   * Whether `camera` can draw `scene` without waiting for a shader; hands those that are new to the browser. For every
   * frame while a loading screen covers the game: what it would draw meanwhile nobody sees.
   */
  ready(scene: Scene, camera: Camera): boolean {
    const fresh: Object3D[] = [];
    scene.traverseVisible((o) => {
      if (this.seen.has(o)) return;
      const { material } = o as Mesh;
      if (!material) return;
      this.seen.add(o);
      for (const m of Array.isArray(material) ? material : [material]) if (this.isNew(m, kindOf(o as Mesh))) return void fresh.push(o);
    });
    if (fresh.length) {
      this.open++;
      const done = (): void => void this.open--;
      this.renderer.compileAsync(together(fresh), camera, scene).then(done, done);
    }
    return this.open === 0;
  }

  private isNew(material: Material, kind: string): boolean {
    const kinds = this.asked.get(material);
    if (kinds?.has(kind)) return false;
    if (kinds) kinds.add(kind);
    else this.asked.set(material, new Set([kind]));
    return true;
  }
}

/** What of a mesh changes the shader of its material. */
function kindOf(o: Mesh & { instanceColor?: unknown; isInstancedMesh?: boolean }): string {
  return `${o.isInstancedMesh ? (o.instanceColor ? 'colours' : 'instances') : ''} ${o.receiveShadow} ${Object.keys(o.geometry.attributes).sort().join(' ')}`;
}

/** An object that has `list` for its children, while each keeps its place in the scene. */
function together(list: Object3D[]): Object3D {
  const all = new Object3D();
  all.children = list;
  return all;
}
