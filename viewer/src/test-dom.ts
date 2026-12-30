/**
 * A very small page for tests of the engine's own UI modules (node has none): elements with children, attributes,
 * events that capture and bubble, and the focus. Only what those modules use; no layout, no parser, no real selectors.
 */
type Handler = (e: FakeEvent) => void;

export class FakeEvent {
  readonly type: string;
  target: FakeNode | undefined;
  relatedTarget: FakeNode | null = null;
  code = '';
  key = '';
  ctrlKey = false;
  metaKey = false;
  shiftKey = false;
  isComposing = false;
  /** Set for a press inside a shadow root: the element it is really on. */
  inner: FakeNode | undefined;
  defaultPrevented = false;
  stopped = false;
  constructor(type: string, init: Partial<FakeEvent> = {}) {
    this.type = type;
    Object.assign(this, init);
  }
  composedPath(): (FakeNode | undefined)[] {
    return [this.inner ?? this.target];
  }
  preventDefault(): void {
    this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.stopped = true;
  }
  /** (the other listeners of the same element still hear it here) */
  stopImmediatePropagation(): void {
    this.stopped = true;
  }
}

class FakeTarget {
  private readonly handlers: { type: string; fn: Handler; capture: boolean }[] = [];
  addEventListener(type: string, fn: Handler, opts: { capture?: boolean; signal?: AbortSignal } = {}): void {
    const entry = { type, fn, capture: !!opts.capture };
    this.handlers.push(entry);
    opts.signal?.addEventListener('abort', () => this.handlers.splice(this.handlers.indexOf(entry), 1));
  }
  handle(e: FakeEvent, capture: boolean): void {
    for (const h of [...this.handlers]) if (h.type === e.type && h.capture === capture) h.fn(e);
  }
}

export class FakeNode extends FakeTarget {
  readonly tag: string;
  parent: FakeNode | undefined;
  children: FakeNode[] = [];
  readonly attributes = new Map<string, string>();
  private text = '';
  id = '';
  type = '';
  title = '';
  className = '';
  hidden = false;
  disabled = false;
  tabIndex = 0;
  /** A box for `getBoundingClientRect`, set by a test. */
  box: () => { top: number; bottom: number } = () => ({ top: 0, bottom: 0 });
  /** How far the element can scroll. */
  scrollMax = 0;
  private scrolled = 0;
  isContentEditable = false;
  /** Refuses the focus, as a button in a disabled group. */
  refuses = false;
  dataset: Record<string, string> = {};
  value = '';
  style = { setProperty: (): void => {} };
  /** Laid out (the settings page skips controls that are not). */
  get offsetParent(): object | null {
    return this.hidden || (this.parent && !this.parent.offsetParent) ? null : {};
  }
  constructor(tag: string) {
    super();
    this.tag = tag;
  }

  get tagName(): string {
    return this.tag.toUpperCase();
  }
  get scrollTop(): number {
    return this.scrolled;
  }
  set scrollTop(v: number) {
    this.scrolled = Math.max(0, Math.min(this.scrollMax, v));
  }
  getBoundingClientRect() {
    return this.box();
  }
  /** Whether `other` comes before (2) or after (4) this element in the page. */
  compareDocumentPosition(other: FakeNode): number {
    if (other === this) return 0;
    const all = page.body.all();
    return all.indexOf(other) < all.indexOf(this) ? 2 : 4;
  }
  get classList() {
    const has = () => new Set(this.className.split(' ').filter(Boolean));
    return {
      contains: (c: string) => has().has(c),
      add: (...cs: string[]) => void (this.className = [...new Set([...has(), ...cs])].join(' ')),
      remove: (...cs: string[]) => void (this.className = [...has()].filter((c) => !cs.includes(c)).join(' ')),
      toggle: (c: string, on: boolean) => {
        const s = has();
        if (on) s.add(c);
        else s.delete(c);
        this.className = [...s].join(' ');
      },
    };
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.replaceChildren();
    this.text = v;
  }
  get isConnected(): boolean {
    return this === page.body || !!this.parent?.isConnected;
  }
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attributes.has(k);
  }
  removeAttribute(k: string): void {
    this.attributes.delete(k);
  }
  contains(n: FakeNode | null | undefined): boolean {
    return !!n && (n === this || this.contains(n.parent));
  }
  append(...nodes: (FakeNode | string)[]): void {
    for (const n of nodes) {
      const node = typeof n === 'string' ? Object.assign(new FakeNode('#text'), { textContent: n }) : n;
      if (node.tag === '#fragment') {
        this.append(...node.children);
        continue;
      }
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }
  appendChild(node: FakeNode): FakeNode {
    this.append(node);
    return node;
  }
  /** Adds an option to a select. */
  add(option: FakeNode): void {
    this.append(option);
  }
  remove(): void {
    if (this.contains(page.activeElement)) page.activeElement = page.body;
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = undefined;
  }
  replaceChildren(...nodes: (FakeNode | string)[]): void {
    for (const c of [...this.children]) c.remove();
    this.text = '';
    this.append(...nodes);
  }
  replaceWith(n: FakeNode): void {
    const parent = this.parent;
    if (!parent) return;
    const at = parent.children.indexOf(this);
    this.remove();
    n.remove();
    n.parent = parent;
    parent.children.splice(at, 0, n);
  }
  /** Every element below, in the page's order. */
  all(): FakeNode[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  /** Only lists of tag names; other selectors match nothing. */
  querySelectorAll(selector: string): FakeNode[] {
    const tags = selector.split(',').map((s) => s.trim());
    return this.all().filter((n) => tags.includes(n.tag));
  }
  /** Only `dialog:modal`, for an element that a test marked `modal`. */
  modal = false;
  matches(selector: string): boolean {
    return selector === 'dialog:modal' && this.modal;
  }
  querySelector(selector: string): FakeNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  closest(): null {
    return null;
  }
  scrollIntoView(): void {}
  focus(): void {
    if (!this.isConnected || this.refuses || this.hidden || page.activeElement === this) return;
    const before = page.activeElement;
    page.activeElement = this;
    before.dispatch(new FakeEvent('focusout', { relatedTarget: this }));
    const e = new FakeEvent('focus', { target: this, relatedTarget: before === page.body ? null : before });
    this.handle(e, false);
  }
  blur(): void {
    if (page.activeElement === this) page.activeElement = page.body;
  }
  click(): void {
    if (!this.disabled) this.dispatch(new FakeEvent('click'));
  }
  /** Sends an event through the page: the window's and parents' capture listeners first, then up again. */
  dispatch(e: FakeEvent): FakeEvent {
    e.target = this;
    const path: FakeTarget[] = [];
    for (let n: FakeNode | undefined = this; n; n = n.parent) path.push(n);
    path.push(win);
    for (const [targets, capture] of [[[...path].reverse(), true], [path, false]] as const)
      for (const target of targets) {
        if (e.stopped) return e;
        target.handle(e, capture);
      }
    return e;
  }
}

const win = new FakeTarget();
const page = { createDocumentFragment: () => new FakeNode('#fragment'), body: new FakeNode('body'), activeElement: undefined as unknown as FakeNode, createElement, createElementNS: (_: string, tag: string) => createElement(tag), querySelector: (selector: string) => page.body.all().find((n) => n.matches(selector)) ?? null };
// a template parses its markup into one drawing: enough for the engine's icons (`iconSvg`)
function createElement(tag: string): FakeNode {
  const node = new FakeNode(tag);
  return tag === 'template' ? Object.assign(node, { content: { firstElementChild: new FakeNode('svg') } }) : node;
}
page.activeElement = page.body;

/** Puts the small page in place of the browser's globals; returns its body and what tests do with it. */
export function fakePage() {
  // `instanceof` checks of the modules: a kind of element is its tag
  const kind = (tag: string) => class { static [Symbol.hasInstance](n: unknown) { return n instanceof FakeNode && n.tag === tag; } };
  const Option = function (textContent: string, value: string) { return Object.assign(new FakeNode('option'), { textContent, value }); };
  Object.assign(globalThis, { Option, document: page, window: win, HTMLElement: FakeNode, HTMLInputElement: kind('input'), HTMLButtonElement: kind('button'), HTMLSelectElement: kind('select'), HTMLTextAreaElement: kind('textarea'), Node: { DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4 }, SVGSVGElement: FakeNode });
  return {
    body: page.body,
    get focused() {
      return page.activeElement;
    },
    /** A key press on what has the focus; returns the event (was it stopped, was the default prevented). */
    press: (code: string, init: Partial<FakeEvent> = {}) => page.activeElement.dispatch(new FakeEvent('keydown', { code, ...init })),
  };
}
