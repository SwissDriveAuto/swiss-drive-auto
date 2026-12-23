/**
 * The rules for a vehicle: the parts that the game turns, the places of the driver, the materials that it knows by name,
 * and a size that fits the shape of the game. Browser-safe.
 *
 * A vehicle is a look only: nothing here, and nothing in the files, says how it drives.
 */
import type { CheckedModel, ModelScene, Vec3 } from './model.ts';
import type { Findings, Rule } from './report.ts';
import { MODEL_GLB, VEHICLES, VEHICLE_MATERIALS, type VehicleType } from './standard.ts';

/** Where the parts of a checked vehicle are, in the frame of its model (the front to +z), m. */
export interface VehicleParts {
  type: VehicleType;
  /** The named parts and places: the number of the node in the file, and where its origin is. */
  parts: Readonly<Record<string, { node: number; at: Vec3 }>>;
  /** For each node with a shape, the part that it moves with; the others belong to the body. */
  partOf: ReadonlyMap<number, string>;
  /** Of the wheels in front and behind, m. */
  radius: { front: number; rear: number };
}

/** How far a wheel may be off: from round, from its axle, and from the ground, m. */
const SLACK = 0.02;
/** Surfaces in the scene: the game draws the whole vehicle as few as it can, but it must join them first. */
const MAX_SURFACES = 300;

const m = (v: number): string => `${+v.toFixed(2)} m`;
const between = (v: number, [min, max]: readonly [number, number]): boolean => v >= min && v <= max;
const range = ([min, max]: readonly [number, number]): string => `${min} to ${max} m`;

/** The parts of the vehicle, when all of them are right. */
export function checkVehicle({ facts, scene }: CheckedModel, type: VehicleType, out: Findings): VehicleParts | undefined {
  const before = out.problems.length;
  const bad = (rule: Rule, where: string, problem: string, fix: string): void => out.problem(rule, where && `${MODEL_GLB}: ${where}`, problem, fix);
  const rules = VEHICLES[type];

  const size = { width: facts.max[0] - facts.min[0], length: facts.max[2] - facts.min[2], height: facts.max[1] };
  for (const k of ['width', 'length', 'height'] as const)
    if (!between(size[k], rules.size[k])) bad('vehicle-size', k, `it has ${m(size[k])}`, `A ${type === 'car' ? 'car' : 'motorbike'} must have ${range(rules.size[k])}, so that it fits the shape that the game uses for collisions.`);
  if (facts.min[1] < -2 * SLACK) bad('vehicle-size', 'the ground', `it goes ${m(-facts.min[1])} into the ground`, 'Put the wheels on the ground, at height 0, and nothing under them.');
  if (scene.surfaces.length > MAX_SURFACES) bad('geometry', 'the scene', `it has ${scene.surfaces.length} surfaces, more than ${MAX_SURFACES}`, 'Join the shapes of one part that have the same material.');

  const parts = findParts(scene, type, bad);
  const partOf = new Map<number, string>();
  const nameOf = new Map(Object.entries(parts).map(([name, p]) => [p.node, name]));
  for (const { node } of scene.surfaces) {
    for (let n: number | undefined = node; n !== undefined; n = scene.nodes.get(n)!.parent) {
      const name = nameOf.get(n);
      if (!name || Object.hasOwn(rules.places, name)) continue;
      partOf.set(node, name);
      break;
    }
  }
  const boxes = new Map<string, { min: Vec3; max: Vec3 }>();
  for (const s of scene.surfaces) {
    const name = partOf.get(s.node) ?? 'body';
    const box = boxes.get(name);
    boxes.set(name, box ? { min: box.min.map((v, k) => Math.min(v, s.min[k]!)) as Vec3, max: box.max.map((v, k) => Math.max(v, s.max[k]!)) as Vec3 } : s);
  }
  if (!boxes.has('body')) bad('part', 'the body', 'it has no shape', 'Everything that is not a wheel or another moving part is the body.');
  for (const name of rules.parts) if (parts[name] && !boxes.has(name)) bad('part', name, 'it has no shape', 'Give this name to the shape itself, or to the node over its shapes.');
  checkMaterials(scene, partOf, bad);
  if (out.problems.length > before) return undefined;

  const radius = checkWheels(parts, boxes, type, bad);
  for (const [name, [side, up, front]] of Object.entries(rules.places)) {
    const [x, y, z] = parts[name]!.at;
    if (!between(Math.abs(x), side) || !between(y, up) || !between(z, front)) bad('part', name, `it is at x ${m(x)}, y ${m(y)}, z ${m(z)}`, `Put it ${side[1] > 0.1 ? `${range(side)} to one side` : 'in the middle'}, ${range(up)} over the ground, and at z ${range(front)}.`);
  }
  if (type === 'bike') checkSteering(parts, bad);
  return out.problems.length > before ? undefined : { type, parts, partOf, radius };
}

type Bad = (rule: Rule, where: string, problem: string, fix: string) => void;
type Parts = Record<string, { node: number; at: Vec3 }>;

function findParts(scene: ModelScene, type: VehicleType, bad: Bad): Parts {
  const { parts, optional, places } = VEHICLES[type];
  const found: Parts = {};
  const needed = [...parts, ...Object.keys(places)];
  for (const name of [...needed, ...optional]) {
    const nodes = [...scene.nodes].filter(([, n]) => n.name === name);
    if (nodes.length > 1) bad('part', name, `${nodes.length} nodes have this name`, 'Give the name to one of them only.');
    else if (nodes.length) found[name] = { node: nodes[0]![0], at: nodes[0]![1].at };
    else if (needed.includes(name)) bad('part', name, 'it is missing', Object.hasOwn(places, name) ? `Add an empty node with exactly this name (docs/make-a-vehicle.md): ${name}.` : `Give this part its own node with exactly this name: ${name}.`);
  }
  return found;
}

function checkMaterials(scene: ModelScene, partOf: ReadonlyMap<number, string>, bad: Bad): void {
  for (const name of [...VEHICLE_MATERIALS.needed, ...VEHICLE_MATERIALS.optional]) {
    const materials = scene.materials.flatMap((mat, i) => (mat.name === name ? [i] : []));
    if (materials.length > 1) bad('paint', `material "${name}"`, `${materials.length} materials have this name`, 'Make one material of them.');
    else if (!scene.surfaces.some((s) => s.material !== undefined && materials.includes(s.material))) {
      if ((VEHICLE_MATERIALS.needed as readonly string[]).includes(name)) bad('paint', `material "${name}"`, 'no surface has this material', { paint: 'Give it to the painted parts: the player chooses their colour.', headlight: 'Give it to the lamps in front.', taillight: 'Give it to the lamps behind: they shine at night and when the vehicle brakes.' }[name as (typeof VEHICLE_MATERIALS.needed)[number]]);
    } else if (name === 'paint' && scene.materials[materials[0]!]!.image) bad('paint', 'material "paint"', 'it has an image', 'Use a plain colour: the game puts the colour of the player in its place. Stripes get a material of their own.');
  }
  const wheel = scene.surfaces.find((s) => partOf.get(s.node)?.startsWith('wheel-') && ['headlight', 'taillight'].includes(scene.materials[s.material ?? -1]?.name ?? ''));
  if (wheel) bad('paint', partOf.get(wheel.node)!, 'a wheel has a lamp', 'Give the lamp to the body, or to "steering".');
}

function checkWheels(parts: Parts, boxes: ReadonlyMap<string, { min: Vec3; max: Vec3 }>, type: VehicleType, bad: Bad): VehicleParts['radius'] {
  const rules = VEHICLES[type];
  const names = rules.parts.filter((n) => n.startsWith('wheel-'));
  const radius = { front: 0, rear: 0 };
  for (const name of names) {
    const { at } = parts[name]!;
    const { min, max } = boxes.get(name)!;
    const [high, long] = [max[1] - min[1], max[2] - min[2]];
    const r = high / 2;
    const [y, z] = [(min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    if (Math.abs(high - long) > 2 * SLACK) bad('wheel', name, `it is ${m(high)} high and ${m(long)} long`, 'A wheel is round, and looks to the side. Only what turns with it belongs to this part.');
    else if (Math.abs(y - at[1]) > SLACK || Math.abs(z - at[2]) > SLACK) bad('wheel', name, `its origin is ${m(Math.hypot(y - at[1], z - at[2]))} beside its middle`, 'Put the origin of the wheel on its axle, or it does not turn round (Blender: Object, Set Origin, Origin to Geometry).');
    else if (!between(r, rules.radius)) bad('wheel', name, `its radius is ${m(r)}`, `Give it a radius of ${range(rules.radius)}.`);
    else if (Math.abs(min[1]) > SLACK) bad('wheel', name, `it stands ${m(Math.abs(min[1]))} ${min[1] > 0 ? 'over' : 'under'} the ground`, 'Put all wheels on the ground, at height 0.');
    const front = name.includes('front');
    if (front !== at[2] > 0) bad('wheel', name, `it is ${front ? 'behind' : 'in front of'} the middle`, 'The front of the model looks to +z.');
    if (type === 'bike' ? Math.abs(at[0]) > SLACK : name.endsWith('left') !== at[0] > 0) bad('wheel', name, `it is at x ${m(at[0])}`, type === 'bike' ? 'Put both wheels in the middle, at x 0.' : 'Left and right are those of the driver: left is +x.');
    radius[front ? 'front' : 'rear'] = r;
  }
  const z = (side: string): number[] => names.filter((n) => n.includes(side)).map((n) => parts[n]!.at[2]);
  const [front, rear] = [z('front'), z('rear')];
  const base = front[0]! - rear[0]!;
  if (!between(base, rules.wheelbase)) bad('wheel', 'the wheels', `the axles are ${m(base)} apart`, `Put them ${range(rules.wheelbase)} apart.`);
  if (type === 'car')
    for (const end of ['front', 'rear']) {
      const [l, r] = [parts[`wheel-${end}-left`]!.at, parts[`wheel-${end}-right`]!.at];
      if (Math.abs(l[0] + r[0]) > 2 * SLACK || Math.abs(l[2] - r[2]) > 2 * SLACK || Math.abs(l[1] - r[1]) > SLACK) bad('wheel', `the ${end} wheels`, 'they are not opposite each other', 'Put the left and the right wheel at the same height and z, and equally far from the middle.');
    }
  return radius;
}

/** The bars turn about the line from the front axle to the origin of `steering`: it must lean back like a fork. */
function checkSteering(parts: Parts, bad: Bad): void {
  const [axle, head] = [parts['wheel-front']!.at, parts.steering!.at];
  const [up, back] = [head[1] - axle[1], axle[2] - head[2]];
  const lean = (Math.atan2(back, up) * 180) / Math.PI;
  if (Math.abs(head[0]) > SLACK || !between(up, [0.35, 0.9]) || !between(lean, [10, 40])) bad('part', 'steering', `its origin is ${m(up)} over the front axle, and the line between them leans back by ${Math.round(lean)}°`, 'Put its origin in the middle of the steering head: 0.35 to 0.9 m over the front axle, on the line of the fork, which leans back by 10 to 40°.');
}
