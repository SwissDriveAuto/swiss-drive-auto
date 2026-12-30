/**
 * Makes viewer/public/models/vehicles/ghepardo/model.glb: the Ghepardo, a low sports car with a cabin that one can see
 * into. It comes from the "Car Concept" of the glTF sample assets, © 2024 Darmstadt Graphics Group GmbH (Eric Chadwick),
 * CC BY 4.0, which was made from a public domain concept car by Unity Fan (CREDITS.md). Download two files to one folder first:
 *
 *   CarConcept.glb  https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/CarConcept/GLB/CarConcept.glb
 *   Occlusion.jpg   https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/CarConcept/glTF-JPG/Occlusion.jpg
 *
 *   node tools/object/vehicles/ghepardo.mjs <folder> [out.glb] [detail]
 *
 * Changed: no logo, no badge and no text (the number plate is blank), our size, a sixth of the triangles, plain colours
 * instead of textures, our own tyres, a light across the rear, a driver, and how much light reaches each point (computed
 * here, and read from the occlusion image inside the cabin). It is in the points' colours, or beside them (alpha) where
 * the surface shines: there only what comes from all around is less, not the sun.
 * Metres, y up, the front looks to +z, the left side of the driver is +x.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { BufferAttribute, BufferGeometry, DoubleSide, LatheGeometry, Matrix4, Quaternion, Ray, SphereGeometry, Vector2, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import { curve, loft } from '../../../viewer/src/car.ts';
import { MakeNode, writeGlb } from '../write-glb.ts';

const [folder, out = fileURLToPath(new URL('../../../viewer/public/models/vehicles/ghepardo/model.glb', import.meta.url)), detail = '1'] = process.argv.slice(2);
const DETAIL = Number(detail);
await MeshoptSimplifier.ready;

/** The materials of the game's file. Those that are `mixed` have the colours of their points. */
const materials = {
  paint: { colour: 0xb01217 },
  glass: { colour: 0x0b1115, rough: 0.05, opacity: 0.58 },
  headlight: { colour: 0xeaf3ff },
  taillight: { colour: 0xc81212 },
  amber: { colour: 0xd9780f, rough: 0.4 },
  gloss: { colour: 0xffffff, rough: 0.2 },
  metal: { colour: 0xffffff, rough: 0.22, metal: 1 },
  dull: { colour: 0xffffff, rough: 0.75 },
  tyre: { colour: 0xffffff, rough: 0.95 },
};

/** Of each material of the source: ours, its colour, and how far a surface may move, m. */
const LOOK = {
  'Paint 1 Carmine': ['paint', undefined, 0.0013],
  'Paint 2 Carmine': ['gloss', 0x24262a, 0.0022],
  Glass: ['glass', undefined, 0.0012],
  Headlight: ['headlight', undefined, 0.002],
  Brakelight: ['taillight', undefined, 0.002],
  Signallight: ['amber', undefined, 0.003],
  Rim2: ['metal', 0xd3d6da, 0.0026],
  Rim1: ['metal', 0x34363a, 0.0055],
  Disc: ['metal', 0x8d9094, 0.004],
  Brake: ['gloss', 0xb3161a, 0.005],
  Hardware: ['metal', 0x8a8d90, 0.006],
  Mirror: ['metal', 0xf2f4f6, 0.004],
  Mechanical: ['dull', 0x2c2d2f, 0.012],
  License: ['dull', 0xd9dade, 0.004],
  Dashboard: ['dull', 0x0c0d0e, 0.006],
  'Interior 1': ['dull', 0x17181a, 0.007],
  'Interior 2': ['dull', 0x1b1c1e, 0.007],
  'Interior 3 Carmine': ['dull', 0x7c1210, 0.007],
  'Panel Sides': ['dull', 0x17181a, 0.007],
  Floormat: ['dull', 0x0e0f10, 0.01],
  '': ['dull', 0x111214, 0.005],
};
/** Not seen from outside, or a badge. */
const LEFT_OUT = /^(Engine|Axles|InteriorPedal|InteriorSteeringEmblem|InteriorSteeringHandle|InteriorSteeringDashColumn|BodyHoodInterior02|BodyDoor[LR]Handle01)/;
/** Shapes with more small parts than one sees: they may move this much more. */
const COARSE = { BodyWindshieldWipers: 40, InteriorMid: 2.5, InteriorSeatsFrame1: 1.6, InteriorCage: 1.4, InteriorPillar: 1.6, BodyHoodInterior01: 2, InteriorRearPanels: 1.6 };

// ---------------------------------------------------------------- reading

const bytes = readFileSync(join(folder, 'CarConcept.glb'));
const jsonLength = bytes.readUInt32LE(12);
const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString());
const shade = jpeg.decode(readFileSync(join(folder, 'Occlusion.jpg')), { useTArray: true });

function values(i) {
  const a = json.accessors[i];
  const view = json.bufferViews[a.bufferView];
  const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const [width, get] = { 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] }[a.componentType];
  const at = 28 + jsonLength + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = view.byteStride ?? size * width;
  const list = new Float64Array(a.count * size);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < size; c++) list[k * size + c] = bytes[get](at + k * stride + c * width);
  return list;
}
const local = (n) => (n.matrix ? new Matrix4().fromArray(n.matrix) : new Matrix4().compose(new Vector3(...(n.translation ?? [0, 0, 0])), new Quaternion(...(n.rotation ?? [0, 0, 0, 1])), new Vector3(...(n.scale ?? [1, 1, 1]))));
/** The shapes of the file in its frame: `{ name, parents, node, material, position, normal, uv, index }`. */
const shapes = [];
const places = new Map();
(function walk(list, parent, parents) {
  for (const i of list) {
    const n = json.nodes[i];
    const world = parent.clone().multiply(local(n));
    places.set(n.name, world);
    const names = [...parents, n.name ?? ''];
    if (n.mesh !== undefined)
      for (const p of json.meshes[n.mesh].primitives)
        shapes.push({ name: n.name ?? '', parents: names, world, material: json.materials[p.material]?.name ?? '', position: values(p.attributes.POSITION), normal: values(p.attributes.NORMAL), uv: p.attributes.TEXCOORD_1 === undefined ? undefined : values(p.attributes.TEXCOORD_1), index: values(p.indices) });
    walk(n.children ?? [], world, names);
  }
})(json.scenes[json.scene ?? 0].nodes, new Matrix4(), []);

/** How much light the occlusion image lets through at a point (its UVs count from the top left). */
function lightAt(uv, i) {
  const x = Math.min(shade.width - 1, Math.max(0, Math.round(uv[i * 2] * shade.width - 0.5)));
  const y = Math.min(shade.height - 1, Math.max(0, Math.round(uv[i * 2 + 1] * shade.height - 0.5)));
  return shade.data[(y * shade.width + x) * 4] / 255;
}

// ---------------------------------------------------------------- our frame

/** The size of the game's car: axles 2.68 m apart, and not wider than a lane allows. */
const SCALE = new Vector3(0.868, 0.958, 0.958);
const front = new Vector3().setFromMatrixPosition(places.get('WheelFrontL'));
const rear = new Vector3().setFromMatrixPosition(places.get('WheelRearL'));
const middle = (front.z + rear.z) / 2;
/** From the file's frame to ours: the middle between the axles at z 0. */
const FRAME = new Matrix4().makeScale(SCALE.x, SCALE.y, SCALE.z).multiply(new Matrix4().makeTranslation(0, 0, -middle));

/** Colours all points alike, with the light that reaches each: in the colour, or beside it (alpha) on what shines. */
function colourPoints(g, colour, shiny, light) {
  // (a file has linear colours at its points)
  const linear = [16, 8, 0].map((k) => ((colour >> k) & 255) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const count = g.getAttribute('position').count;
  const list = new Uint8Array(count * 4);
  for (let k = 0; k < count; k++) {
    const l = light ? light[k] : 1;
    linear.forEach((c, j) => (list[k * 4 + j] = Math.round(255 * Math.min(1, Math.max(0.0035, c * (shiny ? 1 : l))))));
    list[k * 4 + 3] = shiny ? Math.round(255 * l) : 255;
  }
  g.setAttribute('color', new BufferAttribute(list, 4, true));
  g.userData.shiny = shiny;
  return g;
}

/** A shape in our frame with fewer triangles. `at`: where it is in the file's frame. */
function shape(s, at, error, target = 0) {
  const matrix = FRAME.clone().multiply(at);
  const normals = new Matrix4().copy(matrix).invert().transpose();
  const flip = matrix.determinant() < 0;
  const count = s.position.length / 3;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const v = new Vector3();
  for (let i = 0; i < count; i++) {
    v.set(s.position[i * 3], s.position[i * 3 + 1], s.position[i * 3 + 2]).applyMatrix4(matrix).toArray(position, i * 3);
    v.set(s.normal[i * 3], s.normal[i * 3 + 1], s.normal[i * 3 + 2]).transformDirection(normals).toArray(normal, i * 3);
  }
  const index = new Uint32Array(s.index);
  if (flip) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  const [less] = MeshoptSimplifier.simplifyWithAttributes(index, position, 3, normal, 3, Array(3).fill(s.material.startsWith('Paint') ? 0.08 : 0.012), null, Math.max(3, Math.floor((index.length / 3) * target) * 3), error / DETAIL, ['ErrorAbsolute', 'Prune', ...(s.material.startsWith('Paint') || s.material === 'Glass' ? ['LockBorder'] : [])]);
  // only the points that are left
  const place = new Map();
  for (const i of less) if (!place.has(i)) place.set(i, place.size);
  const [ours, colour] = LOOK[s.material];
  const shiny = ['paint', 'gloss', 'metal'].includes(ours);
  const g = new BufferGeometry();
  const pick = (from, size, Type = Float32Array) => { const list = new Type(place.size * size); for (const [i, k] of place) for (let c = 0; c < size; c++) list[k * size + c] = from[i * size + c]; return list; };
  g.setAttribute('position', new BufferAttribute(pick(position, 3), 3));
  g.setAttribute('normal', new BufferAttribute(pick(normal, 3), 3));
  if (shiny || colour !== undefined) {
    const light = Float32Array.from(place.keys(), (i) => (s.uv && !shiny ? lightAt(s.uv, i) : 1));
    colourPoints(g, colour ?? 0xffffff, shiny, light);
  }
  g.setIndex(new BufferAttribute(Uint32Array.from(less, (i) => place.get(i)), 1));
  return { ours, g, triangles: less.length / 3 };
}

const counts = {};
const body = new MakeNode('body', new Vector3());
function put(node, s, at, error, target) {
  const { ours, g, triangles } = shape(s, at, error, target);
  if (!triangles) return;
  node.surface(ours, g);
  const key = `${node.name.startsWith('wheel') ? 'wheels' : 'body'} ${ours}`;
  counts[key] = (counts[key] ?? 0) + triangles;
  if (process.env.PARTS) console.log(`${String(triangles).padStart(6)} of ${String(s.index.length / 3).padStart(6)} ${s.name} ${s.material}`);
}

/** A tyre around the x axis: a flat tread with two grooves, round shoulders and a side that goes in to the rim. */
function tyreOf(r, width) {
  const w = width / 2;
  const groove = (x) => [[x - 0.007, r], [x - 0.005, r - 0.007], [x + 0.005, r - 0.007], [x + 0.007, r]];
  const half = [[w * 0.9, r * 0.795], [w, r * 0.865], [w * 0.975, r * 0.95], [w * 0.86, r * 0.995]];
  const profile = [...half.map(([x, y]) => [-x, y]), ...groove(-w * 0.3), ...groove(w * 0.3), ...half.toReversed()];
  const g = new LatheGeometry(profile.map(([x, y]) => new Vector2(y, x)), 40).rotateZ(-Math.PI / 2);
  g.deleteAttribute('uv');
  // the grooves and the inner edge are darker than the rubber
  const p = g.getAttribute('position');
  return colourPoints(g, 0x232324, false, Float32Array.from({ length: p.count }, (_, i) => { const d = Math.hypot(p.getY(i), p.getZ(i)); return Math.abs(p.getX(i)) < w * 0.8 && d < r - 0.004 ? 0.35 : d < r * 0.81 ? 0.45 : 1; }));
}

const isWheel = (s) => s.parents.some((n) => /^Wheel(Front|Rear)[LR]$/.test(n));
for (const s of shapes) {
  if (isWheel(s) || LEFT_OUT.test(s.name) || !LOOK[s.material]) continue;
  put(body, s, s.world, LOOK[s.material][2] * (COARSE[s.name] ?? 1));
}

// all four wheels are the rear ones, which stand straight in the file; the calipers do not turn and stay with the body
const wheels = [];
for (const [side, x] of [['L', 1], ['R', -1]]) {
  const from = shapes.filter((s) => s.parents.includes(`WheelRear${side}`));
  const hub = new Vector3().setFromMatrixPosition(places.get(`WheelRear${side}`));
  // (their tyres have few sides and give only the size of ours)
  const tyre = from.filter((s) => s.material.startsWith('Tire'));
  const box = [Infinity, -Infinity];
  for (const s of tyre) for (let i = 0; i < s.position.length; i += 3) { const p = new Vector3(s.position[i], s.position[i + 1], s.position[i + 2]).applyMatrix4(s.world); box[0] = Math.min(box[0], p.y); box[1] = Math.max(box[1], p.y); }
  const height = (box[0] + box[1]) / 2;
  for (const [end, z, wide] of [['front', front.z, 0], ['rear', rear.z, 0]]) {
    const shift = new Matrix4().makeTranslation(x * wide, 0, z - hub.z);
    const at = new Vector3(hub.x + x * wide, height, z).applyMatrix4(FRAME);
    const node = new MakeNode(`wheel-${end}-${side === 'L' ? 'left' : 'right'}`, at);
    for (const s of from) if (LOOK[s.material]) put(s.material === 'Brake' ? body : node, s, shift.clone().multiply(s.world), LOOK[s.material][2]);
    node.surface('tyre', tyreOf((height * SCALE.y), 0.27).translate(at.x, at.y, at.z));
    wheels.push(node);
  }
}
const seat = new MakeNode('seat', new Vector3(0.36, 0.42, -0.1));

// ---------------------------------------------------------------- the light across the rear

/** The whole car as it is in the file, without glass and wheels: what rays hit. */
const solid = (() => {
  const list = shapes.filter((s) => !isWheel(s) && s.material !== 'Glass' && !LEFT_OUT.test(s.name)).map((s) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(s.position), 3));
    g.setIndex(new BufferAttribute(new Uint32Array(s.index), 1));
    return g.applyMatrix4(FRAME.clone().multiply(s.world));
  });
  return new MeshBVH(mergeGeometries(list));
})();
{
  const HALF = 0.7;
  const points = [];
  for (let i = 0; i <= 36; i++) {
    const x = -HALF + (2 * HALF * i) / 36;
    // (a flat smile, thinner towards its ends)
    const [y, thick] = [0.735 + 0.03 * (x / HALF) ** 2, 0.016 * (1 - 0.6 * Math.abs(x / HALF) ** 4)];
    const hit = (h) => solid.raycastFirst(new Ray(new Vector3(x, h, -3), new Vector3(0, 0, 1)), DoubleSide)?.point ?? new Vector3(x, h, -1.9);
    points.push([hit(y - thick), hit(y + thick)]);
  }
  const strip = (out, material, grow) => {
    const position = points.flatMap(([a, b]) => { const up = b.clone().sub(a).normalize().multiplyScalar(grow); return [a.clone().sub(up), b.clone().add(up)].flatMap((p) => [p.x, p.y, p.z - out]); });
    const index = points.slice(1).flatMap((_, i) => [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2]);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
    g.setIndex(index);
    g.computeVertexNormals();
    if (g.getAttribute('normal').getZ(2) > 0) { g.setIndex(index.map((_, i) => index[i - (i % 3) + [0, 2, 1][i % 3]])); g.computeVertexNormals(); }
    body.surface(material, material === 'gloss' ? colourPoints(g, 0x141517, true) : g);
  };
  strip(0.004, 'gloss', 0.011);
  strip(0.008, 'taillight', 0);
}

// ---------------------------------------------------------------- the driver

/** Someone at the wheel, seen through dark glass: a head with hair, a shirt, and arms that hold the wheel. */
{
  const X = 0.335;
  const SHIRT = 0x39424e, SKIN = 0xb98263, HAIR = 0x2a1f18;
  const person = (g, colour) => body.surface('dull', colourPoints(g.deleteAttribute('uv'), colour, false));
  const back = 0.3;
  // the trunk, leaning back
  person(loft({ from: 0, to: 0.5, half: curve([[0, 0.14], [0.25, 0.165], [0.42, 0.19], [0.5, 0.08]]), bottom: curve([[0, -0.09], [0.3, -0.1], [0.5, -0.045]]), top: curve([[0, 0.1], [0.3, 0.115], [0.5, 0.045]]), round: 0.8 }, 10, 14).rotateX(-Math.PI / 2 - back).translate(X, 0.32, -0.22), SHIRT);
  person(new SphereGeometry(1, 14, 10).scale(0.078, 0.112, 0.098).translate(X, 0.905, -0.345), SKIN);
  person(new SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.086, 0.115, 0.108).rotateX(-0.42).translate(X, 0.918, -0.357), HAIR);
  const limb = (a, b, r0, r1, colour) => {
    const d = b.clone().sub(a);
    const g = loft({ from: 0, to: d.length(), half: (z) => r0 + ((r1 - r0) * z) / d.length(), bottom: (z) => -(r0 + ((r1 - r0) * z) / d.length()), top: (z) => r0 + ((r1 - r0) * z) / d.length(), round: 1 }, 3, 8);
    person(g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), d.normalize())).translate(a.x, a.y, a.z), colour);
  };
  for (const s of [-1, 1]) {
    const [shoulder, elbow, hand] = [new Vector3(X + s * 0.17, 0.73, -0.31), new Vector3(X + s * 0.235, 0.53, -0.06), new Vector3(X + s * 0.13, 0.66, 0.16)];
    limb(shoulder, elbow, 0.052, 0.042, SHIRT);
    limb(elbow, hand, 0.04, 0.03, SKIN);
    person(new SphereGeometry(0.042, 8, 6).translate(hand.x, hand.y, hand.z), SKIN);
  }
}

// ---------------------------------------------------------------- how much light reaches each point

/** Of `RAYS` rays from a point, spread as dull surfaces take light, how many leave the car within `FAR` m; the ground stops the lower ones by its own shade in the game. */
{
  const [RAYS, FAR] = [72, 0.7];
  const spread = Array.from({ length: RAYS }, (_, i) => { const r = Math.sqrt((i + 0.5) / RAYS); const a = i * 2.399963; return new Vector3(r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)); });
  const [z, turn, ray, n] = [new Vector3(0, 0, 1), new Quaternion(), new Ray(), new Vector3()];
  for (const list of [body.shapes.get('paint'), body.shapes.get('gloss')])
    for (const g of list ?? []) {
      const [p, m, c] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('color')];
      for (let i = 0; i < p.count; i++) {
        n.fromBufferAttribute(m, i);
        turn.setFromUnitVectors(z, n);
        let open = 0;
        for (const s of spread) {
          ray.direction.copy(s).applyQuaternion(turn);
          ray.origin.fromBufferAttribute(p, i).addScaledVector(n, 0.006);
          const hit = solid.raycastFirst(ray, DoubleSide, 0, FAR);
          open += hit ? hit.distance / FAR * 0.6 : 1;
        }
        c.setW(i, Math.min(1, (open / RAYS) * 1.08));
      }
    }
}

const file = writeGlb([body, ...wheels, seat], materials, 'tools/object/vehicles/ghepardo.mjs');
writeFileSync(out, file);
console.log(counts, Object.values(counts).reduce((a, b) => a + b), 'triangles', (file.length / 1024).toFixed(0), 'KB');
