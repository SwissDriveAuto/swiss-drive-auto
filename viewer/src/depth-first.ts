/**
 * The depth of the buildings before their colours. The shader of the facades is long, and in a town most walls stand
 * behind other walls: without this, a graphics card works out windows, curtains and plaster that a nearer house then
 * covers. So each wall and roof mesh has a companion that is drawn before everything else and writes only its depth,
 * with a shader of a few instructions; after that the card skips each hidden pixel before its shader runs. The picture
 * is the same.
 *
 * It only suits materials that draw every pixel of their triangles (no `discard`, no holes).
 */
import { BufferGeometry, DoubleSide, Mesh, ShaderMaterial, type Material } from 'three';
import { still } from './still.ts';

/**
 * The companion: a child of the mesh it belongs to, so it shares its place, its visibility and its culling. It always
 * draws the geometry the mesh has now. `traverse` passes over it, so what adopts, changes or disposes the meshes of a
 * tile does not take it for a building; it owns nothing.
 */
class DepthMesh extends Mesh {
  constructor(of: Mesh, material: Material) {
    super(undefined, material);
    this.name = 'depth-first';
    this.renderOrder = -1;
    still(this);
    Object.defineProperty(this, 'geometry', { get: (): BufferGeometry => of.geometry });
  }

  override traverse(): void {}

  override raycast(): void {}
}

export class DepthFirst {
  private readonly plain: ShaderMaterial;
  private readonly offset: ShaderMaterial;

  /** `offset`: GLSL after `gl_Position` that moves the depth of the walls as their own material does, and the attributes it reads. */
  constructor(offset: { head: string; body: string }) {
    const make = (head: string, body: string): ShaderMaterial => {
      const m = new ShaderMaterial({
        // the steps of three.js's `project_vertex`, so that both give the same depth
        vertexShader: `${head}
void main() {
  vec4 mvPosition = vec4(position, 1.0);
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
  ${body}
}`,
        fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
        side: DoubleSide,
        colorWrite: false,
        // a hair further away: a rounding error between the two shaders must not hide the wall itself
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      m.name = 'depth-first';
      return m;
    };
    this.plain = make('', '');
    this.offset = make(offset.head, offset.body);
  }

  /** Whether the depth is drawn first; not worth its draw calls where the walls have a short shader. */
  set on(on: boolean) {
    this.plain.visible = this.offset.visible = on;
  }

  /** Gives `mesh` its companion; `moved`: its material moves its depth (`offset`). Call it again after a change of the material. */
  add(mesh: Mesh, moved: boolean): void {
    const material = moved ? this.offset : this.plain;
    const has = mesh.children.find((c) => c instanceof DepthMesh);
    if (has) has.material = material;
    else mesh.add(new DepthMesh(mesh, material));
  }

  dispose(): void {
    this.plain.dispose();
    this.offset.dispose();
  }
}
