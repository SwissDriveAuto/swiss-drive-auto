/**
 * The rules for `model.glb`. The file comes from a stranger: every length and number in it is compared with what is
 * really there before it is used, and the work is limited before it starts. Browser-safe, without three.js.
 */
import { imageHeader, type ImageHeader } from './image-size.ts';
import { bytesText, isNum, isObj, textOf, type Findings, type Rule } from './report.ts';
import { MAX_FOOT, MODEL_GLB, type ModelLimits, type ObjectSize } from './standard.ts';

/** What the model holds, for the report and for a page that shows it. */
export interface ModelFacts {
  triangles: number;
  materials: number;
  images: ImageHeader[];
  bytes: number;
  /** The box around it, m. */
  min: Vec3;
  max: Vec3;
}

/** What stands where in the scene, for the rules of a kind (vehicle.ts). In the frame of the model, m. */
export interface ModelScene {
  /** By the number of the node in the file. */
  nodes: ReadonlyMap<number, { name: string; at: Vec3; parent: number | undefined }>;
  /** Each surface: the node that shows it, the number of its material, and the box around it. */
  surfaces: readonly { node: number; material: number | undefined; min: Vec3; max: Vec3 }[];
  materials: readonly { name: string; image: boolean }[];
}

export type Vec3 = [number, number, number];
type Json = Record<string, unknown>;
/** Column by column, as in the file. */
type Matrix = readonly number[];

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const MAX_NODES = 2000;
/** Surfaces in the scene, each time that they are used. */
const MAX_SURFACES = 2000;

/** Bytes of each number, by its glTF code. */
const COMPONENT: Readonly<Record<number, number>> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NUMBERS: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

/** Read by the game without more code. */
const FINE_EXTENSIONS = new Set(['KHR_materials_unlit', 'KHR_materials_emissive_strength', 'KHR_texture_transform', 'KHR_mesh_quantization', 'EXT_texture_webp']);
/** Glass that the game would have to draw the whole world for a second time. */
const GLASS = new Set(['KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_dispersion']);
const COMPRESSED = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_texture_basisu', 'EXT_texture_avif']);

/** The file is broken there: nothing more can be said about it. */
class Broken extends Error {}
const broken = (what: string): never => {
  throw new Broken(what);
};

const objects = (v: unknown, what: string): Json[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every(isObj)) return broken(`"${what}" is not a list`);
  return v;
};
const whole = (v: unknown, max: number, what: string): number => (isNum(v, 0, max) && Number.isInteger(v) ? v : broken(`${what} is not a number that fits the file`));
const pick = (from: readonly Json[], index: unknown, what: string): Json => from[whole(index, from.length - 1, what)]!;

function chunks(b: Uint8Array): { json: Json; bin: Uint8Array } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.byteLength < 20 || dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2) return broken('it is not a GLB file (binary glTF 2.0)');
  if (dv.getUint32(8, true) !== b.byteLength) return broken('its length is not what it says');
  const jsonEnd = 20 + dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== CHUNK_JSON || jsonEnd > b.byteLength) return broken('its first part is not what it says');
  let bin: Uint8Array = new Uint8Array(0);
  if (jsonEnd !== b.byteLength) {
    if (jsonEnd + 8 > b.byteLength || dv.getUint32(jsonEnd + 4, true) !== CHUNK_BIN || jsonEnd + 8 + dv.getUint32(jsonEnd, true) !== b.byteLength) return broken('its second part is not what it says');
    bin = b.subarray(jsonEnd + 8);
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(b.subarray(20, jsonEnd)));
  } catch {
    return broken('its description cannot be read');
  }
  return isObj(json) ? { json, bin } : broken('its description cannot be read');
}

/** Every extension that is named or used anywhere, and whether something has a link. A loader uses some without their being named at the top. */
function walk(json: Json): { extensions: Set<string>; link: boolean } {
  const extensions = new Set<string>();
  let link = false;
  for (const names of [json.extensionsUsed, json.extensionsRequired]) if (Array.isArray(names)) for (const n of names) extensions.add(textOf(n));
  const open: unknown[] = [json];
  while (open.length) {
    const v = open.pop();
    if (Array.isArray(v)) for (const x of v) open.push(x);
    else if (isObj(v)) {
      for (const [key, x] of Object.entries(v)) {
        if (key === 'extras') continue; // free text for the author's program
        if (key === 'uri') link = true;
        if (key === 'extensions' && isObj(x)) for (const name of Object.keys(x)) extensions.add(name);
        open.push(x);
      }
    }
  }
  return { extensions, link };
}

/** Numbers of the file, found and measured, not yet read. */
interface Reader {
  count: number;
  size: number;
  component: number;
  at(i: number, k: number): number;
}

class Model {
  readonly json: Json;
  private readonly bin: Uint8Array;
  private readonly views: Json[];
  private readonly accessors: Json[];
  private readonly nodes: Json[];
  private readonly meshes: Json[];

  constructor(json: Json, bin: Uint8Array) {
    this.json = json;
    const buffers = objects(json.buffers, 'buffers');
    if (buffers.length > 1) broken('it has more than one buffer');
    const length = buffers.length ? whole(buffers[0]!.byteLength, bin.byteLength, 'the length of the buffer') : 0;
    this.bin = bin.subarray(0, length);
    this.views = objects(json.bufferViews, 'bufferViews');
    this.accessors = objects(json.accessors, 'accessors');
    this.nodes = objects(json.nodes, 'nodes');
    this.meshes = objects(json.meshes, 'meshes');
    for (let i = 0; i < this.views.length; i++) this.view(i);
    for (let i = 0; i < this.accessors.length; i++) this.reader(i);
  }

  view(index: unknown): Uint8Array {
    const v = pick(this.views, index, 'a bufferView');
    if (v.buffer !== 0) broken('a bufferView names no buffer');
    const from = whole(v.byteOffset ?? 0, this.bin.byteLength, 'the start of a bufferView');
    return this.bin.subarray(from, from + whole(v.byteLength, this.bin.byteLength - from, 'the length of a bufferView'));
  }

  reader(index: unknown): Reader {
    const a = pick(this.accessors, index, 'an accessor');
    const component = isNum(a.componentType) ? a.componentType : 0;
    const [bytes, size] = [COMPONENT[component], typeof a.type === 'string' && Object.hasOwn(NUMBERS, a.type) ? NUMBERS[a.type] : undefined];
    if (!bytes || !size) return broken('an accessor has an unknown type');
    // both would be filled with zeros or changed by the loader, as many as they say
    if (a.sparse !== undefined || a.bufferView === undefined) return broken('an accessor has no data of its own (sparse)');
    const data = this.view(a.bufferView);
    const start = whole(a.byteOffset ?? 0, data.byteLength, 'the start of an accessor');
    const named = this.views[a.bufferView as number]!.byteStride;
    const stride = named === undefined ? bytes * size : whole(named, 252, 'a byteStride');
    if (stride < bytes * size || stride % bytes || (data.byteOffset + start) % bytes) broken('an accessor does not lie on whole numbers');
    const count = whole(a.count, Math.max(0, Math.floor((data.byteLength - start - bytes * size) / stride) + 1), 'the count of an accessor');
    if (!count) broken('an accessor is empty');
    const dv = new DataView(data.buffer, data.byteOffset + start);
    const norm = a.normalized === true;
    const read: (o: number) => number = {
      5120: (o: number) => (norm ? Math.max(-1, dv.getInt8(o) / 127) : dv.getInt8(o)),
      5121: (o: number) => dv.getUint8(o) / (norm ? 255 : 1),
      5122: (o: number) => (norm ? Math.max(-1, dv.getInt16(o, true) / 32767) : dv.getInt16(o, true)),
      5123: (o: number) => dv.getUint16(o, true) / (norm ? 65535 : 1),
      5125: (o: number) => dv.getUint32(o, true),
      5126: (o: number) => dv.getFloat32(o, true),
    }[component]!;
    return { count, size, component, at: (i, k) => read(i * stride + k * bytes) };
  }

  /** Every mesh in the scene, with where it stands; a mesh that is used twice comes twice. */
  parts(): { nodes: ModelScene['nodes']; meshes: { node: number; mesh: Json; matrix: Matrix }[] } {
    const scenes = objects(this.json.scenes, 'scenes');
    if (scenes.length !== 1 || (this.json.scene ?? 0) !== 0) broken('it must have one scene');
    const roots = scenes[0]!.nodes;
    const meshes: { node: number; mesh: Json; matrix: Matrix }[] = [];
    const seen = new Map<number, { name: string; at: Vec3; parent: number | undefined }>();
    const open: { index: unknown; parent: Matrix; over?: number }[] = (Array.isArray(roots) ? roots : []).map((index: unknown) => ({ index, parent: IDENTITY }));
    while (open.length) {
      const { index, parent, over } = open.pop()!;
      const node = pick(this.nodes, index, 'a node');
      const number = index as number;
      if (seen.has(number)) broken('a node is in the scene twice');
      const matrix = multiply(parent, matrixOf(node));
      seen.set(number, { name: typeof node.name === 'string' ? node.name : '', at: [matrix[12]!, matrix[13]!, matrix[14]!], parent: over });
      if (seen.size > MAX_NODES) broken(`it has more than ${MAX_NODES} nodes`);
      if (node.mesh !== undefined) meshes.push({ node: number, mesh: pick(this.meshes, node.mesh, 'a mesh'), matrix });
      if (node.children !== undefined) for (const child of Array.isArray(node.children) ? (node.children as unknown[]) : broken('the children of a node are not a list')) open.push({ index: child, parent: matrix, over: number });
    }
    return { nodes: seen, meshes };
  }
}

const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const multiply = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[(i % 4) + k * 4]! * b[Math.floor(i / 4) * 4 + k]!, 0));

function matrixOf(node: Json): Matrix {
  const numbers = (v: unknown, n: number, standard: Matrix): Matrix => (v === undefined ? standard : Array.isArray(v) && v.length === n && v.every((x) => isNum(x, -1e6, 1e6)) ? v : broken('the position of a node is not a position'));
  if (node.matrix !== undefined) return numbers(node.matrix, 16, IDENTITY);
  const [t, r, s] = [numbers(node.translation, 3, [0, 0, 0]), numbers(node.rotation, 4, [0, 0, 0, 1]), numbers(node.scale, 3, [1, 1, 1])];
  const [x, y, z, w] = r as [number, number, number, number];
  return [
    (1 - 2 * (y * y + z * z)) * s[0]!, 2 * (x * y + z * w) * s[0]!, 2 * (x * z - y * w) * s[0]!, 0,
    2 * (x * y - z * w) * s[1]!, (1 - 2 * (x * x + z * z)) * s[1]!, 2 * (y * z + x * w) * s[1]!, 0,
    2 * (x * z + y * w) * s[2]!, 2 * (y * z - x * w) * s[2]!, (1 - 2 * (x * x + y * y)) * s[2]!, 0,
    t[0]!, t[1]!, t[2]!, 1,
  ];
}

const m = (v: number): string => `${+v.toFixed(2)} m`;

export interface CheckedModel {
  facts: ModelFacts;
  scene: ModelScene;
}

/** Checks the model; undefined when it is broken. `size`: what object.json says, when it says it. */
export function checkModel(glb: Uint8Array, limits: ModelLimits, size: ObjectSize | undefined, out: Findings): CheckedModel | undefined {
  const bad = (rule: Rule, problem: string, fix: string): void => out.problem(rule, MODEL_GLB, problem, fix);
  if (glb.byteLength > limits.bytes) {
    bad('file-size', `it has ${bytesText(glb.byteLength)}, more than ${bytesText(limits.bytes)}`, 'Use smaller images and fewer triangles.');
    return undefined;
  }
  let rule: Rule = 'glb';
  try {
    const { json, bin } = chunks(glb);
    if (!isObj(json.asset) || !textOf(json.asset.version).startsWith('2.')) broken('it is not glTF 2.0');
    rule = 'geometry';
    const { extensions, link } = walk(json);
    if (link) {
      bad('outside-link', 'it links to another file', 'Export as one GLB file with the images inside (Blender: format "glTF Binary").');
      return undefined;
    }
    checkContent(json, extensions, bad, out);
    if (out.problems.some((p) => p.rule === 'compression')) return undefined;
    const model = new Model(json, bin);
    const images = checkImages(json, model, limits, bad);
    checkTextures(json, images.length, limits, out);
    return checkShape(json, model, { bytes: glb.byteLength, images }, limits, size, bad, out);
  } catch (err) {
    if (!(err instanceof Broken)) throw err;
    bad(rule, err.message, 'Export the model again as GLB, or correct the script that writes it.');
    return undefined;
  }
}

type Bad = (rule: Rule, problem: string, fix: string) => void;

function checkContent(json: Json, extensions: Set<string>, bad: Bad, out: Findings): void {
  const has = (key: string): boolean => Array.isArray(json[key]) && json[key].length > 0;
  const morphs = objects(json.meshes, 'meshes').some((mesh) => objects(mesh.primitives, 'primitives').some((p) => p.targets !== undefined));
  const extra = [has('animations') && 'animations', has('cameras') && 'cameras', has('skins') && 'a skeleton', morphs && 'shape keys', extensions.has('KHR_lights_punctual') && 'lights'].filter((v) => v !== false);
  if (extra.length) bad('content', `it has ${extra.join(', ')}`, 'Delete them, or switch them off in the export. An object only stands there.');
  const compressed = [...extensions].filter((e) => COMPRESSED.has(e));
  if (compressed.length) bad('compression', `it is compressed (${compressed.join(', ')}), and the game cannot read this`, 'Export without compression, with PNG, JPEG or WebP images.');
  if ([...extensions].some((e) => GLASS.has(e))) bad('content', 'it has a glass material that costs too much time to draw', 'Set Transmission to 0. For glass, use a colour with some transparency.');
  for (const e of extensions) {
    if (FINE_EXTENSIONS.has(e) || COMPRESSED.has(e) || GLASS.has(e) || e === 'KHR_lights_punctual') continue;
    if (e.startsWith('KHR_materials_')) out.note('content', MODEL_GLB, `the game may not show the material effect ${e}`, 'Nothing to do. Look at the result with "show".');
    else bad('content', `it uses the extension ${e}, which the game does not have`, 'Export without it.');
  }
}

function checkImages(json: Json, model: Model, limits: ModelLimits, bad: Bad): ImageHeader[] {
  const images = objects(json.images, 'images');
  if (images.length > limits.images) bad('images', `it has ${images.length} images, more than ${limits.images}`, 'Put the pictures into one image, or use plain colours. The game needs only the colour images.');
  return images.flatMap((image, i) => {
    const header = imageHeader(model.view(image.bufferView));
    if (!header || header.mimeType !== image.mimeType) {
      bad('images', `image ${i + 1} is not a PNG, JPEG or WebP, or not what it says`, 'Save the image again as PNG, JPEG or WebP.');
      return [];
    }
    if (Math.max(header.width, header.height) > limits.imageSide) bad('image-size', `image ${i + 1} has ${header.width} × ${header.height} pixels, more than ${limits.imageSide}`, `Make it smaller: at most ${limits.imageSide} pixels on the longest side.`);
    return [header];
  });
}

/** The links from the materials to their images, and what the game does not show. */
function checkTextures(json: Json, images: number, limits: ModelLimits, out: Findings): void {
  const textures = objects(json.textures, 'textures');
  for (const t of textures) {
    const webp = isObj(t.extensions) && isObj(t.extensions.EXT_texture_webp) ? t.extensions.EXT_texture_webp.source : undefined;
    if (images) whole(webp ?? t.source, objects(json.images, 'images').length - 1, 'the image of a texture');
  }
  const uses = (v: unknown): void => {
    if (v !== undefined) pick(textures, isObj(v) ? v.index : undefined, 'the texture of a material');
  };
  for (const material of objects(json.materials, 'materials')) {
    const pbr = isObj(material.pbrMetallicRoughness) ? material.pbrMetallicRoughness : {};
    const others = [material.normalTexture, material.occlusionTexture, pbr.metallicRoughnessTexture];
    [pbr.baseColorTexture, material.emissiveTexture, ...others].forEach(uses);
    const name = `${MODEL_GLB}: material "${textOf(material.name ?? '')}"`;
    if (others.some((v) => v !== undefined)) out.note('images', name, 'it has a normal, roughness or shadow image', 'Remove it: the look of the game is plain colours, and the file becomes smaller.');
    if (!limits.metal && (pbr.metallicFactor ?? 1) !== 0 && pbr.metallicRoughnessTexture === undefined) out.note('content', name, 'it is a metal, which looks dark in the game', 'Set "metallicFactor" to 0 (Blender: Metallic). A file that does not say it means 1.');
  }
}

function checkShape(json: Json, model: Model, facts: Pick<ModelFacts, 'bytes' | 'images'>, limits: ModelLimits, size: ObjectSize | undefined, bad: Bad, out: Findings): CheckedModel | undefined {
  const materials = objects(json.materials, 'materials');
  const used = new Set<unknown>();
  const surfaces: { position: Reader; index: Reader | undefined; matrix: Matrix; node: number; material: number | undefined }[] = [];
  let triangles = 0;
  let points = 0;
  // first count, with what the file says about itself, then read
  const { nodes, meshes } = model.parts();
  for (const { node, mesh, matrix } of meshes) {
    for (const p of objects(mesh.primitives, 'primitives')) {
      if ((p.mode ?? 4) !== 4) broken('it has lines, points or strips: only triangles are allowed');
      const attributes = isObj(p.attributes) ? p.attributes : {};
      const position = model.reader(attributes.POSITION);
      if (position.size !== 3 || position.component === 5125) broken('the corners of a surface have no positions');
      for (const a of Object.values(attributes)) if (model.reader(a).count !== position.count) broken('the corners of a surface have different counts');
      const index = p.indices === undefined ? undefined : model.reader(p.indices);
      if (index && (index.size !== 1 || ![5121, 5123, 5125].includes(index.component))) broken('the triangles of a surface have no whole numbers');
      const corners = (index ?? position).count;
      if (corners % 3) broken('a surface has a triangle with less than three corners');
      if (p.material !== undefined) pick(materials, p.material, 'the material of a surface');
      used.add(p.material);
      surfaces.push({ position, index, matrix, node, material: p.material as number | undefined });
      if (surfaces.length > MAX_SURFACES) broken(`it has more than ${MAX_SURFACES} surfaces`);
      triangles += corners / 3;
      points += position.count;
    }
  }
  if (!surfaces.length) broken('it has no surface');
  if (used.size > limits.materials) bad('materials', `it has ${used.size} materials, more than ${limits.materials}`, 'Give parts of the same colour the same material, or put the colours into the corners of the triangles.');
  if (triangles > limits.triangles || points > 3 * limits.triangles) {
    bad('triangles', triangles > limits.triangles ? `it has ${triangles} triangles, more than ${limits.triangles}` : `it has ${points} corners, more than ${3 * limits.triangles}`, 'Remove what nobody sees, and use rounder shapes with fewer sides (Blender: Decimate).');
    return undefined;
  }

  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const corners = new Float64Array(points * 3);
  let n = 0;
  const boxes: { node: number; material: number | undefined; min: Vec3; max: Vec3 }[] = [];
  for (const { position, index, matrix, node, material } of surfaces) {
    const box = { node, material, min: [Infinity, Infinity, Infinity] as Vec3, max: [-Infinity, -Infinity, -Infinity] as Vec3 };
    boxes.push(box);
    if (index) for (let i = 0; i < index.count; i++) if (index.at(i, 0) >= position.count) broken('a triangle uses a corner that does not exist');
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.at(i, 0), position.at(i, 1), position.at(i, 2)];
      for (let k = 0; k < 3; k++) {
        const v = matrix[k]! * x + matrix[k + 4]! * y + matrix[k + 8]! * z + matrix[k + 12]!;
        if (!Number.isFinite(v)) broken('a corner is not at a place');
        corners[n++] = v;
        box.min[k] = Math.min(box.min[k]!, v);
        box.max[k] = Math.max(box.max[k]!, v);
      }
    }
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, box.min[k]!);
      max[k] = Math.max(max[k]!, box.max[k]!);
    }
  }
  if (size) checkSizeAndOrigin(corners, min, max, size, bad);
  const named = materials.map((material) => ({ name: typeof material.name === 'string' ? material.name : '', image: isObj(material.pbrMetallicRoughness) && material.pbrMetallicRoughness.baseColorTexture !== undefined }));
  return { facts: { triangles, materials: used.size, ...facts, min, max }, scene: { nodes, surfaces: boxes, materials: named } };
}

function checkSizeAndOrigin(corners: Float64Array, min: Vec3, max: Vec3, size: ObjectSize, bad: Bad): void {
  // (what is under the ground is a foot for slopes and does not count)
  const real = { width: max[0] - min[0], length: max[2] - min[2], height: max[1] };
  const differs = (['width', 'length', 'height'] as const).filter((k) => Math.abs(real[k] - size[k]) > Math.max(0.05, size[k] * 0.03));
  if (differs.length)
    bad('model-size', `it is ${m(real.width)} wide, ${m(real.length)} long and ${m(real.height)} high above the ground, but object.json says ${m(size.width)}, ${m(size.length)} and ${m(size.height)}`, 'Correct the number that is wrong. One unit of the model is one metre, y is up, and the front looks to +z.');

  const slack = Math.max(0.05, size.height * 0.02);
  if (min[1] > slack) bad('origin', `it floats ${m(min[1])} over the ground`, 'Move it down until its lowest point is at height 0.');
  else if (min[1] < -Math.max(slack, Math.min(MAX_FOOT, size.height / 2))) bad('origin', `it goes ${m(-min[1])} into the ground`, `Put the origin on the ground, at the foot of the object. A foot for slopes may go at most half of its height into the ground, and ${MAX_FOOT} m.`);
  else {
    // the middle of what touches the ground: the arm of a lamp may hang over to one side
    const ground = Math.max(slack, size.height * 0.05);
    const [lo, hi] = [[Infinity, Infinity], [-Infinity, -Infinity]] as [number[], number[]];
    for (let i = 0; i < corners.length; i += 3) {
      if (corners[i + 1]! > ground) continue;
      [corners[i]!, corners[i + 2]!].forEach((v, k) => {
        lo[k] = Math.min(lo[k]!, v);
        hi[k] = Math.max(hi[k]!, v);
      });
    }
    const [x, z] = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2];
    if (Math.hypot(x, z) > Math.max(0.1, 0.05 * Math.max(size.width, size.length))) bad('origin', `the middle of its base is at x ${m(x)}, z ${m(z)}`, 'Move the model so that the middle of its base is at 0, 0.');
  }
}
