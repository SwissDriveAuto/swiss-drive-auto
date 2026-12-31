import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GameMenu, menuStep } from './game-menu.ts';
import type { PadState } from './gamepad.ts';
import { SlotRegistry, type PluginAction, type PluginPage } from './plugins.ts';
import { SettingsPage, type SettingsHost } from './settings-page.ts';
import { defaultSettings } from './settings.ts';
import { FakeEvent, fakePage, FakeNode } from './test-dom.ts';

const dom = fakePage();
let pad: PadState | undefined;
Object.defineProperty(navigator, 'getGamepads', { value: () => [pad ?? null], configurable: true });
/** A gamepad with these buttons down. */
const hold = (...down: number[]): PadState => ({ connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) }) as unknown as PadState;

let now = 10_000;
Object.defineProperty(performance, 'now', { value: () => now, configurable: true });

const undo: (() => void)[] = [];
afterEach(() => {
  while (undo.length) undo.pop()!();
  pad = undefined;
});

/** The menu button, the menu and the settings page put together as game.ts does; `paused` is what the vehicle's input gets. */
function game() {
  const slots = new SlotRegistry();
  const gear = new FakeNode('button');
  let paused = false;
  const pause = () => (paused = menu.isOpen || settings.isOpen);
  const view = new FakeNode('canvas');
  const settings: SettingsPage = new SettingsPage({
    settings: defaultSettings,
    url: {},
    apply: () => true,
    storage: true,
    layout: () => undefined,
    onOpen: pause,
    onClose() {
      pause();
      menu.returnFocus();
    },
    menu: { open: () => menu.open() },
  } satisfies SettingsHost);
  // the settings' own pages are not drawn here (tables): only that they are shown
  const tabs: string[] = [];
  Object.assign(settings, { show: (tab: string) => void tabs.push(tab) });
  const credits: PluginPage = { id: 'credits', title: 'Credits', content: new FakeNode('div') as unknown as HTMLElement };
  const menu: GameMenu = new GameMenu(gear as unknown as HTMLButtonElement, {
    pages: () => slots.get('menu.pages'),
    actions: () => slots.get('menu.actions'),
    openPage: (p) => settings.openPage(p),
    openSettings: () => settings.open(),
    panelOpen: () => settings.isOpen,
    openCredits: () => settings.openPage(credits),
    views: () => [view as unknown as Node],
    onToggle: pause,
  });
  slots.watch(() => {
    menu.refresh();
    settings.refreshPage([credits, ...slots.get('menu.pages')]);
  });
  const root = menu.root as unknown as FakeNode;
  const panel = settings.root as unknown as FakeNode;
  dom.body.append(view, gear, root, panel);
  undo.push(() => {
    menu.dispose();
    settings.dispose();
    gear.remove();
    view.remove();
  });
  const page = (id: string, onShow?: () => void): PluginPage => ({ id, title: `Page ${id}`, content: new FakeNode('div') as unknown as HTMLElement, ...(onShow ? { onShow } : {}) });
  return { slots, view, gear, menu, settings, root, panel, tabs, page, labels: () => root.children.map((b) => b.textContent), title: () => panel.all().find((n) => n.tag === 'h2')!.textContent, get paused() { return paused; } };
}
const holds = (g: { panel: FakeNode }, p: PluginPage) => g.panel.contains(p.content as unknown as FakeNode);

test('without anything of a host the menu has the settings and the credits', () => {
  const g = game();
  assert.equal(g.gear.getAttribute('aria-haspopup'), 'menu');
  assert.equal(g.gear.title, 'Menu');
  g.gear.click();
  assert.deepEqual(g.labels(), ['Settings', 'Credits']);
  g.root.children[1]!.click();
  assert.equal(g.menu.isOpen, false);
  assert.equal(g.title(), 'Credits');
  // pages of a host come and go: the engine's own page stays
  g.slots.add('menu.pages', g.page('a'))();
  assert.equal(g.settings.isOpen, true);
  dom.press('Escape');
  assert.equal(g.settings.isOpen, false);
  assert.equal(g.paused, false);
});

test('the menu lists the pages in the order they were added, then the settings', () => {
  const g = game();
  g.slots.add('menu.pages', g.page('b'));
  g.slots.add('menu.pages', g.page('a'));
  assert.equal(g.gear.getAttribute('aria-label'), 'Menu');
  assert.equal(g.gear.getAttribute('aria-expanded'), 'false');
  g.gear.click();
  assert.deepEqual(g.labels(), ['Page b', 'Page a', 'Settings', 'Credits']);
  assert.equal(g.gear.getAttribute('aria-expanded'), 'true');
  assert.equal(g.paused, true);
  g.root.children[2]!.click();
  assert.equal(g.menu.isOpen, false);
  assert.equal(g.gear.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(g.tabs, ['driving']);
  assert.equal(g.paused, true, 'the settings are open now');
});

test('an entry of a host has its icon, and the one with `last` stays at the end and looks different', () => {
  const g = game();
  const run = () => undefined;
  g.slots.add('menu.actions', { id: 'out', title: 'Out', icon: 'exit', last: true, run });
  g.slots.add('menu.actions', { id: 'plain', title: 'Plain', run });
  g.gear.click();
  assert.deepEqual(g.labels(), ['Settings', 'Credits', 'Plain', 'Out']);
  g.slots.add('menu.actions', { id: 'late', title: 'Late', icon: 'picture', run });
  assert.deepEqual(g.labels(), ['Settings', 'Credits', 'Plain', 'Late', 'Out']);
  const icons = g.root.children.map((b) => b.children[0]!.children.length);
  assert.deepEqual(icons, [1, 1, 0, 1, 1]);
  assert.deepEqual(g.root.children.map((b) => b.classList.contains('menu-last')), [false, false, false, false, true]);
  dom.press('End');
  assert.equal(dom.focused.textContent, 'Out');
});

test('the keyboard: open, move, choose, Escape closes the topmost first and the focus goes back to the button', () => {
  const g = game();
  let shown = 0;
  const a = g.page('a', () => shown++);
  g.slots.add('menu.pages', a);
  g.gear.focus();
  const e = dom.press('Space');
  assert.equal(e.stopped && e.defaultPrevented, true, 'the viewer does not get the key');
  assert.equal(dom.focused.textContent, 'Page a');
  dom.press('ArrowUp');
  assert.equal(dom.focused.textContent, 'Credits');
  dom.press('ArrowDown');
  assert.equal(dom.press('KeyW').stopped, true, 'the vehicle gets no key');
  dom.press('Enter');
  assert.equal(g.menu.isOpen, false);
  assert.equal(g.settings.isOpen, true);
  assert.equal(g.title(), 'Page a');
  assert.ok(holds(g, a));
  assert.equal(shown, 1);
  dom.press('Escape');
  assert.equal(g.settings.isOpen, false);
  assert.equal(holds(g, a), false);
  assert.equal(g.paused, false);
  assert.equal(dom.focused, g.gear);
  dom.press('ArrowDown');
  assert.equal(g.menu.isOpen, true);
  dom.press('Escape');
  assert.equal(g.menu.isOpen, false);
  assert.equal(dom.focused, g.gear);
  assert.equal(g.paused, false);
});

test('after a click nothing keeps the focus, and a press beside the menu closes it', () => {
  const g = game();
  g.slots.add('menu.pages', g.page('a'));
  g.gear.focus();
  g.gear.click();
  dom.press('Escape');
  assert.equal(dom.focused, dom.body);
  g.gear.click();
  dom.body.dispatch(new FakeEvent('pointerdown'));
  assert.equal(g.menu.isOpen, false);
  assert.equal(g.paused, false);
});

test('the comma key opens the settings from the menu and from a page', () => {
  const g = game();
  const a = g.page('a');
  g.slots.add('menu.pages', a);
  g.menu.open();
  dom.press('Comma');
  assert.equal(g.menu.isOpen, false);
  assert.deepEqual(g.tabs, ['driving']);
  g.settings.openPage(a);
  assert.equal(g.title(), 'Page a');
  dom.press('Comma');
  assert.equal(g.title(), 'Settings');
  assert.deepEqual(g.tabs, ['driving', 'driving']);
  assert.equal(g.settings.isOpen, true);
});

test('an entry removed while the menu is open goes; the focus stays in the menu; without one the engine\'s own stay', () => {
  const g = game();
  const offA = g.slots.add('menu.pages', g.page('a'));
  const offB = g.slots.add('menu.pages', g.page('b'));
  g.menu.open();
  dom.press('ArrowDown');
  assert.equal(dom.focused.textContent, 'Page b');
  offA();
  assert.deepEqual(g.labels(), ['Page b', 'Settings', 'Credits']);
  assert.equal(dom.focused.textContent, 'Page b', 'the focus stays on its entry');
  g.slots.add('menu.pages', g.page('c'));
  offB();
  assert.deepEqual(g.labels(), ['Page c', 'Settings', 'Credits']);
  assert.equal(dom.focused.textContent, 'Page c', 'the next entry takes the focus of the one that went');
  dom.press('Escape');

  const h = game();
  const off = h.slots.add('menu.pages', h.page('a'));
  h.menu.open();
  off();
  assert.equal(h.menu.isOpen, true);
  assert.deepEqual(h.labels(), ['Settings', 'Credits']);
});

test('actions stand below the settings and the credits, stay there when pages come and go, and run once the menu is closed', () => {
  const g = game();
  const ran: string[] = [];
  const action = (id: string): PluginAction => ({ id, title: `Do ${id}`, run: () => ran.push(`${id}, menu ${g.menu.isOpen}, paused ${g.paused}, focus ${dom.focused === g.gear}`) });
  const offX = g.slots.add('menu.actions', action('x'));
  assert.equal(g.gear.getAttribute('aria-haspopup'), 'menu');
  g.gear.click();
  assert.deepEqual(g.labels(), ['Settings', 'Credits', 'Do x']);
  dom.press('End');
  const offA = g.slots.add('menu.pages', g.page('a'));
  g.slots.add('menu.actions', action('y'));
  assert.deepEqual(g.labels(), ['Page a', 'Settings', 'Credits', 'Do x', 'Do y']);
  assert.equal(dom.focused.textContent, 'Do x', 'the focus stays on its entry');
  offA();
  assert.deepEqual(g.labels(), ['Settings', 'Credits', 'Do x', 'Do y']);
  // the mouse
  g.root.children[2]!.click();
  assert.deepEqual(ran.splice(0), ['x, menu false, paused false, focus false']);
  assert.equal(g.settings.isOpen, false);
  // the keyboard: the focus is back on the button before the action runs
  g.gear.focus();
  dom.press('Enter');
  dom.press('ArrowUp');
  dom.press('Enter');
  assert.deepEqual(ran.splice(0), ['y, menu false, paused false, focus true']);
  // the gamepad
  g.gear.blur();
  g.menu.open();
  dom.press('End');
  now += 400;
  pad = hold(0);
  g.menu.update();
  g.menu.update();
  assert.deepEqual(ran.splice(0), ['y, menu false, paused false, focus false']);
  g.menu.open();
  offX();
  assert.deepEqual(g.labels(), ['Settings', 'Credits', 'Do y']);
});

test('a page removed while it is open closes and leaves nothing behind; another page or the settings stay', () => {
  const g = game();
  const a = g.page('a');
  const offA = g.slots.add('menu.pages', a);
  const offB = g.slots.add('menu.pages', g.page('b'));
  g.settings.openPage(a);
  offB();
  assert.equal(g.settings.isOpen, true);
  offA();
  assert.equal(g.settings.isOpen, false);
  assert.equal(holds(g, a), false);
  assert.equal(g.paused, false);
  const off = g.slots.add('menu.pages', a);
  g.settings.open();
  off();
  assert.equal(g.settings.isOpen, true);
  assert.equal(g.title(), 'Settings');
});

test('the gamepad: Menu goes from the settings to the menu, the d-pad moves, A chooses, B closes', () => {
  const g = game();
  const a = g.page('a');
  g.slots.add('menu.pages', a);
  // the button that opened the settings is still held
  pad = hold(9);
  g.settings.open();
  g.settings.update(1);
  assert.equal(g.settings.isOpen, true);
  pad = hold();
  g.settings.update(2);
  pad = hold(9);
  g.settings.update(3);
  assert.equal(g.settings.isOpen, false);
  assert.equal(g.menu.isOpen, true);
  g.menu.update();
  assert.equal(g.menu.isOpen, true, 'the held button does not close it again');
  const tap = (b: number) => {
    pad = hold();
    now += 400;
    g.menu.update();
    pad = hold(b);
    g.menu.update();
  };
  tap(13);
  assert.equal(dom.focused.textContent, 'Settings');
  tap(12);
  tap(0);
  assert.equal(g.title(), 'Page a');
  g.settings.update(4);
  pad = hold();
  g.settings.update(5);
  pad = hold(1);
  g.settings.update(6, true);
  assert.equal(g.settings.isOpen, true, 'a dialog over it takes the pad');
  g.settings.update(7);
  assert.equal(g.settings.isOpen, true, 'and the button it took is spent');
  pad = hold();
  g.settings.update(8);
  pad = hold(1);
  g.settings.update(9);
  assert.equal(g.settings.isOpen, false);
  assert.equal(g.paused, false);
  g.menu.open();
  tap(1);
  assert.equal(g.menu.isOpen, false);
});

test('one entry always has the mark: the stick moves it one step for each push, and a click beside it takes only the focus', () => {
  const g = game();
  const marks = () => g.root.children.filter((b) => b.classList.contains('chosen')).map((b) => b.textContent);
  g.gear.click();
  assert.deepEqual(marks(), ['Settings']);
  now += 400;
  const push = (x: number, y: number) => {
    pad = { ...hold(), axes: [x, y, 0, 0] };
    now += 100;
    g.menu.update();
  };
  for (const y of [0, 0.61, 0.58, 0.9, 0.5]) push(0, y);
  assert.deepEqual(marks(), ['Credits']);
  push(0, 0);
  push(1, 0.2);
  assert.deepEqual(marks(), ['Credits'], 'the entries stand in a column');
  push(0, 0);
  (document.activeElement as HTMLElement).blur();
  assert.deepEqual(marks(), ['Credits']);
  dom.press('Enter');
  assert.equal(g.title(), 'Credits');
});

test('a page whose onShow throws still opens', () => {
  const g = game();
  const error = console.error;
  console.error = () => undefined;
  try {
    g.settings.openPage(g.page('a', () => { throw new Error('broken'); }));
  } finally {
    console.error = error;
  }
  assert.equal(g.settings.isOpen, true);
});

/** A page with these elements in it, open; `behind` counts the keys that reach the game. */
function openWith(...nodes: FakeNode[]) {
  const g = game();
  const a = g.page('a');
  (a.content as unknown as FakeNode).append(...nodes);
  g.slots.add('menu.pages', a);
  g.settings.openPage(a);
  const [first, last] = g.panel.all().filter((n) => n.tag === 'span' && n.tabIndex === 0 && !n.className && !n.textContent) as [FakeNode, FakeNode];
  const close = g.panel.all().find((n) => n.className.includes('panel-close'))!;
  const box = g.panel.children[0]!;
  return { ...g, a, first, last, close, box };
}
const node = (tag: string, props: Partial<FakeNode> = {}) => Object.assign(new FakeNode(tag), props);

test('Tab goes round in a page, past a button that takes no focus; the menu does not open over the page', () => {
  const field = node('input', { type: 'text' });
  const g = openWith(field, node('button', { refuses: true }));
  // a page opens with the focus on the panel: Tab goes in at the top, Shift+Tab at the end
  g.first.focus();
  assert.equal(dom.focused, g.close);
  g.box.focus();
  dom.press('Tab', { shiftKey: true });
  assert.equal(dom.focused, field);
  // the browser moves on from the last control to the stop at the panel's end
  field.focus();
  g.last.focus();
  assert.equal(dom.focused, g.close);
  g.first.focus();
  assert.equal(dom.focused, field);
  field.blur();
  g.first.focus();
  assert.equal(dom.focused, g.close, 'from outside: in at the top');
  g.gear.focus();
  dom.press('Enter');
  assert.equal(g.menu.isOpen, false);
  assert.equal(g.settings.isOpen, true);
});

test('up and down scroll a page without controls, with the keys and the gamepad', () => {
  const g = openWith(node('p'));
  g.box.scrollMax = 200;
  g.box.box = () => ({ top: 0, bottom: 400 });
  dom.press('ArrowDown');
  assert.equal(g.box.scrollTop, 80);
  pad = hold();
  g.settings.update(1);
  pad = hold(13);
  g.settings.update(2);
  assert.equal(g.box.scrollTop, 160);
  dom.press('ArrowDown');
  dom.press('ArrowDown');
  assert.equal(g.box.scrollTop, 200);
  for (let i = 0; i < 3; i++) dom.press('ArrowUp');
  assert.equal(g.box.scrollTop, 0);
  dom.press('ArrowUp');
  assert.equal(dom.focused, g.close);
});

test('a control out of view is scrolled to before it takes the focus', () => {
  const near = node('button');
  const far = node('button');
  const g = openWith(near, far);
  g.box.scrollMax = 500;
  g.box.box = () => ({ top: 0, bottom: 400 });
  near.box = () => ({ top: 60 - g.box.scrollTop, bottom: 80 - g.box.scrollTop });
  far.box = () => ({ top: 500 - g.box.scrollTop, bottom: 520 - g.box.scrollTop });
  dom.press('ArrowDown');
  assert.equal(dom.focused, near);
  dom.press('ArrowDown');
  assert.equal(dom.focused, near);
  assert.equal(g.box.scrollTop, 80);
  dom.press('ArrowDown');
  dom.press('ArrowDown');
  assert.equal(dom.focused, far);
});

test('fields and widgets of a page keep the arrows; buttons, links and checkboxes give them', () => {
  const kept = [node('input', { type: 'number' }), node('input', { type: 'radio' }), node('input', { type: 'date' }), node('input', { type: 'text' }), node('textarea'), node('select'), node('div'), node('button')];
  kept.at(-1)!.setAttribute('role', 'option');
  const given = [node('button'), node('a'), node('input', { type: 'checkbox' })];
  openWith(...kept, ...given);
  for (const n of [...kept, ...given]) {
    n.focus();
    assert.equal(dom.press('ArrowUp').defaultPrevented, given.includes(n), `${n.tag} ${n.type}`);
  }
});

test('a comma typed in a page stays there, also inside a shadow root', () => {
  const field = node('textarea');
  const host = node('div');
  const g = openWith(field, host);
  field.focus();
  dom.press('Comma');
  host.focus();
  dom.press('Comma', { inner: node('input', { type: 'text' }) });
  assert.equal(g.title(), 'Page a');
  dom.press('Comma');
  assert.equal(g.title(), 'Settings');
});

test('Ctrl and Cmd keys reach the page, not the game behind it, and stay the browser’s', () => {
  const field = node('textarea');
  const g = openWith(field);
  let heard = 0;
  field.addEventListener('keydown', () => heard++);
  field.focus();
  for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
    const e = dom.press('KeyZ', init);
    assert.deepEqual([e.stopped, e.defaultPrevented], [true, false]);
  }
  assert.equal(heard, 2);
  field.blur();
  assert.equal(dom.press('KeyZ', { ctrlKey: true }).stopped, true, 'also with the focus nowhere');
  g.settings.close();
  assert.equal(dom.press('KeyZ', { ctrlKey: true }).stopped, false);
});

test('a key whose handler closes its page goes no further, and does not press the menu button', () => {
  for (const how of ['close', 'remove'] as const) {
    const g = game();
    const field = node('input', { type: 'text' });
    const a = g.page('a');
    (a.content as unknown as FakeNode).append(field);
    const off = g.slots.add('menu.pages', a);
    g.gear.focus();
    dom.press('Enter');
    dom.press('Enter');
    field.addEventListener('keydown', () => (how === 'close' ? g.settings.close() : off()));
    field.focus();
    const e = dom.press('Enter');
    assert.equal(g.settings.isOpen, false);
    assert.deepEqual([e.stopped, e.defaultPrevented], [true, true]);
    assert.equal(g.menu.isOpen, false);
  }
  const g = openWith(node('input', { type: 'text' }));
  g.panel.all().find((n) => n.tag === 'input')!.focus();
  const e = dom.press('Enter');
  assert.deepEqual([e.stopped, e.defaultPrevented], [true, false], 'an open page keeps the browser’s default (a form is sent)');
});

test('Escape: a handler of the page or its open dialog goes first, then the page closes', () => {
  const overlay = node('div');
  const dialog = node('dialog');
  const g = openWith(overlay, dialog);
  let open = true;
  overlay.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || !open) return;
    open = false;
    e.preventDefault();
  });
  overlay.focus();
  dom.press('Escape');
  assert.equal(g.settings.isOpen, true);
  dialog.modal = true;
  const e = dom.press('Escape');
  assert.equal(g.settings.isOpen, true);
  assert.equal(e.defaultPrevented, false, 'the browser closes the dialog');
  dialog.modal = false;
  dom.press('Escape');
  assert.equal(g.settings.isOpen, false);
});

test('Ctrl keys and the press that closes the menu do not reach the game', () => {
  const g = game();
  g.slots.add('menu.pages', g.page('a'));
  g.menu.open();
  const key = dom.press('KeyZ', { ctrlKey: true });
  assert.deepEqual([key.stopped, key.defaultPrevented, g.menu.isOpen], [true, false, true]);
  let pressed = 0;
  g.view.addEventListener('pointerdown', () => pressed++);
  g.view.dispatch(new FakeEvent('pointerdown'));
  assert.equal(g.menu.isOpen, false);
  assert.equal(pressed, 0);
  g.view.dispatch(new FakeEvent('pointerdown'));
  assert.equal(pressed, 1);
});

test('a second button opens the same menu under itself; without a press the button on the screen counts', () => {
  const g = game();
  let map = false;
  const second = new FakeNode('button');
  second.getBoundingClientRect = () => ({ top: 10, bottom: 40, left: 500 }) as never;
  dom.body.append(second);
  undo.push(() => second.remove());
  g.menu.addButton(second as unknown as HTMLButtonElement, () => map);
  const style = g.root.style as unknown as Record<string, string>;
  second.click();
  assert.deepEqual(g.labels(), ['Settings', 'Credits']);
  assert.deepEqual([second.getAttribute('aria-expanded'), g.gear.getAttribute('aria-expanded'), style.top], ['true', 'false', '46px']);
  dom.press('Escape');
  g.gear.click();
  assert.equal(style.top, '');
  g.gear.click();
  assert.equal(g.menu.isOpen, false);
  map = true;
  g.menu.open(true);
  dom.press('Escape');
  assert.equal(dom.focused, second);
});

test('settings that are drawn again leave a page that took their place alone', () => {
  const g = openWith(node('p'));
  (g.settings as unknown as { render(): void }).render();
  assert.ok(holds(g, g.a));
});

test('menuStep: around the ends, from no entry, and other keys', () => {
  assert.equal(menuStep('ArrowDown', 2, 3), 0);
  assert.equal(menuStep('ArrowUp', 0, 3), 2);
  assert.equal(menuStep('ArrowDown', -1, 3), 0);
  assert.equal(menuStep('ArrowUp', -1, 3), 2);
  assert.equal(menuStep('Home', 2, 3), 0);
  assert.equal(menuStep('End', 0, 3), 2);
  assert.equal(menuStep('KeyA', 0, 3), undefined);
  assert.equal(menuStep('ArrowDown', 0, 0), undefined);
});
