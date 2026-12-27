import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { AREA_OBJECTS, LINE_LIMITS, type ObjectsDoc, type PlacedArea, type PlacedLine, type PlacedObject } from './object-doc.ts';
import { STREET } from './object-street-types.ts';
import { edit as en } from './i18n/en/edit.ts';
import { ROAD_LINES_FORMAT, type RoadLinesFile } from '../../tools/map/types.ts';
import { ObjectLayer, type PlacedObjectsStore } from './object-layer.ts';
import { FakeEvent, fakePage, type FakeNode } from './test-dom.ts';
import { MemoryUserStore } from './user-store.ts';
import type { ObjectEditorHost } from './object-editor.ts';

const page = fakePage();
const { ObjectEditor } = await import('./object-editor.ts');

describe('the object designer', () => {
  let store: MemoryUserStore;
  let layer: ObjectLayer;
  let editor: InstanceType<typeof ObjectEditor>;
  let asked: { question: string; yes: () => void } | undefined;
  const MPP = 0.1;
  const none = {} as PointerEvent;
  const panel = () => editor.panel as unknown as FakeNode;
  const all = (name: string) => panel().all().filter((n) => n.tag === 'button' && (n.getAttribute('aria-label') ?? n.textContent) === name);
  const press = (name: string) => {
    assert.ok(all(name)[0], `no button "${name}" in: ${panel().textContent}`);
    all(name)[0]!.click();
  };
  /** The field with this label. */
  const field = (label: string) => {
    const row = panel().all().find((n) => n.tag === 'label' && n.children[0]!.textContent === label);
    assert.ok(row, `no field "${label}" in: ${panel().textContent}`);
    return row.children[1]! as FakeNode & { checked: boolean };
  };
  const write = (label: string, value: string) => {
    Object.assign(field(label), { value });
    field(label).dispatch(new FakeEvent('change'));
  };
  const click = (...at: [number, number][]) => at.forEach(([x, z]) => assert.ok(editor.click(x, z, none, MPP)));
  const drag = (from: [number, number], to: [number, number]) => {
    const taken = editor.down(...from, none, MPP);
    if (taken) {
      editor.move(...to, none);
      editor.up(...to, none, true);
    }
    return taken;
  };
  /** A click as the map sends it: it goes to `click` only when nothing took the press. */
  const tap = (x: number, z: number) => {
    if (editor.down(x, z, none, MPP)) editor.up(x, z, none, false);
    else editor.click(x, z, none, MPP);
  };
  const key = (code: string, init: object = {}) => editor.key(new FakeEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), ...init }) as unknown as KeyboardEvent);
  const line = () => layer.lines.at(-1)!;
  /** East and south of the origin of the map. */
  const points = (l: PlacedLine = line()) => l.points.map(([e, n]) => [e - 1000, 1000 - n]);
  const start = async (from: PlacedObjectsStore['store'] = store, roadsAt?: ObjectEditorHost['roadsAt'], wallsNear?: ObjectEditorHost['wallsNear']) => {
    layer?.close();
    layer = await ObjectLayer.open({ store: from });
    layer.changed = () => editor.layerChanged();
    asked = undefined;
    editor = new ObjectEditor({ layer, origin: { e0: 1000, n0: 1000 }, busy: () => false, opening: () => {}, confirm: (question, yes) => (asked = { question, yes }), ...(roadsAt ? { roadsAt } : {}), ...(wallsNear ? { wallsNear } : {}) });
    page.body.replaceChildren(panel());
    editor.mapTools()[0]?.open();
  };
  beforeEach(async () => {
    store = new MemoryUserStore();
    await start();
  });

  it('draws a fence with a click for each point; the last point again ends it, and it is picked', () => {
    press('Wooden fence');
    assert.match(panel().textContent, /where the line starts/);
    click([0, 0], [20, 0], [20, 10]);
    assert.equal(layer.lines.length, 0);
    // the panel of the finished line begins at its title, also when the list was scrolled
    Object.assign(panel(), { scrollTop: 90 });
    click([20.3, 10.2]);
    assert.equal((panel() as unknown as HTMLElement).scrollTop, 0);
    assert.deepEqual([line().type, points(), line().height, line().closed, line().every], ['wooden-fence', [[0, 0], [20, 0], [20, 10]], 1.1, undefined, undefined]);
    assert.match(panel().textContent, /30 m/);
    write('Height (m)', '1,5');
    press('White');
    write('Name', 'Invented garden');
    assert.deepEqual([line().height, line().options, line().name], [1.5, { colour: 'white' }, 'Invented garden']);
    assert.equal(all('White')[0]!.getAttribute('aria-pressed'), 'true');
    write('Height (m)', '100');
    assert.equal(line().height, 2.2);
  });

  describe('beside a road', () => {
    /** A road 7 m wide to the south, 50 m east of the origin. */
    const road: RoadLinesFile = { format: ROAD_LINES_FORMAT, version: 1, lines: [{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [50, 500, -100, 50, 500, 100] }] };
    const settled = () => new Promise((done) => setImmediate(done));
    const refused = () => panel().textContent.includes(en['edit.object.limit.road'] as string);

    it('places a shrub and a hedge beside it, not on it, and moves none onto it', async () => {
      await start(store, async () => [road]);
      press('Shrub');
      click([51, 0]);
      await settled();
      assert.deepEqual([layer.objects.length, refused()], [0, true]);
      click([56, 0]);
      await settled();
      assert.deepEqual([layer.objects.length, refused()], [1, false]);
      const at = layer.objects[0]!.at;
      drag([56, 0], [49, 0]);
      await settled();
      assert.deepEqual([layer.objects[0]!.at, refused()], [at, true]);
      drag([56, 0], [60, 0]);
      await settled();
      assert.deepEqual([layer.objects[0]!.at[0], refused()], [1060, false]);
      key('Escape');
      press('Hedge');
      click([40, 20], [60, 20], [60, 20]);
      await settled();
      assert.deepEqual([layer.lines.length, refused()], [0, true]);
      key('Backspace');
      click([40, 40], [40, 40]);
      await settled();
      assert.equal(layer.lines.length, 1);
    });

    it('lets a hedge that stands on it already change its look, and a bench stand anywhere', async () => {
      press('Hedge');
      click([40, 0], [60, 0], [60, 0]);
      await layer.settled();
      await start(store, async () => [road]);
      tap(50, 0);
      write('Height (m)', '1,5');
      await settled();
      assert.equal(line().height, 1.5);
      key('Escape');
      press('Rock');
      click([50, 30]);
      await settled();
      assert.equal(layer.objects.length, 1);
    });

    it('places what was clicked also when the roads are known only after something else was chosen, says also then what was refused, and refuses nothing when they cannot be read', async () => {
      const answers: ((files: RoadLinesFile[]) => void)[] = [];
      const answer = async (files: RoadLinesFile[]) => {
        while (answers.length) {
          answers.splice(0).forEach((done) => done(files));
          await settled();
        }
      };
      await start(store, () => new Promise((done) => answers.push(done)));
      press('Shrub');
      click([0, 0]);
      key('Escape');
      await answer([]);
      assert.deepEqual([layer.objects.length, refused()], [1, false]);
      assert.match(panel().textContent, /Choose an object/, 'it is not selected');
      press('Shrub');
      click([50, 0]);
      editor.close();
      await answer([road]);
      editor.open();
      assert.deepEqual([layer.objects.length, refused()], [1, true]);
      await start(new MemoryUserStore(), () => Promise.reject(new Error('offline')));
      press('Shrub');
      click([50, 0]);
      await settled();
      assert.equal(layer.objects.length, 1);
    });
  });

  describe('turned by what is beside it', () => {
    const settled = () => new Promise((done) => setImmediate(done));
    /** A street 6 m wide through the origin, 30° from north; and the wall of a house 20 m east, 70° from north. */
    const [s30, c30, s70, c70] = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6), Math.sin((70 * Math.PI) / 180), Math.cos((70 * Math.PI) / 180)];
    const street: RoadLinesFile = { format: ROAD_LINES_FORMAT, version: 1, lines: [{ kind: '6m Strasse', surface: 'paved', width: 6, carried: false, points: [-60 * s30, 500, 60 * c30, 60 * s30, 500, -60 * c30] }] };
    const wall = [60 - 6 * s70, 6 * c70, 60 + 6 * s70, -6 * c70] as const;
    /** 4 m to the right of the middle of the street, and 1 m in front of the wall. */
    const [BY_STREET, BY_WALL]: [[number, number], [number, number]] = [[4 * c30, 4 * s30], [60 + c70, s70]];
    const shift = { shiftKey: true } as PointerEvent;
    const object = () => layer.objects.at(-1)!;
    /** Drags the yellow handle of the picked object to a heading. */
    const turn = (to: number, e = none) => {
      const { at, heading, size } = object();
      const [x, z] = [at[0] - 1000, 1000 - at[1]];
      const to2 = (deg: number, far: number): [number, number] => [x + far * Math.sin((deg * Math.PI) / 180), z - far * Math.cos((deg * Math.PI) / 180)];
      assert.ok(editor.down(...to2(heading, size[1] / 2 + 26 * 0.01), e, 0.01), 'the handle is taken');
      editor.move(...to2(to, 5), e);
      editor.up(...to2(to, 5), e, true);
    };
    const place = async (name: string, at: [number, number]) => {
      press(name);
      click(at);
      await settled();
    };
    beforeEach(() => start(store, async () => [street], async () => [wall]));

    it('stands parallel to a street and looks at it, or to a wall and looks away; elsewhere as the last one that somebody turned', async () => {
      await place('Bench', BY_STREET);
      assert.equal(object().heading, 300);
      assert.match(panel().textContent, /Align with the street/);
      key('Escape');
      await place('Bench', BY_WALL);
      assert.equal(object().heading, 160);
      assert.match(panel().textContent, /Align with the building/);
      key('Escape');
      await place('Bench', [200, 200]);
      assert.equal(object().heading, 0);
      assert.match(panel().textContent, /count from north/);
    });

    it('stops the handle at 45° from the street, and with Shift nowhere; a move later turns nothing', async () => {
      await place('Bench', BY_STREET);
      for (const [to, stop] of [[340, 345], [36, 30], [80, 75], [310, 300]] as const) {
        turn(to);
        assert.equal(object().heading, stop);
      }
      turn(52, shift);
      assert.equal(object().heading, 52);
      assert.ok(drag(BY_STREET, BY_WALL));
      await settled();
      assert.deepEqual([object().at.map((v) => Math.round(v)), object().heading], [[1060, 999], 52]);
      assert.match(panel().textContent, /Align with the building/);
      write('Direction (°)', '12,3');
      assert.equal(object().heading, 12.3);
    });

    it('counts from north for one object when the box is off, and changes nothing by that', async () => {
      await place('Bench', BY_STREET);
      const box = field('Align with the street');
      Object.assign(box, { checked: false });
      box.dispatch(new FakeEvent('change'));
      assert.equal(object().heading, 300);
      assert.match(panel().textContent, /count from north/);
      turn(310);
      assert.equal(object().heading, 315);
      assert.equal('north' in object(), false);
      key('Escape');
      await place('Bench', [BY_STREET[0] + 10 * s30, BY_STREET[1] - 10 * c30]);
      assert.equal(object().heading, 300);
    });

    it('turns with the three buttons, also from a direction with a rest, and eight times lead back', async () => {
      await place('Bench', BY_STREET);
      layer.update(object().id, { heading: 82.875 });
      press('Turn 45° to the right');
      assert.equal(object().heading, 127.875);
      for (let i = 0; i < 7; i++) press('Turn 45° to the right');
      assert.equal(object().heading, 82.875);
      for (let i = 0; i < 8; i++) press('Turn 45° to the left');
      assert.equal(object().heading, 82.875);
      press('Turn around');
      assert.equal(object().heading, 262.875);
    });

    it('turns selected things together, and eight times lead each back to its place', async () => {
      await place('Bench', [200, 200]);
      key('Escape');
      await place('Bench', [207.13, 203.37]);
      key('Escape');
      await place('Bench', [203.3, 209.01]);
      write('Direction (°)', '12,3');
      const before = structuredClone(layer.objects);
      editor.click(200, 200, shift, MPP);
      editor.click(207.13, 203.37, shift, MPP);
      press('Turn 45° to the left');
      assert.deepEqual(layer.objects.map((o) => o.heading), [315, 315, 327.3]);
      press('Undo');
      for (let i = 0; i < 8; i++) press('Turn 45° to the left');
      assert.deepEqual(layer.objects, before);
      // the handle: 45° from how they stand, and any angle with Shift
      const [top, middle]: [[number, number], [number, number]] = [[203.6, 199.7 - 26 * MPP], [203.6, 204.5]];
      const pull = (e: PointerEvent, x: number, z: number) => {
        assert.ok(editor.down(...top, e, MPP));
        editor.move(middle[0] + x, middle[1] + z, e);
        editor.up(middle[0] + x, middle[1] + z, e, true);
      };
      pull(none, 20, -17);
      assert.deepEqual(layer.objects.map((o) => o.heading), [45, 45, 57.3]);
      press('Undo');
      pull(shift, 20, -17);
      assert.ok(layer.objects[0]!.heading > 47 && layer.objects[0]!.heading < 52);
    });

    it('does not wait long for the map, and an answer that comes later turns nothing', async () => {
      let answer = (_: RoadLinesFile[]): void => {};
      await start(store, () => new Promise((done) => (answer = done)), async () => []);
      press('Bench');
      click(BY_STREET);
      await new Promise((done) => setTimeout(done, 400));
      assert.equal(object().heading, 0);
      press('Turn 45° to the right');
      answer([street]);
      await settled();
      await settled();
      assert.equal(object().heading, 45);
    });

    it('places what was clicked also when Escape or the next type comes before the map has answered, and a double click places one', async () => {
      press('Bench');
      click(BY_STREET);
      assert.equal(layer.objects.length, 0, 'it waits');
      key('Escape');
      await settled();
      assert.deepEqual(layer.objects.map((o) => o.heading), [300]);
      assert.match(panel().textContent, /Choose an object/, 'and is not selected');
      press('Bench');
      click(BY_WALL);
      press('Hedge');
      await settled();
      assert.deepEqual(layer.objects.map((o) => o.heading), [300, 160]);
      click([200, 0], [220, 0]);
      key('Enter');
      await settled();
      assert.equal(layer.lines.length, 1, 'the hedge goes on');
      key('Escape');
      press('Bench');
      click([300, 300], [300, 300]);
      await settled();
      assert.equal(layer.objects.length, 3);
    });

    describe('while the map is still read', () => {
      let answers: ((files: RoadLinesFile[]) => void)[] = [];
      /** All that was asked for is there, also what is asked for then. */
      const answer = async (...files: RoadLinesFile[]) => {
        while (answers.length) {
          answers.splice(0).forEach((done) => done(files));
          await settled();
        }
      };
      const slow = async () => {
        answers = [];
        await layer.settled();
        await start(store, () => new Promise((done) => answers.push(done)), async () => []);
      };
      const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

      it('keeps both corners of a click when the next object is begun', async () => {
        await slow();
        press('Swimming pool');
        write('Size', 'two');
        click([200, 200], [208, 216]);
        key('Escape');
        click([260, 260]);
        await answer();
        assert.deepEqual(layer.objects.map((o) => [o.at, [...o.size].sort((a, b) => a - b)]), [[[1204, 792], [8, 16]]]);
      });

      it('takes back the last click with Undo also while it waits, and nothing before it', async () => {
        await place('Bench', [200, 200]);
        const before = structuredClone(layer.objects);
        await slow();
        layer.update(before[0]!.id, { name: 'Invented' });
        press('Bench');
        click([300, 300]);
        assert.equal(all('Undo')[0]!.disabled, false);
        key('KeyZ', { key: 'z', ctrlKey: true });
        await answer();
        assert.deepEqual(layer.objects.map((o) => o.name), ['Invented']);
        // now the one before
        press('Undo');
        assert.deepEqual(layer.objects, before);
        press('Redo');
        assert.deepEqual(layer.objects.map((o) => o.name), ['Invented']);
      });

      it('turns a group with a tree by one press at a time', async () => {
        await place('Bench', [200, 200]);
        key('Escape');
        await place('Deciduous tree', [210, 200]);
        await slow();
        editor.click(200, 200, shift, MPP);
        editor.click(210, 200, shift, MPP);
        press('Turn 45° to the right');
        press('Turn 45° to the right');
        await answer();
        assert.equal(layer.objects[0]!.heading, 45);
        press('Turn 45° to the right');
        await answer();
        assert.equal(layer.objects[0]!.heading, 90);
        press('Turn 45° to the right');
        press('Undo');
        await answer();
        assert.equal(layer.objects[0]!.heading, 90);
      });

      describe('one change waits', () => {
        const items = [
          { id: 'l-1', kind: 'line', type: 'hedge', points: [[1200, 1000], [1220, 1000], [1240, 1000]], height: 1 },
          { id: 'l-2', kind: 'line', type: 'tree', points: [[1200, 900], [1230, 900]], every: 10, size: [5, 5], heading: 0, along: true },
          { id: 'a-1', kind: 'area', type: 'tree', points: [[1300, 1000], [1330, 1000], [1330, 970]], every: 10, size: [5, 5], heading: 0, scatter: 0.5, seed: 3 },
          { id: 'o-1', kind: 'object', type: 'tree', at: [1200, 800], heading: 0, size: [5, 5] },
          { id: 'o-2', kind: 'object', type: 'bench', at: [1210, 800], heading: 0, size: [1.8, 0.6], group: 'g-1' },
          { id: 'o-3', kind: 'object', type: 'shrub', at: [1220, 797], heading: 0, size: [1.5, 1.5], group: 'g-1' },
          { id: 'o-4', kind: 'object', type: 'bench', at: [1230, 800], heading: 0, size: [1.8, 0.6] },
          { id: 'g-1', kind: 'group', name: 'Invented' },
        ];
        const loading = () => panel().textContent.includes('The map is loading…');
        const controls = () => panel().all().filter((n) => n.tag === 'button' || n.tag === 'input') as (FakeNode & { readOnly?: boolean; checked: boolean })[];
        const off = () => controls().filter((n) => n.getAttribute('aria-disabled') === 'true');
        beforeEach(async () => {
          await store.put('objects', 'lv95', { format: 'yourmap-objects', version: 1, id: 'lv95', revision: 'r-1', items });
          await slow();
          assert.equal(layer.items.length, items.length);
        });
        /** What the player can select, how the change that waits begins, and what is there to drag. */
        const cases: [string, () => void, () => void, [number, number]][] = [
          ['a hedge', () => (tap(210, 0), tap(220, 0)), () => drag([200, 0], [200, 20]), [210, 0]],
          ['a row', () => tap(205, 100), () => write('Spacing (m)', '7'), [205, 100]],
          ['an area', () => tap(325, 10), () => write('Spacing (m)', '7'), [325, 10]],
          ['a tree', () => tap(200, 200), () => drag([200, 200], [200, 220]), [200, 200]],
          ['a group', () => tap(210, 200), () => press('Turn 45° to the right'), [210, 200]],
          ['several things', () => [[200, 200], [230, 200], [210, 200]].forEach(([x, z]) => editor.click(x!, z!, shift, MPP)), () => press('Put them in one line'), [200, 200]],
        ];
        for (const [name, select, begin, at] of cases)
          it(`takes no other change of ${name}, by a button, a field, a key or a drag`, async () => {
            select();
            assert.deepEqual([off().length, loading()], [0, false]);
            begin();
            assert.deepEqual([layer.items, loading()], [items, true]);
            const free = controls().filter((n) => !off().includes(n)).map((n) => n.getAttribute('aria-label') ?? n.parent!.children[0]!.textContent);
            assert.ok(off().length > 5);
            for (const n of free) assert.ok(['Close', 'Undo', 'Redo', 'Select several'].some((s) => n!.includes(s)), `${n} is on`);
            for (const n of off()) {
              n.focus();
              if (n.tag === 'button') n.click();
              else {
                if (n.type !== 'checkbox') assert.equal(n.readOnly, true);
                n.dispatch(new FakeEvent('keydown', { code: 'ArrowUp' }));
                n.checked = !n.checked;
                n.value = '8';
                n.dispatch(new FakeEvent('change'));
              }
              assert.ok(page.focused === n, 'the focus stays');
            }
            page.focused.blur();
            key('Delete');
            key('KeyY', { key: 'y', ctrlKey: true });
            assert.equal(drag(at, [at[0] + 30, at[1] + 30]), false);
            assert.deepEqual([layer.items, asked, loading()], [items, undefined, true]);
            await answer();
            assert.deepEqual([off().length, loading(), controls().some((n) => n.readOnly)], [0, false, false]);
            assert.notDeepEqual(layer.items, items);
            press('Undo');
            assert.deepEqual([layer.items, layer.canUndo], [items, false], 'it was one change');
            // and Undo while it waits
            begin();
            press('Undo');
            assert.deepEqual([off().length, loading(), all('Redo')[0]!.disabled], [0, false, false]);
            await answer();
            assert.deepEqual(layer.items, items);
          });

        it('places new things behind it, and takes no change while one of them waits', async () => {
          tap(210, 0);
          drag([200, 0], [200, 20]);
          key('Escape');
          press('Shrub');
          click([400, 400]);
          key('Escape');
          tap(200, 200);
          assert.deepEqual([off().length > 5, loading()], [true, true]);
          assert.equal(drag([200, 200], [200, 220]), false);
          // the shrub first, then the hedge
          press('Undo');
          assert.equal(loading(), true);
          press('Undo');
          assert.equal(loading(), false);
          await answer();
          assert.deepEqual(layer.items, items);
          key('Escape');
          press('Shrub');
          click([400, 400]);
          assert.equal(loading(), false, 'placing goes on');
          key('Escape');
          tap(200, 200);
          assert.equal(loading(), true);
          await answer();
          assert.deepEqual([loading(), off().length, layer.items.length], [false, 0, items.length + 1]);
        });

        it('turns no field off for a change that has not to wait', () => {
          tap(230, 200);
          const seen: unknown[] = [];
          for (const n of controls()) {
            const { setAttribute } = n;
            n.setAttribute = (k, v) => (k === 'aria-disabled' && seen.push(v), setAttribute.call(n, k, v));
          }
          press('Turn 45° to the right');
          write('Direction (°)', '12');
          assert.deepEqual([seen, layer.objects.at(-1)!.heading], [[], 12]);
        });

        it('offers Undo and Redo again when it ends, also when it was refused or failed', async () => {
          const road: RoadLinesFile = { format: ROAD_LINES_FORMAT, version: 1, lines: [{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [250, 500, -100, 250, 500, 100] }] };
          tap(210, 0);
          write('Name', 'Invented hedge');
          press('Undo');
          await layer.settled();
          const redo = () => !all('Redo')[0]!.disabled;
          assert.equal(redo(), true);
          drag([240, 0], [260, 0]);
          assert.equal(redo(), false);
          await answer(road);
          assert.match(panel().textContent, /road/);
          assert.equal(redo(), true, 'refused');
          layer.update = () => { throw new Error('made up'); };
          drag([240, 0], [240, 20]);
          await answer();
          assert.equal(redo(), true, 'failed');
        });
      });

      it('keeps what waits for a newer click when an older one is refused: Undo and Backspace take it back, and a second click places nothing', async () => {
        const road: RoadLinesFile = { format: ROAD_LINES_FORMAT, version: 1, lines: [{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [50, 500, -100, 50, 500, 100] }] };
        const failed: string[] = [];
        for (const [how, then, count] of [['Undo', () => press('Undo'), 0], ['Backspace', () => key('Backspace'), 0], ['Enter again', () => key('Enter'), 1]] as const) {
          store = new MemoryUserStore();
          await slow();
          press('Shrub');
          click([50, 0]);
          press('Hedge');
          click([200, 0], [220, 0]);
          key('Enter');
          // only what the shrub waits for: first what is beside it, then the roads
          for (let i = 0; i < 2; i++) {
            answers.splice(0).forEach((done) => done([road]));
            await settled();
          }
          assert.ok(panel().textContent.includes(en['edit.object.limit.road'] as string), 'the shrub is refused');
          assert.ok(answers.length, 'the hedge waits');
          then();
          await answer();
          if (layer.lines.length !== count) failed.push(`${how}: ${layer.lines.length}`);
        }
        assert.deepEqual(failed, []);
      });

      it('takes back what waits with Undo before a point of the line that is being drawn', async () => {
        await slow();
        press('Shrub');
        click([300, 300]);
        press('Hedge');
        click([200, 0], [220, 0]);
        press('Undo');
        await answer();
        assert.equal(layer.objects.length, 0);
        key('Enter');
        await answer();
        assert.equal(layer.lines.length, 1, 'both points are there');
      });

      it('takes back what waits with Ctrl+Z also in a field that is off, and the browser does nothing', async () => {
        await place('Deciduous tree', [200, 200]);
        await slow();
        tap(200, 200);
        await answer();
        const before = structuredClone(layer.objects);
        const name = field('Name');
        name.focus();
        const undo = () => name.dispatch(new FakeEvent('keydown', { code: 'KeyZ', key: 'z', ctrlKey: true }));
        assert.equal(undo().defaultPrevented, false, 'the text is taken back by the browser');
        // (another cell: its roads are not read yet)
        drag([200, 200], [300, 300]);
        name.focus();
        assert.equal(undo().defaultPrevented, true);
        await answer();
        assert.deepEqual([layer.objects, page.focused === name], [before, true]);
      });

      it('turns the box "Align with" off too, also when it comes while something waits', async () => {
        await place('Deciduous tree', BY_STREET);
        await slow();
        tap(...BY_STREET);
        assert.equal(answers.length, 1);
        drag(BY_STREET, [BY_STREET[0] - 5 * s30, BY_STREET[1] + 5 * c30]);
        const box = () => field('Align with the street');
        const off = () => box().getAttribute('aria-disabled') === 'true';
        // what was asked for first: what is beside the tree
        answers.shift()!([street]);
        await settled();
        assert.equal(off(), true);
        box().checked = false;
        box().dispatch(new FakeEvent('change'));
        assert.deepEqual([box().checked, panel().textContent.includes('count from north')], [true, false]);
        // read again: another box
        const first = box();
        editor.mapChanged();
        answers.pop()!([street]);
        await settled();
        assert.deepEqual([box() === first, off()], [false, true]);
        await answer(street);
        assert.equal(off(), false);
        box().checked = false;
        box().dispatch(new FakeEvent('change'));
        assert.match(panel().textContent, /count from north/);
      });

      it('reads nothing for the mouse in the frame in which the gamepad closes the map', async () => {
        const { MapScreen } = await import('./map-screen.ts');
        await slow();
        press('Bench');
        editor.hover(200, 200);
        const canvas = new Proxy({}, { get: () => () => {}, set: () => true }) as CanvasRenderingContext2D;
        const { close, update } = MapScreen.prototype;
        const map = {
          open: true, dirty: true, lastFrame: 0, lastDraw: 0, view: {}, root: {}, editMenu: { close() {} }, search: { blur() {} }, host: { onClose() {}, overlay: editor },
          canvas: { getBoundingClientRect: () => ({ width: 100, height: 100 }) },
          pollPad() { close.call(this as unknown as InstanceType<typeof MapScreen>); },
          draw: () => editor.draw(canvas, (v) => v, (v) => v, 1, MPP),
        };
        Object.assign(globalThis.window, { devicePixelRatio: 1 });
        update.call(map as unknown as InstanceType<typeof MapScreen>, 1000);
        await later(100);
        assert.deepEqual([map.open, answers.length], [false, 0]);
      });

      it('lets a click that waits land without the choice of a size after it being lost', async () => {
        await slow();
        press('Swimming pool');
        click([200, 200]);
        write('Size', 'two');
        await answer();
        assert.equal(layer.objects.length, 1);
        assert.match(panel().textContent, /Choose|corner/);
        click([260, 260], [268, 276]);
        await answer();
        assert.equal(layer.objects.length, 2);
      });

      it('reads nothing for the mouse any more when the tool or the map is closed', async () => {
        const { MapScreen, stackOverlays } = await import('./map-screen.ts');
        const canvas = new Proxy({}, { get: () => () => {}, set: () => true }) as CanvasRenderingContext2D;
        const map = { open: true, root: {}, editMenu: { close() {} }, search: { blur() {} }, host: { onClose() {}, overlay: undefined as unknown } };
        for (const close of [() => editor.close(), () => MapScreen.prototype.close.call(map as unknown as InstanceType<typeof MapScreen>)]) {
          await slow();
          Object.assign(map.host, { overlay: stackOverlays({ panel: document.createElement('div'), draw() {} }, editor) });
          press('Bench');
          const over = (x: number, z: number) => {
            editor.hover(x, z);
            editor.draw(canvas, (v) => v, (v) => v, 1, MPP);
          };
          over(200, 200);
          await later(100);
          assert.equal(answers.length, 1, 'it is read where the mouse rests');
          over(300, 200);
          close();
          await later(100);
          assert.equal(answers.length, 1);
        }
      });

      it('refuses a hedge over a road that is known, also when another file does not come', async () => {
        const road: RoadLinesFile = { format: ROAD_LINES_FORMAT, version: 1, lines: [{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [205, 500, -100, 205, 500, 100] }] };
        await start(store, (x) => (x < 210 ? Promise.resolve([road]) : new Promise(() => {})), async () => []);
        press('Hedge');
        click([200, 0], [240, 0], [240, 0]);
        await settled();
        assert.ok(panel().textContent.includes(en['edit.object.limit.road'] as string));
      });

      it('turns the handle freely until it is known what is beside the object, then by 45° from there', async () => {
        await place('Bench', BY_STREET);
        write('Direction (°)', '0');
        await slow();
        tap(...BY_STREET);
        const to = (deg: number, far: number): [number, number] => [BY_STREET[0] + far * Math.sin((deg * Math.PI) / 180), BY_STREET[1] - far * Math.cos((deg * Math.PI) / 180)];
        const grab = () => assert.ok(editor.down(...to(object().heading, 0.3 + 26 * 0.01), none, 0.01));
        grab();
        await answer(street);
        assert.match(panel().textContent, /Align with the street/);
        editor.move(...to(344, 5), none);
        editor.up(...to(344, 5), none, true);
        assert.equal(object().heading, 345);
        // let go before it is known: it waits for that
        await slow();
        tap(...BY_STREET);
        grab();
        editor.move(...to(32, 5), none);
        editor.up(...to(32, 5), none, true);
        assert.equal(object().heading, 345);
        await answer(street);
        assert.equal(object().heading, 30);
        // never known: as the player saw it
        await slow();
        tap(...BY_STREET);
        grab();
        editor.move(...to(52, 5), none);
        editor.up(...to(52, 5), none, true);
        await later(400);
        assert.equal(object().heading, 52);
      });

      it('leaves the field in which the player writes, whatever arrives', async () => {
        await place('Bench', BY_STREET);
        await slow();
        const failing = store.put.bind(store);
        tap(...BY_STREET);
        const typed = (label: string, value: string) => {
          const input = field(label);
          input.focus();
          input.value = value;
          input.dispatch(new FakeEvent('input'));
          return () => assert.deepEqual([field(label) === input, page.focused === input, input.value], [true, true, value], label);
        };
        const direction = typed('Direction (°)', '12');
        await answer(street);
        assert.match(panel().textContent, /Align with the street/);
        direction();
        editor.mapChanged();
        await answer();
        assert.match(panel().textContent, /count from north/);
        direction();
        // a save that fails
        store.put = () => Promise.reject(new Error('no connection'));
        const name = typed('Name', 'Invented');
        layer.update(object().id, { options: { colour: 'white' } });
        await layer.settled();
        assert.equal(layer.state, 'failed');
        name();
        store.put = failing;
        // a copy of a tree that waits for the roads
        await slow();
        press('Deciduous tree');
        click([300, 300]);
        await answer();
        press('Duplicate the object');
        const other = typed('Name', 'My tree');
        await answer();
        assert.equal(layer.objects.length, 3);
        other();
      });

      it('reads again what is beside an object when the map has grown, also what was on its way', async () => {
        await slow();
        press('Bench');
        click(BY_STREET);
        const before = answers.splice(0);
        editor.mapChanged();
        before.forEach((done) => done([]));
        await settled();
        await answer(street);
        assert.equal(object().heading, 300);
        key('Escape');
        editor.mapChanged();
        tap(...BY_STREET);
        await answer();
        assert.match(panel().textContent, /count from north/);
        editor.mapChanged();
        await answer(street);
        assert.match(panel().textContent, /Align with the street/);
      });
    });

    it('turns no saved object when it is loaded or picked', async () => {
      await place('Bench', BY_STREET);
      write('Direction (°)', '17');
      await layer.settled();
      await start(store, async () => [street], async () => [wall]);
      const before = structuredClone(layer.items);
      tap(...BY_STREET);
      await settled();
      assert.match(panel().textContent, /Align with the street/);
      assert.deepEqual([layer.items, layer.canUndo], [before, false]);
    });
  });

  it('closes a line at its first point, and ends one with Enter', () => {
    press('Hedge');
    click([0, 0], [20, 0], [0.2, 0.2]);
    assert.equal(layer.lines.length, 0, 'two points and the way back are no ring');
    assert.ok(key('Backspace'));
    click([20, 20], [0.2, 0.2]);
    assert.deepEqual([points(), line().closed], [[[0, 0], [20, 0], [20, 20]], true]);
    press('Duplicate the object');
    key('Escape');
    press('Hedge');
    click([0, 50]);
    key('Enter');
    assert.equal(layer.lines.length, 2, 'one point is no line');
    click([9, 50]);
    key('Enter');
    assert.deepEqual([layer.lines.length, points()], [3, [[0, 50], [9, 50]]]);
  });

  it('takes back the last point with Ctrl+Z by letter, the button and Backspace, and only then the last change', () => {
    press('Post');
    click([0, -50]);
    key('Escape');
    press('Bench');
    write('Placement', 'row');
    click([0, 0], [20, 0], [20, 10], [30, 10], [40, 10]);
    // the letter Z on a keyboard with Z and Y swapped
    assert.ok(key('KeyY', { key: 'z', ctrlKey: true }));
    press('Undo');
    key('Backspace');
    assert.ok(all('Redo')[0]!.disabled);
    key('Enter');
    assert.deepEqual(points(), [[0, 0], [20, 0]]);
    key('Escape');
    press('Hedge');
    press('Undo');
    press('Undo');
    assert.deepEqual([layer.lines.length, layer.objects.length], [0, 0]);
  });

  it('leaves with Escape: the half drawn line, the tool for it, then the panel; and the point, the line, then the panel', () => {
    press('Wooden fence');
    click([0, 0], [20, 0]);
    key('Escape');
    assert.match(panel().textContent, /where the line starts/);
    click([0, 0], [20, 0], [20, 0]);
    assert.equal(layer.lines.length, 1);
    tap(20, 0);
    assert.ok(all('Delete the object')[0], 'one of two points cannot go');
    key('Escape');
    assert.match(panel().textContent, /Drag the line/);
    key('Escape');
    assert.match(panel().textContent, /Choose an object/);
    press('Hedge');
    key('Escape');
    assert.equal(panel().hidden, false);
    key('Escape');
    assert.equal(panel().hidden, true);
    assert.equal(key('Escape'), false, 'the map closes');
  });

  it('moves a line, moves, adds and removes a point, each one step back', () => {
    press('Wooden fence');
    click([0, 0], [20, 0], [20, 10], [20, 10]);
    assert.ok(drag([5, 0.3], [6, 5.3]));
    assert.deepEqual(points(), [[1, 5], [21, 5], [21, 15]]);
    assert.ok(drag([21, 5], [31, 5]));
    assert.deepEqual(points(), [[1, 5], [31, 5], [21, 15]]);
    // the small handle between the first two
    assert.ok(drag([16, 5], [16, 0]));
    assert.deepEqual(points(), [[1, 5], [16, 0], [31, 5], [21, 15]]);
    assert.equal(drag([60, 60], [70, 70]), false, 'the map is dragged');
    // after a drag Delete is about the line
    assert.ok(all('Delete the object')[0]);
    tap(16, 0);
    press('Remove the point');
    tap(31, 5);
    key('Delete');
    assert.deepEqual([points(), asked], [[[1, 5], [21, 15]], undefined]);
    for (let i = 0; i < 5; i++) press('Undo');
    assert.deepEqual(points(), [[0, 0], [20, 0], [20, 10]]);
    key('Delete');
    assert.match(asked!.question, /Wooden fence/);
    assert.equal(layer.lines.length, 1);
    asked!.yes();
    assert.equal(layer.lines.length, 0);
    assert.match(panel().textContent, /Choose an object/);
  });

  it('changes the spacing, the direction and the turning of a row', () => {
    press('Bench');
    write('Placement', 'row');
    click([0, 0], [40, 0], [40, 0]);
    const { id, points: at, ...rest } = line();
    assert.deepEqual([rest, at.length, id.startsWith('l')], [{ kind: 'line', type: 'bench', every: 10, size: [1.8, 0.6], heading: 90, along: true }, 2, true]);
    assert.match(panel().textContent, /5 objects · 40 m/);
    write('Spacing (m)', '4');
    assert.match(panel().textContent, /11 objects · 40 m/);
    // the benches do not turn when the box is changed: the line goes east (90°)
    field('Turn with the line').checked = false;
    field('Turn with the line').dispatch(new FakeEvent('change'));
    assert.deepEqual([line().along, line().heading], [false, 180]);
    write('Direction (°)', '0');
    assert.deepEqual([line().every, line().heading], [4, 0]);
    write('Spacing (m)', '0.1');
    assert.equal(line().every, 2);
  });

  it('fills an area: a click for each corner, the first one again ends it; then its numbers, corners and copies', () => {
    const area = () => layer.areas.at(-1)!;
    const corners = (a: PlacedArea = area()) => a.points.map(([e, n]) => [e - 1000, 1000 - n]);
    press('Bench');
    write('Placement', 'row');
    assert.match(panel().textContent, /where the line starts/);
    write('Placement', 'area');
    assert.match(panel().textContent, /first corner of the area/);
    click([0, 0], [40, 0]);
    // two corners are no area
    click([40, 0], [0.2, 0.2]);
    key('Enter');
    assert.equal(layer.areas.length, 0);
    click([40, 30], [0, 30], [0.2, 0.2]);
    assert.deepEqual([layer.areas.length, layer.lines.length, corners(), area().every, area().heading], [1, 0, [[0, 0], [40, 0], [40, 30], [0, 30]], 10, 0]);
    assert.match(panel().textContent, /12 objects · 1200 m²/);
    write('Spacing (m)', '5');
    assert.match(panel().textContent, /48 objects/);
    // the arrangement counts only with some disorder
    assert.ok((field('Arrangement') as unknown as HTMLInputElement).disabled);
    write('Disorder (%)', '30');
    write('Arrangement', '7');
    write('Direction (°)', '20');
    assert.deepEqual([area().scatter, area().seed, area().heading], [0.3, 7, 20]);
    write('Spacing (m)', '0.5');
    assert.equal(area().every, 2, 'the type allows no less');
    // a drag from its middle moves it, one of a corner pulls that
    assert.ok(drag([20, 15], [30, 15]));
    assert.deepEqual(corners()[0], [10, 0]);
    assert.ok(drag([10, 0], [0, -10]));
    assert.deepEqual(corners(), [[0, -10], [50, 0], [50, 30], [10, 30]]);
    press('Duplicate the object');
    assert.deepEqual([layer.areas.length, corners()[0], area().seed], [2, [52, -10], 7]);
    // three corners stay
    tap(102, 0);
    key('Delete');
    assert.equal(corners().length, 3);
    tap(52, -10);
    key('Delete');
    assert.equal(corners().length, 3);
    asked!.yes();
    assert.equal(layer.areas.length, 1);
    // a click in it picks it
    tap(30, 20);
    assert.match(panel().textContent, /m²/);
    press('Undo');
    assert.equal(layer.areas.length, 2);
  });

  it('turns, moves, copies and keeps no line that would be too long then', async () => {
    const items = [
      { id: 'l-1', kind: 'line', type: 'wooden-fence', points: [[-1500, 1000], [3500, 1000]], height: 1 },
      { id: 'o-1', kind: 'object', type: 'bench', at: [1000, 1000], heading: 0, size: [1.8, 0.6] },
    ];
    await store.put('objects', 'lv95', { format: 'yourmap-objects', version: 1, id: 'lv95', revision: 'r-1', items });
    await start();
    tap(20, 0);
    editor.click(0, 0, { shiftKey: true } as PointerEvent, MPP);
    assert.match(panel().textContent, /2 things selected/);
    press('Turn 45° to the right');
    assert.deepEqual([layer.items, layer.lines.length, layer.canUndo], [items, 1, false]);
    assert.match(panel().textContent, /at most 5000 m/);
    press('Turn 45° to the right');
    assert.deepEqual([layer.items, layer.canUndo], [items, false]);
    // the handle
    const top = -0.3 - 26 * MPP;
    assert.ok(drag([0, top], [20, -20]));
    assert.deepEqual([layer.items, layer.canUndo], [items, false]);
    press('Turn around');
    assert.doesNotMatch(panel().textContent, /at most/);
    assert.deepEqual([layer.lines.length, layer.objects[0]!.heading], [1, 180]);
  });

  it('says when an area would have too many objects', () => {
    press('Post');
    write('Placement', 'area');
    click([0, 0], [100, 0], [100, 100], [0, 100]);
    assert.match(panel().textContent, new RegExp(`${AREA_OBJECTS} objects`));
    // the corner that was too much is not there
    click([0, 50], [0, 0]);
    assert.deepEqual([layer.areas.length, layer.areas[0]!.points.length], [1, 4]);
  });

  it('makes a group of several things: moves, turns, hides, copies, keeps and places it again, each one step back', () => {
    const shift = (x: number, z: number) => editor.click(x, z, { shiftKey: true } as PointerEvent, MPP);
    const at = () => layer.objects.map((o) => [o.at[0] - 1000, 1000 - o.at[1], o.heading]);
    press('Bench');
    click([0, 0]);
    key('Escape');
    press('Bench');
    click([10, 0]);
    key('Escape');
    press('Hedge');
    click([0, 6], [10, 6]);
    key('Enter');
    assert.equal(layer.items.length, 3);
    // Shift adds to the picked one, and takes out again
    shift(0, 0);
    assert.match(panel().textContent, /2 things selected/);
    shift(10, 0);
    shift(0, 0);
    shift(0, 0);
    assert.match(panel().textContent, /3 things selected/);
    press('Make a group');
    assert.deepEqual([layer.groups.length, new Set(layer.items.slice(0, 3).map((i) => i.group)).size], [1, 1]);
    write('Name', 'Invented corner');
    assert.equal(layer.groups[0]!.name, 'Invented corner');
    // drag one of them: all move
    assert.ok(drag([0, 0], [100, 20]));
    assert.deepEqual(at(), [[100, 20, 0], [110, 20, 0]]);
    assert.deepEqual(points(), [[100, 26], [110, 26]]);
    press('Undo');
    assert.deepEqual([at(), points()], [[[0, 0, 0], [10, 0, 0]], [[0, 6], [10, 6]]]);
    press('Redo');
    // the handle over their middle turns them all to the right by 90°
    const top = 20 - 0.3 - 26 * MPP;
    const middle: [number, number] = [105, (20 - 0.3 + 26) / 2];
    assert.ok(drag([105, top], [middle[0] + 20, middle[1]]));
    assert.deepEqual(at().map((o) => o[2]), [90, 90]);
    assert.ok(Math.abs(at()[0]![0]! - at()[1]![0]!) < 0.02 && Math.abs(at()[1]![1]! - at()[0]![1]! - 10) < 0.02);
    press('Undo');
    // out of the game, still on the map
    const seen = field('Visible in the game');
    seen.checked = false;
    seen.dispatch(new FakeEvent('change'));
    assert.equal(layer.groups[0]!.hidden, true);
    press('Undo');
    press('Keep it to place it again');
    assert.match(panel().textContent, /Kept\. You find it under "My groups"/);
    assert.deepEqual(layer.savedGroups.map((g) => [g.name, g.of.length]), [['Invented corner', 3]]);
    press('Duplicate them all');
    assert.deepEqual([layer.objects.length, layer.groups.length], [4, 2]);
    press('Delete them all');
    asked!.yes();
    assert.deepEqual([layer.objects.length, layer.groups.length], [2, 1]);
    press('Invented corner');
    assert.match(panel().textContent, /middle of the group/);
    click([200, 200]);
    assert.deepEqual([layer.objects.length, layer.groups.length], [4, 2]);
    assert.match(panel().textContent, /3 things selected/);
    assert.deepEqual(points().map(([x]) => Math.round(x!)), [195, 205]);
    press('Ungroup');
    assert.equal(layer.groups.length, 1);
    // still selected, so that they can be grouped again
    assert.match(panel().textContent, /3 things selected/);
    key('Escape');
    press('Remove Invented corner from my groups');
    asked!.yes();
    assert.deepEqual([layer.savedGroups.length, layer.objects.length], [0, 4]);
  });

  it('places each piece of street furniture, changes it and groups it with the others', () => {
    STREET.types.forEach((type, i) => {
      press(en[type.name as keyof typeof en] as string);
      click([i * 20, 0]);
      write('Direction (°)', '90');
      key('Escape');
    });
    assert.deepEqual(layer.objects.map((o) => [o.type, o.heading]), STREET.types.map((type) => [type.id, 90]));
    STREET.types.forEach((_, i) => editor.click(i * 20, 0, { shiftKey: true } as PointerEvent, MPP));
    press('Make a group');
    assert.equal(layer.objects.filter((o) => o.group === layer.groups[0]!.id).length, STREET.types.length);
  });

  it('puts a selection in one line and at equal distances, from three things on', () => {
    for (const [x, z] of [[0, 0], [5, 2], [30, 0]] as const) {
      press('Bench');
      click([x, z]);
      key('Escape');
    }
    const at = () => layer.objects.map((o) => [o.at[0] - 1000, 1000 - o.at[1]]);
    const shift = (x: number, z: number) => editor.click(x, z, { shiftKey: true } as PointerEvent, MPP);
    shift(0, 0);
    shift(5, 2);
    assert.equal(all('Put them in one line').length, 0);
    shift(30, 0);
    press('Put them in one line');
    assert.deepEqual(at(), [[0, 0], [5, 0], [30, 0]]);
    press('Space them evenly');
    assert.deepEqual(at(), [[0, 0], [15, 0], [30, 0]]);
    press('Undo');
    press('Undo');
    assert.deepEqual(at(), [[0, 0], [5, 2], [30, 0]]);
  });

  it('picks the group first and then the thing in it, and selects several without a Shift key', () => {
    for (const x of [0, 10, 20]) {
      press('Bench');
      click([x, 0]);
      key('Escape');
    }
    tap(0, 0);
    const several = field('Select several');
    several.checked = true;
    several.dispatch(new FakeEvent('change'));
    tap(10, 0);
    press('Make a group');
    const off = field('Select several');
    off.checked = false;
    off.dispatch(new FakeEvent('change'));
    key('Escape');
    tap(0, 0);
    assert.match(panel().textContent, /2 things selected/);
    tap(0, 0);
    write('Direction (°)', '45');
    assert.deepEqual(layer.objects.map((o) => o.heading), [45, 0, 0]);
    // one of a group taken out by deleting it: the group stays with the other, and goes with the last one
    key('Delete');
    asked!.yes();
    assert.equal(layer.groups.length, 1);
    tap(10, 0);
    assert.match(panel().textContent, /1 thing selected/);
    key('Delete');
    asked!.yes();
    assert.deepEqual([layer.groups.length, layer.objects.length], [0, 1]);
  });

  it('stops at the limits, with a message, and keeps what was there', () => {
    press('Post');
    write('Placement', 'row');
    click([0, 0], [LINE_LIMITS.length + 100, 0]);
    assert.match(panel().textContent, /at most 5000 m/);
    click([1500, 0]);
    assert.doesNotMatch(panel().textContent, /at most/);
    key('Enter');
    write('Spacing (m)', '1');
    assert.match(panel().textContent, /at most 1000 objects/);
    assert.deepEqual([line().every, field('Spacing (m)').value], [2, '2']);
    drag([1500, 0], [3000, 0]);
    assert.match(panel().textContent, /at most 1000 objects/);
    assert.deepEqual(points(), [[0, 0], [1500, 0]]);
    drag([1500, 0], [1400, 0]);
    assert.doesNotMatch(panel().textContent, /at most/);
    key('Escape');
    press('Wooden fence');
    click(...Array.from({ length: LINE_LIMITS.points }, (_, i) => [i * 2, (i % 2) * 2 + 50] as [number, number]));
    click([600, 0]);
    assert.match(panel().textContent, /at most 200 points/);
    key('Enter');
    assert.equal(line().points.length, 200);
  });

  it('places a bench in a colour, copies it beside, and offers no line for a pitch', () => {
    press('Football pitch');
    assert.throws(() => field('Placement'));
    press('Bench');
    assert.equal(field('Placement').tag, 'select');
    click([5, 5]);
    press('Dark wood');
    const [bench] = layer.objects as [PlacedObject];
    assert.deepEqual([bench.type, bench.size, bench.options], ['bench', [1.8, 0.6], { colour: 'dark-wood' }]);
    press('Duplicate the object');
    const copy = layer.objects[1]!;
    assert.deepEqual({ ...copy, id: '', at: [] }, { ...bench, id: '', at: [] });
    assert.ok(copy.id !== bench.id && Math.hypot(copy.at[0] - bench.at[0], copy.at[1] - bench.at[1]) > 1.8);
    write('Name', 'The copy');
    assert.deepEqual(layer.objects.map((o) => o.name), [undefined, 'The copy']);
    // a click a little beside so small a thing picks it
    key('Escape');
    tap(5, 5.6);
    assert.equal(field('Name').value, '');
  });

  it('keeps a colour that this version does not know until another is chosen, and does not touch unknown types', async () => {
    const strange = { id: 'l-1', kind: 'line', type: 'later-wall', points: [[1000, 1000], [1020, 1000]], height: 1 };
    const fence = { id: 'l-2', kind: 'line', type: 'wooden-fence', points: [[1000, 990], [1020, 990]], height: 1, options: { colour: 'octarine', later: 3 } };
    await store.put('objects', 'lv95', { format: 'yourmap-objects', version: 1, id: 'lv95', revision: 'r-1', items: [strange, fence] });
    await start();
    tap(5, 0);
    assert.match(panel().textContent, /Choose an object/, 'nothing to pick there');
    tap(5, 10);
    assert.equal(all('Wood')[0]!.getAttribute('aria-pressed'), 'true');
    write('Height (m)', '2');
    await layer.settled();
    const saved = (await store.get<ObjectsDoc>('objects', 'lv95'))!.items;
    assert.deepEqual(saved, [strange, { ...fence, height: 2 }]);
    press('Grey');
    assert.deepEqual(line().options, { colour: 'grey', later: 3 });
  });

  it('picks the smaller of two things, and the next one under it with another click', () => {
    press('Football pitch');
    click([0, 0]);
    key('Escape');
    press('Hedge');
    click([-20, 0], [20, 0], [20, 0]);
    key('Escape');
    tap(3, 0);
    assert.ok(field('Height (m)'));
    tap(3, 0);
    assert.ok(field('Width (m)'));
  });

  it('works without saving on a host that keeps objects for the visit only', async () => {
    press('Wooden fence');
    click([0, 0], [20, 0], [20, 0]);
    await layer.settled();
    assert.equal(layer.lines.length, 1);
    // another visit
    await start(new MemoryUserStore());
    assert.equal(layer.lines.length, 0);
  });

  it('is not offered by a host whose store can only be read, or that has none for objects', async () => {
    press('Wooden fence');
    click([0, 0], [20, 0], [20, 0]);
    await layer.settled();
    const readOnly: PlacedObjectsStore['store'] = { list: (kind) => store.list(kind), get: (kind, id) => store.get(kind, id) };
    await start(readOnly);
    assert.deepEqual([editor.mapTools(), layer.lines.length], [[], 1]);
  });
});
