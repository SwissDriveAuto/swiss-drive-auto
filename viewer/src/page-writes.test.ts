import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hide, ShownSize, writeText } from './page-writes.ts';

/** Something that counts how often each of its fields is written or read. */
function counted<T extends object>(start: T): { el: T; writes: string[]; reads: string[] } {
  const writes: string[] = [];
  const reads: string[] = [];
  const el = new Proxy(start, {
    get: (o, k) => (reads.push(String(k)), Reflect.get(o, k)),
    set: (o, k, v) => (writes.push(String(k)), Reflect.set(o, k, v)),
  });
  return { el, writes, reads };
}

test('a text is written only when it changes', () => {
  const { el, writes } = counted({ textContent: '0' as string | null });
  writeText(el, '0');
  assert.equal(writes.length, 0);
  writeText(el, '12');
  writeText(el, '12');
  assert.equal(writes.length, 1);
  assert.equal(el.textContent, '12');
});

test('an element is hidden or shown only when it is not so already', () => {
  const { el, writes } = counted({ hidden: true });
  hide(el, true);
  assert.equal(writes.length, 0);
  hide(el, false);
  hide(el, false);
  assert.equal(writes.length, 1);
  assert.equal(el.hidden, false);
});

test('a size is asked for until there is one, then only when the browser says that it changed', () => {
  const before = globalThis.ResizeObserver;
  let resized = (): void => {};
  globalThis.ResizeObserver = class {
    constructor(then: () => void) {
      resized = then;
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  try {
    const { el, reads } = counted({ clientWidth: 0, clientHeight: 0 });
    const size = new ShownSize(el);
    // (not shown yet)
    assert.deepEqual(size.now, { width: 0, height: 0 });
    el.clientWidth = 200;
    el.clientHeight = 180;
    assert.deepEqual(size.now, { width: 200, height: 180 });
    const asked = reads.length;
    for (let i = 0; i < 50; i++) assert.equal(size.now.width, 200);
    assert.equal(reads.length, asked, 'asked in every frame');
    el.clientWidth = 260;
    resized();
    assert.deepEqual(size.now, { width: 260, height: 180 });
  } finally {
    globalThis.ResizeObserver = before;
  }
});
