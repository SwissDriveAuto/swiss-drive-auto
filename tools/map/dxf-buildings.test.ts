import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildingNode } from './buildings.ts';
import type { CityBuilding, SurfaceType } from './citygml.ts';
import { readDxfBuildings, readDxfEnvelope } from './dxf-buildings.ts';
import { dxfBox, dxfText, zipText, type DxfBuilding } from './test-helpers.ts';

const [E, N] = [2600000, 1200000];
const AREA = { minE: E, minN: N, maxE: E + 1000, maxN: N + 1000 };

/** A house of 10 × 8 m with a gable roof whose eaves reach 1 m beyond the walls and have an underside. */
function house(e: number, n: number): DxfBuilding {
  const at = (x: number, y: number, h: number): [number, number, number] => [e + x, n + y, h];
  const slope = (y: number): number => 408 - Math.abs(y - 4) * 0.5;
  return {
    points: [
      // the floor, the eaves over it, the tops of the two gables
      at(0, 0, 400), at(10, 0, 400), at(10, 8, 400), at(0, 8, 400), at(0, 0, slope(0)), at(10, 0, slope(0)), at(10, 8, slope(8)), at(0, 8, slope(8)), at(0, 4, 408), at(10, 4, 408),
      // the edge of the roof
      at(-1, -1, slope(-1)), at(11, -1, slope(-1)), at(11, 4, 408), at(-1, 4, 408), at(11, 9, slope(9)), at(-1, 9, slope(9)),
    ],
    faces: [
      [0, 3, 2, 1],
      [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 9, 5], [3, 0, 4, 8, 7],
      [10, 11, 12, 13], [13, 12, 14, 15],
      // the undersides: two strips along each side, and the gables' ends
      [10, 4, 5, 11], [15, 14, 6, 7], [11, 5, 9, 12], [12, 9, 6, 14], [13, 8, 4, 10], [15, 7, 8, 13],
    ],
  };
}

async function all(buildings: AsyncIterable<CityBuilding>): Promise<CityBuilding[]> {
  const out: CityBuilding[] = [];
  for await (const b of buildings) out.push(b);
  return out;
}

const faces = (b: CityBuilding, type: SurfaceType): number => b.surfaces.filter((s) => s.type === type).reduce((n, s) => n + s.polygons.length, 0);

describe('dxf buildings', () => {
  let dir: string;
  before(async () => void (dir = await mkdtemp(path.join(tmpdir(), 'vt-dxf-'))));
  after(() => rm(dir, { recursive: true, force: true }));
  const zip = async (name: string, text: string): Promise<string> => {
    const file = path.join(dir, `${name}.dxf.zip`);
    await writeFile(file, zipText('sheet.dxf', text));
    return file;
  };
  const read = async (name: string, buildings: readonly DxfBuilding[], area = AREA): Promise<CityBuilding[]> => all(readDxfBuildings(await zip(name, dxfText(buildings)), area));

  it('tells the walls, the roof and the floor of a house apart, and leaves out the underside of the eaves', async () => {
    const [b, ...more] = await read('house', [house(E + 100, N + 100)]);
    assert.equal(more.length, 0);
    assert.deepEqual([faces(b!, 'wall'), faces(b!, 'roof'), faces(b!, 'ground')], [10, 4, 2]);
    const parts = buildingNode(b!, { e0: E, n0: N })!.node.children!;
    assert.deepEqual(parts.map((c) => c.extras!.kind), ['building-wall', 'building-roof']);
    // all roof faces look up, and every wall looks out of the house
    const [walls, roofs] = parts.map((c) => c.mesh!);
    for (let i = 1; i < roofs!.normals.length; i += 3) assert.ok(roofs!.normals[i]! > 0.8);
    for (let i = 0; i < walls!.positions.length; i += 3) {
      const out = (walls!.positions[i]! - 105) * walls!.normals[i]! + (walls!.positions[i + 2]! + 104) * walls!.normals[i + 2]!;
      assert.ok(out > 0, `wall corner ${i / 3} looks into the house`);
    }
  });

  it('reads all buildings of a file, each once, by the middle of its box', async () => {
    const list = [dxfBox(E + 10, N + 10, E + 20, N + 20, 400, 408), dxfBox(E + 200, N + 10, E + 210, N + 20, 400, 406), dxfBox(E + 995, N + 10, E + 1006, N + 20, 400, 406)];
    const found = await read('several', list);
    assert.deepEqual(found.map((b) => b.id), ['b2-26000150-12000150-4080', 'b2-26002050-12000150-4060']);
    assert.deepEqual((await read('beside', list, { ...AREA, minE: E + 1000, maxE: E + 2000 })).length, 1, 'the third belongs to the area beside');
    // another order of the file gives the same numbers
    assert.deepEqual((await read('turned', [...list].reverse())).map((b) => b.id).sort(), found.map((b) => b.id).sort());
    assert.deepEqual(await readDxfEnvelope(await zip('extent', dxfText(list))), { minE: E + 10, minN: N + 10, maxE: E + 1006, maxN: N + 20 });
    // two on one place keep their own number
    assert.deepEqual((await read('same', [list[0]!, list[0]!])).map((b) => b.id), ['b2-26000150-12000150-4080', 'b2-26000150-12000150-4080-2']);
  });

  it('takes only the roof of an open building, and no mesh without a roof', async () => {
    const plate = dxfBox(E + 10, N + 10, E + 20, N + 20, 403, 403.1, 'Offenes Gebaeude');
    const ring = { ...dxfBox(E + 50, N + 10, E + 60, N + 20, 400, 408, 'NULL'), faces: [[0, 1, 5, 4], [1, 2, 6, 5]] };
    const open = await read('open', [plate, ring]);
    assert.deepEqual(open.map((b) => b.surfaces.map((s) => s.type)), [['roof']]);
  });

  it('leaves out the walls between two parts of a building', async () => {
    const [a, b] = [dxfBox(E, N, E + 10, N + 10, 400, 408), dxfBox(E + 10, N, E + 20, N + 10, 400, 408)];
    // the corners that both share are there once, and the wall between them (face 3 of the first, 5 of the second) from both sides
    const number = [1, 8, 9, 2, 5, 10, 11, 6];
    const points = [...a.points, ...[1, 2, 5, 6].map((i) => b.points[i]!)];
    const outer = [...a.faces.filter((_, i) => i !== 3), ...b.faces.filter((_, i) => i !== 5).map((f) => f.map((i) => number[i]!))];
    const [one] = await read('parts', [{ points, faces: [...outer, [1, 2, 6], [1, 6, 5], [2, 1, 6], [6, 1, 5]] }]);
    assert.equal(faces(one!, 'wall'), 12);
  });

  it('refuses a file that is cut off or broken', async () => {
    const text = dxfText([house(E + 100, N + 100), house(E + 200, N + 100)]);
    const fails = async (name: string, broken: string, why: RegExp) => assert.rejects(all(readDxfBuildings(await zip(name, broken), AREA)), why);
    await fails('cut', text.slice(0, text.length / 2), /ends before its end|no DXF group code/);
    await fails('no-end', text.replace(/ {2}0\r\nEOF\r\n$/, ''), /ends before its end/);
    await fails('other', '<html>\nnot found\n</html>\n', /line 1 is no DXF group code/);
    const end = text.lastIndexOf('  0\r\nSEQEND');
    await fails('open-last', text.slice(0, end) + text.slice(text.indexOf('  0\r\nENDSEC', end)), /a building has no end/);
    const first = text.indexOf('  0\r\nSEQEND');
    await fails('open-first', text.slice(0, first) + text.slice(text.indexOf('  0\r\nPOLYLINE', first)), /a building has no end/);
    await fails('corner', text.replace(' 71\r\n1\r\n', ' 71\r\n99\r\n'), /corners that are not in the file/);
  });
});
