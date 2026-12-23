/**
 * Draws the placed objects (object-doc.ts) that the catalogue knows, near the camera. Only a picture: nothing here
 * collides, and neither the terrain nor its heights change.
 *
 * - **On the ground:** the flat areas of an object (a pitch and its lines) are cut along the triangles of the terrain
 *   that is drawn there (object-drape.ts), so they follow every slope. When other terrain tiles are drawn, they are laid
 *   again, the nearest first, a few milliseconds per frame; until then the old ones stay. The terrain far away is drawn with fewer triangles than its
 *   heights have, so the areas are also a little nearer to the camera in depth (not on the screen) than they are.
 * - **Standing:** parts with a foot of their own (each goal) stand upright on the ground there; equal parts of all
 *   objects are instances of one mesh.
 * - **Grass:** `bare` tells the grass layer where no blades may stand.
 * - **Hidden** (`shown = false`, in races): as if there were none, the grass included.
 */
import { BufferAttribute, BufferGeometry, DataTexture, DoubleSide, Group, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshLambertMaterial, RepeatWrapping, Sphere, Vector3, type Material } from 'three';
import { objectType, partsOf, type ObjectParts, type ObjectType, type SharedMaterial } from './object-catalog.ts';
import type { PlacedObject } from './object-doc.ts';
import { drapeSteps, type Draped, type GroundTile } from './object-drape.ts';
import { cornersOf, onPlot, plotOf, toWorld, type Plot } from './object-plot.ts';
import { snowOn } from './snow-cover.ts';

/** How far from the camera (in plan, from the edge) flat areas, standing parts and painted lines are drawn, m. Farther away a line is much thinner than a pixel and would only flicker. */
const REACH = { ground: 1500, standing: 450, lines: 500 } as const;
/** The camera moves this far before the objects around it are chosen again, m. */
const REFRESH = 20;
/** Time to lay areas on the ground, per frame, ms. */
const LAY_MS = 3;
/** Lines that are drawn stay until this much farther away, m: a player who moves to and fro there does not lay them each time. */
const LINES_KEEP = 60;
/** The side of the squares that tell which objects may be at a point (`bare`), m. */
const CELL = 64;
/** How far the areas and the lines lie above the ground, m, and how much nearer in depth they count, as a share of the distance. */
const LIFT = { area: 0.02, line: 0.03 } as const;
const NEARER = { area: 0.002, line: 0.003 } as const;

/** What the world tells about its terrain. */
export interface ObjectGround {
  /** The terrain tiles drawn now that meet the box. */
  drawnGround(box: { minX: number; maxX: number; minZ: number; maxZ: number }): { id: string; heights: GroundTile }[];
  readonly drawnVersion: number;
  terrainHeightAt(x: number, z: number): number | undefined;
}

/** What lies on the ground, laid each on its own: the lines come and go with the distance. */
const LAYERS = ['areas', 'lines'] as const;
type Layer = (typeof LAYERS)[number];

interface Entry {
  object: PlacedObject;
  type: ObjectType;
  plot: Plot;
  /** Made when the object comes near. */
  parts?: ObjectParts;
  /** From its middle to its farthest corner, m. */
  radius: number;
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** What is drawn, and the tiles that it was laid on. */
  laid: Partial<Record<Layer, { on: string; mesh?: Mesh<BufferGeometry, Material> }>>;
}

/** Something to lay on the ground. */
interface Job {
  entry: Entry;
  layer: Layer;
  on: string;
  tiles: readonly GroundTile[];
  steps?: Generator<undefined, Draped>;
}

const cellOf = (v: number): number => Math.floor(v / CELL);
const cellKey = (i: number, j: number): string => `${i} ${j}`;

/** The look of an area on the ground: the colours of its corners, a little uneven like grass and worn paint, and drawn before the ground it lies on. */
function groundMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true, name: 'object-ground' });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float vtLine;\nvarying vec3 vtOnGround;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
  // the same place on the screen, nearer in depth
  gl_Position = projectionMatrix * vec4(mvPosition.xyz * (1.0 - mix(${NEARER.area}, ${NEARER.line}, vtLine)), 1.0);
  vtOnGround = vec3(mod((modelMatrix * vec4(transformed, 1.0)).xz, 4096.0), vtLine);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vtOnGround;
float vtSpeckHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vtSpeck(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(vtSpeckHash(i), vtSpeckHash(i + vec2(1.0, 0.0)), f.x), mix(vtSpeckHash(i + vec2(0.0, 1.0)), vtSpeckHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  {
    // blades near the camera, patches farther away
    float vtFar = length(vViewPosition);
    float fine = mix(vtSpeck(vtOnGround.xy * vec2(31.0, 23.0)) * 0.6 + vtSpeck(vtOnGround.xy * 9.0) * 0.4, 0.5, smoothstep(8.0, 45.0, vtFar));
    float wide = 0.6 * vtSpeck(vtOnGround.xy * 0.35) + 0.4 * vtSpeck(vtOnGround.xy * 0.09 + 7.0);
    float uneven = 0.7 * (fine - 0.5) + 0.35 * (wide - 0.5);
    diffuseColor.rgb *= 1.0 + uneven * mix(1.0, 0.45, vtOnGround.z);
  }`,
      );
  };
  m.customProgramCacheKey = () => 'vt-object-ground';
  return m;
}

/** A net: one mesh of it per tile of the texture, thin threads that fade to a veil with the distance. */
function netMaterial(): MeshLambertMaterial {
  const side = 32;
  const data = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) data.set([255, 255, 255, x < 3 || y < 3 ? 235 : 0], (y * side + x) * 4);
  const map = new DataTexture(data, side, side);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return new MeshLambertMaterial({ map, color: 0xb8bcc0, transparent: true, depthWrite: false, side: DoubleSide, name: 'object-net' });
}

export class ObjectScene {
  readonly root = new Group();
  private readonly fade: (m: Material) => void;
  private readonly materials: Readonly<Record<SharedMaterial | 'ground', Material>>;
  /** Materials that came with a file and are patched. */
  private readonly adopted = new WeakSet<Material>();
  private entries: Entry[] = [];
  private near: Entry[] = [];
  private readonly standing = new Map<BufferGeometry, InstancedMesh>();
  /** What is still to be laid, in this order. */
  private jobs: Job[] = [];
  /** The objects that keep the grass away, by the squares they touch. */
  private readonly cells = new Map<string, Entry[]>();
  private readonly last = { x: Infinity, z: 0, drawn: -1 };
  private stale = true;
  private visible = true;
  /** Grows when the places that `bare` tells change. */
  version = 0;

  /** `fade`: patches the materials like the rest of the world (lighting.ts). */
  constructor(fade: (m: Material) => void) {
    this.fade = fade;
    this.root.name = 'placed-objects';
    this.materials = { ground: groundMaterial(), solid: new MeshLambertMaterial({ vertexColors: true, name: 'object-solid' }), net: netMaterial() };
    snowOn(this.materials.ground);
    snowOn(this.materials.solid);
    for (const m of Object.values(this.materials)) fade(m);
  }

  /** The objects to draw, in world coordinates of the map with this origin. Those that did not change keep their meshes. */
  set(objects: readonly PlacedObject[], origin: { e0: number; n0: number }): void {
    const before = new Map(this.entries.map((e) => [e.object, e]));
    const unknown = new Set<string>();
    this.entries = objects.flatMap((object): Entry[] => {
      const had = before.get(object);
      if (had) {
        before.delete(object);
        return [had];
      }
      const type = objectType(object.type);
      if (!type) {
        unknown.add(object.type);
        return [];
      }
      const plot = plotOf(object, origin);
      // (what lies on the ground can be wider than the object's size: the turf around a pitch)
      const beside = Math.max(0, type.bare ?? 0);
      const corners = cornersOf(plot, beside);
      const [xs, zs] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
      const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
      return [{ object, type, plot, radius: Math.hypot(plot.size[0] / 2 + beside, plot.size[1] / 2 + beside), box, laid: {} }];
    });
    if (unknown.size) console.info(`[placed objects] types this viewer does not have, kept and not drawn: ${[...unknown].join(', ')}`);
    for (const gone of before.values()) this.drop(gone);
    this.cells.clear();
    for (const e of this.entries) {
      if (e.type.bare === undefined) continue;
      for (let i = cellOf(e.box.minX); i <= cellOf(e.box.maxX); i++)
        for (let j = cellOf(e.box.minZ); j <= cellOf(e.box.maxZ); j++) {
          const key = cellKey(i, j);
          const cell = this.cells.get(key);
          if (cell) cell.push(e);
          else this.cells.set(key, [e]);
        }
    }
    this.stale = true;
    this.version++;
  }

  /** Whether the objects are there to see. */
  get shown(): boolean {
    return this.visible;
  }
  set shown(on: boolean) {
    if (on === this.visible) return;
    this.visible = this.root.visible = on;
    this.stale = true;
    this.version++;
  }

  /** Whether a placed object keeps the grass off (x, z). */
  bare(x: number, z: number): boolean {
    if (!this.visible) return false;
    return this.cells.get(cellKey(cellOf(x), cellOf(z)))?.some((e) => onPlot(e.plot, x, z, e.type.bare)) ?? false;
  }

  /** How many objects are near, what is drawn of them, and what is still to be laid (tests). */
  get count(): { objects: number; near: number; laid: number; lines: number; standing: number; waiting: number } {
    const laid = (layer: Layer): number => this.near.filter((e) => e.laid[layer]?.mesh).length;
    return { objects: this.entries.length, near: this.near.length, laid: laid('areas'), lines: laid('lines'), standing: [...this.standing.values()].reduce((n, m) => n + m.count, 0), waiting: this.jobs.length };
  }

  update(eye: Vector3, ground: ObjectGround): void {
    if (!this.visible || (!this.entries.length && !this.near.length)) return;
    const away = (e: Entry): number => Math.hypot(e.plot.x - eye.x, e.plot.z - eye.z) - e.radius;
    const chosen = this.stale || Math.hypot(eye.x - this.last.x, eye.z - this.last.z) > REFRESH;
    if (chosen) {
      this.stale = false;
      this.last.x = eye.x;
      this.last.z = eye.z;
      const near = new Set(this.entries.filter((e) => away(e) < REACH.ground));
      for (const e of this.near) if (!near.has(e)) this.drop(e);
      this.near = [...near].sort((a, b) => away(a) - away(b));
    }
    if (chosen || this.last.drawn !== ground.drawnVersion) {
      this.last.drawn = ground.drawnVersion;
      this.plan(ground, away);
      this.stand(ground, this.near.filter((e) => away(e) < REACH.standing));
    }
    this.lay();
  }

  private partsOf(e: Entry): ObjectParts {
    return (e.parts ??= partsOf(e.type, e.object.size, e.object.options));
  }

  /** Lists what does not lie on the tiles that are drawn now. */
  private plan(ground: ObjectGround, away: (e: Entry) => number): void {
    const started = this.jobs.filter((j) => j.steps);
    this.jobs = [];
    for (const entry of this.near) {
      if (!this.partsOf(entry).ground?.length) continue;
      const tiles = ground.drawnGround(entry.box);
      const on = tiles.map((t) => t.id).join(' ');
      for (const layer of LAYERS) {
        const wanted = tiles.length > 0 && (layer === 'areas' || away(entry) < REACH.lines + (entry.laid.lines ? LINES_KEEP : 0));
        if (!wanted) this.take(entry, layer);
        else if (entry.laid[layer]?.on !== on) this.jobs.push(started.find((j) => j.entry === entry && j.layer === layer && j.on === on) ?? { entry, layer, on, tiles: tiles.map((t) => t.heights) });
      }
    }
  }

  /** Goes on laying for as long as there is time in this frame. */
  private lay(): void {
    const end = performance.now() + LAY_MS;
    while (this.jobs.length && performance.now() < end) {
      const job = this.jobs[0]!;
      const { plot } = job.entry;
      job.steps ??= drapeSteps(
        this.partsOf(job.entry)
          .ground!.filter((a) => !!a.line === (job.layer === 'lines'))
          .map((a) => ({ ring: a.ring.map(([x, z]) => toWorld(plot, x, z)), colour: a.colour, line: !!a.line })),
        job.tiles,
        plot.x,
        plot.z,
        LIFT,
      );
      let step = job.steps.next();
      while (!step.done && performance.now() < end) step = job.steps.next();
      if (!step.done) return;
      this.jobs.shift();
      this.put(job, step.value);
    }
  }

  /** Draws what was laid, in the place of what was there. */
  private put({ entry, layer, on }: Job, d: Draped): void {
    this.take(entry, layer);
    entry.laid[layer] = { on };
    if (!d.position.length) return;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(d.position, 3));
    g.setAttribute('normal', new BufferAttribute(d.normal, 3));
    g.setAttribute('color', new BufferAttribute(d.colour, 3));
    g.setAttribute('vtLine', new BufferAttribute(d.lines, 1));
    const mesh = new Mesh(g, this.materials.ground);
    mesh.name = `${entry.object.type} ${layer}`;
    mesh.position.set(entry.plot.x, 0, entry.plot.z);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    // before the terrain, which it hides
    mesh.renderOrder = 9;
    this.root.add(mesh);
    entry.laid[layer]!.mesh = mesh;
  }

  private take(e: Entry, layer: Layer): void {
    const mesh = e.laid[layer]?.mesh;
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    delete e.laid[layer];
  }

  /** The object is far away or gone. */
  private drop(e: Entry): void {
    for (const layer of LAYERS) this.take(e, layer);
    delete e.parts;
    this.jobs = this.jobs.filter((j) => j.entry !== e);
  }

  /** Puts the standing parts of the objects on the ground, equal ones as instances. */
  private stand(ground: ObjectGround, objects: readonly Entry[]): void {
    const wanted = new Map<BufferGeometry, { material: Material; at: Matrix4[] }>();
    for (const e of objects)
      for (const part of this.partsOf(e).standing ?? []) {
        const material = typeof part.material === 'string' ? this.materials[part.material] : this.adopt(part.material);
        const list = wanted.get(part.geometry) ?? { material, at: [] };
        wanted.set(part.geometry, list);
        for (const foot of part.feet) {
          const [x, z] = toWorld(e.plot, foot.x, foot.z);
          const y = ground.terrainHeightAt(x, z);
          // (turned to the left is positive in three.js)
          if (y !== undefined) list.at.push(new Matrix4().makeRotationY((-(e.plot.heading + foot.turn) * Math.PI) / 180).setPosition(x, y, z));
        }
      }
    for (const [geometry, mesh] of this.standing) if (!wanted.get(geometry)?.at.length) this.dropStanding(geometry, mesh);
    for (const [geometry, { material, at }] of wanted) {
      if (!at.length) continue;
      let mesh = this.standing.get(geometry);
      if (mesh && at.length > mesh.instanceMatrix.count) {
        this.dropStanding(geometry, mesh);
        mesh = undefined;
      }
      if (!mesh) {
        mesh = new InstancedMesh(geometry, material, Math.ceil(at.length * 1.5));
        mesh.name = 'placed-parts';
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = !material.transparent;
        mesh.receiveShadow = true;
        this.root.add(mesh);
        this.standing.set(geometry, mesh);
      }
      at.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.count = at.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = new Sphere(new Vector3(this.last.x, at[0]!.elements[13], this.last.z), REACH.standing * 2);
    }
  }

  private dropStanding(geometry: BufferGeometry, mesh: InstancedMesh): void {
    mesh.removeFromParent().dispose();
    // (the catalogue keeps the shape; this frees its buffers on the card, a new use makes them again)
    geometry.dispose();
    this.standing.delete(geometry);
  }

  private adopt(m: Material): Material {
    if (!this.adopted.has(m)) {
      this.adopted.add(m);
      snowOn(m);
      this.fade(m);
    }
    return m;
  }

  dispose(): void {
    for (const e of this.entries) this.drop(e);
    for (const [geometry, mesh] of [...this.standing]) this.dropStanding(geometry, mesh);
    this.entries = this.near = [];
    (this.materials.net as MeshLambertMaterial).map?.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    this.root.removeFromParent();
  }
}
