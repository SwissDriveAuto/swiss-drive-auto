/**
 * A vehicle from a model file (docs/make-a-vehicle.md): checked, read, and made into a look of the car (car.ts) or of
 * the motorbike (bike-model.ts). The file is a stranger's: the check of the object kit reads its bytes first, and only a
 * good one reaches the loader. The names and numbers of the nodes come from the check, never from the loader.
 *
 * Only the look comes from the file. How a vehicle drives is in vehicle.ts and bike.ts, which know nothing of this.
 */
import { BufferAttribute, BufferGeometry, Matrix4, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, Vector3, type Color, type Group, type Material, type Mesh, type MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { checkFiles, LICENCE_TXT, MODEL_GLB, OBJECT_JSON, type ObjectFile, type VehicleParts } from '../../tools/object/check.ts';
import { FOREARM, UPPER_ARM, type BikeDesign } from './bike-model.ts';
import { roadRider } from './bike-naked.ts';
import type { CarDesign } from './car.ts';
import { mirrorSky } from './sky-mirror.ts';
import { PAINT } from './vehicle-paint.ts';

/** A vehicle that can be shown. */
export type VehicleLook = { kind: 'car'; design: CarDesign } | { kind: 'bike'; design: BikeDesign };

/** What one part shows with one material: in the vehicle's own frame, with the origin of the part at 0. */
interface Piece {
  part: string;
  material: MeshStandardMaterial;
  geometry: BufferGeometry;
}

/** Checks the two files of a vehicle and reads them. Throws with the first problem of the check. */
export async function readVehicle(json: Uint8Array, glb: Uint8Array): Promise<{ object: ObjectFile; look: VehicleLook }> {
  // (some licences ask for their text beside the file: that is a matter of whoever passes the vehicle on, not of showing it)
  const { problems, object, vehicle } = checkFiles(new Map([[OBJECT_JSON, json], [MODEL_GLB, glb], [LICENCE_TXT, new Uint8Array()]]));
  const problem = problems[0];
  if (problem) throw new Error(`${problem.where}: ${problem.problem}`);
  if (!object || !vehicle) throw new Error('it is not a vehicle');
  const pieces = await readPieces(glb, vehicle);
  return { object, look: vehicle.type === 'car' ? { kind: 'car', design: carDesign(vehicle, pieces) } : { kind: 'bike', design: bikeDesign(vehicle, pieces) } };
}

// ---------------------------------------------------------------- reading

/** The front of a file looks to +z, that of the game's vehicles to −z. */
const TURN = new Matrix4().makeRotationY(Math.PI);
const inGame = ([x, y, z]: readonly [number, number, number]): Vector3 => new Vector3(-x, y, -z);

async function readPieces(glb: Uint8Array, { parts, partOf }: VehicleParts): Promise<Piece[]> {
  // (a copy that is exactly the file: the bytes may be a part of a larger buffer)
  const gltf = await new GLTFLoader().parseAsync(glb.slice().buffer, '');
  gltf.scene.updateMatrixWorld(true);
  const lists = new Map<string, Map<MeshStandardMaterial, { mesh: Mesh; matrix: Matrix4 }[]>>();
  const numbers = gltf.parser.associations;
  gltf.scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    // a node with several surfaces is a group of meshes
    const node = numbers.get(mesh)?.nodes ?? (mesh.parent ? numbers.get(mesh.parent)?.nodes : undefined);
    const part = (node === undefined ? undefined : partOf.get(node)) ?? 'body';
    const at = part === 'body' ? new Vector3() : inGame(parts[part]!.at);
    const matrix = new Matrix4().makeTranslation(-at.x, -at.y, -at.z).multiply(TURN).multiply(mesh.matrixWorld);
    const byMaterial = lists.get(part) ?? new Map<MeshStandardMaterial, { mesh: Mesh; matrix: Matrix4 }[]>();
    lists.set(part, byMaterial);
    const material = mesh.material as MeshStandardMaterial;
    byMaterial.set(material, [...(byMaterial.get(material) ?? []), { mesh, matrix }]);
  });
  const pieces: Piece[] = [];
  for (const [part, byMaterial] of lists)
    for (const [material, meshes] of byMaterial) {
      const baked = meshes.map(({ mesh, matrix }) => bake(mesh.geometry, matrix, !!material.map, material.vertexColors));
      const geometry = baked.length > 1 ? mergeGeometries(baked) : baked[0]!;
      if (baked.length > 1) for (const g of baked) g.dispose();
      pieces.push({ part, material, geometry });
    }
  return pieces;
}

/** The geometry moved by `matrix`, with the numbers that its material needs and no others, so that it can be merged. */
function bake(from: BufferGeometry, matrix: Matrix4, uv: boolean, colours: boolean): BufferGeometry {
  const g = new BufferGeometry();
  const take = (name: string, size: number, fill: number): BufferAttribute => {
    const a = from.getAttribute(name);
    const count = from.getAttribute('position').count;
    const out = new Float32Array(count * size).fill(fill);
    if (a) for (let i = 0; i < count; i++) for (let k = 0; k < Math.min(size, a.itemSize); k++) out[i * size + k] = a.getComponent(i, k);
    return new BufferAttribute(out, size);
  };
  g.setAttribute('position', take('position', 3, 0));
  const index = from.index ? Array.from({ length: from.index.count }, (_, i) => from.index!.getX(i)) : Array.from({ length: from.getAttribute('position').count }, (_, i) => i);
  // a mirrored part would show its inside
  if (matrix.determinant() < 0) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2]!, index[i + 1]!];
  g.setIndex(index);
  if (from.getAttribute('normal')) g.setAttribute('normal', take('normal', 3, 0));
  if (uv) g.setAttribute('uv', take('uv', 2, 0));
  if (colours) g.setAttribute('color', take('color', 3, 1));
  g.applyMatrix4(matrix);
  if (!from.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- materials

/** Lit by the file's own lamps while the vehicle brakes. */
const BRAKING = 0xff2a2a;

/**
 * The game's own materials in the file's colours: they are cheaper than the loader's, mirror the sky, and the night
 * lights them as those of the built-in vehicles. New ones each time, since a model disposes its own.
 */
function gameMaterials(tail: (off: number, braking: number) => MeshBasicMaterial): (m: MeshStandardMaterial) => Material {
  const made = new Map<MeshStandardMaterial, Material>();
  const make = (m: MeshStandardMaterial): Material => {
    const colour = m.color.getHex();
    if (m.name === 'taillight') return tail(colour, BRAKING);
    const common = { name: m.name, color: m.color as Color, map: m.map, side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, vertexColors: m.vertexColors };
    if (m.name === 'headlight') return new MeshBasicMaterial(common);
    if (m.name === PAINT) {
      const paint = new MeshPhongMaterial({ ...common, specular: 0x8a8a8a, shininess: 70 });
      mirrorSky(paint, 0.05, 0.75);
      return paint;
    }
    if (m.name === 'glass') {
      const glass = new MeshPhongMaterial({ ...common, specular: 0xa8c4d8, shininess: 120 });
      mirrorSky(glass, 0.12, 0.75);
      return glass;
    }
    // smooth things shine, the others are dull
    const smooth = 1 - m.roughness;
    if (smooth < 0.4) return new MeshLambertMaterial(common);
    return new MeshPhongMaterial({ ...common, specular: new MeshPhongMaterial().specular.setScalar(0.1 + 0.9 * (smooth - 0.4) / 0.6), shininess: 30 + 70 * smooth });
  };
  return (m) => {
    let material = made.get(m);
    if (!material) made.set(m, (material = make(m)));
    return material;
  };
}

/** The colour that the paint has in the file. */
const paintOfPieces = (pieces: readonly Piece[]): number => pieces.find((p) => p.material.name === PAINT)!.material.color.getHex();

// ---------------------------------------------------------------- looks

function carDesign({ parts, radius }: VehicleParts, pieces: readonly Piece[]): CarDesign {
  return {
    paint: paintOfPieces(pieces),
    build(b) {
      const material = gameMaterials(b.tail);
      const groups = new Map<string, Group>([['body', b.body]]);
      for (const name of ['wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right']) {
        const front = name.includes('front');
        const { x, y, z } = inGame(parts[name]!.at);
        groups.set(name, b.wheel(x, y, z, front, front ? radius.front : radius.rear));
      }
      for (const p of pieces) b.add(groups.get(p.part)!, p.geometry, material(p.material));
    },
  };
}

/** The hips over the point of the seat, m. */
const HIPS = 0.06;
/** How far the arms reach when they are bent a little. */
const REACH = (UPPER_ARM + FOREARM) * 0.88;
/** The shoulders in the frame of the back (bike-model.ts). */
const SHOULDER = { x: 0.2, y: 0.5 };

function bikeDesign({ parts, radius }: VehicleParts, pieces: readonly Piece[]): BikeDesign {
  const at = (name: string): Vector3 | undefined => parts[name] && inGame(parts[name].at);
  const [axle, rear, head] = [at('wheel-front')!, at('wheel-rear')!, at('steering')!];
  const rake = Math.atan2(head.z - axle.z, head.y - axle.y);
  // a mark on one side stands for both
  const side = (v: Vector3): Vector3 => v.setX(Math.abs(v.x));
  const grip = side(at('grip')!);
  const seated = at('seat')!.setX(0).add(new Vector3(0, HIPS, 0));
  const pivot = at('swingarm') ?? new Vector3(0, rear.y + 0.12, axle.z + (rear.z - axle.z) * 0.6);
  // in the frame that turns with the bars, whose y goes up along the fork
  const inSteering = new Matrix4().makeRotationX(rake).setPosition(head).invert();
  return {
    paint: paintOfPieces(pieces),
    axles: { front: axle, rear, radius },
    rake,
    fork: axle.distanceTo(head),
    pivot,
    grip: grip.clone().applyMatrix4(inSteering),
    peg: side(at('peg')!),
    seated,
    standing: seated.clone().add(new Vector3(0, 0.26, -0.13)),
    back: new Vector3(0, 0.02, 0.08),
    lean: { seated: leanTo(seated, grip), standing: 0.25, back: -0.2 },
    kneeOut: 0.3,
    toeDown: 0.15,
    build(b) {
      const material = gameMaterials(b.tail);
      const place: Record<string, { group: Group; origin: Vector3 }> = {
        body: { group: b.sprung, origin: new Vector3() },
        'wheel-front': { group: b.front, origin: axle },
        'wheel-rear': { group: b.rear, origin: rear },
        steering: { group: b.steer, origin: head },
        fork: { group: b.slide, origin: at('fork') ?? head },
        swingarm: { group: b.swingarm, origin: pivot },
      };
      for (const p of pieces) {
        const { group, origin } = place[p.part]!;
        // what turns with the bars is in their frame, not upright
        const geometry = group === b.steer || group === b.slide ? p.geometry.clone().applyMatrix4(new Matrix4().makeTranslation(origin.x, origin.y, origin.z).premultiply(inSteering)) : p.geometry;
        b.mesh(group, geometry, material(p.material));
      }
      return roadRider(b);
    },
  };
}

/** How far the back leans forward so that the hands reach the grips. */
function leanTo(hips: Vector3, grip: Vector3): number {
  let lean = 0;
  for (; lean < 0.95; lean += 0.02) {
    const shoulder = new Vector3(SHOULDER.x, hips.y + SHOULDER.y * Math.cos(lean), hips.z - SHOULDER.y * Math.sin(lean));
    if (shoulder.distanceTo(grip) <= REACH) break;
  }
  return lean;
}
