/**
 * The furniture of a Sweet Home 3D drawing as one GLB: puts the model of each piece where the drawing has it, with its
 * size, turn and colours. A model that stands several times is stored once. The rules of placement are those of the
 * program (see docs/house-schema.md, "Furniture"); its code is not used.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Matrix4, Vector3 } from 'three';
import { bytesText } from '../object/report.ts';
import { TooLarge } from '../lib/zip.ts';
import type { Vec3 } from './geometry.ts';
import { srgbToLinear, writeGlb, type SceneNode } from './gltf.ts';
import type { HomeFiles } from './home-file.ts';
import { IMAGE_LIMITS, smallImage, type SmallImage } from './image.ts';
import type { PlacedPiece } from './import-sh3d.ts';
import { Mesh } from './mesh.ts';
import { wallFrame, wallPoint } from './model.ts';
import { DEFAULT_MATERIAL, OBJ_LIMITS, parseMtl, parseObj, type MtlMaterial, type ObjModel, type ObjPart } from './obj.ts';
import { nameOf, sh3dColor, type Sh3dFurniture, type Sh3dTexture } from './sh3d.ts';
import type { Plan, Vec2 } from './types.ts';

/** The file in the house package. Another one than the `interior.glb` that a person makes, so none is ever overwritten. */
export const FURNITURE_FILE = 'furniture.glb';
/** In the file: this tool made it, so it may replace it. */
export const FURNITURE_GENERATOR = 'your-map-your-rules furniture import';

const MB = 1024 * 1024;
/** Together they stay below the 64 MB that the viewer accepts for a file from somewhere else. */
export const FURNITURE_LIMITS = { pieces: 2000, triangles: 500_000, meshBytes: 40 * MB, imageBytes: 12 * MB, materialBytes: 4 * MB } as const;

/** A piece stops the player when it is higher than a step, and lower than the player's head (m above its floor); see viewer/src/walker.ts. */
const STEP = 0.35;
const HEAD = 1.6;
/** The player needs this much of a doorway (m), and this much space in front of it. */
const DOORWAY = 0.6;
const DOOR_FRONT = 0.25;

/** Thinner than this counts as this (units of the model, and cm of a piece). */
const THIN = 0.001;
const THIN_PIECE = 0.01;

export interface LeftOut {
  name: string;
  reason: string;
}

export interface FurnitureResult {
  /** Undefined when there is no piece. */
  glb?: Uint8Array;
  pieces: number;
  /** Different models, each stored once. */
  models: number;
  triangles: number;
  leftOut: LeftOut[];
  /** About pieces that are there, but not quite as in the drawing. */
  notes: string[];
}

/** A model file of a drawing with its materials. */
interface Model {
  obj: ObjModel;
  materials: Map<string, MtlMaterial>;
  /** Folder of the file: images are named from there. */
  folder: string;
  min: Vec3;
  max: Vec3;
}

/** What one part of a model looks like on a piece. */
interface Look {
  /** As on a screen, 0 to 1. */
  color: Vec3;
  opacity: number;
  image?: { id: string; image: SmallImage };
  uv?: (x: number, y: number, z: number, u: number, v: number) => Vec2;
}

/** A model with the look of a piece, ready to be placed: one mesh for each material. */
interface Built {
  nodes: Pick<SceneNode, 'mesh' | 'material' | 'color' | 'opacity' | 'doubleSided' | 'texture'>[];
  /** Size of the turned model. */
  size: Vec3;
  triangles: number;
}

/** Reads the files of one drawing; every image only once. */
class Drawing {
  private readonly files: HomeFiles;
  private readonly images = new Map<string, Look['image'] | string>();
  /** The last one: pieces come sorted by their model. */
  private model: { name: string; model: Model } | undefined;

  constructor(files: HomeFiles) {
    this.files = files;
  }

  load(name: string): Model {
    if (this.model?.name !== name) this.model = { name, model: this.read(name) };
    return this.model.model;
  }

  private read(name: string): Model {
    const found = this.find(name, '', OBJ_LIMITS.bytes);
    if (!found) throw new Error('its model is not in the file');
    const other = otherFormat(found.name, found.bytes);
    if (other) throw new Error(`its model is in the format ${other}; only OBJ is read`);
    const obj = parseObj(Buffer.from(found.bytes).toString('latin1'));
    if (!obj.parts.length) throw new Error('its model has no faces, or is not in the OBJ format');
    const folder = path.posix.dirname(found.name);
    const materials = new Map<string, MtlMaterial>();
    for (const library of obj.libraries) {
      const whole = this.find(library, folder, FURNITURE_LIMITS.materialBytes);
      // several files, or one with blanks in its name
      for (const file of whole ? [whole] : library.split(/\s+/).map((l) => this.find(l, folder, FURNITURE_LIMITS.materialBytes))) {
        if (file) parseMtl(Buffer.from(file.bytes).toString('latin1'), materials);
      }
    }
    return { obj, materials, folder, ...boundsOf([...obj.parts.map((p) => p.positions), obj.linePoints]) };
  }

  /** A file named by the drawing or by a model in `folder`; never one outside the drawing. */
  private find(name: string, folder: string, max: number): { name: string; bytes: Uint8Array } | undefined {
    for (const n of new Set([name, decoded(name)])) {
      const clean = n.replace(/^"(.*)"$/, '$1').replaceAll('\\', '/');
      if (/^[a-z][a-z+.-]*:|^\//i.test(clean)) continue;
      const full = path.posix.normalize(path.posix.join(folder, clean));
      if (full.startsWith('..')) continue;
      const bytes = this.files.read(full, max);
      if (bytes) return { name: full, bytes };
    }
    return undefined;
  }

  /** The image made small, or why there is none. */
  image(name: string, folder = ''): NonNullable<Look['image']> | string {
    const key = `${folder}/${name}`;
    let image = this.images.get(key);
    if (image === undefined) this.images.set(key, (image = this.readImage(name, folder)));
    return image;
  }

  private readImage(name: string, folder: string): NonNullable<Look['image']> | string {
    try {
      // the name can come after options
      const found = this.find(name, folder, IMAGE_LIMITS.bytes) ?? this.find(name.split(/\s+/).at(-1)!, folder, IMAGE_LIMITS.bytes);
      if (!found) return 'it is not in the file';
      const image = smallImage(found.bytes);
      return { id: createHash('sha256').update(image.data).digest('hex').slice(0, 16), image };
    } catch (err) {
      const { message } = err as Error;
      return err instanceof TooLarge || message.startsWith('it ') ? message : 'it is damaged';
    }
  }
}

function decoded(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** The name of a model format that is not OBJ. */
function otherFormat(name: string, b: Uint8Array): string | undefined {
  const start = Buffer.from(b.subarray(0, 200)).toString('latin1');
  if (/\.dae$/i.test(name) || /^\s*(ï»¿)?</.test(start)) return 'DAE (Collada)';
  if (/\.3ds$/i.test(name) || start.startsWith('MM')) return '3DS';
  if (/\.lws$/i.test(name) || start.startsWith('LWSC')) return 'LWS';
  if (/\.kmz$/i.test(name) || start.startsWith('PK')) return 'KMZ or ZIP';
  return undefined;
}

function boundsOf(lists: readonly (readonly number[])[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      const k = i % 3, v = list[i]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  return { min, max };
}

const middle = (b: { min: Vec3; max: Vec3 }): Vec3 => b.min.map((v, k) => (v + b.max[k]!) / 2) as Vec3;
const sizeOf = (b: { min: Vec3; max: Vec3 }): Vec3 => b.min.map((v, k) => Math.max(THIN, b.max[k]! - v)) as Vec3;

/** Moves, turns and scales image coordinates (v = 0 at the bottom). `cm`: they are centimetres of the piece, not of the image. */
function movedImage(t: Sh3dTexture, inCm: boolean): (u: number, v: number) => Vec2 {
  const [w, h] = inCm ? [t.width, t.height] : [1, 1];
  const c = Math.cos(t.angle), s = Math.sin(t.angle);
  return (u, v) => {
    const x = u - t.xOffset * t.scale * w, y = v - t.yOffset * t.scale * h;
    return [(x * c - y * s) / (t.scale * w), (x * s + y * c) / (t.scale * h)];
  };
}

/** Lays an image on a piece in its real size: from the front, and from above going on to the back. */
function laidOn(t: Sh3dTexture, p: Sh3dFurniture, m: Model): NonNullable<Look['uv']> {
  const moved = movedImage(t, true);
  const size = sizeOf(m);
  const [sx, sy, sz] = [p.width / size[0], p.height / size[1], p.depth / size[2]];
  const [x0, y0, z0] = t.leftToRight ? [m.min[0], m.min[1], m.max[2]] : [0, 0, 0];
  return (x, y, z) => moved((x - x0) * sx, (y - y0) * sy + (z0 - z) * sz);
}

const rgb = (hex: string): Vec3 => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as Vec3;
const WHITE: Vec3 = [1, 1, 1];

/** Names of the parts of a model with a meaning. */
const PANE = 'sweethome3d_window_pane';
const LIGHT = 'sweethome3d_light';
const EDGES = 'edge_color';

/** What a part of a model looks like on this piece; undefined when it is not shown. `noImage` hears why an image is missing. */
function lookOf(p: Sh3dFurniture, m: Model, part: ObjPart, drawing: Drawing, noImage: (reason: string) => void): Look | undefined {
  if (p.light && part.group.startsWith(LIGHT)) return undefined;
  if (p.hideEdges && part.material?.startsWith(EDGES)) return undefined;
  const own = (part.material !== undefined && m.materials.get(part.material)) || DEFAULT_MATERIAL;
  const pane = part.group.startsWith(PANE);
  const opacity = pane && own.opacity === 1 && !own.image ? 0.5 : own.opacity;
  const load = (name: string, folder?: string): Look['image'] => {
    const image = drawing.image(name, folder);
    if (typeof image !== 'string') return image;
    noImage(image);
    return undefined;
  };
  const color = sh3dColor(p.color);
  if (!pane && color) return { color: rgb(color), opacity };
  if (!pane && p.texture) {
    const image = load(p.texture.image);
    if (image) return { color: WHITE, opacity, image, uv: laidOn(p.texture, p, m) };
  }
  const material = color || p.texture ? undefined : p.materials.find((x) => x.name === part.material);
  if (material?.color) {
    if (/^00.{6}$/.test(material.color)) return undefined;
    const painted = sh3dColor(material.color);
    if (painted) return { color: rgb(painted), opacity };
  } else if (material?.texture) {
    const { texture } = material;
    const image = load(texture.image);
    const moved = movedImage(texture, false);
    if (image) return { color: WHITE, opacity, image, uv: part.hasUvs ? (_x, _y, _z, u, v) => moved(u, v) : laidOn(texture, p, m) };
  }
  const image = own.image ? load(own.image, m.folder) : undefined;
  return { color: image ? WHITE : own.color, opacity, image };
}

/** Turns the model and gives it the look of the piece. Equal corners are joined. */
function buildModel(p: Sh3dFurniture, m: Model, drawing: Drawing, noImage: (reason: string) => void): Built {
  const c = middle(m);
  const r = p.modelRotation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const turn = (x: number, y: number, z: number): Vec3 => [r[0]! * x + r[1]! * y + r[2]! * z, r[3]! * x + r[4]! * y + r[5]! * z, r[6]! * x + r[7]! * y + r[8]! * z];
  const place = (list: readonly number[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i < list.length; i += 3) out.push(...turn(list[i]! - c[0], list[i + 1]! - c[1], list[i + 2]! - c[2]));
    return out;
  };
  const positions = m.obj.parts.map((part) => place(part.positions));
  // what is hidden, and lines, count for the size too
  const box = boundsOf([...positions, place(m.obj.linePoints)]);
  const at: Vec3 = p.centred ? middle(box) : [0, 0, 0];

  const nodes = new Map<string, Built['nodes'][number] & { mesh: Mesh; corners: Map<string, number> }>();
  let triangles = 0;
  m.obj.parts.forEach((part, k) => {
    const look = lookOf(p, m, part, drawing, noImage);
    if (!look || look.opacity === 0) return;
    // plain parts of all pieces share one material and carry their colour in the corners
    const material = [look.image ? `image ${look.image.id}` : 'plain', look.opacity < 1 ? `opacity ${look.opacity}` : '', p.backFaces ? 'both sides' : ''].filter(Boolean).join(', ');
    let node = nodes.get(material);
    if (!node) {
      const { image } = look;
      node = {
        mesh: new Mesh(), corners: new Map(), material, color: '#ffffff',
        ...(look.opacity < 1 ? { opacity: look.opacity } : {}),
        ...(p.backFaces ? { doubleSided: true } : {}),
        ...(image ? { texture: { mimeType: image.image.mimeType, data: image.image.data, repeat: true, alpha: image.image.alpha } } : {}),
      };
      nodes.set(material, node);
    }
    const { mesh, corners } = node;
    const color = look.color.map((v) => Math.round(srgbToLinear(v) * 255) / 255);
    const pos = positions[k]!;
    for (let i = 0, count = pos.length / 3; i < count; i++) {
      const n = turn(part.normals[i * 3]!, part.normals[i * 3 + 1]!, part.normals[i * 3 + 2]!);
      const length = Math.hypot(...n) || 1;
      const values = [...[0, 1, 2].map((a) => pos[i * 3 + a]! - at[a]!), ...n.map((v) => v / length)].map(Math.fround);
      if (look.image) {
        const [u, v] = [part.uvs[i * 2]!, part.uvs[i * 2 + 1]!];
        const uv = look.uv ? look.uv(part.positions[i * 3]!, part.positions[i * 3 + 1]!, part.positions[i * 3 + 2]!, u, v) : [u, v];
        // a GLB counts from the top
        values.push(Math.fround(uv[0]!), Math.fround(1 - uv[1]!));
      } else values.push(...color);
      const key = values.join();
      let index = corners.get(key);
      if (index === undefined) {
        corners.set(key, (index = corners.size));
        mesh.positions.push(...values.slice(0, 3));
        mesh.normals.push(...values.slice(3, 6));
        (look.image ? mesh.uvs : mesh.colors).push(...values.slice(6));
      }
      mesh.indices.push(index);
    }
    triangles += pos.length / 9;
  });
  if (!nodes.size) throw new Error('nothing of its model is visible');
  return { nodes: [...nodes.values()].map(({ corners: _, ...node }) => node), size: sizeOf(box), triangles };
}

/** Bytes of a mesh in the file. */
const meshBytes = (m: Mesh): number => (m.positions.length + m.normals.length + m.uvs.length) * 4 + (m.colors.length / 3) * 4 + m.indices.length * (m.positions.length / 3 > 65535 ? 4 : 2);

/** From the model (its middle at 0) to its place in the house, metres. */
function placeOf({ piece: p, level }: PlacedPiece, built: Built): Matrix4 {
  const [w, h, d] = [p.width, p.height, p.depth].map((v) => Math.max(THIN_PIECE, v)) as Vec3;
  const m = new Matrix4().makeScale((p.mirrored ? -w : w) / built.size[0], h / built.size[1], d / built.size[2]);
  let height = h;
  if (p.pitch || p.roll) {
    // tilted, it stands with its new box on the same height
    m.premultiply(new Matrix4().makeRotationX(-p.pitch)).premultiply(new Matrix4().makeRotationZ(-p.roll));
    const box = placedBounds(m, built);
    const [x, y, z] = middle(box);
    m.premultiply(new Matrix4().makeTranslation(-x, -y, -z));
    height = box.max[1] - box.min[1];
  }
  return m
    .premultiply(new Matrix4().makeRotationY(-p.angle))
    .premultiply(new Matrix4().makeTranslation(p.x, p.elevation + height / 2, p.y))
    .premultiply(new Matrix4().makeScale(0.01, 0.01, 0.01))
    .premultiply(new Matrix4().makeTranslation(0, level.elevation, 0));
}

function placedBounds(m: Matrix4, built: Built): { min: Vec3; max: Vec3 } {
  const v = new Vector3();
  return boundsOf(built.nodes.map(({ mesh }) => {
    const out: number[] = [];
    for (let i = 0; i < mesh!.positions.length; i += 3) out.push(...v.fromArray(mesh!.positions, i).applyMatrix4(m));
    return out;
  }));
}

/** Whether two convex shapes on the plan overlap, looked at along the sides of both. */
function overlap(a: readonly Vec2[], b: readonly Vec2[], directions: readonly Vec2[]): boolean {
  return directions.every(([x, y]) => {
    const [pa, pb] = [a, b].map((s) => s.map((p) => p[0] * x + p[1] * y)) as [number[], number[]];
    return Math.max(...pa) > Math.min(...pb) + 1e-6 && Math.max(...pb) > Math.min(...pa) + 1e-6;
  });
}

/** Whether a piece leaves too little of a doorway for the player. */
function inDoorway(plan: Pick<Plan, 'walls' | 'openings'>, { piece, level }: PlacedPiece, m: Matrix4, { size }: Built): boolean {
  const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z): Vec2 => {
    const v = new Vector3((x * size[0]) / 2, (y * size[1]) / 2, (z * size[2]) / 2).applyMatrix4(m);
    return [v.x, v.z];
  })));
  return plan.openings.some((o) => {
    const wall = o.type === 'window' ? undefined : plan.walls.find((w) => w.id === o.wall && w.level === level.id);
    if (!wall) return false;
    const f = wallFrame(wall);
    // what covers the middle of the doorway leaves less than the player needs on both sides
    const along = Math.max(0.05, DOORWAY - o.width / 2);
    const across = wall.thickness / 2 + DOOR_FRONT;
    const strip = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, s]) => wallPoint(f, o.offset + a! * along, s! * across));
    return overlap(corners, strip, [f.dir, f.left, [Math.cos(piece.angle), Math.sin(piece.angle)], [-Math.sin(piece.angle), Math.cos(piece.angle)]]);
  });
}

/** Makes the furniture. A piece that cannot be used is left out and named; it never stops the others. */
export function buildFurniture(placed: readonly PlacedPiece[], plan: Pick<Plan, 'walls' | 'openings'>): FurnitureResult {
  const leftOut: LeftOut[] = [];
  const notes: string[] = [];
  const noImages = new Map<string, Set<string>>();
  const drawings = new Map<HomeFiles, Drawing>();
  const drawingOf = (p: PlacedPiece): Drawing | undefined => {
    if (p.files && !drawings.has(p.files)) drawings.set(p.files, new Drawing(p.files));
    return p.files && drawings.get(p.files);
  };
  const nodes = new Map<PlacedPiece, SceneNode[]>();
  const builts = new Map<string, Built>();
  const usedImages = new Map<string, number>();
  const usedModels = new Set<string>();
  let triangles = 0, bytes = 0;

  // one model after the other, so only one is in memory; small ones first, so the largest are left out when it is too much
  const queue: { p: PlacedPiece; drawing: Drawing; model: string; key: string; size: number }[] = [];
  const drawingKeys = [...new Set(placed.map((p) => p.files))];
  const sizes = new Map<string, number | string>();
  const inOrder = [...placed].sort((a, b) => drawingKeys.indexOf(a.files) - drawingKeys.indexOf(b.files) || ((x, y) => (x < y ? -1 : x > y ? 1 : 0))(a.piece.model ?? '', b.piece.model ?? ''));
  for (const p of inOrder) {
    const { piece } = p;
    const drawing = drawingOf(p);
    const skip = (reason: string) => leftOut.push({ name: nameOf(piece), reason });
    if (!piece.model || !drawing) skip('it has no model');
    else if (piece.width < 0 || piece.depth < 0 || piece.height < 0) skip('its size is not valid');
    else if (queue.length >= FURNITURE_LIMITS.pieces) skip(`more than ${FURNITURE_LIMITS.pieces} pieces`);
    else {
      const key = `${drawingKeys.indexOf(p.files)}/${piece.model}`;
      if (!sizes.has(key)) {
        try {
          sizes.set(key, drawing.load(piece.model).obj.parts.reduce((n, part) => n + part.positions.length / 9, 0));
        } catch (err) {
          sizes.set(key, reasonOf(err));
        }
      }
      const size = sizes.get(key)!;
      if (typeof size === 'string') skip(size);
      else queue.push({ p, drawing, model: piece.model, key, size });
    }
  }
  queue.sort((a, b) => a.size - b.size || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  for (const { p, drawing, model, key, size } of queue) {
    const { piece } = p;
    const skip = (reason: string) => leftOut.push({ name: nameOf(piece), reason });
    if (triangles + size > FURNITURE_LIMITS.triangles) {
      skip(`its model has ${size} triangles, and all furniture together may have ${FURNITURE_LIMITS.triangles}`);
      continue;
    }
    // an image lies on a piece in its real size, so there the size of the piece makes a different model
    const laid = piece.texture ?? piece.materials.find((m) => m.texture);
    const look = JSON.stringify([key, piece.modelRotation, piece.centred, piece.backFaces, piece.hideEdges, piece.light, piece.color, piece.texture, piece.materials, laid && [piece.width, piece.height, piece.depth]]);
    let built = builts.get(look);
    if (!built) {
      try {
        built = buildModel(piece, drawing.load(model), drawing, (reason) => noImages.set(reason, (noImages.get(reason) ?? new Set()).add(nameOf(piece))));
      } catch (err) {
        skip(reasonOf(err));
        continue;
      }
      const images = new Map(built.nodes.flatMap((n) => (n.texture && !usedImages.has(n.material!) ? [[n.material!, n.texture.data.byteLength] as const] : [])));
      const more = built.nodes.reduce((n, { mesh }) => n + meshBytes(mesh!), 0);
      if (bytes + more > FURNITURE_LIMITS.meshBytes) {
        skip(`all furniture together would have more than ${bytesText(FURNITURE_LIMITS.meshBytes)}`);
        continue;
      }
      if (sum(usedImages.values()) + sum(images.values()) > FURNITURE_LIMITS.imageBytes) {
        skip(`the images of all furniture together would have more than ${bytesText(FURNITURE_LIMITS.imageBytes)}`);
        continue;
      }
      bytes += more;
      for (const [id, n] of images) usedImages.set(id, n);
      builts.set(look, built);
    }
    usedModels.add(key);
    triangles += built.triangles;
    const place = placeOf(p, built);
    const box = placedBounds(place, built);
    const solid = box.max[1] - p.level.elevation > STEP && box.min[1] - p.level.elevation < HEAD && !inDoorway(plan, p, place, built);
    const matrix = place.elements.map((v) => Number(v.toPrecision(9)) || 0);
    nodes.set(p, built.nodes.map((n) => ({ ...n, name: nameOf(piece), matrix, extras: { kind: 'furniture', level: p.level.id, solid } })));
  }

  for (const [reason, names] of noImages) notes.push(`${names.size} piece(s) without an image of the drawing (${reason}): ${someOf([...names])}`);
  const moved = placed.filter((p) => nodes.has(p) && p.piece.moved).map((p) => nameOf(p.piece));
  if (moved.length) notes.push(`${moved.length} piece(s) with parts that were moved in the drawing; they have their first shape: ${someOf(moved)}`);
  const roots = placed.flatMap((p) => nodes.get(p) ?? []);
  return { glb: roots.length ? writeGlb(roots, FURNITURE_GENERATOR) : undefined, pieces: nodes.size, models: usedModels.size, triangles, leftOut, notes };
}

const sum = (values: Iterable<number>): number => [...values].reduce((a, b) => a + b, 0);

/** The first names of a list. */
export const someOf = (names: readonly string[]): string => names.slice(0, 5).join(', ') + (names.length > 5 ? `, and ${names.length - 5} more` : '');

function reasonOf(err: unknown): string {
  if (err instanceof TooLarge) return 'its model is too large';
  const { message } = err as Error;
  return /^(its|a|nothing) /.test(message) ? message : 'its model is damaged';
}
