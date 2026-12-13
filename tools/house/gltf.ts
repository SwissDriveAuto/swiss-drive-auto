/**
 * Minimal glTF 2.0 binary (GLB) writer: named nodes, one mesh and one
 * material per node, positions + normals + indices. Y up, metres.
 */
import type { Mesh } from './mesh.ts';

export interface SceneNode {
  name: string;
  mesh?: Mesh;
  /** sRGB colour `#rrggbb` of the node's own material. */
  color?: string;
  children?: SceneNode[];
  extras?: Record<string, unknown>;
}

const FLOAT = 5126;
const UINT32 = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function hexToLinear(hex: string): [number, number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => srgbToLinear(v / 255));
  return [c[0]!, c[1]!, c[2]!, 1];
}

/** Serialises the nodes to a GLB file. Nodes without triangles are kept only as groups. */
export function writeGlb(roots: SceneNode[], generator = 'village-twin house build'): Uint8Array {
  const json: {
    asset: { version: string; generator: string };
    scene: number;
    scenes: { nodes: number[] }[];
    nodes: Record<string, unknown>[];
    meshes: Record<string, unknown>[];
    materials: Record<string, unknown>[];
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
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  const addView = (data: ArrayBufferView, target: number): number => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, target });
    chunks.push(bytes);
    byteLength += bytes.byteLength;
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      byteLength += pad;
    }
    return json.bufferViews.length - 1;
  };

  const addMesh = (node: SceneNode, mesh: Mesh): number => {
    const pos = new Float32Array(mesh.positions);
    const nor = new Float32Array(mesh.normals);
    const idx = new Uint32Array(mesh.indices);
    const b = mesh.bounds();
    json.accessors.push({ bufferView: addView(pos, ARRAY_BUFFER), componentType: FLOAT, count: pos.length / 3, type: 'VEC3', min: b.min, max: b.max });
    const posAcc = json.accessors.length - 1;
    json.accessors.push({ bufferView: addView(nor, ARRAY_BUFFER), componentType: FLOAT, count: nor.length / 3, type: 'VEC3' });
    const norAcc = json.accessors.length - 1;
    json.accessors.push({ bufferView: addView(idx, ELEMENT_ARRAY_BUFFER), componentType: UINT32, count: idx.length, type: 'SCALAR' });
    const idxAcc = json.accessors.length - 1;
    json.materials.push({
      name: node.name,
      pbrMetallicRoughness: { baseColorFactor: hexToLinear(node.color ?? '#cccccc'), metallicFactor: 0, roughnessFactor: 0.9 },
    });
    json.meshes.push({
      name: node.name,
      primitives: [{ attributes: { POSITION: posAcc, NORMAL: norAcc }, indices: idxAcc, material: json.materials.length - 1 }],
    });
    return json.meshes.length - 1;
  };

  const addNode = (node: SceneNode): number => {
    const entry: Record<string, unknown> = { name: node.name };
    if (node.extras) entry.extras = node.extras;
    json.nodes.push(entry);
    const index = json.nodes.length - 1;
    if (node.mesh && !node.mesh.isEmpty) entry.mesh = addMesh(node, node.mesh);
    const children = (node.children ?? []).map(addNode);
    if (children.length) entry.children = children;
    return index;
  };

  json.scenes[0]!.nodes = roots.map(addNode);
  if (byteLength) json.buffers.push({ byteLength });
  // glTF forbids empty top-level arrays
  const record = json as unknown as Record<string, unknown>;
  for (const key of ['meshes', 'materials', 'accessors', 'bufferViews', 'buffers']) {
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

/** Parsed view of a GLB, for tests and build summaries. */
export interface GlbInfo {
  json: {
    nodes: { name: string; mesh?: number; children?: number[] }[];
    meshes: { name: string; primitives: { attributes: { POSITION: number }; indices: number; material: number }[] }[];
    materials: { name: string }[];
    accessors: { count: number; min?: number[]; max?: number[] }[];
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
  for (const m of json.meshes ?? []) {
    for (const p of m.primitives) {
      triangles += json.accessors[p.indices]!.count / 3;
      const acc = json.accessors[p.attributes.POSITION]!;
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, acc.min![k]!);
        max[k] = Math.max(max[k]!, acc.max![k]!);
      }
    }
  }
  return { json, triangles, min, max };
}
