import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { ROAD_LINES_FORMAT, type RoadLinesFile } from '../../tools/map/types.ts';
import { NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import type { StyleChange } from './road-changes.ts';
import { DesignLayer } from './road-design.ts';
import { NavGraph } from './route.ts';
import { FakeEvent, fakePage, type FakeNode } from './test-dom.ts';
import { MemoryUserStore } from './user-store.ts';

const page = fakePage();
const { RoadEditor } = await import('./road-editor.ts');

const line = (x: number, z: number, x2: number, z2: number, name?: string): GraphLine => ({ points: [x, -z, 500, x2, -z2, 500], cls: 'road6', flags: NAV_FLAG.car, ...(name ? { name } : {}) });
// a long street in two edges, and one that nothing joins
const graph = new NavGraph(buildGraph([line(0, 0, 100, 0, 'Sample Street'), line(100, 0, 200, 0, 'Sample Street'), line(0, 60, 200, 60)], { e0: 0, n0: 0 }));
const lines: RoadLinesFile = { format: ROAD_LINES_FORMAT, version: 1, source: 'swisstopo', lines: [{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [0, 500, 0, 200, 500, 0] }] };

describe('the road tool', () => {
  let store: MemoryUserStore;
  let editor: InstanceType<typeof RoadEditor>;
  let answer: { files(f: RoadLinesFile[]): void; fail(e: Error): void };
  let shownBox: { minX: number; maxX: number } | undefined;
  const panel = () => editor.panel as unknown as FakeNode;
  const text = () => panel().textContent;
  const all = (name: string) => panel().all().filter((n) => n.tag === 'button' && (n.getAttribute('aria-label') ?? n.textContent) === name);
  const press = async (name: string, i = 0) => {
    assert.ok(all(name)[i], `no button "${name}" in: ${text()}`);
    all(name)[i]!.click();
    await settle();
  };
  const click = (x: number, z: number) => assert.ok(editor.pick(x, z, 0.5));
  const escape = () => editor.key(new FakeEvent('keydown', { code: 'Escape' }) as unknown as KeyboardEvent);
  const changes = () => editor.layer.changes as StyleChange[];
  const start = async () => {
    const layer = await DesignLayer.open({ store }, { origin: { e0: 0, n0: 0 } });
    editor = new RoadEditor(layer, {
      show: () => {},
      linesAt: () => new Promise((files, fail) => (answer = { files, fail })),
      fit: (box) => (shownBox = box),
    });
    page.body.replaceChildren(panel());
    editor.setGraph(graph, () => true);
    editor.mapTools()[0]!.open();
  };
  /** Styles the street between two points with a surface. */
  const paint = async (from: number, to: number, surface: string) => {
    click(from, 0);
    click(to, 0);
    await press(surface);
    await press('Apply');
  };
  beforeEach(async () => {
    store = new MemoryUserStore();
    await start();
  });

  it('shows a clicked road at once, and the rest when its tile is there', async () => {
    assert.match(text(), /Click a road to see what it is/);
    click(50, 1);
    assert.match(text(), /Sample Street.*Type.*Road.*Loading the rest/);
    assert.doesNotMatch(text(), /Width/);
    answer.files([lines]);
    await settle();
    assert.match(text(), /Width7 m.*SurfacePaved.*Sourceswisstopo/);
    assert.doesNotMatch(text(), /Loading/);
    // the answer for a road that is not shown any more changes nothing
    click(50, 60);
    const late = answer;
    await press('Close this road');
    late.files([lines]);
    await settle();
    assert.doesNotMatch(text(), /Width/);
  });
  it('says when the rest cannot be loaded', async () => {
    const warn = console.warn;
    console.warn = () => {};
    click(50, 0);
    answer.fail(new Error('offline'));
    await settle();
    console.warn = warn;
    assert.match(text(), /Type.*The rest could not be loaded/);
  });
  it('selects a stretch with two clicks as before, and each click shows its road', () => {
    click(20, 0);
    assert.equal(all('Apply').length, 0);
    click(150, 0);
    assert.match(text(), /New style.*Preview · 130 m.*Sample Street/);
    assert.equal(all('Apply').length, 1);
    // the next click starts again
    click(50, 0);
    assert.equal(all('Apply').length, 0);
    assert.match(text(), /click a second point/);
  });
  it('goes on from the second road when no way joins the two', () => {
    click(50, 0);
    click(20, 60);
    assert.match(text(), /No way between the two points/);
    click(120, 60);
    assert.match(text(), /Preview · 100 m/);
  });
  it('selects a change whole, edits and resets it, with undo and redo, also after a reload', async () => {
    await paint(20, 60, 'Dirt');
    await paint(80, 160, 'Gravel');
    const [dirt, gravel] = changes() as [StyleChange, StyleChange];
    click(130, 0);
    assert.match(text(), /Your style: Gravel, markings: None/);
    await press('Edit this change');
    assert.match(text(), /Your change.*Preview · 80 m/);
    await press('Cobbles');
    assert.equal(changes()[1], gravel, 'nothing is saved before Apply');
    await press('Apply');
    assert.deepEqual(changes(), [dirt, { ...gravel, surface: 4 }], 'the same change, with its stretches');
    await press('Undo');
    assert.deepEqual(changes(), [dirt, gravel]);
    await press('Redo');
    await start();
    assert.deepEqual(changes(), [dirt, { ...gravel, surface: 4 }]);
    click(130, 0);
    await press('Reset this change to the map style');
    assert.deepEqual(changes(), [dirt]);
    await press('Undo');
    assert.equal(changes().length, 2);
  });
  it('lists the changes, the newest first, and goes to one', async () => {
    await paint(20, 60, 'Dirt');
    await paint(80, 160, 'Gravel');
    assert.match(text(), /Your changes \(2\)Sample StreetGravel, markings: None · 80 mSample StreetDirt, markings: None · 40 m/);
    await press('Show on map', 1);
    assert.deepEqual([shownBox?.minX, shownBox?.maxX], [20, 60]);
    assert.equal(panel().all().filter((n) => n.className.split(' ').includes('marked')).length, 1);
    await press('Reset this change to the map style', 0);
    assert.match(text(), /Your changeSample StreetDirt/);
  });
  it('leaves changes of another kind alone and out of the list', async () => {
    const crossing = { id: 'c-1', kind: 'crossing' };
    assert.ok(await editor.layer.save([crossing]));
    await paint(20, 60, 'Dirt');
    assert.match(text(), /Your changeSample/);
    await press('Reset this change to the map style');
    assert.deepEqual(changes(), [crossing]);
  });
  it('closes the topmost with Escape: the road or the edited change, then the tool, then nothing', async () => {
    await paint(20, 60, 'Dirt');
    for (const open of [() => click(150, 0), () => (click(150, 0), click(180, 0)), () => all('Edit this change')[0]!.click()]) {
      open();
      assert.ok(escape());
      assert.ok(editor.open);
      assert.match(text(), /Click a road to see what it is/);
    }
    assert.ok(escape());
    assert.equal(editor.open, false);
    assert.equal(escape(), false, 'the map gets it');
  });
});
