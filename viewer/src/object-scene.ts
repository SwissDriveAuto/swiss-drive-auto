/**
 * Draws the placed objects (object-doc.ts) that the catalogue knows, or the sports pitches that the map has
 * (mapped-pitches.ts, a scene of its own), near the camera. Only a picture: nothing here collides, and neither the
 * terrain nor its heights change.
 *
 * - **On the ground:** the flat areas of an object (a pitch and its lines) are cut along the triangles of the terrain
 *   that is drawn there (object-drape.ts), so they follow every slope. When other terrain tiles are drawn, they are laid
 *   again, the nearest first, a few milliseconds per frame; until then the old ones stay. The terrain far away is drawn with fewer triangles than its
 *   heights have, so the areas are also a little nearer to the camera in depth (not on the screen) than they are.
 * - **Standing:** parts with a foot of their own (each goal) stand upright on the ground there. Equal parts of all
 *   objects in a square of the map are instances of one mesh, so squares out of sight are not drawn, and only a square
 *   where something changed is written again. The objects of a row along a line are drawn like single ones.
 * - **Continuous pieces** along a line (a fence) are cut into stretches (object-line.ts), each a mesh of its own that is
 *   stood on the drawn terrain in the same way and the same queue as the flat areas (object-strip.ts).
 * - **Grass:** `bare` tells the grass layer where no blades may stand.
 * - **Hidden** (`shown = false`, in races): as if there were none, the grass included.
 */
import { BufferAttribute, BufferGeometry, DataTexture, DoubleSide, Group, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshLambertMaterial, RepeatWrapping, Sphere, Vector3, type Material } from 'three';
import { isStrip, lineType, optionsOf, partsOf, plotType, rowOf, type GroundArea, type ObjectOptions, type ObjectParts, type PlotType, type SharedMaterial, type StripParts } from './object-catalog.ts';
import { asLine, asPlaced, LINE_LIMITS, pathOf, type ObjectItem, type PlacedLine } from './object-doc.ts';
import { drapeSteps, WATER, type Draped, type GroundTile } from './object-drape.ts';
import { rowPlots, stretchesOf, type Stretch } from './object-line.ts';
import { cornersOf, onPlot, plotOf, toLocal, toWorld, worldPoints, type Origin, type Plot } from './object-plot.ts';
import { stripSteps, type Solid } from './object-strip.ts';
import { snowOn } from './snow-cover.ts';

/** How far from the camera (in plan, from the edge) flat areas, standing parts and painted lines are drawn, m. Farther away a line is much thinner than a pixel and would only flicker. */
const REACH = { ground: 1500, standing: 450, lines: 500 } as const;
/** The camera moves this far before the objects around it are chosen again, m. */
const REFRESH = 20;
/** Time to lay areas on the ground, per frame, ms: `least`, or this `share` of a slow frame (a smaller part of it than `least` is at 60 frames per second), never more than `most`. */
const LAY_MS = { least: 3, share: 1 / 8, most: 10 } as const;
/** Lines and stretches that are drawn stay until this much farther away, m: a player who moves to and fro there does not lay them each time. */
const KEEP = 60;
/** The side of the squares that tell which objects may be at a point (`bare`), m. */
const CELL = 64;
/** The side of the squares whose standing parts are drawn together, m. */
const SQUARE = 150;
/** How far the areas and the lines lie above the ground, m, and how much nearer in depth they count, as a share of the distance. */
const LIFT = { under: 0.01, underLine: 0.015, area: 0.02, line: 0.03 } as const;
const NEARER = { under: 0.001, underLine: 0.0015, area: 0.002, line: 0.003 } as const;

/** What the world tells about its terrain. */
export interface ObjectGround {
  /** The terrain tiles drawn now that meet the box. */
  drawnGround(box: { minX: number; maxX: number; minZ: number; maxZ: number }): { id: string; heights: GroundTile }[];
  readonly drawnVersion: number;
  terrainHeightAt(x: number, z: number): number | undefined;
}

/** Something on a plot that is not in the document. */
export interface Place {
  /** For the names of the meshes. */
  name: string;
  plot: Plot;
  /** No grass grows on it, nor this far beside it, m; undefined: the grass stays. */
  bare?: number;
  /** Something round other places: whether a point of its own frame is on it (`PlotType.on`). */
  on?(x: number, z: number): boolean;
  /** How far away its ground, its painted lines and its standing parts are drawn, m, when that is not as usual. */
  reach?: { ground?: number; lines?: number; standing?: number };
  /** One of many small things: how far it is drawn follows the graphics quality (`ObjectScene.detail`). */
  small?: boolean;
  parts(): ObjectParts;
}

/** What is laid on the ground, each on its own: the painted lines and the stretches come and go with the distance. */
type Layer = 'areas' | 'lines' | 'strip';
const LAYER_REACH: Readonly<Record<Layer, number>> = { areas: Infinity, lines: REACH.lines, strip: REACH.standing };

/** A thing that is drawn: an object, one of the objects of a row, or a stretch of a continuous piece. */
interface Entry {
  /** The type, for the names of the meshes. */
  type: string;
  /** Its middle, and from there to its farthest point, m. */
  x: number;
  z: number;
  radius: number;
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** `bare`: no grass grows on the plot, nor this far beside it, m; undefined: the grass stays. */
  what: { plot: Plot; bare?: number | undefined; on?: Place['on'] | undefined; build(): ObjectParts } | { stretch: Stretch; parts: StripParts };
  reach?: Place['reach'] | undefined;
  small?: boolean | undefined;
  /** Made when the object comes near. */
  parts?: ObjectParts;
  /** Where its standing parts are, on the terrain with this `drawnVersion`. */
  stood?: { on: number; heights: readonly (number | undefined)[]; parts: readonly Stood[] };
  /** What is drawn, the tiles that it was laid on, and the areas as they were laid. */
  laid: Partial<Record<Layer, { on: string; mesh?: Mesh<BufferGeometry, Material>; draped?: Draped }>>;
}

interface Stood {
  geometry: BufferGeometry;
  material: Material;
  at: readonly Matrix4[];
}

/** The equal standing parts of a square. */
interface Square {
  mesh: InstancedMesh;
  /** What it was written from. */
  from: readonly Stood[];
}

/** Something to lay on the ground. */
interface Job {
  entry: Entry;
  layer: Layer;
  on: string;
  tiles: readonly GroundTile[];
  steps?: Generator<undefined, Draped | Solid>;
}

/** The stripes across the length of a plot, in the world (object-plot.ts `toLocal`). */
function stripesOf(p: Plot, { from, wide }: NonNullable<GroundArea['stripes']>): readonly [number, number, number] {
  const a = (p.heading * Math.PI) / 180;
  const [x, z] = [-Math.sin(a) / wide, Math.cos(a) / wide];
  return [x, z, -p.x * x - p.z * z - from / wide];
}

const cellOf = (v: number): number => Math.floor(v / CELL);
const cellKey = (i: number, j: number): string => `${i} ${j}`;

/** Smooth noise of 0 … 1 with one patch per unit. */
const SPECK = `float vtSpeckHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vtSpeck(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(vtSpeckHash(i), vtSpeckHash(i + vec2(1.0, 0.0)), f.x), mix(vtSpeckHash(i + vec2(0.0, 1.0)), vtSpeckHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

/** The look of an area on the ground: the colours of its corners, a little uneven like grass and worn paint, and drawn before the ground it lies on. */
function groundMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true, name: 'object-ground' });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 vtPaint;\nvarying vec3 vtOnGround;\nvarying float vtStripe;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
  // the same place on the screen, nearer in depth
  bool vtUnder = vtPaint.x < 0.0;
  float vtLine = vtUnder ? 2.0 * vtPaint.x + 2.0 : vtPaint.x;
  gl_Position = projectionMatrix * vec4(mvPosition.xyz * (1.0 - (vtUnder ? mix(${NEARER.under}, ${NEARER.underLine}, vtLine) : mix(${NEARER.area}, ${NEARER.line}, vtLine))), 1.0);
  vtOnGround = vec3(mod((modelMatrix * vec4(transformed, 1.0)).xz, 4096.0), vtLine);
  vtStripe = vtPaint.y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vtOnGround;
varying float vtStripe;
${SPECK}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  if (vtStripe < ${(WATER / 2).toFixed(1)}) {
    // water: the light in bright, thin lines on the floor near the camera, and the sky at a flat look
    float vtFar = length(vViewPosition);
    float a = vtSpeck(vtOnGround.xy * 1.7) - vtSpeck(vtOnGround.yx * 2.3 + 11.0);
    float lines = pow(1.0 - min(abs(a) * 2.2, 1.0), 6.0) * (1.0 - smoothstep(15.0, 70.0, vtFar));
    float flatLook = pow(1.0 - abs(dot(normalize(vViewPosition), normalize(vNormal))), 4.0);
    diffuseColor.rgb = mix(diffuseColor.rgb * (0.92 + 0.45 * lines), vec3(0.42, 0.55, 0.66), 0.65 * flatLook);
  } else {
    // the stripes of a mower: every second one is lighter, and far away all are one colour
    float vtSoft = max(fwidth(vtStripe), 1e-4);
    float vtLight = clamp((0.25 - abs(fract(vtStripe * 0.5) - 0.75)) * 2.0 / vtSoft + 0.5, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 + 0.22 * mix(vtLight, 0.5, smoothstep(0.5, 1.5, vtSoft));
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

/** Foliage: the colour of the corners in tufts, with dark gaps between the leaves near the camera. */
function leavesMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true, name: 'object-leaves' });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vtLeafAt;').replace(
      '#include <project_vertex>',
      `#include <project_vertex>
  vec4 vtLeaf = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  vtLeaf = instanceMatrix * vtLeaf;
#endif
  vtLeafAt = (modelMatrix * vtLeaf).xyz;
  vtLeafAt.xz = mod(vtLeafAt.xz, 4096.0);`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vtLeafAt;\n${SPECK}`).replace(
      '#include <color_fragment>',
      `#include <color_fragment>
  {
    // the pattern lies on the plane that the side looks at most
    vec3 side = abs(cross(dFdx(vtLeafAt), dFdy(vtLeafAt)));
    vec2 p = side.y > max(side.x, side.z) ? vtLeafAt.xz : side.x > side.z ? vtLeafAt.zy : vtLeafAt.xy;
    float vtFar = length(vViewPosition);
    float fine = mix(vtSpeck(p * 27.0) * vtSpeck(p * 13.0 + 5.0) * 2.2, 0.55, smoothstep(6.0, 40.0, vtFar));
    float tufts = mix(vtSpeck(p * 3.1), 0.5, smoothstep(60.0, 200.0, vtFar));
    diffuseColor.rgb *= 0.35 + 0.75 * fine + 0.5 * tufts;
  }`,
    );
  };
  m.customProgramCacheKey = () => 'vt-object-leaves';
  return m;
}

export class ObjectScene {
  /** A screen covers the game: what lies on the ground is laid quickly. */
  covered = false;
  readonly root = new Group();
  private readonly fade: (m: Material) => void;
  private readonly materials: Readonly<Record<SharedMaterial | 'ground', Material>>;
  /** Materials that came with a file and are patched. */
  private readonly adopted = new WeakSet<Material>();
  /** What each item of the document, or each place, is drawn as. */
  private items = new Map<object, Entry[]>();
  private entries: Entry[] = [];
  private near: Entry[] = [];
  /** By shape and square of the map. */
  private readonly standing = new Map<string, Square>();
  /** What is still to be laid, in this order. */
  private jobs: Job[] = [];
  /** The objects that keep the grass away, by the squares they touch. */
  private readonly cells = new Map<string, Entry[]>();
  private readonly last = { x: Infinity, z: 0, drawn: -1 };
  private stale = true;
  /** When areas were last laid, ms. */
  private layAt = 0;
  private visible = true;
  private far = 1;
  /** Grows when the places that `bare` tells change. */
  version = 0;

  /** `fade`: patches the materials like the rest of the world (lighting.ts). */
  constructor(fade: (m: Material) => void) {
    this.fade = fade;
    this.root.name = 'placed-objects';
    this.materials = { ground: groundMaterial(), solid: new MeshLambertMaterial({ vertexColors: true, name: 'object-solid' }), net: netMaterial(), leaves: leavesMaterial() };
    for (const m of [this.materials.ground, this.materials.solid, this.materials.leaves]) snowOn(m);
    for (const m of Object.values(this.materials)) fade(m);
  }

  /** The items to draw, on the map with this origin. Those that did not change keep their meshes. */
  set(items: readonly ObjectItem[], origin: Origin): void {
    const unknown = this.renew(items, (item) => this.entriesOf(item, origin)).map((item) => `${item.kind} ${(item as { type?: unknown }).type}`);
    if (unknown.length) console.info(`[placed objects] this viewer does not know or cannot draw these, they are kept: ${[...new Set(unknown)].join(', ')}`);
  }

  /** The places to draw, instead of a document. The same ones keep their meshes. */
  setPlaces(places: readonly Place[]): void {
    this.renew(places, ({ name, plot, bare, on, reach, small, parts }) => [{ ...this.plotEntry(name, plot, bare, parts, on), reach, small }]);
  }

  /** Takes these things in the place of those of before; the answer: what cannot be drawn. */
  private renew<T extends object>(items: readonly T[], entriesOf: (item: T) => Entry[] | undefined): T[] {
    const before = this.items;
    const unknown: T[] = [];
    this.items = new Map();
    for (const item of items) {
      const entries = before.get(item) ?? entriesOf(item);
      before.delete(item);
      if (entries) this.items.set(item, entries);
      else unknown.push(item);
    }
    const gone = new Set([...before.values()].flat());
    for (const e of gone) this.drop(e);
    if (gone.size) this.jobs = this.jobs.filter((j) => !gone.has(j.entry));
    this.entries = [...this.items.values()].flat();
    this.cells.clear();
    for (const e of this.entries) {
      if (!('plot' in e.what) || e.what.bare === undefined) continue;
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
    return unknown;
  }

  private entriesOf(item: ObjectItem, origin: Origin): Entry[] | undefined {
    const object = asPlaced(item);
    if (object) {
      const type = plotType(object.type);
      return type && [this.typeEntry(type, plotOf(object, origin), optionsOf(type, object.options))];
    }
    const line = asLine(item);
    return line && this.lineEntries(line, origin);
  }

  private typeEntry(type: PlotType, plot: Plot, options: ObjectOptions): Entry {
    return this.plotEntry(type.id, plot, type.bare, () => partsOf(type, plot.size, options), type.on && ((x, z) => type.on!(plot.size, x, z)));
  }

  private plotEntry(type: string, plot: Plot, bare: number | undefined, build: () => ObjectParts, on?: Place['on']): Entry {
    // (what lies on the ground can be wider than the object's size: the turf around a pitch)
    const beside = Math.max(0, bare ?? 0);
    const corners = cornersOf(plot, beside);
    const [xs, zs] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
    const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    return { type, x: plot.x, z: plot.z, radius: Math.hypot(plot.size[0] / 2 + beside, plot.size[1] / 2 + beside), box, what: { plot, bare, on, build }, laid: {} };
  }

  private lineEntries(line: PlacedLine, origin: Origin): Entry[] | undefined {
    const type = lineType(line.type);
    if (!type) return undefined;
    const path = pathOf(worldPoints(line.points, origin), line.closed);
    const options = optionsOf(type, line.options);
    if (!isStrip(type)) return rowPlots(path, rowOf(type, line), LINE_LIMITS.objects).map((plot) => this.typeEntry(type, plot, options));
    const parts = type.strip(line.height ?? type.height.standard, options);
    return stretchesOf(path, type.width, parts.posts?.every).map((stretch) => ({ type: type.id, x: stretch.x, z: stretch.z, radius: stretch.radius, box: stretch.box, what: { stretch, parts }, laid: {} }));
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

  /** The distances of the small things, as a share of the usual ones. */
  get detail(): number {
    return this.far;
  }
  set detail(share: number) {
    if (share === this.far) return;
    this.far = share;
    this.stale = true;
  }
  /** How far away a part of an entry is drawn, m. */
  private reachOf({ reach, small }: Entry, part: keyof typeof REACH): number {
    return (reach?.[part] ?? REACH[part]) * (small ? this.far : 1);
  }

  /** Whether a placed object keeps the grass off (x, z). */
  bare(x: number, z: number): boolean {
    if (!this.visible) return false;
    return this.cells.get(cellKey(cellOf(x), cellOf(z)))?.some(({ what }) => 'plot' in what && onPlot(what.plot, x, z, what.bare) && (!what.on || what.on(...toLocal(what.plot, x, z)))) ?? false;
  }

  /** Whether something flat that is shown lies in the place of this one: the middle of each is on the other. (A bench on it does not cover it, nor a pitch the track round it.) */
  covers({ plot, on }: Pick<Place, 'plot' | 'on'>): boolean {
    return this.visible && (this.cells.get(cellKey(cellOf(plot.x), cellOf(plot.z)))?.some(({ what }) => 'plot' in what && !what.on === !on && onPlot(what.plot, plot.x, plot.z) && onPlot(plot, what.plot.x, what.plot.z)) ?? false);
  }

  /** How many items of the document are drawn, how many of their parts are near, what is drawn of them, and what is still to be laid (tests). */
  get count(): { objects: number; near: number; laid: number; lines: number; strips: number; standing: number; waiting: number } {
    const laid = (layer: Layer): number => this.near.filter((e) => e.laid[layer]?.mesh).length;
    return { objects: this.items.size, near: this.near.length, laid: laid('areas'), lines: laid('lines'), strips: laid('strip'), standing: [...this.standing.values()].reduce((n, q) => n + q.mesh.count, 0), waiting: this.jobs.length };
  }

  update(eye: Vector3, ground: ObjectGround): void {
    if (!this.visible || (!this.entries.length && !this.near.length)) return;
    const away = (e: Entry): number => Math.hypot(e.x - eye.x, e.z - eye.z) - e.radius;
    const chosen = this.stale || Math.hypot(eye.x - this.last.x, eye.z - this.last.z) > REFRESH;
    if (chosen) {
      this.stale = false;
      this.last.x = eye.x;
      this.last.z = eye.z;
      const near = new Set(this.entries.filter((e) => away(e) < this.reachOf(e, 'ground')));
      for (const e of this.near) if (!near.has(e)) this.drop(e);
      this.near = [...near].sort((a, b) => away(a) - away(b));
    }
    if (chosen || this.last.drawn !== ground.drawnVersion) {
      this.last.drawn = ground.drawnVersion;
      this.plan(ground, away);
      // (in the order of the document: a square whose objects stay the same is not written again)
      this.stand(ground, this.entries.filter((e) => away(e) < this.reachOf(e, 'standing')));
    }
    this.lay();
  }

  /** What the entry stands or lies there with; a stretch has no such parts. */
  private partsOf(e: Entry): ObjectParts {
    return (e.parts ??= 'plot' in e.what ? e.what.build() : {});
  }

  private layersOf(e: Entry): readonly Layer[] {
    if ('stretch' in e.what) return ['strip'];
    const { ground = [] } = this.partsOf(e);
    return ground.some((a) => a.line) ? ['areas', 'lines'] : ground.length ? ['areas'] : [];
  }

  /** Lists what does not lie on the tiles that are drawn now. */
  private plan(ground: ObjectGround, away: (e: Entry) => number): void {
    const started = this.jobs.filter((j) => j.steps);
    this.jobs = [];
    for (const entry of this.near) {
      const wanted: Layer[] = [];
      for (const layer of this.layersOf(entry))
        if (away(entry) < (layer === 'lines' ? this.reachOf(entry, 'lines') : LAYER_REACH[layer]) + (entry.laid[layer] ? KEEP : 0)) wanted.push(layer);
        else this.take(entry, layer);
      if (!wanted.length) continue;
      const tiles = ground.drawnGround(entry.box);
      const on = tiles.map((t) => t.id).join(' ');
      for (const layer of wanted) {
        if (!tiles.length) this.take(entry, layer);
        else if (entry.laid[layer]?.on !== on) this.jobs.push(started.find((j) => j.entry === entry && j.layer === layer && j.on === on) ?? { entry, layer, on, tiles: tiles.map((t) => t.heights) });
      }
    }
  }

  /** Something near the camera does not lie on the ground that is drawn now. */
  get laying(): boolean {
    return this.jobs.length > 0;
  }

  /** Goes on laying for as long as there is time in this frame. */
  private lay(): void {
    const start = performance.now();
    const frame = start - this.layAt;
    this.layAt = start;
    // (while a screen covers the game nobody sees the slower frames)
    const end = start + (this.covered ? LAY_MS.most : Math.min(LAY_MS.most, Math.max(LAY_MS.least, frame * LAY_MS.share)));
    while (this.jobs.length && performance.now() < end) {
      const job = this.jobs[0]!;
      job.steps ??= this.steps(job);
      let step = job.steps.next();
      while (!step.done && performance.now() < end) step = job.steps.next();
      if (!step.done) return;
      this.jobs.shift();
      this.put(job, step.value);
    }
  }

  private steps({ entry, layer, on, tiles }: Job): Generator<undefined, Draped | Solid> {
    const { what, x, z } = entry;
    if ('stretch' in what) return stripSteps(what.stretch, what.parts, tiles);
    // (near the camera one mesh has both: one draw less for each place; what was laid already is copied)
    const { areas: laid } = entry.laid;
    const before = layer === 'lines' && laid?.on === on ? laid.draped : undefined;
    const ground = this.partsOf(entry).ground ?? [];
    const areas = [...(before ? [] : ground.filter((a) => !a.line)), ...(layer === 'lines' ? ground.filter((a) => a.line) : [])];
    return drapeSteps(areas.map((a) => ({ ring: a.ring.map(([ax, az]) => toWorld(what.plot, ax, az)), colour: a.colour, line: !!a.line, under: !!a.under, water: !!a.water, ...(a.stripes ? { stripes: stripesOf(what.plot, a.stripes) } : {}) })), tiles, x, z, LIFT, before);
  }

  /** Draws what was laid, in the place of what was there. */
  private put({ entry, layer, on }: Job, d: Draped | Solid): void {
    this.take(entry, layer);
    entry.laid[layer] = { on };
    if (!d.position.length) return;
    if (layer === 'areas' && 'paint' in d) entry.laid.areas!.draped = d;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(d.position, 3));
    g.setAttribute('normal', new BufferAttribute(d.normal, 3));
    g.setAttribute('color', new BufferAttribute(d.colour, 3));
    if ('paint' in d) {
      g.setAttribute('vtPaint', new BufferAttribute(d.paint, 2));
      g.setIndex(new BufferAttribute(d.index, 1));
    }
    const mesh = new Mesh(g, this.materials['stretch' in entry.what ? entry.what.parts.material : 'ground']);
    mesh.name = `${entry.type} ${layer}`;
    mesh.position.set(entry.x, 0, entry.z);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    if (layer === 'strip') mesh.castShadow = true;
    // before the terrain, which it hides
    else mesh.renderOrder = 9;
    this.root.add(mesh);
    entry.laid[layer]!.mesh = mesh;
    this.showAreas(entry);
  }

  private take(e: Entry, layer: Layer): void {
    const mesh = e.laid[layer]?.mesh;
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    delete e.laid[layer];
    this.showAreas(e);
  }

  /** The areas alone are only drawn where the lines, whose mesh has the areas too, are not. */
  private showAreas({ laid }: Entry): void {
    if (laid.areas?.mesh) laid.areas.mesh.visible = !laid.lines?.mesh;
  }

  /** The object is far away or gone. */
  private drop(e: Entry): void {
    for (const layer of Object.keys(e.laid) as Layer[]) this.take(e, layer);
    delete e.parts;
    delete e.stood;
  }

  /** Where the standing parts of an entry are on the terrain of now; the same list while their ground stays the same. */
  private stood(e: Entry, ground: ObjectGround): readonly Stood[] {
    const { what } = e;
    if ('stretch' in what) return [];
    if (e.stood?.on === ground.drawnVersion) return e.stood.parts;
    const feet = (this.partsOf(e).standing ?? []).flatMap((part) => part.feet.map((foot) => ({ part, foot, at: toWorld(what.plot, foot.x, foot.z) })));
    const heights = feet.map(({ at }) => ground.terrainHeightAt(...at));
    if (e.stood && heights.every((y, i) => y === e.stood!.heights[i])) {
      e.stood.on = ground.drawnVersion;
      return e.stood.parts;
    }
    const parts = this.partsOf(e).standing?.map((part): Stood => ({
      geometry: part.geometry,
      material: typeof part.material === 'string' ? this.materials[part.material] : this.adopt(part.material),
      at: feet.flatMap((f, i) => {
        const y = heights[i];
        // (turned to the left is positive in three.js)
        return f.part !== part || y === undefined ? [] : [new Matrix4().makeRotationY((-(what.plot.heading + f.foot.turn) * Math.PI) / 180).setPosition(f.at[0], y, f.at[1])];
      }),
    }));
    e.stood = { on: ground.drawnVersion, heights, parts: parts ?? [] };
    return e.stood.parts;
  }

  /** Puts the standing parts of the objects on the ground, equal ones of a square as instances. */
  private stand(ground: ObjectGround, objects: readonly Entry[]): void {
    const wanted = new Map<string, Stood[]>();
    for (const e of objects) {
      const square = `${Math.floor(e.x / SQUARE)} ${Math.floor(e.z / SQUARE)}`;
      for (const part of this.stood(e, ground)) {
        if (!part.at.length) continue;
        const key = `${part.geometry.id} ${square}`;
        const list = wanted.get(key);
        if (list) list.push(part);
        else wanted.set(key, [part]);
      }
    }
    for (const key of this.standing.keys()) if (!wanted.has(key)) this.dropStanding(key);
    for (const [key, from] of wanted) {
      const { geometry, material } = from[0]!;
      const n = from.reduce((sum, part) => sum + part.at.length, 0);
      const had = this.standing.get(key);
      if (had && had.from.length === from.length && had.from.every((part, i) => part === from[i])) continue;
      if (had && n > had.mesh.instanceMatrix.count) this.dropStanding(key);
      let mesh = this.standing.get(key)?.mesh;
      if (!mesh) {
        mesh = new InstancedMesh(geometry, material, Math.ceil(n * 1.5));
        mesh.name = 'placed-parts';
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = !material.transparent;
        mesh.receiveShadow = true;
        this.root.add(mesh);
      }
      this.standing.set(key, { mesh, from });
      let i = 0;
      for (const part of from) for (const m of part.at) mesh.setMatrixAt(i++, m);
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  private dropStanding(key: string): void {
    const { mesh } = this.standing.get(key)!;
    this.standing.delete(key);
    mesh.removeFromParent().dispose();
    // (the catalogue keeps the shape; this frees its buffers on the card once no square has it, a new use makes them again)
    if (![...this.standing.values()].some((q) => q.mesh.geometry === mesh.geometry)) mesh.geometry.dispose();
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
    this.jobs = [];
    for (const key of [...this.standing.keys()]) this.dropStanding(key);
    this.items.clear();
    this.entries = this.near = [];
    (this.materials.net as MeshLambertMaterial).map?.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    this.root.removeFromParent();
  }
}
