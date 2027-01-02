/** The search of the large map on the small page of test-dom.ts: a text pasted into it, and how long a plugin may act on it. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeEvent, fakePage, FakeNode } from './test-dom.ts';
import type { MapScreenHost } from './map-screen.ts';

const { body } = fakePage();
Object.assign(document, { addEventListener: () => undefined });
Object.assign(FakeNode.prototype, { getContext: () => ({}) });
const { MapScreen } = await import('./map-screen.ts');

/** An open map whose host takes what starts with "mine:"; `same`: what the host was told about the last paste. */
function setup() {
  const got: { text: string; same(): boolean }[] = [];
  const host = {
    data: { manifest: { levels: [{ size: 1000 }] } },
    places: () => undefined,
    player: () => ({ x: 0, z: 0, yaw: 0 }),
    destination: () => undefined,
    setDestination: () => undefined,
    clearDestination: () => undefined,
    paste: (text: string, same: () => boolean) => (got.push({ text, same }), text.startsWith('mine:')),
    isMapKey: () => false,
    credits: [],
    openCredits: () => undefined,
    covered: () => false,
    extent: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 },
    onClose: () => undefined,
    overlay: { panel: new FakeNode('div'), mapTools: () => [{ id: 'roads', label: 'Roads', open: () => undefined }], draw: () => undefined },
  } as unknown as MapScreenHost;
  const map = new MapScreen(host);
  const root = map.root as unknown as FakeNode;
  body.append(root);
  map.openAt();
  const search = root.all().find((n) => n.className === 'map-search')!;
  const edit = root.all().find((n) => n.className === 'map-menu')!.children[0]!;
  search.focus();
  const paste = (text: string, init: Partial<FakeEvent> = {}): boolean => search.dispatch(Object.assign(new FakeEvent('paste', init), { clipboardData: { getData: () => text } })).defaultPrevented;
  return { map, search, edit, got, paste, press: (key: string) => search.dispatch(new FakeEvent('keydown', { key })) };
}

test('a text pasted into the search goes to the host, which can act on it later; what it does not take is for the search', async () => {
  const { paste, got } = setup();
  assert.equal(paste('mine:1'), true);
  assert.equal(got[0]!.text, 'mine:1');
  assert.equal(got[0]!.same(), true);
  await new Promise((r) => setTimeout(r));
  assert.equal(got[0]!.same(), true, 'after a wait');
  assert.equal(paste('a place'), false);
  assert.equal(got.length, 2);
  paste('mine:2', { defaultPrevented: true });
  assert.equal(got.length, 2, 'somebody took it already');
});

test('it does not count any more once the player does something else on the map', () => {
  type G = ReturnType<typeof setup>;
  const changes: [string, (g: G) => unknown][] = [
    ['another paste', (g) => g.paste('a place')],
    ['a search', (g) => g.search.dispatch(new FakeEvent('input'))],
    ['Escape in the search', (g) => g.press('Escape')],
    ['a point', (g) => g.map.pick(10, 10)],
    ['the menu "Edit map"', (g) => g.edit.click()],
    ['the map closed and opened again', (g) => (g.map.close(), g.map.openAt())],
  ];
  for (const [what, change] of changes) {
    const g = setup();
    g.paste('mine:1');
    assert.equal(g.got[0]!.same(), true, what);
    change(g);
    assert.equal(g.got[0]!.same(), false, what);
  }
});
