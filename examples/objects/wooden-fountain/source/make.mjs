/**
 * Makes ../model.glb: a wooden trough with a post and an iron pipe, as beside a hiking path.
 *
 *   node make.mjs
 *
 * It needs no library. Copy it and change the boxes to make something else. Metres, y up, the front looks to +z, and
 * the middle of the base is at 0, 0, 0.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Red, green and blue from 0 to 1. */
const colours = { wood: [0.3, 0.17, 0.08], 'dark-wood': [0.17, 0.09, 0.045], water: [0.12, 0.25, 0.29] };

/** Each box: the colour, the middle (x, y, z) and the size (width, height, length). */
const boxes = [
  // two beams under the trough
  ['dark-wood', [-0.7, 0.06, 0], [0.16, 0.12, 0.7]],
  ['dark-wood', [0.7, 0.06, 0], [0.16, 0.12, 0.7]],
  // the trough: the floor and four walls
  ['wood', [0, 0.17, 0], [2, 0.1, 0.6]],
  ['wood', [0, 0.41, 0.26], [2, 0.38, 0.08]],
  ['wood', [0, 0.41, -0.26], [2, 0.38, 0.08]],
  ['wood', [-0.96, 0.41, 0], [0.08, 0.38, 0.44]],
  ['wood', [0.96, 0.41, 0], [0.08, 0.38, 0.44]],
  ['water', [0, 0.375, 0], [1.84, 0.31, 0.44]],
  // the post behind it, with its cap, and the pipe
  ['dark-wood', [0, 0.65, -0.4], [0.2, 1.3, 0.2]],
  ['wood', [0, 1.33, -0.4], [0.26, 0.06, 0.26]],
  ['dark-wood', [0, 0.95, -0.15], [0.05, 0.05, 0.3]],
  // two stones in front of it, so that the base has its middle at 0
  ['dark-wood', [-0.35, 0.03, 0.41], [0.5, 0.06, 0.18]],
  ['dark-wood', [0.35, 0.03, 0.41], [0.5, 0.06, 0.18]],
];

const positions = [];
const normals = [];
/** The corners of the triangles, for each colour. */
const triangles = Object.fromEntries(Object.keys(colours).map((name) => [name, []]));

for (const [colour, middle, size] of boxes)
  for (const axis of [0, 1, 2])
    for (const side of [-1, 1]) {
      // one of the six faces: four corners, counter-clockwise seen from outside
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      const first = positions.length / 3;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const corner = [...middle];
        corner[axis] += (side * size[axis]) / 2;
        corner[u] += (side * a * size[u]) / 2;
        corner[v] += (b * size[v]) / 2;
        positions.push(...corner);
        normals.push(...[0, 1, 2].map((k) => (k === axis ? side : 0)));
      }
      triangles[colour].push(first, first + 1, first + 2, first, first + 2, first + 3);
    }

// ---- the GLB file: a description (JSON), then the numbers

const parts = [];
const bufferViews = [];
const accessors = [];
/** Adds a list of numbers and returns its number in the file. */
function add(values, componentType, type, more = {}) {
  const bytes = Buffer.from(values.buffer);
  bufferViews.push({ buffer: 0, byteOffset: parts.reduce((sum, p) => sum + p.length, 0), byteLength: bytes.length });
  parts.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
  accessors.push({ bufferView: bufferViews.length - 1, componentType, count: values.length / (type === 'VEC3' ? 3 : 1), type, ...more });
  return accessors.length - 1;
}

const along = (k) => positions.filter((_, i) => i % 3 === k);
const POSITION = add(new Float32Array(positions), 5126, 'VEC3', { min: [0, 1, 2].map((k) => Math.fround(Math.min(...along(k)))), max: [0, 1, 2].map((k) => Math.fround(Math.max(...along(k)))) });
const NORMAL = add(new Float32Array(normals), 5126, 'VEC3');
const primitives = Object.values(triangles).map((corners, material) => ({ attributes: { POSITION, NORMAL }, indices: add(new Uint16Array(corners), 5123, 'SCALAR'), material }));
const bin = Buffer.concat(parts);
const json = {
  asset: { version: '2.0', generator: 'make.mjs' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{ primitives }],
  materials: Object.entries(colours).map(([name, rgb]) => ({ name, pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: 0, roughnessFactor: 0.9 } })),
  accessors,
  bufferViews,
  buffers: [{ byteLength: bin.length }],
};
let text = Buffer.from(JSON.stringify(json));
text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
const number = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const file = Buffer.concat([Buffer.from('glTF'), number(2), number(12 + 8 + text.length + 8 + bin.length), number(text.length), Buffer.from('JSON'), text, number(bin.length), Buffer.from('BIN\0'), bin]);
writeFileSync(process.argv[2] ?? fileURLToPath(new URL('../model.glb', import.meta.url)), file);
