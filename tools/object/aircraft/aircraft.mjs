/**
 * Makes viewer/public/models/aircraft.glb: the three parked aircraft of the airports, from models that others share under
 * CC BY 3.0 (CREDITS.md). Download their GLB files to one folder first, with these names:
 *
 *   small.glb   https://poly.pizza/m/7cvx6ex-xfL
 *   medium.glb  https://poly.pizza/m/a3XrQkLNna9
 *   large.glb   https://poly.pizza/m/fzIXe2paBN9
 *
 *   node tools/object/aircraft/aircraft.mjs <folder>
 *
 * Changed: the real size (`AIRCRAFT` of the layer objects), fewer triangles, plain colours without a texture. The large one
 * gets windows and wheels, which it does not have. Metres, y up, the wheels on y = 0, the nose looks to −z.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier } from 'meshoptimizer';
import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Matrix4, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AIRCRAFT } from '../../map/world/objects-format.ts';
import { MakeNode, writeGlb } from '../write-glb.ts';

const materials = {
  white: { colour: 0xdcdee0 },
  grey: { colour: 0x85888c },
  dark: { colour: 0x24272b },
  blue: { colour: 0x2a7ba8 },
  red: { colour: 0xb02a22 },
  green: { colour: 0x2f6f62 },
};
const v3 = (x, y, z) => new Vector3(x, y, z);

/** The triangles of a file by material: corners in a row, and their places in the texture. */
function read(file) {
  const bytes = readFileSync(file);
  const n = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + n).toString());
  const values = (i) => {
    const a = json.accessors[i];
    const view = json.bufferViews[a.bufferView];
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const [width, get] = { 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] }[a.componentType];
    const at = 28 + n + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const stride = view.byteStride ?? size * width;
    return Array.from({ length: a.count }, (_, k) => Array.from({ length: size }, (_, c) => bytes[get](at + k * stride + c * width)));
  };
  return json.nodes.flatMap((node) => {
    if (node.mesh === undefined) return [];
    const m = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().makeTranslation(...(node.translation ?? [0, 0, 0]));
    return json.meshes[node.mesh].primitives.map((p) => {
      const [position, uv] = [values(p.attributes.POSITION), p.attributes.TEXCOORD_0 === undefined ? undefined : values(p.attributes.TEXCOORD_0)];
      const index = p.indices === undefined ? position.map((_, i) => i) : values(p.indices).flat();
      return { name: json.materials[p.material].name, corners: index.map((i) => v3(...position[i]).applyMatrix4(m)), uv: uv && index.map((i) => uv[i]) };
    });
  });
}

/** Puts it into our frame: its tail, which has the highest point, to +z, and its size as wide, long and high as said. */
function place(parts, { length, span }, height, up = 0) {
  const all = parts.flatMap((p) => p.corners);
  const [min, max] = [all.reduce((a, b) => a.clone().min(b)), all.reduce((a, b) => a.clone().max(b))];
  const top = all.reduce((a, b) => (b.y > a.y ? b : a));
  const turn = top.z > (min.z + max.z) / 2 ? 1 : -1;
  const size = max.clone().sub(min);
  const m = new Matrix4()
    .makeScale((turn * span) / size.x, height / size.y, (turn * length) / size.z)
    .multiply(new Matrix4().makeTranslation(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2))
    .premultiply(new Matrix4().makeTranslation(0, up, 0));
  for (const p of parts) p.corners.forEach((c) => c.applyMatrix4(m));
  return parts;
}

/** Triangles of one colour, with about `share` of them left. */
function shape(corners, share = 1) {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(corners.flatMap((c) => c.toArray())), 3));
  const whole = mergeVertices(g, 1e-3);
  if (share < 1) {
    const [index] = MeshoptSimplifier.simplify(new Uint32Array(whole.index.array), new Float32Array(whole.getAttribute('position').array), 3, Math.floor((whole.index.count * share) / 3) * 3, 0.012, ['LockBorder']);
    whole.setIndex(new BufferAttribute(index, 1));
  }
  return mergeVertices(toCreasedNormals(whole.toNonIndexed(), Math.PI / 5), 1e-4);
}

/** Gathers the triangles by our colours; `colourOf` names the one of a triangle. */
function build(name, parts, colourOf, share) {
  const node = new MakeNode(name, v3(0, 0, 0));
  const by = new Map();
  for (const p of parts)
    for (let i = 0; i < p.corners.length; i += 3) {
      const three = p.corners.slice(i, i + 3);
      const colour = colourOf(p, i, three);
      by.set(colour, [...(by.get(colour) ?? []), ...three]);
    }
  for (const [colour, corners] of by) node.add(colour, shape(corners, share?.[colour]));
  return node;
}

/** Four corners as two triangles, seen from the side of `out`. */
function patch(points, out) {
  const g = new BufferGeometry();
  const [a, b, c, d] = points;
  const front = b.clone().sub(a).cross(c.clone().sub(a)).dot(out) > 0;
  g.setAttribute('position', new BufferAttribute(new Float32Array((front ? [a, b, c, a, c, d] : [a, c, b, a, d, c]).flatMap((p) => p.toArray())), 3));
  g.computeVertexNormals();
  return g;
}
const wheel = (node, x, z, r, w) => node.add('dark', new CylinderGeometry(r, r, w, 10).rotateZ(Math.PI / 2).translate(x, r, z));

/** Cabin and cockpit windows on the hull, and the wheels. */
function furnish(node, parts, { length }) {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(parts.flatMap((p) => p.corners).flatMap((c) => c.toArray())), 3));
  const hull = new Mesh(g, new MeshBasicMaterial({ side: DoubleSide }));
  const hit = (from, to) => {
    const p = new Raycaster(from, to.clone().normalize()).intersectObject(hull)[0]?.point;
    return p?.addScaledVector(to.clone().normalize(), -0.04);
  };
  // the middle of the hull, ahead of the wings
  const ahead = -length * 0.3;
  const [low, high] = [hit(v3(0, -5, ahead), v3(0, 1, 0)).y, hit(v3(0, 40, ahead), v3(0, -1, 0)).y];
  const at = low + (high - low) * 0.6;
  for (const s of [-1, 1]) {
    for (let z = -length * 0.37; z < length * 0.27; z += 1.3) {
      const c = [[at - 0.24, z], [at + 0.24, z], [at + 0.24, z + 0.4], [at - 0.24, z + 0.4]].map(([y, pz]) => hit(v3(s * 40, y, pz), v3(-s, 0, 0)));
      // (none where a wing or an engine is in the way)
      if (c.every((p) => p && Math.abs(p.x) < 4)) node.add('dark', patch(c, v3(s, 0, 0)));
    }
    // the panes of the cockpit, seen from ahead
    for (const [x0, x1] of [[0.06, 0.85], [0.95, 1.7]]) {
      const y = low + (high - low) * 0.66;
      const c = [[x0, y], [x1, y - 0.04], [x1, y + 0.62], [x0, y + 0.72]].map(([x, py]) => hit(v3(s * x, py, -60), v3(0, 0, 1)));
      if (c.every((p) => p && p.z < -length * 0.4)) node.add('dark', patch(c, v3(0, 0.3, -1)));
    }
    for (const dx of [-0.7, 0.7]) for (const dz of [-0.75, 0.75]) wheel(node, s * 4.9 + dx, length * 0.06 + dz, 0.66, 0.5);
    node.add('grey', new BoxGeometry(0.35, 3.2, 0.35).translate(s * 4.9, 2.2, length * 0.06));
    wheel(node, s * 0.35, -length * 0.36, 0.5, 0.35);
  }
  node.add('grey', new BoxGeometry(0.25, low + 0.6, 0.25).translate(0, (low + 0.6) / 2 + 0.4, -length * 0.36));
}

const folder = process.argv[2];
if (!folder) throw new Error('usage: node tools/object/aircraft/aircraft.mjs <folder with small.glb, medium.glb and large.glb>');
await MeshoptSimplifier.ready;
const small = build('small', place(read(join(folder, 'small.glb')), AIRCRAFT.small, 2.8), (p) => ({ White: 'white', Red: 'red', Gray: 'grey', Black: 'dark' })[p.name]);
// (its texture has four colours, one in each quarter)
const medium = build('medium', place(read(join(folder, 'medium.glb')), AIRCRAFT.medium, 11.8), (p, i) => [['white', 'grey'], ['blue', 'dark']][+(p.uv[i][1] > 0.5)][+(p.uv[i][0] > 0.5)], { white: 0.35, grey: 0.35, blue: 0.4, dark: 0.18 });
const wide = place(read(join(folder, 'large.glb')), AIRCRAFT.large, 16, 0.9);
const large = build('large', wide, (p, _, c) => (p.name === 'Mat.1' ? 'grey' : c.every((q) => Math.abs(q.x) < 0.8 && q.y > 7.4 && q.z > 15) ? 'green' : 'white'));
furnish(large, wide, AIRCRAFT.large);
for (const node of [small, medium, large]) console.log(node.name, [...node.shapes].map(([m, list]) => `${m} ${list.reduce((s, g) => s + g.index.count / 3, 0)}`).join(', '));
const bytes = writeGlb([small, medium, large], materials, 'aircraft.mjs');
writeFileSync(process.argv[3] ?? fileURLToPath(new URL('../../../viewer/public/models/aircraft.glb', import.meta.url)), bytes);
console.log(`${Math.round(bytes.length / 1024)} KB`);
