/**
 * The 3D trees around the cameras, each drawn in the detail that its own distance asks for: close by with leaves on
 * twigs (`CLOSE`), then simpler (`MIDDLE`), and beyond by the meshes of its cell (trees.ts), which leave out those
 * that are drawn here. A cell is 500 m wide: with one detail for all of a cell, a wood beside the road was drawn to
 * its far end with every twig, and all of it went through the shadow pass.
 *
 * The trees are gathered again after a few metres (`STEP`), nearest first, so what is in front hides what is behind.
 * Until then the shaders measure from the places of the last time (`vtTreeNear`), so that no tree is drawn twice or
 * not at all. From one detail to the next the two shapes share the pixels over a few metres.
 */
import { Box3, BufferGeometry, DynamicDrawUsage, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, Sphere, Vector2, Vector3, type Camera, type Material, type OrthographicCamera } from 'three';
import { LastEyes, type Eye } from './eyes.ts';
import { still } from './still.ts';

/** Trees nearer than this have twigs and leaves (medium and high), m; where cards take over soon after, all that one sees have them: one change of shape is enough. */
export const TWIG_DISTANCE = 80;
/** Trees farther than this are drawn by their cells, in the simplest shape, m. */
export const LOD_DISTANCE = 300;
/** Over so many metres before these distances one shape takes over from the other. */
export const LOD_BAND = [12, 16] as const;
/** The trees are gathered again after a camera has moved this far, m. */
export const STEP = 4;
/** So many cameras at most (a split screen has two). */
export const NEAR_EYES = 4;
/** Trees up to this far away can throw a shadow into the near part of the shadow map (low sun), m. */
const NEAR_SHADOW = 150;

/** Which of the shapes an instance is drawn with: added to the second number of `vtCell`, whose own value is 0 to 1. */
export const CLOSE = 0;
export const MIDDLE = 2;
export const FAR = 4;

/** Floats of a gathered tree: those of its cell's list (trees.ts `STRIDE`), and its cell's fade and shown rank. */
const OWN = 7;
const FLOATS = OWN + 2;

export interface NearUniforms {
  /** Where the cameras were when the trees were gathered last; those that are not there are far away. */
  vtTreeNear: { value: Vector3[] };
  /** The distances at which the shapes change, m: from twigs to simpler (0: no twigs), and to the simplest. */
  vtTreeLods: { value: Vector2 };
}

/** What a tree needs to know which of its shapes is drawn and how much of it: `vtKind` (0, 1, 2), `vtShown` (its cell's shown rank), `vtPart` and `vtOther` (its dither is that of the shape that takes over). */
export const NEAR_GLSL = /* glsl */ `
uniform vec3 vtTreeNear[${NEAR_EYES}];
uniform vec2 vtTreeLods;
void vtTreeKind(vec2 foot, float code, out float shown, out float part, out float other) {
  float kind = floor(code * 0.5 + 0.2);
  shown = code - 2.0 * kind;
  float d = 1e9;
  for (int i = 0; i < ${NEAR_EYES}; i++) d = min(d, distance(foot, vtTreeNear[i].xz));
  float t = smoothstep(vtTreeLods.x - ${LOD_BAND[0].toFixed(1)}, vtTreeLods.x, d);
  float l = smoothstep(vtTreeLods.y - ${LOD_BAND[1].toFixed(1)}, vtTreeLods.y, d);
  part = kind < 0.5 ? 1.0 - t : kind < 1.5 ? t * (1.0 - l) : l;
  // (of two shapes that share the pixels, the simpler one takes those that the other leaves)
  other = kind < 0.5 ? 0.0 : step(d, kind < 1.5 ? vtTreeLods.x : vtTreeLods.y);
}`;

/** The trees of a square, sorted by rank, and their fade (trees.ts `TreeCell`). */
export interface Stand<S extends string> {
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
  planted: Readonly<Record<S, Float32Array>>;
  fade: Float32Array;
}

/** What a species is drawn with. */
export interface NearLook {
  geometry: readonly BufferGeometry[];
  material: Material;
  depth: Material;
}

/** One instanced mesh for all trees of a species in one detail; its list grows with what there is to draw. */
class NearMesh {
  mesh: Mesh<InstancedBufferGeometry> | undefined;
  private data = new Float32Array(0);
  private buffer: InstancedInterleavedBuffer | undefined;
  private look: NearLook | undefined;
  private readonly root: Group;
  private readonly name: string;
  private readonly lod: 0 | 1;
  /** How many there are, and how many of them are near enough for the near part of the shadow map. */
  private all = 0;
  private shading = 0;

  constructor(root: Group, name: string, lod: 0 | 1) {
    this.root = root;
    this.name = name;
    this.lod = lod;
  }

  /** The list, with room for `count` trees. */
  room(count: number): Float32Array {
    if (count * FLOATS > this.data.length) {
      this.drop();
      this.data = new Float32Array(Math.ceil(count * 1.4 + 64) * FLOATS);
    }
    return this.data;
  }

  /** Draws the first `count` of the list, which stand in `around`; the first `shading` of them near. On the screen only the first `seen`: the others have cards there, and throw shadows. */
  show(count: number, seen: number, shading: number, around: Box3, look: NearLook, shadows: boolean): void {
    if (this.look !== look) this.drop();
    if (!count) {
      if (this.mesh) this.mesh.visible = false;
      return;
    }
    if (!this.mesh) this.make(look);
    const mesh = this.mesh!;
    this.all = count;
    this.shading = shading;
    around.expandByScalar(TALLEST).getBoundingSphere(mesh.geometry.boundingSphere!);
    mesh.geometry.instanceCount = seen;
    mesh.visible = true;
    mesh.castShadow = shadows;
    this.buffer!.clearUpdateRanges();
    this.buffer!.addUpdateRange(0, count * FLOATS);
    this.buffer!.needsUpdate = true;
  }

  get count(): number {
    return this.mesh?.visible ? this.mesh.geometry.instanceCount : 0;
  }

  get bytes(): number {
    return this.data.byteLength;
  }

  private make(look: NearLook): void {
    this.look = look;
    const base = look.geometry[this.lod]!;
    const geo = new InstancedBufferGeometry();
    // (the shape's own attributes are shared with the other meshes that draw it)
    for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
    if (base.index) geo.setIndex(base.index);
    this.buffer = new InstancedInterleavedBuffer(this.data, FLOATS, 1).setUsage(DynamicDrawUsage) as InstancedInterleavedBuffer;
    geo.setAttribute('vtTree', new InterleavedBufferAttribute(this.buffer, 4, 0));
    geo.setAttribute('vtTree2', new InterleavedBufferAttribute(this.buffer, 3, 4));
    geo.setAttribute('vtCell', new InterleavedBufferAttribute(this.buffer, 2, OWN));
    const mesh = (this.mesh = still(new Mesh(geo, look.material)));
    mesh.name = this.name;
    mesh.customDepthMaterial = look.depth;
    mesh.receiveShadow = true;
    geo.boundingSphere = new Sphere();
    // the near part of the shadow map needs only those that can throw a shadow into it (they come first in the list)
    let seen = 0;
    mesh.onBeforeShadow = (_renderer, _scene, _camera, shadowCamera: Camera) => {
      seen = geo.instanceCount;
      const { left, right } = shadowCamera as OrthographicCamera;
      geo.instanceCount = (right - left) / 2 < 1.25 * NEAR_SHADOW ? Math.min(this.all, this.shading) : this.all;
    };
    mesh.onAfterShadow = () => (geo.instanceCount = seen);
    this.root.add(mesh);
  }

  /** Takes the mesh away (its shape stays: it is shared). */
  drop(): void {
    const { mesh } = this;
    if (!mesh) return;
    mesh.removeFromParent();
    for (const name of Object.keys(mesh.geometry.attributes)) if (!name.startsWith('vt')) mesh.geometry.deleteAttribute(name);
    mesh.geometry.setIndex(null);
    mesh.geometry.dispose();
    this.mesh = this.buffer = this.look = undefined;
  }
}

/** No tree is higher, m. */
const TALLEST = 40;

/** So many metres of distance share a place in the order of drawing. */
const RING = 10;

export class NearTrees<S extends string> {
  readonly uniforms: NearUniforms = { vtTreeNear: { value: Array.from({ length: NEAR_EYES }, () => new Vector3(1e9, 0, 1e9)) }, vtTreeLods: { value: new Vector2(TWIG_DISTANCE, LOD_DISTANCE) } };
  private readonly species: readonly S[];
  private readonly meshes: Readonly<Record<S, { close: NearMesh; middle: NearMesh }>>;
  private readonly last = new LastEyes();
  private key = '';
  /** Some of the trees that were gathered fade in or out: they are gathered again in the next frame. */
  private fading = false;
  // the trees that were found, before they are put in order: their list, their place in it, their fade and their distance
  private found: { list: Float32Array; at: number; fade: Float32Array; d: number }[] = [];
  private n = 0;
  private readonly rings = new Int32Array(Math.ceil(LOD_DISTANCE / RING) + 2);
  private readonly around = new Box3();
  private readonly foot = new Vector3();

  constructor(root: Group, species: readonly S[]) {
    this.species = species;
    this.meshes = Object.fromEntries(species.map((s) => [s, { close: new NearMesh(root, `trees-near/${s}/close`, 0), middle: new NearMesh(root, `trees-near/${s}/middle`, 1) }])) as Record<S, { close: NearMesh; middle: NearMesh }>;
  }

  /**
   * Gathers the trees of `stands` around `eyes` when a camera has moved or `version` (of what stands there, and how it
   * is drawn) has changed. `below(list, d)`: how many trees of a list, sorted by rank, can be seen at the distance d.
   * `seen`: farther away than this they only throw shadows, m.
   */
  update(eyes: readonly Eye[], stands: () => Iterable<Stand<S>>, version: string, o: { plain: boolean; shadows: boolean; seen?: number; look: (s: S) => NearLook; below: (list: Float32Array, d: number) => number; rank: (d: number) => number }): boolean {
    if (version === this.key && !this.fading && !this.last.moved(eyes, STEP)) return false;
    this.key = version;
    this.last.take(eyes);
    const { vtTreeNear, vtTreeLods } = this.uniforms;
    vtTreeNear.value.forEach((v, i) => (eyes[i] ? v.set(eyes[i].x, 0, eyes[i].z) : v.set(1e9, 0, 1e9)));
    const seen = (o.seen ?? LOD_DISTANCE) + STEP;
    const twigs = o.plain ? 0 : seen + LOD_BAND[0] < LOD_DISTANCE ? Math.max(TWIG_DISTANCE, seen + LOD_BAND[0]) : TWIG_DISTANCE;
    vtTreeLods.value.set(twigs, LOD_DISTANCE);
    this.fading = false;
    /** Those that nobody sees are gathered for their shadows only. */
    const reach = o.shadows ? LOD_DISTANCE : Math.min(seen, LOD_DISTANCE);
    const all = [...stands()].filter((c) => eyes.some((e) => boxDistance(c.box, e) < reach));
    for (const c of all) if (c.fade[0] !== 1 || c.fade[1] !== 0) this.fading = true;
    for (const s of this.species) {
      this.n = 0;
      for (const c of all) this.find(c.planted[s], c, eyes, o);
      this.order();
      const { close, middle } = this.meshes[s];
      const look = o.look(s);
      this.fill(close, 0, twigs, seen, CLOSE, look, o.shadows);
      this.fill(middle, twigs - LOD_BAND[0], reach, seen, MIDDLE, look, o.shadows);
    }
    return true;
  }

  private find(list: Float32Array, c: Stand<S>, eyes: readonly Eye[], o: { below: (list: Float32Array, d: number) => number; rank: (d: number) => number }): void {
    let nearest = Infinity;
    for (const e of eyes) nearest = Math.min(nearest, boxDistance(c.box, e));
    const count = o.below(list, Math.max(0, nearest - STEP));
    for (let i = 0; i < count; i++) {
      const at = i * OWN;
      const x = list[at]!;
      const z = list[at + 2]!;
      let d2 = Infinity;
      for (let k = 0; k < eyes.length; k++) {
        const e = eyes[k]!;
        const q = (x - e.x) ** 2 + (z - e.z) ** 2;
        if (q < d2) d2 = q;
      }
      if (d2 >= LOD_DISTANCE * LOD_DISTANCE) continue;
      const d = Math.sqrt(d2);
      // (a tree too rare to be seen here)
      if (list[at + 5]! >= o.rank(Math.max(0, d - STEP))) continue;
      const f = (this.found[this.n] ??= { list, at, fade: c.fade, d });
      f.list = list;
      f.at = at;
      f.fade = c.fade;
      f.d = d;
      this.n++;
    }
  }

  private sorted: { list: Float32Array; at: number; fade: Float32Array; d: number }[] = [];

  /** Puts what was found in rings around the cameras, the nearest first. */
  private order(): void {
    const { rings } = this;
    rings.fill(0);
    for (let i = 0; i < this.n; i++) rings[Math.floor(this.found[i]!.d / RING) + 1]!++;
    for (let r = 1; r < rings.length; r++) rings[r]! += rings[r - 1]!;
    this.sorted.length = this.n;
    for (let i = 0; i < this.n; i++) {
      const f = this.found[i]!;
      this.sorted[rings[Math.floor(f.d / RING)]!++] = f;
    }
  }

  private fill(m: NearMesh, from: number, to: number, seen: number, kind: number, look: NearLook, shadows: boolean): void {
    let count = 0;
    for (const f of this.sorted) if (f.d >= from && f.d < to) count++;
    const data = m.room(count);
    const around = this.around.makeEmpty();
    let k = 0;
    let shading = 0;
    let shown = 0;
    for (const { list, at, fade, d } of this.sorted) {
      if (d < from || d >= to) continue;
      for (let j = 0; j < OWN; j++) data[k + j] = list[at + j]!;
      around.expandByPoint(this.foot.fromArray(list, at));
      data[k + OWN] = fade[0]!;
      data[k + OWN + 1] = fade[1]! + kind;
      k += FLOATS;
      // (in rings: the first ring beyond ends it)
      if (d < NEAR_SHADOW) shading = k / FLOATS;
      if (d < seen) shown = k / FLOATS;
    }
    m.show(count, shown, shading, around, look, shadows);
  }

  /** What is drawn, by species: how many close by and how many simpler ones. */
  get counts(): Readonly<Record<S, { close: number; middle: number }>> {
    return Object.fromEntries(this.species.map((s) => [s, { close: this.meshes[s].close.count, middle: this.meshes[s].middle.count }])) as Record<S, { close: number; middle: number }>;
  }

  get bytes(): number {
    return this.species.reduce((n, s) => n + this.meshes[s].close.bytes + this.meshes[s].middle.bytes, 0);
  }

  /** Draws nothing until the next `update`. */
  clear(): void {
    this.key = '';
    this.found = [];
    this.sorted = [];
    for (const s of this.species) for (const m of Object.values(this.meshes[s]) as NearMesh[]) m.drop();
  }
}

const boxDistance = (b: { minX: number; maxX: number; minZ: number; maxZ: number }, p: Eye): number => Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minZ - p.z, 0, p.z - b.maxZ));
