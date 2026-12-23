/**
 * Minimal glTF 2.0 binary (GLB) writer: named nodes, one mesh per node,
 * positions + optional normals, one or two sets of texture coordinates, vertex colours and custom `_` attributes + indices. Y up,
 * metres. Each node gets its own material unless it names a shared one; a
 * material may carry one embedded image (JPEG or PNG) and may be unlit.
 */
import type { Mesh } from './mesh.ts';

export interface SceneNode {
  name: string;
  mesh?: Mesh;
  /** sRGB colour `#rrggbb` of the node's own material. */
  color?: string;
  /** Name of a material shared by every node that gives the same name (the first node's colour and texture win). */
  material?: string;
  /** Base colour image embedded in the GLB; the mesh needs `uvs`. `repeat`: it goes on outside 0…1; `alpha`: parts of it are see-through. */
  texture?: { mimeType: 'image/jpeg' | 'image/png'; data: Uint8Array; repeat?: boolean; alpha?: 'mask' | 'blend' };
  /** KHR_materials_unlit: shown with its colour or texture as is (e.g. aerial imagery, which has its own shading). */
  unlit?: boolean;
  doubleSided?: boolean;
  /** Below 1: the node's own material is see-through (glass). */
  opacity?: number;
  /** Moves the node (and its children) from its parent, m; e.g. the hinge a door turns around. */
  translation?: [number, number, number];
  /** Places the node instead of `translation`: 16 numbers, column by column. Nodes with a matrix that share a `mesh` and a `material` store it once. */
  matrix?: number[];
  children?: SceneNode[];
  extras?: Record<string, unknown>;
}

const FLOAT = 5126;
const UINT8 = 5121;
const INT16 = 5122;
const UINT16 = 5123;
const UINT32 = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

export const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function hexToLinear(hex: string): [number, number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => srgbToLinear(v / 255));
  return [c[0]!, c[1]!, c[2]!, 1];
}

/** Serialises the nodes to a GLB file. Nodes without triangles are kept only as groups. */
export function writeGlb(roots: SceneNode[], generator = 'your-map-your-rules house build'): Uint8Array {
  const json: {
    asset: { version: string; generator: string };
    scene: number;
    scenes: { nodes: number[] }[];
    nodes: Record<string, unknown>[];
    meshes: Record<string, unknown>[];
    materials: Record<string, unknown>[];
    textures: Record<string, unknown>[];
    images: Record<string, unknown>[];
    samplers: Record<string, unknown>[];
    extensionsUsed: string[];
    accessors: Record<string, unknown>[];
    bufferViews: Record<string, unknown>[];
    buffers: { byteLength: number }[];
  } = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [],
    extensionsUsed: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  const addView = (data: ArrayBufferView, target?: number): number => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    chunks.push(bytes);
    byteLength += bytes.byteLength;
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      byteLength += pad;
    }
    return json.bufferViews.length - 1;
  };

  const sharedMaterials = new Map<string, number>();
  const addMaterial = (node: SceneNode): number => {
    const shared = node.material !== undefined ? sharedMaterials.get(node.material) : undefined;
    if (shared !== undefined) return shared;
    const pbr: Record<string, unknown> = { baseColorFactor: hexToLinear(node.color ?? (node.texture ? '#ffffff' : '#cccccc')), metallicFactor: 0, roughnessFactor: 0.9 };
    if (node.texture) {
      const wrap = node.texture.repeat ? 10497 : 33071;
      let sampler = json.samplers.findIndex((s) => s.wrapS === wrap);
      if (sampler < 0) sampler = json.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: wrap, wrapT: wrap }) - 1;
      json.images.push({ bufferView: addView(node.texture.data), mimeType: node.texture.mimeType });
      json.textures.push({ sampler, source: json.images.length - 1 });
      pbr.baseColorTexture = { index: json.textures.length - 1 };
    }
    if (node.opacity !== undefined) (pbr.baseColorFactor as number[])[3] = node.opacity;
    const material: Record<string, unknown> = { name: node.material ?? node.name, pbrMetallicRoughness: pbr };
    if (node.opacity !== undefined && node.opacity < 1) material.alphaMode = 'BLEND';
    else if (node.texture?.alpha) material.alphaMode = node.texture.alpha.toUpperCase();
    if (node.doubleSided) material.doubleSided = true;
    if (node.unlit) {
      material.extensions = { KHR_materials_unlit: {} };
      if (!json.extensionsUsed.includes('KHR_materials_unlit')) json.extensionsUsed.push('KHR_materials_unlit');
    }
    json.materials.push(material);
    const index = json.materials.length - 1;
    if (node.material !== undefined) sharedMaterials.set(node.material, index);
    return index;
  };

  const addMesh = (node: SceneNode, mesh: Mesh): number => {
    const pos = new Float32Array(mesh.positions);
    const vertexCount = pos.length / 3;
    const idx = vertexCount <= 65535 ? new Uint16Array(mesh.indices) : new Uint32Array(mesh.indices);
    const b = mesh.bounds();
    const attributes: Record<string, number> = {};
    json.accessors.push({ bufferView: addView(pos, ARRAY_BUFFER), componentType: FLOAT, count: vertexCount, type: 'VEC3', min: b.min, max: b.max });
    attributes.POSITION = json.accessors.length - 1;
    if (mesh.normals.length) {
      json.accessors.push({ bufferView: addView(new Float32Array(mesh.normals), ARRAY_BUFFER), componentType: FLOAT, count: vertexCount, type: 'VEC3' });
      attributes.NORMAL = json.accessors.length - 1;
    }
    if (mesh.uvs.length) {
      json.accessors.push({ bufferView: addView(new Float32Array(mesh.uvs), ARRAY_BUFFER), componentType: FLOAT, count: vertexCount, type: 'VEC2' });
      attributes.TEXCOORD_0 = json.accessors.length - 1;
    }
    if (mesh.uvs2.length) {
      json.accessors.push({ bufferView: addView(new Float32Array(mesh.uvs2), ARRAY_BUFFER), componentType: FLOAT, count: vertexCount, type: 'VEC2' });
      attributes.TEXCOORD_1 = json.accessors.length - 1;
    }
    if (mesh.colors.length) {
      // normalised bytes, RGBA (vertex attributes must be 4-byte aligned)
      const rgba = new Uint8Array(vertexCount * 4);
      for (let i = 0; i < vertexCount; i++) {
        for (let k = 0; k < 3; k++) rgba[i * 4 + k] = Math.round(Math.min(1, Math.max(0, mesh.colors[i * 3 + k]!)) * 255);
        rgba[i * 4 + 3] = 255;
      }
      json.accessors.push({ bufferView: addView(rgba, ARRAY_BUFFER), componentType: UINT8, normalized: true, count: vertexCount, type: 'VEC4' });
      attributes.COLOR_0 = json.accessors.length - 1;
    }
    for (const [name, a] of Object.entries(mesh.attributes)) {
      if (a.values.length !== vertexCount * a.size) throw new Error(`gltf: attribute ${name} has ${a.values.length} values for ${vertexCount} vertices`);
      // vertex attributes must be 4-byte aligned: pad each element
      const stride = a.type === 'int16' ? (a.size * 2 + 3) & ~3 : (a.size + 3) & ~3;
      const bytes = new Uint8Array(vertexCount * stride);
      const view = new DataView(bytes.buffer);
      for (let i = 0; i < vertexCount; i++)
        for (let k = 0; k < a.size; k++) {
          const v = a.values[i * a.size + k]!;
          if (a.type === 'int16') view.setInt16(i * stride + k * 2, Math.max(-32768, Math.min(32767, Math.round(v))), true);
          else bytes[i * stride + k] = Math.round(Math.min(1, Math.max(0, v)) * 255);
        }
      const type = `${a.size === 1 ? 'SCALAR' : `VEC${a.size}`}`;
      const view0 = addView(bytes, ARRAY_BUFFER);
      json.bufferViews[view0]!.byteStride = stride;
      json.accessors.push({ bufferView: view0, componentType: a.type === 'int16' ? INT16 : UINT8, ...(a.type === 'uint8n' ? { normalized: true } : {}), count: vertexCount, type });
      attributes[name] = json.accessors.length - 1;
    }
    json.accessors.push({ bufferView: addView(idx, ELEMENT_ARRAY_BUFFER), componentType: idx instanceof Uint16Array ? UINT16 : UINT32, count: idx.length, type: 'SCALAR' });
    const idxAcc = json.accessors.length - 1;
    json.meshes.push({ name: node.name, primitives: [{ attributes, indices: idxAcc, material: addMaterial(node) }] });
    return json.meshes.length - 1;
  };

  const sharedMeshes = new Map<Mesh, number>();
  const addNode = (node: SceneNode): number => {
    const entry: Record<string, unknown> = { name: node.name };
    if (node.extras) entry.extras = node.extras;
    if (node.translation) entry.translation = node.translation;
    json.nodes.push(entry);
    const index = json.nodes.length - 1;
    if (node.matrix) entry.matrix = node.matrix;
    if (node.mesh && !node.mesh.isEmpty) {
      entry.mesh = (node.matrix && sharedMeshes.get(node.mesh)) ?? addMesh(node, node.mesh);
      if (node.matrix) sharedMeshes.set(node.mesh, entry.mesh as number);
    }
    const children = (node.children ?? []).map(addNode);
    if (children.length) entry.children = children;
    return index;
  };

  json.scenes[0]!.nodes = roots.map(addNode);
  if (byteLength) json.buffers.push({ byteLength });
  // glTF forbids empty top-level arrays
  const record = json as unknown as Record<string, unknown>;
  for (const key of ['meshes', 'materials', 'textures', 'images', 'samplers', 'extensionsUsed', 'accessors', 'bufferViews', 'buffers']) {
    if ((record[key] as unknown[]).length === 0) delete record[key];
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonLen = jsonBytes.byteLength + jsonPad;
  const total = 12 + 8 + jsonLen + (byteLength ? 8 + byteLength : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLen);
  if (byteLength) {
    let o = 20 + jsonLen;
    dv.setUint32(o, byteLength, true);
    dv.setUint32(o + 4, 0x004e4942, true); // "BIN\0"
    o += 8;
    for (const c of chunks) {
      out.set(c, o);
      o += c.byteLength;
    }
  }
  return out;
}

/** Parsed view of a GLB, for tests and build summaries. `min` and `max` do not know a node's `matrix`. */
export interface GlbInfo {
  json: {
    asset: { generator?: string };
    nodes: { name: string; mesh?: number; children?: number[]; translation?: number[]; matrix?: number[]; extras?: Record<string, unknown> }[];
    meshes: { name: string; primitives: { attributes: { POSITION: number; NORMAL?: number; TEXCOORD_0?: number; TEXCOORD_1?: number; COLOR_0?: number }; indices: number; material: number }[] }[];
    materials: { name: string; doubleSided?: boolean; alphaMode?: string; extensions?: Record<string, unknown>; pbrMetallicRoughness?: { baseColorTexture?: { index: number } } }[];
    images?: { bufferView: number; mimeType: string }[];
    extensionsUsed?: string[];
    accessors: { count: number; componentType: number; min?: number[]; max?: number[] }[];
  };
  triangles: number;
  min: [number, number, number];
  max: [number, number, number];
}

export function readGlbInfo(glb: Uint8Array): GlbInfo {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as GlbInfo['json'];
  let triangles = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const inner = new Set((json.nodes ?? []).flatMap((n) => n.children ?? []));
  const visit = (index: number, parent: readonly number[]): void => {
    const n = json.nodes[index]!;
    const at = parent.map((v, k) => v + (n.translation?.[k] ?? 0));
    for (const p of n.mesh === undefined ? [] : json.meshes[n.mesh]!.primitives) {
      triangles += json.accessors[p.indices]!.count / 3;
      const acc = json.accessors[p.attributes.POSITION]!;
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, acc.min![k]! + at[k]!);
        max[k] = Math.max(max[k]!, acc.max![k]! + at[k]!);
      }
    }
    for (const c of n.children ?? []) visit(c, at);
  };
  (json.nodes ?? []).forEach((_, i) => !inner.has(i) && visit(i, [0, 0, 0]));
  return { json, triangles, min, max };
}
