import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import jpeg from 'jpeg-js';
import { Matrix4, Vector3 } from 'three';
import { testFolder } from '../lib/test-folder.ts';
import { ZipFile } from '../lib/zip.ts';
import { buildFurniture, type FurnitureResult } from './furniture.ts';
import { readGlbInfo } from './gltf.ts';
import { openHomeFile } from './home-file.ts';
import { readPng, reduce, smallImage, writePng, type Pixels } from './image.ts';
import { importSh3d, readInputs } from './import-sh3d.ts';
import { run } from './main.ts';
import { parseMtl, parseObj, type MtlMaterial } from './obj.ts';
import { SAMPLE_DIR, SAMPLE_HOME_XML } from './test-helpers.ts';

/** A box from one corner to the opposite one, as OBJ. `from`: points before it. */
function box(from: number, [x0, y0, z0]: number[], [x1, y1, z1]: number[]): string {
  const v = [y0, y1].flatMap((y) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => `v ${x} ${y} ${z}`));
  const f = [[1, 2, 3, 4], [8, 7, 6, 5], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 8, 4], [4, 8, 5, 1]].map((c) => `f ${c.map((i) => i + from).join(' ')}`);
  return [...v, ...f].join('\n');
}
/** 10 wide, 20 high and 30 deep, far from the middle; `mark` is a small box on it: to the front, to the right and at the top. */
const BOX = `mtllib box.mtl\nusemtl body\n${box(0, [100, 5, -3], [110, 25, 27])}\nusemtl mark\n${box(8, [109, 23, 24], [110, 25, 27])}\n`;
const MTL = 'newmtl body\nKd 1 0 0\nnewmtl mark\nKd 0 0 1\n';
const FILES = { '1/box.obj': BOX, '1/box.mtl': MTL };

const LEVELS = `<level id='a' name='Ground' elevation='0' floorThickness='20' height='250'/><level id='b' name='Upper' elevation='280' floorThickness='20' height='250'/>`;
const homeXml = (content: string, levels = LEVELS): string => `<home version='7200'>${levels}<wall id='w' level='a' xStart='0' yStart='0' xEnd='1000' yEnd='0' height='250' thickness='20'/>${content}</home>`;
const piece = (attributes: string, children = ''): string => `<pieceOfFurniture name='Box' level='a' model='1/box.obj' x='300' y='200' width='100' depth='60' height='80' ${attributes}>${children}</pieceOfFurniture>`;

function sh3d(xml: string, files: Record<string, string | Uint8Array> = FILES): string {
  const file = path.join(testFolder('vt-sh3d-'), 'home.sh3d');
  writeFileSync(file, zipSync({ 'Home.xml': strToU8(xml), ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])) }));
  return file;
}
function furnish(content: string, files?: Record<string, string | Uint8Array>, levels?: string): FurnitureResult {
  const result = importSh3d(readInputs([sh3d(homeXml(content, levels), files)]), { floorHeight: 2.8, slabThickness: 0.25, anchor: { lv95_e: 2600000, lv95_n: 1200000 } });
  const made = buildFurniture(result.furniture, result.plan);
  return { ...made, leftOut: [...result.leftOut, ...made.leftOut] };
}

/** The corners in the house, of all pieces or those with this colour. */
function corners(glb: Uint8Array): { p: Vector3; color?: number[]; uv?: number[]; node: number }[] {
  const { json } = readGlbInfo(glb) as { json: any };
  const bin = 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true) + 8;
  const read = (index: number): number[][] => {
    const a = json.accessors[index];
    const start = glb.byteOffset + bin + json.bufferViews[a.bufferView].byteOffset;
    const size = Number(a.type.slice(3));
    const all = a.componentType === 5126 ? new Float32Array(glb.buffer.slice(start, start + a.count * size * 4)) : new Uint8Array(glb.buffer.slice(start, start + a.count * size));
    return Array.from({ length: a.count }, (_, i) => [...all.slice(i * size, (i + 1) * size)]);
  };
  return json.nodes.flatMap((n: any, node: number) => {
    const { attributes } = json.meshes[n.mesh].primitives[0];
    const m = new Matrix4().fromArray(n.matrix);
    const color = attributes.COLOR_0 === undefined ? undefined : read(attributes.COLOR_0);
    const uv = attributes.TEXCOORD_0 === undefined ? undefined : read(attributes.TEXCOORD_0);
    return read(attributes.POSITION).map((p, i) => ({ p: new Vector3(...p).applyMatrix4(m), color: color?.[i], uv: uv?.[i], node }));
  });
}
const BLUE = [0, 0, 255, 255];
/** `[x from, x to, y from, y to, z from, z to]` in metres, rounded to a millimetre. */
function extent(glb: Uint8Array | undefined, color?: number[]): number[] {
  assert.ok(glb, 'there is furniture');
  const points = corners(glb).filter((c) => !color || String(c.color) === String(color)).map((c) => c.p.toArray());
  return [0, 1, 2].flatMap((k) => [Math.min, Math.max].map((f) => Math.round(f(...points.map((p) => p[k]!)) * 1000) / 1000 || 0));
}
const nodesOf = (r: FurnitureResult): any[] => (readGlbInfo(r.glb!) as { json: any }).json.nodes;

describe('furniture: place, size and turn', () => {
  it('fits the model into the box of the piece, wherever its own middle is', () => {
    const { glb, pieces, triangles } = furnish(piece(`elevation='50'`));
    assert.deepEqual([pieces, triangles], [1, 24]);
    assert.deepEqual(extent(glb), [2.5, 3.5, 0.5, 1.3, 1.7, 2.3]);
    // 1 of 10 wide, 2 of 20 high, 3 of 30 deep
    assert.deepEqual(extent(glb, BLUE), [3.4, 3.5, 1.22, 1.3, 2.24, 2.3], 'the front is down on the plan, the right is right');
  });

  it('turns to the right on the plan', () => {
    const { glb } = furnish(piece(`angle='1.5707963268'`));
    assert.deepEqual(extent(glb), [2.7, 3.3, 0, 0.8, 1.5, 2.5]);
    assert.deepEqual(extent(glb, BLUE), [2.7, 2.76, 0.72, 0.8, 2.4, 2.5], 'the front looks to the left of the plan, its right side is down');
  });

  it('mirrors left and right, before it turns', () => {
    assert.deepEqual(extent(furnish(piece(`modelMirrored='true'`)).glb, BLUE), [2.5, 2.6, 0.72, 0.8, 2.24, 2.3]);
    assert.deepEqual(extent(furnish(piece(`modelMirrored='true' angle='1.5707963268'`)).glb, BLUE), [2.7, 2.76, 0.72, 0.8, 1.5, 1.6]);
  });

  it('turns a model that was made lying down, and fits it after that', () => {
    // y' = z, z' = -y: the front goes up, the top goes to the back
    const { glb } = furnish(piece(`modelRotation='1 0 0 0 0 1 0 -1 0'`));
    assert.deepEqual(extent(glb), [2.5, 3.5, 0, 0.8, 1.7, 2.3]);
    assert.deepEqual(extent(glb, BLUE), [3.4, 3.5, 0.72, 0.8, 1.7, 1.76]);
  });

  it('tilts a piece, which then stands on its elevation with its new height', () => {
    // pitch: the front goes up and the top to the back; 60 deep becomes 60 high
    const pitched = furnish(piece(`elevation='10' pitch='1.5707963268'`)).glb;
    assert.deepEqual(extent(pitched), [2.5, 3.5, 0.1, 0.7, 1.6, 2.4]);
    assert.deepEqual(extent(pitched, BLUE), [3.4, 3.5, 0.64, 0.7, 1.6, 1.68]);
    // roll: the right goes down and the top to the right; 100 wide becomes 100 high
    const rolled = furnish(piece(`roll='1.5707963268'`)).glb;
    assert.deepEqual(extent(rolled), [2.6, 3.4, 0, 1, 1.7, 2.3]);
    assert.deepEqual(extent(rolled, BLUE), [3.32, 3.4, 0, 0.1, 2.24, 2.3]);
    assert.deepEqual(extent(furnish(piece(`roll='1.5707963268' horizontallyRotatable='false'`)).glb), [2.5, 3.5, 0, 0.8, 1.7, 2.3], 'not when the piece cannot tilt');
  });

  it('takes the floor of the group, but not its place and turn: those of the pieces are already in the house', () => {
    const inner = `<pieceOfFurniture name='Box' model='1/box.obj' x='300' y='200' width='100' depth='60' height='80'/>`;
    const group = (more: string, content: string) => `<furnitureGroup name='G' x='900' y='900' angle='1' elevation='70' width='1' depth='1' height='1' modelMirrored='true' ${more}>${content}</furnitureGroup>`;
    const { glb } = furnish(group(`level='b'`, group('', inner)));
    assert.deepEqual(extent(glb), [2.5, 3.5, 2.8, 3.6, 1.7, 2.3]);
    assert.deepEqual(extent(glb, BLUE).slice(0, 2), [3.4, 3.5]);
    assert.match(furnish(group(`level='b' visible='false'`, group('', inner))).leftOut[0]!.reason, /hidden/);
  });

  it('shows lights and shelves, and leaves out what is hidden', () => {
    const { pieces, leftOut } = furnish(['light', 'shelfUnit'].map((t) => piece('').replaceAll('pieceOfFurniture', t)).join('') + piece(`visible='false'`) + piece(`level='c'`).replace(`level='a' `, ''), FILES, `${LEVELS}<level id='c' name='C' elevation='560' floorThickness='20' height='250' viewable='false'/>`);
    assert.equal(pieces, 2);
    assert.deepEqual(leftOut.map((l) => l.reason).sort(), ['it is hidden in the drawing', 'its floor is switched off in the drawing']);
  });

  it('does not show stairs and roofs a second time', () => {
    const { pieces, leftOut } = furnish(piece(`staircaseCutOutShape='M0,0 v1 h1 v-1 z'`) + piece('').replace(`name='Box'`, `name='Roof'`).replace(`width='100' depth='60'`, `width='900' depth='900'`));
    assert.deepEqual([pieces, leftOut], [0, []]);
  });
});

describe('furniture: looks', () => {
  const colours = (r: FurnitureResult): string[] => [...new Set(corners(r.glb!).map((c) => String(c.color)))].sort();

  it('paints the whole piece, or one material by its name', () => {
    assert.deepEqual(colours(furnish(piece(`color='FF00FF00'`))), ['0,255,0,255']);
    assert.deepEqual(colours(furnish(piece('', `<material name='mark' color='FF00FF00'/>`))), ['0,255,0,255', '255,0,0,255']);
    assert.deepEqual(colours(furnish(piece('', `<material name='shown name' key='mark' color='FF00FF00'/><material name='body' color='00FF00FF'/>`))), ['0,255,0,255'], 'a colour without any strength hides the part');
    assert.deepEqual(colours(furnish(piece(`color='FF00FF00' texturable='false'`))), ['0,0,255,255', '255,0,0,255']);
  });

  it('makes glass see-through, and shows both sides when the piece asks for it', () => {
    const glass = { ...FILES, '1/box.mtl': MTL.replace('Kd 0 0 1', 'Kd 0 0 1\nd 0.25') };
    const { materials } = readGlbInfo(furnish(piece('') + piece(`backFaceShown='true'`) + piece(`modelFlags='1'`), glass).glb!).json;
    assert.deepEqual(materials.map((m) => [m.name, m.alphaMode, m.doubleSided]), [
      ['plain', undefined, undefined], ['plain, opacity 0.25', 'BLEND', undefined],
      ['plain, both sides', undefined, true], ['plain, opacity 0.25, both sides', 'BLEND', true],
    ]);
  });

  it('lays an image on the piece in its real size', () => {
    const png = writePng({ width: 2, height: 2, data: new Uint8Array(16).fill(255) });
    const { glb } = furnish(piece('', `<texture name='T' width='50' height='20' image='9'/>`), { ...FILES, 9: png });
    // 100 wide with 50 for an image; from the front 80 high, then 60 more from above, with 20 for an image
    const at = corners(glb!);
    const uvAt = (x: number, y: number, z: number) => at.find((c) => c.p.distanceTo(new Vector3(x, y, z)) < 1e-4)!.uv!.map((v) => Math.round(v * 1e4) / 1e4 || 0);
    assert.deepEqual(uvAt(2.5, 0, 2.3), [0, 1]);
    assert.deepEqual(uvAt(3.5, 0.8, 2.3), [2, 1 - 4]);
    assert.deepEqual(uvAt(3.5, 0.8, 1.7), [2, 1 - 7]);
  });

  it('uses the coordinates and the images of the model, also with options, percent signs and folders', () => {
    const obj = 'mtllib my%20box.mtl\nv 0 0 0\nv 1 0 0\nv 1 1 0\nvt 0 0\nvt 1 0\nvt 1 0.25\nusemtl m\nf 1/1 2/2 3/3\n';
    const image = jpeg.encode({ width: 1024, height: 256, data: Buffer.alloc(1024 * 256 * 4, 200) }, 90).data;
    const r = furnish(piece('').replace('1/box.obj', '7/a%20b/x.obj'), { '7/a b/x.obj': obj, '7/a b/my box.mtl': 'newmtl m\nmap_Kd -s 1 1 1 ../pictures/x.jpg\n', '7/pictures/x.jpg': image });
    assert.deepEqual(r.notes, []);
    assert.deepEqual(corners(r.glb!).map((c) => c.uv), [[0, 1], [1, 1], [1, 0.75]]);
    const { json } = readGlbInfo(r.glb!) as { json: any };
    const view = json.bufferViews[json.images[0].bufferView];
    const start = 28 + new DataView(r.glb!.buffer).getUint32(12, true) + view.byteOffset;
    const small = jpeg.decode(r.glb!.slice(start, start + view.byteLength));
    assert.deepEqual([small.width, small.height], [512, 128]);
  });

  it('keeps the colour when an image is missing or broken, and says so', () => {
    for (const [files, why] of [[{}, /not in the file/], [{ 9: 'nonsense' }, /not a JPEG or a PNG/]] as const) {
      const r = furnish(piece('', `<texture name='T' width='50' height='20' image='9'/>`), { ...FILES, ...files });
      assert.deepEqual(colours(r), ['0,0,255,255', '255,0,0,255']);
      assert.match(r.notes[0]!, why);
    }
  });
});

describe('furniture: size of the file', () => {
  it('stores a model once, also mirrored and turned; another colour is another mesh', () => {
    const many = Array.from({ length: 50 }, (_, i) => piece(`angle='${i / 10}' modelMirrored='${i % 2 === 0}'`)).join('');
    const one = furnish(piece('')), fifty = furnish(many);
    assert.deepEqual([fifty.pieces, fifty.models, fifty.triangles], [50, 1, 50 * 24]);
    assert.equal(readGlbInfo(fifty.glb!).json.meshes.length, 1);
    // 8 corners of each box with a normal for each of 3 sides
    assert.equal(readGlbInfo(one.glb!).json.accessors[0]!.count, 48, 'equal corners are joined');
    assert.equal(readGlbInfo(furnish(many + piece(`color='FF00FF00'`)).glb!).json.meshes.length, 2);
  });

  it('gives the same bytes each time', () => {
    const file = sh3d(homeXml(piece(`angle='0.3'`) + piece(`pitch='0.2' color='FF00FF00'`)));
    const make = () => {
      const r = importSh3d(readInputs([file]), { floorHeight: 2.8, slabThickness: 0.25, anchor: { lv95_e: 0, lv95_n: 0 } });
      return buildFurniture(r.furniture, r.plan).glb!;
    };
    assert.deepEqual(make(), make());
  });
});

describe('furniture: what stops the player', () => {
  const solid = (r: FurnitureResult): boolean[] => nodesOf(r).map((n) => n.extras.solid);

  it('stops at furniture, not at carpets and not under lamps', () => {
    assert.deepEqual(solid(furnish(piece(''))), [true]);
    assert.deepEqual(solid(furnish(piece('').replace(`height='80'`, `height='2'`))), [false]);
    assert.deepEqual(solid(furnish(piece(`elevation='170'`))), [false]);
    assert.deepEqual(solid(furnish(piece(`elevation='170'`).replace(`level='a'`, `level='b'`))), [false], 'counted from its own floor');
  });

  it('lets the player through a doorway that a piece blocks, but not past one beside it', () => {
    // a doorway of 90 cm around x = 300 in the wall at y = 0, 20 cm thick
    const door = `<doorOrWindow name='Door' level='a' x='300' y='0' width='90' depth='20' height='205'/>`;
    const at = (x: number, y: number) => door + piece('').replace(`x='300' y='200'`, `x='${x}' y='${y}'`);
    assert.deepEqual(solid(furnish(at(300, 50))), [false]);
    assert.deepEqual(solid(furnish(at(300, 70))), [true], 'far enough in front of it');
    assert.deepEqual(solid(furnish(at(215, 45))), [true], '80 cm stay free');
    assert.deepEqual(solid(furnish(at(245, 45))), [false], '50 cm stay free');
    assert.deepEqual(solid(furnish(at(300, 50).replace(`name='Door'`, `name='Window'`))), [true]);
  });
});

describe('furniture: files from a stranger', () => {
  it('leaves out one bad piece with the reason, and keeps the others', () => {
    const bad = (model: string, more = '') => piece(more).replace('1/box.obj', model);
    const { pieces, leftOut } = furnish(
      [piece(''), bad('8/a.dae'), bad('8'), bad('../../secret.obj'), bad('file:/etc/passwd'), bad('jar:file:x.zip!/a.obj'), bad('8/index.obj'), bad('8/number.obj'), bad('8/empty.obj'), bad('8/none.obj'),
        piece('').replace(`x='300'`, `x='NaN'`), piece('').replace(`x='300'`, `x='1e30'`), piece('').replace(`width='100'`, `width='-5'`), piece(`modelRotation='1 2'`), piece('').replace(`name='Box'`, `name='A&#27;[31m&#10;B' visible='false'`)].join(''),
      { ...FILES, '8/a.dae': '<COLLADA/>', 8: 'MM\u0000\u0000', '8/index.obj': 'v 0 0 0\nf 1 2 3', '8/number.obj': 'v 0 0 x', '8/empty.obj': 'v 0 0 0' },
    );
    assert.equal(pieces, 1);
    const reasons = leftOut.map((l) => l.reason);
    for (const [why, count] of [[/DAE/, 1], [/3DS/, 1], [/not in the file/, 4], [/a point that it does not have/, 1], [/number in its model/, 1], [/no faces/, 1], [/number of it is missing/, 1], [/cannot be right/, 1], [/size is not valid/, 1], [/turn of its model/, 1]] as const) {
      assert.equal(reasons.filter((r) => why.test(r)).length, count, `${why}: ${reasons.join(' | ')}`);
    }
    assert.ok(leftOut.every((l) => !/\p{Cc}/u.test(l.name)));
  });

  it('gives a flat piece and a flat model a place too', () => {
    const { glb } = furnish(piece('').replace(`height='80'`, `height='0'`).replace('1/box.obj', '1/flat.obj'), { '1/flat.obj': 'v 0 0 0\nv 0 0 1\nv 1 0 1\nv 1 0 0\nf 1 2 3 4' });
    assert.deepEqual(extent(glb), [2.5, 3.5, 0, 0, 1.7, 2.3]);
  });

  it('refuses groups without end, and a DOCTYPE', () => {
    const deep = '<furnitureGroup name="deep">'.repeat(40) + piece('') + '</furnitureGroup>'.repeat(40);
    assert.match(furnish(deep + piece('')).leftOut[0]!.reason, /groups inside each other/);
    const file = path.join(testFolder('vt-xml-'), 'Home.xml');
    writeFileSync(file, `<!DOCTYPE home [<!ENTITY a "b">]>${homeXml('')}`);
    assert.throws(() => importSh3d(readInputs([file]), { floorHeight: 2.8, slabThickness: 0.2, anchor: { lv95_e: 0, lv95_n: 0 } }), /DOCTYPE/);
  });

  it('counts the bytes that come out of the zip, not those that it promises', () => {
    const zip = zipSync({ 'a.txt': new Uint8Array(100_000) });
    const open = (bytes: Uint8Array, maxTotal = 1e6) => new ZipFile(bytes, { maxEntries: 5, maxTotal });
    assert.equal(open(zip).read('a.txt', 100_000)!.byteLength, 100_000);
    assert.equal(open(zip).read('b.txt', 10), undefined);
    assert.throws(() => open(zip).read('a.txt', 99_999), /too large/);
    assert.throws(() => open(zip, 99_999).read('a.txt', 1e6), /too large/);
    const lie = zip.slice();
    const view = new DataView(lie.buffer);
    const list = view.getUint32(lie.byteLength - 6, true);
    view.setUint32(list + 24, 50, true);
    assert.throws(() => open(lie).read('a.txt', 1000), /too large/);
    assert.throws(() => open(zipSync(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}`, new Uint8Array(1)])))), /more than 5 files/);
    for (let cut = 0; cut < zip.byteLength; cut += 7) assert.throws(() => open(zip.slice(0, cut)));
  });

  it('reads the models beside a bare Home.xml, but nothing outside its folder', () => {
    const dir = testFolder('vt-home-');
    mkdirSync(path.join(dir, 'home', '1'), { recursive: true });
    writeFileSync(path.join(dir, 'home', 'Home.xml'), homeXml(''));
    writeFileSync(path.join(dir, 'home', '1', 'box.obj'), BOX);
    writeFileSync(path.join(dir, 'secret.obj'), BOX);
    symlinkSync(path.join(dir, 'secret.obj'), path.join(dir, 'home', 'link.obj'));
    const home = openHomeFile(path.join(dir, 'home', 'Home.xml'));
    assert.ok(home.read('1/box.obj', 1e6));
    assert.throws(() => home.read('1/box.obj', 10), /too large/);
    for (const name of ['../secret.obj', 'link.obj', path.join(dir, 'secret.obj'), '1']) assert.equal(home.read(name, 1e6), undefined, name);
  });
});

describe('models and images', () => {
  it('reads faces with many corners, counted backwards, over two lines, and cuts a hollow one right', () => {
    // an L of 3 squares, seen from the front
    const { parts } = parseObj('v 0 0 0\nv 2 0 0\nv 2 1 0\nv 1 1 0\nv 1 2 0\nv 0 2 0\nf -6 -5 -4 \\\n -3 -2 -1\n');
    const p = parts[0]!.positions;
    let area = 0;
    for (let i = 0; i < p.length; i += 9) area += ((p[i + 3]! - p[i]!) * (p[i + 7]! - p[i + 1]!) - (p[i + 6]! - p[i]!) * (p[i + 4]! - p[i + 1]!)) / 2;
    assert.equal(area, 3);
    assert.deepEqual(parts[0]!.normals.slice(0, 3), [0, 0, 1]);
  });

  it('makes smooth normals only where the file asks for them, and not over a sharp edge', () => {
    // two faces that meet at 45 degrees, and at 135
    const roof = (z: number, x: number) => `v 0 0 0\nv 1 0 0\nv 1 0 1\nv 0 0 1\nv ${x} ${z} 1\nv ${x} ${z} 0\ns 1\nf 4 3 2 1\nf 1 6 5 4\n`;
    const first = (text: string) => parseObj(text).parts[0]!.normals;
    const isUp = (n: number[], i: number) => Math.abs(n[i * 3 + 1]!) > 0.999;
    const gentle = first(roof(-1, -1)), flat = first(roof(-1, -1).replace('s 1', 's off'));
    assert.ok([0, 1, 2, 3, 4, 5].some((i) => !isUp(gentle, i)), 'shared at the edge');
    assert.ok([0, 1, 2, 3, 4, 5].every((i) => isUp(flat, i)));
    assert.ok([0, 1, 2, 3, 4, 5].every((i) => isUp(first(roof(-1, 1)), i)), 'sharper than a right angle');
  });

  it('reads materials, with nonsense in them', () => {
    const into = new Map<string, MtlMaterial>();
    parseMtl('Kd 1 1 1\nnewmtl a b\nKd 0.5\nd 7\nmap_Kd my image.png\nnewmtl c\nKd x y z\nd 0.3', into);
    assert.deepEqual([...into], [['a b', { color: [0.5, 0.5, 0.5], opacity: 1, image: 'my image.png' }], ['c', { color: [0.7, 0.7, 0.7], opacity: 0.3 }]]);
  });

  it('stops at the limits of a model', () => {
    assert.throws(() => parseObj(`f ${'1 '.repeat(60_000)}`), /line of its model is too long/);
    assert.throws(() => parseObj('v 0 0 0\n'.repeat(500_001)), /more than 500000 points/);
    assert.throws(() => parseObj(`v 0 0 0\nv 1 0 0\nv 0 1 0\n${'f 1 2 3\n'.repeat(200_001)}`), /more than 200000 triangles/);
  });

  it('writes and reads PNG, and makes an image smaller without a dark rim', () => {
    const image: Pixels = { width: 4, height: 2, data: Uint8Array.from({ length: 32 }, (_, i) => (i * 37) % 256) };
    assert.deepEqual(readPng(writePng(image)), image);
    // white beside nothing: stays white, half as strong
    const edge: Pixels = { width: 2, height: 1, data: Uint8Array.of(255, 255, 255, 255, 0, 0, 0, 0) };
    assert.deepEqual([...reduce(edge, 1).data], [255, 255, 255, 128]);
    const cut = smallImage(writePng({ width: 2, height: 1, data: edge.data }));
    assert.deepEqual([cut.mimeType, cut.alpha], ['image/png', 'mask']);
    assert.equal(smallImage(writePng({ width: 9, height: 9, data: new Uint8Array(324).fill(255) })).mimeType, 'image/jpeg');
    const huge = writePng(image);
    new DataView(huge.buffer).setUint32(16, 100_000);
    assert.throws(() => smallImage(huge), /too large|damaged/);
  });
});

describe('furniture in the house package', () => {
  const cli = (...argv: string[]): string => {
    const lines: string[] = [];
    assert.equal(run({ argv, log: (l) => lines.push(l) }), 0, lines.join('\n'));
    return lines.join('\n');
  };
  const importTo = (dir: string, xml: string, ...more: string[]) => cli('import-sh3d', sh3d(xml), '--out', dir, '--anchor', '2600000,1200000', '--force', ...more);
  const read = (dir: string, file: string) => readFileSync(path.join(dir, file));

  it('changes nothing else in the package, survives a build, and goes when the drawing has no furniture any more', () => {
    const plain = testFolder('vt-plain-'), dir = testFolder('vt-furnished-');
    importTo(plain, homeXml(''));
    assert.match(importTo(dir, homeXml(piece(''))), /Furniture: 1 piece\(s\) of 1 model\(s\), 24 triangles, \d+ kB -> furniture\.glb/);
    const made = read(dir, 'furniture.glb');
    cli('build', plain);
    cli('build', dir);
    for (const f of ['plan.json', 'manifest.json', 'build/floor_0.glb', 'build/floor_1.glb']) assert.deepEqual(read(dir, f), read(plain, f), f);
    assert.deepEqual(read(dir, 'furniture.glb'), made);
    cli('checksums', dir);
    assert.ok('furniture.glb' in JSON.parse(String(read(dir, 'manifest.json'))).files);
    assert.match(importTo(dir, homeXml('')), /removed the furniture\.glb of an earlier import/);
    assert.throws(() => read(dir, 'furniture.glb'), /ENOENT/);
  });

  it('never touches furniture that a person made', () => {
    const dir = testFolder('vt-own-');
    writeFileSync(path.join(dir, 'interior.glb'), 'mine');
    assert.match(importTo(dir, homeXml(piece(''))), /shows only that one, and it was not changed/);
    assert.equal(String(read(dir, 'interior.glb')), 'mine');
    cli('build', dir);
    cli('checksums', dir);
    const { files } = JSON.parse(String(read(dir, 'manifest.json')));
    assert.ok('interior.glb' in files && !('furniture.glb' in files), 'only the one that is shown');
    writeFileSync(path.join(dir, 'furniture.glb'), 'also mine');
    for (const xml of [homeXml(piece('')), homeXml('')]) {
      assert.match(importTo(dir, xml), /was not made by this tool/);
      assert.equal(String(read(dir, 'furniture.glb')), 'also mine');
    }
  });

  it('imports only the furniture into a package whose plan was changed by hand', () => {
    const dir = testFolder('vt-only-');
    importTo(dir, homeXml(''));
    const plan = JSON.parse(String(read(dir, 'plan.json')));
    plan.levels[1].elevation = 3;
    writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
    const before = [read(dir, 'plan.json'), read(dir, 'manifest.json')];
    cli('import-sh3d', sh3d(homeXml(piece('').replace(`level='a'`, `level='b'`))), '--out', dir, '--furniture-only');
    assert.deepEqual([read(dir, 'plan.json'), read(dir, 'manifest.json')], before);
    assert.deepEqual(extent(new Uint8Array(read(dir, 'furniture.glb'))).slice(2, 4), [3, 3.8]);
  });

  it('has the furniture of the sample house as its drawing says', () => {
    const r = importSh3d(readInputs([fileURLToPath(SAMPLE_HOME_XML)]), { floorHeight: 2.8, slabThickness: 0.25, anchor: { lv95_e: 2600000, lv95_n: 1200000 } });
    const made = buildFurniture(r.furniture, r.plan);
    assert.deepEqual([made.pieces, made.leftOut, r.leftOut, made.notes], [15, [], [], []]);
    assert.ok(Buffer.from(made.glb!).equals(readFileSync(new URL('furniture.glb', SAMPLE_DIR))), 'after a change: npm run house -- import-sh3d examples/sample-house/sweet-home/Home.xml --out examples/sample-house --furniture-only');
  });
});
