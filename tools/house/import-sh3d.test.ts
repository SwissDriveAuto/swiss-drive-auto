import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { buildHouse } from './build.ts';
import { importSh3d, type ImportOptions } from './import-sh3d.ts';
import { parseHomeXml, sh3dColor } from './sh3d.ts';
import { SAMPLE_HOME_XML } from './test-helpers.ts';
import type { SlopedRoof } from './types.ts';
import { validatePlan } from './validate.ts';

const OPTS: ImportOptions = { floorHeight: 2.8, slabThickness: 0.25, anchor: { lv95_e: 2600000, lv95_n: 1200000 } };
const sampleXml = () => readFileSync(SAMPLE_HOME_XML, 'utf8');

/** A single-floor file: a 4 × 3 m box with one window, in Sweet Home 3D's cm and y-down plan. */
function floorXml(opts: { height?: number; north?: number; window?: boolean } = {}): string {
  const h = opts.height === undefined ? '' : ` height='${opts.height}'`;
  const compass = opts.north === undefined ? '' : `<compass x='0' y='0' diameter='100' northDirection='${opts.north}'/>`;
  const win = opts.window ? `<doorOrWindow id='w' name='Window' x='200' y='-3' elevation='100' angle='3.1415927' width='100' depth='20' height='120'/>` : '';
  return `<?xml version='1.0'?><home version='7200' wallHeight='243.84'>${compass}
    <wall id='a' xStart='0' yStart='0' xEnd='400' yEnd='0' thickness='20'${h}/>
    <wall id='b' xStart='400' yStart='0' xEnd='400' yEnd='300' thickness='20'${h}/>
    <wall id='c' xStart='400' yStart='300' xEnd='0' yEnd='300' thickness='20'${h}/>
    <wall id='d' xStart='0' yStart='300' xEnd='0' yEnd='0' thickness='20'/>${win}</home>`;
}

describe('parseHomeXml', () => {
  it('reads levels, walls, doors and windows (also inside furniture groups) and rooms', () => {
    const home = parseHomeXml(sampleXml());
    assert.equal(home.levels.length, 2);
    assert.equal(home.walls.length, 12);
    assert.equal(home.walls[0]!.level, 'level-ground');
    assert.equal(home.doorsOrWindows.length, 11);
    const grouped = home.doorsOrWindows.find((d) => d.id === 'u-window-east')!;
    assert.equal(grouped.level, 'level-upper');
    assert.equal(home.rooms[0]!.points.length, 4);
    assert.equal(home.northDirection, 0);
  });

  it('converts ARGB colours', () => {
    assert.equal(sh3dColor('FFE8D9B5'), '#e8d9b5');
    assert.equal(sh3dColor(undefined), undefined);
  });
});

describe('importSh3d', () => {
  it('imports a multi-level file into levels, walls, openings, rooms and slabs', () => {
    const { plan, manifest, warnings } = importSh3d([{ label: 'Home.xml', xml: sampleXml() }], OPTS);
    assert.deepEqual(
      plan.levels.map((l) => [l.id, l.elevation, l.ceilingHeight, l.slabThickness]),
      [
        ['L0', 0, 2.55, 0.25],
        ['L1', 2.8, 2.4, 0.25],
      ],
    );
    assert.equal(plan.walls.length, 11, 'the zero-length wall is dropped');
    assert.ok(warnings.some((w) => w.includes('zero-length')));
    assert.ok(plan.walls.filter((w) => w.level === 'L0').every((w) => w.height === undefined), 'heights equal to the level height are not repeated per wall');
    assert.ok(plan.walls.filter((w) => w.level === 'L1').every((w) => w.height === 'roof'), 'the walls under the roof reach it');
    const south = plan.walls.find((w) => w.source === 'Home.xml#g-south')!;
    assert.deepEqual(south.left, { color: '#e8d9b5' });

    const door = plan.openings.find((o) => o.source === 'Home.xml#g-front-door')!;
    assert.equal(door.type, 'door');
    assert.equal(door.wall, south.id);
    assert.equal(door.offset, 2.25, 'distance from the wall start (8, 6) to the centre x 5.75');
    assert.equal(door.sill, 0);
    const win = plan.openings.find((o) => o.source === 'Home.xml#g-window-east')!;
    assert.equal(win.type, 'window');
    assert.deepEqual([win.width, win.height, win.sill], [0.8, 1.1, 1]);
    assert.equal(plan.openings.find((o) => o.source === 'Home.xml#u-window-east')!.wall, 'L1-w2');

    // leaves, hinge and side from the sashes; the front door opens into the house
    assert.deepEqual([door.leaves, door.hinge, door.opensTo], [1, 'end', 'right']);
    assert.deepEqual(door.finish, { color: '#4f6b5a' });
    const inner = plan.openings.find((o) => o.source === 'Home.xml#g-inner-door')!;
    assert.deepEqual([inner.leaves, inner.hinge, inner.opensTo], [1, 'start', 'right']);
    assert.equal(plan.openings.find((o) => o.source === 'Home.xml#g-window-south')!.leaves, 2);
    assert.equal(plan.openings.find((o) => o.source === 'Home.xml#g-window-north')!.leaves, 2, 'by its name');
    // a door without sashes leaves it to the build
    assert.equal(plan.openings.find((o) => o.source === 'Home.xml#u-door-1')!.hinge, undefined);

    assert.equal(plan.rooms?.[0]?.name, 'Living room');
    assert.deepEqual(plan.slabs[0]!.outline, [
      [-0.15, -0.15],
      [8.15, -0.15],
      [8.15, 6.15],
      [-0.15, 6.15],
    ]);
    assert.deepEqual(manifest.anchor.local, [4, 3]);
    assert.equal(manifest.rotation_deg, 0);
    assert.deepEqual(
      manifest.floors.map((f) => f.glb),
      ['build/floor_0.glb', 'build/floor_1.glb'],
    );
    assert.equal(validatePlan(plan, manifest).errors.length, 0);
  });

  it('imports a straight staircase with its hole in the floor above', () => {
    const { plan } = importSh3d([{ label: 'Home.xml', xml: sampleXml() }], OPTS);
    const [stair] = plan.stairs!;
    assert.deepEqual([stair!.fromLevel, stair!.toLevel, stair!.width], ['L0', 'L1', 0.9]);
    assert.deepEqual(stair!.parts, [{ type: 'flight', id: 'L0-stair1-flight', from: [7.38, 4.7], to: [7.38, 0.7], risers: 16 }]);
    assert.deepEqual(plan.slabs[1]!.holes!.map((h) => h.outline), [[[6.93, 0.7], [7.83, 0.7], [7.83, 4.7], [6.93, 4.7]]]);
    const nodes = buildHouse(plan).levels.flatMap((l) => l.root.children!.map((n) => n.name));
    assert.ok(nodes.includes('stair/L0-stair1/rail') && nodes.includes('railing/L0-stair1-hole/rail'));
  });

  it('makes a roof from the box of a piece named as one', () => {
    const roofOf = (name: string, attrs = '') => {
      const xml = sampleXml().replace("name='Gable roof'", `name='${name}' ${attrs}`);
      const { plan, manifest } = importSh3d([{ label: 'Home.xml', xml }], OPTS);
      assert.deepEqual(validatePlan(plan, manifest).errors, [], name);
      return plan.roof;
    };
    const gable = roofOf('Gable roof')!;
    assert.deepEqual([gable.level, gable.finish], ['L1', { color: '#7a3b2e' }]);
    const part = gable.parts[0]!;
    assert.ok(part.type === 'sloped');
    assert.deepEqual([part.gables, part.eaveHeight, part.ridgeHeight], [[1, 3], 2.15, 4.35]);
    assert.deepEqual(part.outline, [[-0.45, -0.65], [8.45, -0.65], [8.45, 6.65], [-0.45, 6.65]]);
    const gables = (name: string) => (roofOf(name)!.parts[0] as SlopedRoof).gables;
    assert.equal(gables('Walmdach'), undefined);
    assert.equal(roofOf('Flat roof')!.parts[0]!.type === 'sloped' && (roofOf('Flat roof')!.parts[0] as SlopedRoof).eaveHeight, 4.35);
    assert.equal(roofOf('Roofing nail box'), undefined);
    assert.equal(roofOf('Bed'), undefined);
  });

  it('says which staircases it cannot import', () => {
    const stairs = (level: string, shape: string) =>
      sampleXml().replace(/<pieceOfFurniture id='g-stairs'[^>]*>/, `<pieceOfFurniture id='s' level='${level}' name='Stairs' x='700' y='300' width='90' depth='300' height='280' staircaseCutOutShape='${shape}'/>`);
    const spiral = importSh3d([{ label: 'Home.xml', xml: stairs('level-ground', 'M0,0 a1,1 0 0 1 1,1 z') }], OPTS);
    assert.equal(spiral.plan.stairs, undefined);
    assert.ok(spiral.warnings.some((w) => w.includes('only straight staircases')));
    assert.ok(importSh3d([{ label: 'Home.xml', xml: stairs('level-upper', 'M0,0 v1 h1 v-1 z') }], OPTS).warnings.some((w) => w.includes('no level above')));
  });

  it('stacks single-floor files and keeps only real wall heights', () => {
    const { plan, manifest } = importSh3d(
      [
        { label: 'f0.xml', xml: floorXml({ north: 0 }) },
        { label: 'f1.xml', xml: floorXml({ height: 243.84, north: 0 }) },
        { label: 'f2.xml', xml: floorXml({ height: 180, north: Math.PI / 2, window: true }) },
      ],
      { ...OPTS, floorHeight: 2.7, slabThickness: 0.3 },
    );
    assert.deepEqual(
      plan.levels.map((l) => [l.elevation, l.ceilingHeight]),
      [
        [0, 2.4],
        [2.7, 2.4],
        [5.4, 2.4],
      ],
    );
    assert.ok(plan.levels.every((l) => Array.isArray(l.assumed)));
    assert.deepEqual(
      plan.walls.filter((w) => w.level === 'L2').map((w) => w.height),
      [1.8, 1.8, 1.8, undefined],
    );
    assert.ok(plan.walls.filter((w) => w.level !== 'L2').every((w) => w.height === undefined));
    assert.equal(manifest.rotation_deg, 90, 'the one compass that was turned applies to all levels');
    const win = plan.openings[0]!;
    assert.equal(win.wall, 'L2-w1');
    assert.equal(win.offset, 2);
  });

  it('reads Home.xml out of a .sh3d zip', async () => {
    const { readInputs } = await import('./import-sh3d.ts');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const dir = mkdtempSync(path.join(tmpdir(), 'vt-house-'));
    const file = path.join(dir, 'f.sh3d');
    writeFileSync(file, zipSync({ Home: new Uint8Array([0]), 'Home.xml': strToU8(floorXml()) }));
    const [input] = readInputs([file]);
    assert.match(input!.xml, /<home/);
  });

  it('mirrors the hinge of a mirrored door and gives a door frame no leaf', () => {
    const at = (attrs: string, sash = `<sash xAxis='0.05' yAxis='0' width='0.9' startAngle='0' endAngle='1.5707964'/>`) => {
      const xml = `<home><wall id='a' xStart='0' yStart='0' xEnd='400' yEnd='0' thickness='10'/><doorOrWindow name='Door' x='200' y='0' width='80' depth='10' height='200' ${attrs}>${sash}</doorOrWindow></home>`;
      const o = importSh3d([{ label: 'd.xml', xml }], OPTS).plan.openings[0]!;
      return [o.leaves, o.hinge, o.opensTo];
    };
    assert.deepEqual(at(''), [1, 'start', 'left'], 'opens up on the plan: left of a wall that runs to the right');
    assert.deepEqual(at(`modelMirrored='true'`), [1, 'end', 'left']);
    assert.deepEqual(at(`angle='3.1415927'`), [1, 'end', 'right']);
    assert.deepEqual(at(`catalogId='eTeks#doorFrame'`, ''), [0, undefined, undefined]);
  });

  it('skips a door standing in a gap between two walls', () => {
    const xml = `<home><wall id='a' xStart='0' yStart='0' xEnd='100' yEnd='0' thickness='10'/>
      <wall id='b' xStart='180' yStart='0' xEnd='300' yEnd='0' thickness='10'/>
      <doorOrWindow id='d' name='Door' x='140' y='0' width='80' depth='10' height='200'/></home>`;
    const { plan, warnings } = importSh3d([{ label: 'gap.xml', xml }], OPTS);
    assert.equal(plan.openings.length, 0);
    assert.ok(warnings.some((w) => w.includes('gap between walls')));
  });

  it('refuses a mix of multi-level and single-floor files', () => {
    assert.throws(() => importSh3d([{ label: 'a', xml: sampleXml() }, { label: 'b', xml: floorXml() }], OPTS), /not a mix/);
  });

  it('leaves out a porch roof and things that stand on or in a roof', () => {
    const load = (change: (xml: string) => string) => importSh3d([{ label: 'Home.xml', xml: change(sampleXml()) }], OPTS);
    const sample = load((x) => x);
    assert.ok(sample.warnings.some((w) => w.includes('taken as a gable roof')));
    const porch = load((x) => x.replace('<pieceOfFurniture', `<pieceOfFurniture id='porch' level='level-ground' name='Porch roof' x='400' y='-110' width='300' depth='210' height='40' elevation='230'/><pieceOfFurniture`));
    assert.deepEqual(porch.plan.roof, sample.plan.roof);
    assert.ok(porch.warnings.some((w) => w.includes('Porch roof') && w.includes('skipped')));
    for (const name of ['Roof terrace furniture', 'Roof window', 'Dachfenster', 'Dachterrasse', 'Fenêtre de toit', 'Finestra da tetto', 'Ventana de tejado']) {
      assert.equal(load((x) => x.replace("name='Gable roof'", `name="${name}"`)).plan.roof, undefined, name);
    }
  });

  it('leaves out stairs that do not go from one floor to the next', () => {
    const load = (height: number, elevation = 0) =>
      importSh3d([{ label: 'Home.xml', xml: sampleXml().replace(/<pieceOfFurniture id='g-stairs'[^>]*>/, `<pieceOfFurniture id='s' level='level-ground' name='Steps' x='700' y='300' width='90' depth='300' height='${height}' elevation='${elevation}' staircaseCutOutShape='M0,0 v1 h1 v-1 z'/>`) }], OPTS);
    assert.equal(load(280).plan.stairs!.length, 1);
    for (const [h, e] of [[140, 0], [140, 140], [50, 0], [280, 140]] as const) {
      const { plan, warnings } = load(h, e);
      assert.equal(plan.stairs, undefined);
      assert.ok(plan.slabs.every((s) => !s.holes!.length), 'no hole');
      assert.ok(warnings.some((w) => w.includes('does not go from this floor to the next')));
    }
  });

  const oneOpening = (attrs: string, inner = '') => {
    const xml = `<home><wall id='a' xStart='0' yStart='0' xEnd='400' yEnd='0' thickness='30'/><wall id='b' xStart='400' yStart='0' xEnd='400' yEnd='400' thickness='30'/><doorOrWindow x='200' y='0' width='100' depth='30' height='120' ${attrs}>${inner}</doorOrWindow></home>`;
    return importSh3d([{ label: 'o.xml', xml }], OPTS);
  };

  it('tells doors from windows by whole words, windows first', () => {
    const type = (name: string) => oneOpening(`name="${name}"`).plan.openings[0]!.type;
    for (const name of ['Picture window', 'Picture', 'French window', 'Porte-fenêtre', 'Fenstertür', 'Porta finestra', 'Puerta ventana', 'Fixed opening', 'Portico']) assert.equal(type(name), 'window', name);
    for (const name of ['Door', 'Front door', 'Haustür', 'Türe', 'Porte', 'Porta', 'Puerta', 'Garage door']) assert.equal(type(name), 'door', name);
  });

  it('moves an opening out of the corner of two walls', () => {
    const xml = `<home><wall id='a' xStart='0' yStart='0' xEnd='400' yEnd='0' thickness='30'/><wall id='b' xStart='400' yStart='0' xEnd='400' yEnd='400' thickness='30'/><doorOrWindow name='Door' x='350' y='0' width='100' depth='30' height='200'/></home>`;
    const { plan, warnings } = importSh3d([{ label: 'o.xml', xml }], OPTS);
    assert.equal(plan.openings[0]!.offset, 3.35, 'ends at the inner face, 0.15 m before the end');
    assert.ok(warnings.some((w) => w.includes('moved 0.150 m')));
  });

  it('skips a sash with missing values, not the whole file', () => {
    const { plan } = oneOpening(`name='Window'`, `<sash xAxis='0' width='0.5' startAngle='0' endAngle='1.57'/><sash xAxis='0' yAxis='0' width='1' startAngle='0' endAngle='1.57'/>`);
    assert.equal(plan.openings[0]!.leaves, 1);
  });
});
