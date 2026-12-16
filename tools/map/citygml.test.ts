import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildingRect, parseMember, readBuildings, readEnvelope } from './citygml.ts';
import { boxBuilding, cityGml, zipText } from './test-helpers.ts';

describe('citygml', () => {
  let dir: string;
  let zip: string;
  const members = [boxBuilding('A', 2600010, 1200010, 2600020, 1200020, 400, 408, 9000001), boxBuilding('B', 2600510, 1200010, 2600520, 1200020, 400, 406)];
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'vt-gml-'));
    zip = path.join(dir, 'sheet.citygml.zip');
    await writeFile(zip, zipText('sheet.gml', cityGml(members, { minE: 2600010, minN: 1200010, maxE: 2600520, maxN: 1200020 })));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  it('parses a building with its EGID and thematic surfaces', () => {
    const b = parseMember(members[0]!)!;
    assert.equal(b.id, 'A');
    assert.deepEqual(b.egids, [9000001]);
    assert.deepEqual(b.surfaces.map((s) => s.type), ['ground', 'wall', 'roof']);
    assert.equal(b.surfaces[1]!.polygons.length, 4);
    assert.equal(b.surfaces[1]!.polygons[0]![0]!.length, 12, 'four points, closing point dropped');
    assert.deepEqual(buildingRect(b), { minE: 2600010, minN: 1200010, maxE: 2600020, maxN: 1200020 });
    assert.deepEqual(parseMember(members[1]!)!.egids, []);
    assert.equal(parseMember('<core:cityObjectMember><bldg:Bridge gml:id="x"/></core:cityObjectMember>'), undefined);
  });

  it('falls back to the solid when there are no thematic surfaces', () => {
    const solid = `<bldg:Building gml:id="S"><bldg:lod2Solid><gml:Solid><gml:exterior><gml:CompositeSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>0 0 0 1 0 0 1 1 0 0 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod2Solid></bldg:Building>`;
    const b = parseMember(solid)!;
    assert.equal(b.surfaces.length, 1);
    assert.equal(b.surfaces[0]!.type, 'other');
  });

  it('reads the envelope from the start of a zipped file', async () => {
    assert.deepEqual(await readEnvelope(zip), { minE: 2600010, minN: 1200010, maxE: 2600520, maxN: 1200020 });
  });

  it('streams only the buildings whose centre lies in the area', async () => {
    const ids: string[] = [];
    for await (const b of readBuildings(zip, { minE: 2600000, minN: 1200000, maxE: 2600500, maxN: 1200500 })) ids.push(b.id);
    assert.deepEqual(ids, ['A']);
    const all: string[] = [];
    for await (const b of readBuildings(zip, { minE: 2600000, minN: 1200000, maxE: 2601000, maxN: 1200500 })) all.push(b.id);
    assert.deepEqual(all, ['A', 'B']);
  });
});
