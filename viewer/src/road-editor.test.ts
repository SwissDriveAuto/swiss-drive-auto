import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { ROAD_LINES_FORMAT, type RoadLinesFile } from '../../tools/map/types.ts';
import { NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import type { StyleChange } from './road-changes.ts';
import { DesignLayer } from './road-design.ts';
import { NavGraph } from './route.ts';
import { RoadNetwork } from './roadnet.ts';
import { crossingsNear, type Crossing } from './street-life.ts';
import { FakeEvent, fakePage, type FakeNode } from './test-dom.ts';
import { MemoryUserStore } from './user-store.ts';

const page = fakePage();
const { RoadEditor } = await import('./road-editor.ts');

const line = (x: number, z: number, x2: number, z2: number, name?: string): GraphLine => ({ points: [x, -z, 500, x2, -z2, 500], cls: 'road6', flags: NAV_FLAG.car, ...(name ? { name } : {}) });
// a long street in two edges, and one that nothing joins
const graph = new NavGraph(buildGraph([line(0, 0, 100, 0, 'Sample Street'), line(100, 0, 200, 0, 'Sample Street'), line(0, 60, 200, 60)], { e0: 0, n0: 0 }));
const lines: RoadLinesFile = { format: ROAD_LINES_FORMAT, version: 1, source: 'swisstopo', lines: [{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [0, 500, 0, 200, 500, 0] }] };

// the drawn streets: a junction at x = 100 with a crossing guessed on each side
const patch = { points: [100, 500, 0, 96, 500, -4, 96, 500, 4, 104, 500, 4, 104, 500, -4] };
const town = { roads: new RoadNetwork(lines.lines, 32, [patch]), ground: () => ({ paved: 1, clear: 5 }), origin: { e0: 5, n0: 0 } };

describe('the road tool', () => {
  let store: MemoryUserStore;
  let editor: InstanceType<typeof RoadEditor>;
  let answer: { files(f: RoadLinesFile[]): void; fail(e: Error): void };
  let drawn: () => Crossing[];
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
      showCrossings: (crossings) => (drawn = () => crossingsNear({ ...town, crossings }, 0, 0, 300)),
      crossings: () => drawn(),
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
    drawn = () => crossingsNear(town, 0, 0, 300);
    await start();
  });

  it('draws the changes of a picture in place of its own, and saves nothing of them', async () => {
    await paint(50, 150, 'Gravel');
    const [own, saved] = [structuredClone(changes()), JSON.stringify(store)];
    assert.ok(own.length);
    const gone = { ...own[0]!, id: 'picture-0', parts: own[0]!.parts.map((p) => ({ ...p, line: p.line.map(([e, n]) => [e + 50_000, n]) })) } as unknown as StyleChange;
    editor.showPicture([gone]);
    assert.equal(editor.goneCount, own[0]!.parts.length);
    editor.showPicture(undefined);
    assert.equal(editor.goneCount, 0);
    assert.deepEqual(changes(), own);
    assert.equal(JSON.stringify(store), saved);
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
    const later = { id: 'c-1', kind: 'later-kind' };
    assert.ok(await editor.layer.save([later]));
    await paint(20, 60, 'Dirt');
    assert.match(text(), /Your changeSample/);
    await press('Reset this change to the map style');
    assert.deepEqual(changes(), [later]);
  });
  const kinds = () => editor.layer.changes.map((c) => c.kind);
  const at = () => drawn().map((c) => [c.source, Math.round(c.x)]);
  const event = (type = 'pointerup') => ({ type }) as PointerEvent;
  it('adds a crossing on the clicked road, drags and removes it, with undo and redo, also after a reload', async () => {
    click(30, 1);
    answer.files([lines]);
    await settle();
    await press('Add a zebra crossing here');
    assert.match(text(), /Zebra crossing.*Yours/, 'the new one is selected');
    const [added] = editor.layer.changes;
    assert.ok(at().some(([source, x]) => source === 'player' && x === 30));
    // a drag goes along the road, and to another one
    assert.ok(editor.down(30, 1, event(), 0.5));
    editor.move(60, 4);
    assert.equal(kinds().length, 1);
    editor.up(60, 4, event(), true);
    await settle();
    assert.ok(at().some(([source, x]) => source === 'player' && x === 60));
    assert.deepEqual(editor.layer.changes.map((c) => c.id), [added!.id], 'the same change');
    await press('Undo');
    assert.deepEqual(editor.layer.changes, [added]);
    await press('Redo');
    await start();
    assert.ok(at().some(([source, x]) => source === 'player' && x === 60));
    click(60, 0);
    await press('Remove this zebra crossing');
    assert.deepEqual(kinds(), []);
    await press('Undo');
    assert.deepEqual(kinds(), ['crossing']);
  });
  it('a press without a drag selects a crossing, a cancelled drag moves nothing, and beside it the map is dragged', async () => {
    click(30, 0);
    answer.files([lines]);
    await settle();
    await press('Add a zebra crossing here');
    const before = editor.layer.changes;
    assert.ok(escape());
    assert.ok(editor.down(30, 0, event(), 0.5));
    editor.up(30, 0, event(), false);
    assert.match(text(), /Yours/);
    assert.ok(editor.down(30, 0, event(), 0.5));
    editor.move(60, 0);
    editor.up(60, 0, event('pointercancel'), true);
    await settle();
    assert.equal(editor.layer.changes, before);
    assert.equal(editor.down(50, 0, event(), 0.5), false);
    assert.equal(editor.down(30, 0, event(), 3), false, 'far out no crossing is on the map');
  });
  it('hides a guessed crossing and shows it again; far out a click there is one on the road', async () => {
    const guessed = drawn().map((c) => c.x);
    assert.ok(guessed.length > 0, 'the junction has a guessed crossing');
    const x = guessed[0]!;
    editor.pick(x, 0, 3);
    assert.doesNotMatch(text(), /Guessed/);
    escape();
    click(x, 0);
    assert.match(text(), /Guessed by the game/);
    assert.equal(editor.down(x, 0, event(), 0.5), false, 'it cannot be dragged');
    await press('Hide this zebra crossing');
    assert.deepEqual([kinds(), drawn().map((c) => c.x)], [['no-crossing'], guessed.slice(1)]);
    assert.match(text(), /Hidden by you/);
    await start();
    assert.deepEqual(drawn().map((c) => c.x), guessed.slice(1));
    click(x, 0);
    await press('Show this zebra crossing again');
    assert.deepEqual([kinds(), drawn().map((c) => c.x)], [[], guessed]);
  });
  it('offers no crossing on an unpaved road', async () => {
    click(50, 0);
    answer.files([{ ...lines, lines: [{ ...lines.lines[0]!, surface: 'track' }] }]);
    await settle();
    assert.equal(all('Add a zebra crossing here').length, 0);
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
