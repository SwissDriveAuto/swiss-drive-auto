/** The rules for vehicles: the vehicles of the game pass, and one broken vehicle for each rule fails. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { testFolder } from '../lib/test-folder.ts';
import { checkFiles, type ObjectReport, type Rule } from './check.ts';
import { checkPath } from './files.ts';
import { VEHICLES, VEHICLE_MATERIALS } from './standard.ts';

const FOLDER = path.resolve(import.meta.dirname, '../../viewer/public/models/vehicles');
const IDS = readdirSync(FOLDER, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
/** Their scripts need files that are not in the repository (see there where to get them). */
const FROM_A_DOWNLOAD = new Set(['ghepardo']);
type Json = Record<string, any>;

const read = (id: string) => ({ fields: JSON.parse(readFileSync(path.join(FOLDER, id, 'object.json'), 'utf8')) as Json, glb: new Uint8Array(readFileSync(path.join(FOLDER, id, 'model.glb'))) });

/** The report for a vehicle whose description or model is changed. */
function changed(id: string, change: (model: Json, fields: Json) => void): ObjectReport {
  const { fields, glb } = read(id);
  const dv = new DataView(glb.buffer, glb.byteOffset);
  const n = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n))) as Json;
  change(json, fields);
  let head = new TextEncoder().encode(JSON.stringify(json));
  head = new TextEncoder().encode(new TextDecoder().decode(head) + ' '.repeat((4 - (head.length % 4)) % 4));
  const rest = glb.subarray(20 + n);
  const out = new Uint8Array(20 + head.length + rest.length);
  out.set(glb.subarray(0, 20));
  out.set(head, 20);
  out.set(rest, 20 + head.length);
  const o = new DataView(out.buffer);
  o.setUint32(8, out.length, true);
  o.setUint32(12, head.length, true);
  return checkFiles(new Map([['object.json', new TextEncoder().encode(JSON.stringify(fields))], ['model.glb', out]]));
}
function breaks(report: ObjectReport, rule: Rule, where: RegExp, problem?: RegExp): void {
  const found = report.problems.find((p) => p.rule === rule && where.test(p.where));
  assert.ok(found, `${rule} ${where}: ${JSON.stringify(report.problems)}`);
  assert.ok(found.fix);
  if (problem) assert.match(found.problem, problem);
  assert.equal(report.vehicle, undefined);
}
const node = (json: Json, name: string): Json => json.nodes.find((n: Json) => n.name === name);
const material = (json: Json, name: string): Json => json.materials.find((m: Json) => m.name === name);

test('the vehicles of the game pass, the list names them, and their scripts make them', async () => {
  const list = JSON.parse(readFileSync(path.join(FOLDER, 'index.json'), 'utf8')) as Json[];
  assert.deepEqual(list.map((v) => v.id).sort(), [...IDS].sort());
  for (const id of IDS) {
    const report = await checkPath(path.join(FOLDER, id));
    assert.deepEqual([report.problems, report.notes], [[], []], id);
    assert.deepEqual(list.find((v) => v.id === id), { id, kind: report.vehicle!.type, name: report.object!.name });
    if (FROM_A_DOWNLOAD.has(id)) continue;
    const file = path.join(testFolder('vehicle-kit-'), 'model.glb');
    execFileSync(process.execPath, [path.join(import.meta.dirname, 'vehicles', `${id}.mjs`), file]);
    assert.ok(readFileSync(file).equals(read(id).glb), `${id}: run its script again`);
  }
});

test('the parts of a vehicle: missing, named twice, without a shape', () => {
  for (const [id, type] of [['marmotta', 'car'], ['lucertola', 'bike']] as const) {
    assert.deepEqual(changed(id, () => {}).problems, []);
    for (const name of [...VEHICLES[type].parts, ...Object.keys(VEHICLES[type].places)]) breaks(changed(id, (j) => (node(j, name).name = 'something')), 'part', new RegExp(name), /missing/);
  }
  breaks(changed('marmotta', (j) => (node(j, 'seat').name = 'wheel-rear-left')), 'part', /wheel-rear-left/, /2 nodes/);
  breaks(changed('marmotta', (j) => delete node(j, 'wheel-rear-left').mesh), 'part', /wheel-rear-left/, /no shape/);
  breaks(changed('marmotta', (j) => (node(j, 'seat').translation = [0.3, 3, 0])), 'part', /seat/);
  breaks(changed('lucertola', (j) => (node(j, 'steering').translation[2] = 0.8)), 'part', /steering/, /leans back/);
  assert.deepEqual(changed('lucertola', (j) => (node(j, 'swingarm').name = 'arm')).problems, [], 'a swingarm is not necessary');
});

test('the wheels: the origin on the axle, on the ground, opposite each other, left is left', () => {
  const move = (name: string, k: number, by: number) => changed('marmotta', (j) => (node(j, name).translation[k] += by));
  breaks(move('wheel-rear-left', 1, 0.1), 'wheel', /wheel-rear-left/, /over the ground/);
  breaks(move('wheel-rear-left', 2, 0.1), 'wheel', /rear wheels/, /opposite/);
  breaks(changed('marmotta', (j) => {
    const [l, r] = [node(j, 'wheel-front-left'), node(j, 'wheel-front-right')];
    [l.name, r.name] = [r.name, l.name];
  }), 'wheel', /wheel-front/);
  // the shape hangs under a node that is beside the axle
  breaks(changed('marmotta', (j) => {
    const w = node(j, 'wheel-front-left');
    j.nodes.push({ name: 'shape', mesh: w.mesh, translation: [0, 0.1, 0] });
    delete w.mesh;
    w.children = [j.nodes.length - 1];
    w.translation[1] -= 0.1;
  }), 'wheel', /wheel-front-left/, /beside its middle/);
  breaks(changed('marmotta', (j) => (node(j, 'wheel-front-left').scale = [1, 0.8, 0.8])), 'wheel', /wheel-front-left/);
});

test('the size, the triangles, the paint and the lamps', () => {
  breaks(changed('marmotta', (j, f) => {
    for (const n of j.nodes) [n.scale, n.translation] = [[1.4, 1.4, 1.4], n.translation.map((v: number) => v * 1.4)];
    for (const k of ['width', 'length', 'height']) f.size[k] *= 1.4;
  }), 'vehicle-size', /length/);
  breaks(changed('marmotta', (j, f) => ((node(j, 'body').translation[1] -= 0.3), (f.size.height -= 0.3))), 'vehicle-size', /ground/);
  const bodies = Array(12).fill(0);
  breaks(changed('marmotta', (j) => bodies.forEach(() => j.nodes.push({ mesh: node(j, 'body').mesh }) && j.scenes[0].nodes.push(j.nodes.length - 1))), 'triangles', /model/);
  for (const name of VEHICLE_MATERIALS.needed) breaks(changed('marmotta', (j) => (material(j, name).name = 'x')), 'paint', new RegExp(name), /no surface/);
  breaks(changed('marmotta', (j) => (material(j, 'amber').name = 'paint')), 'paint', /paint/, /2 materials/);
  breaks(changed('marmotta', (j) => ([material(j, 'rim').name, material(j, 'headlight').name] = ['headlight', 'x'])), 'paint', /wheel/, /lamp/);
});

test('object.json: which vehicle, no shape of its own for collisions, no place', () => {
  breaks(changed('marmotta', (_, f) => delete f.vehicle), 'vehicle', /vehicle/);
  breaks(changed('marmotta', (_, f) => (f.vehicle = 'toString')), 'vehicle', /vehicle/);
  breaks(changed('marmotta', (_, f) => (f.collision = 'box')), 'collision', /collision/);
  breaks(changed('marmotta', (_, f) => (f.kind = 'other')), 'vehicle', /vehicle/);
});

test('the guide has the parts, the places, the materials and the sizes', () => {
  const guide = readFileSync(path.resolve(import.meta.dirname, '../../docs/make-a-vehicle.md'), 'utf8');
  for (const [type, v] of Object.entries(VEHICLES)) {
    for (const name of [...v.parts, ...v.optional, ...Object.keys(v.places), ...VEHICLE_MATERIALS.needed, ...VEHICLE_MATERIALS.optional]) assert.ok(guide.includes(`\`${name}\``), name);
    for (const r of [...Object.values(v.size), v.radius, v.wheelbase]) assert.ok(guide.includes(`${r[0]} to ${r[1]} m`), `${type} ${r}`);
  }
});
