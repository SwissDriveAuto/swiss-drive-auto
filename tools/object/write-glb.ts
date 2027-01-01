/**
 * Writes a model file from shapes, for the scripts that make objects and vehicles (`source/` of an object): named nodes,
 * each with its shapes by material. For Node only.
 */
import { BufferGeometry, Matrix4, type Vector3 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** A plain material: red, green and blue as in a colour picker (0xRRGGBB). `rough`: 1 dull, 0 like a mirror. */
export interface MakeMaterial {
  colour: number;
  rough?: number;
  /** A PNG that is repeated over the surface; its shapes need `uv`. It multiplies the colour. */
  image?: Uint8Array;
  /** What it gives off, as a colour (with its image, when it has one). A landmark shines by night only. */
  shines?: number;
  /** Of a landmark: it lies under a roof, so no snow lies on it. */
  sheltered?: true;
  /** Bare metal (0 or nothing: not a metal). */
  metal?: number;
  /** Glass: how much of it is seen, below 1. */
  opacity?: number;
}

/** The shapes of a node, gathered by material. They are placed in the frame of the whole model; the node has its origin at `at`. */
export class MakeNode {
  readonly name: string;
  readonly at: Vector3;
  readonly shapes = new Map<string, BufferGeometry[]>();

  constructor(name: string, at: Vector3) {
    this.name = name;
    this.at = at;
  }

  /** Adds a finished shape as it is: a surface with its own `uv` and `color`, without normals (each triangle is flat). */
  surface(material: string, geometry: BufferGeometry): this {
    this.shapes.set(material, [...(this.shapes.get(material) ?? []), geometry]);
    return this;
  }

  add(material: string, geometry: BufferGeometry, matrix?: Matrix4): this {
    const g = geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    // (positions and normals only: plain colours need no more)
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    this.shapes.set(material, [...(this.shapes.get(material) ?? []), g.index ? g : mergeVertices(g, 1e-5)]);
    return this;
  }
}

/** A tenth of a millimetre is enough, and makes the same file on every computer. */
const rounded = (values: ArrayLike<number>, steps: number): Float32Array => Float32Array.from(values, (v) => Math.round(v * steps) / steps + 0);

/** The bytes of a GLB file with these nodes. A node without shapes only marks a place. */
export function writeGlb(nodes: readonly MakeNode[], materials: Readonly<Record<string, MakeMaterial>>, generator: string): Uint8Array {
  const names = Object.keys(materials);
  const chunks: Uint8Array[] = [];
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  let length = 0;
  const view = (bytes: Uint8Array): number => {
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    chunks.push(padded);
    length += padded.length;
    return bufferViews.length - 1;
  };
  const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const add = (values: Float32Array | Uint8Array | Uint16Array | Uint32Array, type: keyof typeof SIZES, more: object = {}): number => {
    const componentType = values instanceof Float32Array ? 5126 : values instanceof Uint8Array ? 5121 : values instanceof Uint16Array ? 5123 : 5125;
    accessors.push({ bufferView: view(new Uint8Array(values.buffer, values.byteOffset, values.byteLength)), componentType, count: values.length / SIZES[type], type, ...more });
    return accessors.length - 1;
  };
  const meshes: object[] = [];
  const jsonNodes = nodes.map((node) => {
    const translation = [...rounded(node.at.toArray(), 1e4)].map((v) => +v.toFixed(4));
    if (!node.shapes.size) return { name: node.name, translation };
    const primitives = [...node.shapes].map(([material, list]) => {
      if (!names.includes(material)) throw new Error(`${node.name}: no material "${material}"`);
      const g = mergeGeometries(list).applyMatrix4(new Matrix4().makeTranslation(-node.at.x, -node.at.y, -node.at.z));
      const position = rounded(g.getAttribute('position').array, 1e4);
      const along = (k: number): number[] => Array.from(position).filter((_, i) => i % 3 === k);
      const box = (f: (...v: number[]) => number): number[] => [0, 1, 2].map((k) => along(k).reduce((a, b) => f(a, b)));
      const index = Array.from(g.index!.array);
      return {
        attributes: {
          POSITION: add(position, 'VEC3', { min: box(Math.min), max: box(Math.max) }),
          ...(g.getAttribute('normal') ? { NORMAL: add(rounded(g.getAttribute('normal').array, 1e3), 'VEC3') } : {}),
          ...(g.getAttribute('uv') ? { TEXCOORD_0: add(rounded(g.getAttribute('uv').array, 1e3), 'VEC2') } : {}),
          ...(g.getAttribute('color') ? { COLOR_0: add(g.getAttribute('color').array as Uint8Array, 'VEC4', { normalized: true }) } : {}),
        },
        indices: add(position.length / 3 > 65535 ? new Uint32Array(index) : new Uint16Array(index), 'SCALAR'),
        material: names.indexOf(material),
      };
    });
    meshes.push({ name: `${node.name}-shape`, primitives });
    return { name: node.name, translation, mesh: meshes.length - 1 };
  });
  /** A colour of a picker as the file wants it: linear. */
  const linear = (v: number): number => +(v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).toFixed(4);
  const images = names.filter((name) => materials[name]!.image);
  const imageViews = images.map((name) => view(materials[name]!.image!));
  const json = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ nodes: jsonNodes.map((_, i) => i) }],
    nodes: jsonNodes,
    meshes,
    materials: names.map((name) => {
      const { colour, rough = 0.9, metal = 0, shines, sheltered, opacity = 1 } = materials[name]!;
      const light = (c: number): number[] => [16, 8, 0].map((s) => linear(((c >> s) & 255) / 255));
      const texture = images.includes(name) ? { index: images.indexOf(name) } : undefined;
      return { name, pbrMetallicRoughness: { baseColorFactor: [...light(colour), opacity], ...(texture ? { baseColorTexture: texture } : {}), metallicFactor: metal, roughnessFactor: rough }, ...(shines === undefined ? {} : { emissiveFactor: light(shines), ...(texture ? { emissiveTexture: texture } : {}) }), ...(opacity < 1 ? { alphaMode: 'BLEND' } : {}), ...(sheltered ? { extras: { sheltered } } : {}) };
    }),
    // (repeated in both directions, smooth near and far)
    ...(images.length ? { textures: images.map((_, i) => ({ source: i, sampler: 0 })), samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }], images: images.map((name, i) => ({ name, bufferView: imageViews[i], mimeType: 'image/png' })) } : {}),
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  };
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const head = Buffer.alloc(20);
  [0x46546c67, 2, 28 + text.length + length, text.length, 0x4e4f534a].forEach((v, i) => head.writeUInt32LE(v, i * 4));
  const second = Buffer.alloc(8);
  second.writeUInt32LE(length, 0);
  second.writeUInt32LE(0x004e4942, 4);
  return new Uint8Array(Buffer.concat([head, Buffer.from(text), second, ...chunks]));
}
