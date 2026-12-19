/**
 * The block picker (`blocks.html`): the overview map of Switzerland with the
 * 16 km block grid, what is downloaded and built per block, a selection by
 * click or by canton, and one-click downloads and builds through the
 * viewer's server (blocks-server.ts). The selection is saved there, in the
 * git-ignored personal folder.
 */
import { BLOCK_SIZE, GRID_ANCHOR, GRID_EXTENT, blockAt } from '../../tools/lib/blocks.ts';
import { decodeLine, OVERVIEW_FORMAT, type Overview } from '../../tools/blocks/overview-format.ts';
import type { BlockDownloads, BlocksStatus, JobInfo } from '../blocks-server.ts';
import { activeLocale, gameLocale, t, useLocale, type EngineKey } from './locale.ts';
import { messages as english } from './i18n/en/index.ts';

const NS = 'http://www.w3.org/2000/svg';
/** Rough sizes per km² of Swiss land, MB (measured on one canton build). */
const MB = { base: 1.9, high: 58.3, package: 1.4, aerial: 2.0 };

interface GridBlock {
  id: string;
  /** South-west corner in overview units. */
  x: number;
  y: number;
  /** 1 km cells whose centre lies in Switzerland. */
  land: number;
  cantons: string[];
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const svg = document.getElementById('map') as unknown as SVGSVGElement;
const tip = $<HTMLDivElement>('tip');
const fmtMB = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);
const fmtBytes = (b: number) => fmtMB(b / 1e6);

let ov: Overview;
let unit = 100;
let W = 0;
let H = 0;
let blocks: GridBlock[] = [];
let status: BlocksStatus = { downloads: {}, built: {} };
const sel = new Set<string>();
let view = { x: 0, y: 0, w: 0, h: 0 };

void start();

/** The browser's storage, or undefined where the page may not use it. */
function localStorageOrNone(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

const isKey = (key: string | undefined): key is EngineKey => key !== undefined && Object.hasOwn(english, key);

/** The page's fixed texts (`data-i18n`: the text, `data-i18n-aria`: the label) in the game's language. */
function translatePage(): void {
  for (const e of document.querySelectorAll<HTMLElement>('[data-i18n]')) if (isKey(e.dataset.i18n)) e.textContent = t(e.dataset.i18n);
  for (const e of document.querySelectorAll<HTMLElement | SVGElement>('[data-i18n-aria]')) if (isKey(e.dataset.i18nAria)) e.setAttribute('aria-label', t(e.dataset.i18nAria));
  document.title = `${t('world.blocks.pageTitle')} · Your Map, Your Rules`;
  $<HTMLParagraphElement>('credits').textContent = t('world.blocks.credits', { credits: '© swisstopo (swissBOUNDARIES3D, swissTLM3D)' });
}

async function start(): Promise<void> {
  // the game's language (the player's choice in the game, else the browser's) before anything is drawn
  await useLocale(gameLocale(localStorageOrNone()));
  translatePage();
  const res = await fetch('./ch-overview.json');
  ov = (await res.json()) as Overview;
  if (ov.format !== OVERVIEW_FORMAT) throw new Error('not an overview map');
  unit = ov.unit;
  W = (GRID_EXTENT.maxE - GRID_EXTENT.minE) / unit;
  H = (GRID_EXTENT.maxN - GRID_EXTENT.minN) / unit;
  view = { x: 0, y: 0, w: W, h: H };
  blocks = gridBlocks();
  draw();
  chips();
  bind();
  try {
    const saved = (await (await fetch('./api/blocks/selection')).json()) as { blocks?: string[] };
    for (const id of saved.blocks ?? []) sel.add(id);
  } catch {
    // no saved selection
  }
  await refresh();
  setInterval(() => void refresh(), 10000);
}

// ------------------------------------------------------------------ geometry

/** Overview units to SVG: x east, y down (the overview's anchor is the grid's south-west corner, GRID_EXTENT). */
const sx = (x: number) => x;
const sy = (y: number) => H - y;

function pathOf(lines: readonly number[][], close: boolean): string {
  let d = '';
  for (const enc of lines) {
    const l = decodeLine(enc);
    for (let i = 0; i < l.length; i += 2) d += `${i ? 'L' : 'M'}${sx(l[i]!)} ${sy(l[i + 1]!)}`;
    if (close) d += 'Z';
  }
  return d;
}

/** Point in a ring (flat, decoded), even-odd. */
function inRing(r: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i]!;
    const yi = r[i + 1]!;
    const xj = r[j]!;
    const yj = r[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The blocks of the grid that hold Swiss land, with their land cells and cantons. */
function gridBlocks(): GridBlock[] {
  const cantons = ov.cantons.map((c) => {
    const rings = c.rings.map(decodeLine);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rings)
      for (let i = 0; i < r.length; i += 2) {
        minX = Math.min(minX, r[i]!);
        maxX = Math.max(maxX, r[i]!);
        minY = Math.min(minY, r[i + 1]!);
        maxY = Math.max(maxY, r[i + 1]!);
      }
    return { code: c.code, rings, minX, minY, maxX, maxY };
  });
  const size = BLOCK_SIZE / unit;
  const cell = 1000 / unit;
  const out: GridBlock[] = [];
  for (let e = GRID_EXTENT.minE; e < GRID_EXTENT.maxE; e += BLOCK_SIZE)
    for (let n = GRID_EXTENT.minN; n < GRID_EXTENT.maxN; n += BLOCK_SIZE) {
      const x = (e - GRID_ANCHOR.e) / unit;
      const y = (n - GRID_ANCHOR.n) / unit;
      const near = cantons.filter((c) => c.maxX >= x && c.minX <= x + size && c.maxY >= y && c.minY <= y + size);
      if (!near.length) continue;
      let land = 0;
      const codes = new Set<string>();
      for (let i = 0; i < size / cell; i++)
        for (let j = 0; j < size / cell; j++) {
          const px = x + (i + 0.5) * cell;
          const py = y + (j + 0.5) * cell;
          const c = near.find((k) => k.rings.some((r) => inRing(r, px, py)));
          if (c) {
            land++;
            codes.add(c.code);
          }
        }
      if (land) out.push({ id: blockAt(e, n).id, x, y, land, cantons: [...codes].sort() });
    }
  return out;
}

// ------------------------------------------------------------------ drawing

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

function draw(): void {
  svg.replaceChildren();
  const g = (cls: string) => svg.appendChild(el('g', { class: cls }));
  const land = g('cantons');
  ov.cantons.forEach((c, i) => {
    const h = (i * 137.5) % 360;
    const p = land.appendChild(el('path', { class: 'canton', d: pathOf(c.rings, true), fill: `hsl(${h} 14% 26%)` }));
    p.appendChild(el('title', {}, c.name));
  });
  g('lakes').appendChild(el('path', { class: 'lake', d: pathOf(ov.lakes, true) }));
  g('mains').appendChild(el('path', { class: 'road main', d: pathOf(ov.mainRoads, false) }));
  g('motorways').appendChild(el('path', { class: 'road motorway', d: pathOf(ov.motorways, false) }));
  const grid = g('grid');
  const size = BLOCK_SIZE / unit;
  for (const b of blocks) grid.appendChild(el('rect', { class: 'blk', 'data-id': b.id, x: sx(b.x), y: sy(b.y + size), width: size, height: size }));
  const names = g('names');
  for (const c of ov.cantons) {
    // label at the area centroid of the largest ring
    let best: [number, number] | undefined;
    let area = 0;
    for (const enc of c.rings) {
      const r = decodeLine(enc);
      let a = 0;
      let cx = 0;
      let cy = 0;
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const k = r[j]! * r[i + 1]! - r[i]! * r[j + 1]!;
        a += k;
        cx += (r[j]! + r[i]!) * k;
        cy += (r[j + 1]! + r[i + 1]!) * k;
      }
      if (Math.abs(a) > area) {
        area = Math.abs(a);
        best = [cx / (3 * a), cy / (3 * a)];
      }
    }
    if (best) names.appendChild(el('text', { class: 'name', x: sx(best[0]), y: sy(best[1]) }, c.code));
  }
  setView();
}

function setView(): void {
  svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
  // canton names keep their size on screen: about 15 px whatever the zoom
  const px = view.w / Math.max(1, svg.getBoundingClientRect().width);
  const names = svg.querySelector<SVGGElement>('g.names');
  if (names) {
    names.style.fontSize = `${15 * px}px`;
    names.style.strokeWidth = `${3.5 * px}px`;
  }
}

function paint(): void {
  for (const r of svg.querySelectorAll<SVGRectElement>('.blk')) {
    const id = r.dataset.id!;
    const b = blocks.find((k) => k.id === id)!;
    const d = status.downloads[id];
    const built = status.built[id];
    const cls = ['blk'];
    if (built) cls.push(built.aerial ? 'aerial' : 'built');
    else if (d && d.tiles.terrain >= b.land) cls.push('full');
    else if (d && d.tiles.terrain > 0) cls.push('part');
    if (d && d.tiles.imageryHigh > 0) cls.push('high');
    if (sel.has(id)) cls.push('sel');
    r.setAttribute('class', cls.join(' '));
  }
  for (const c of document.querySelectorAll<HTMLButtonElement>('#chips button')) {
    const ids = blocks.filter((b) => b.cantons.includes(c.dataset.c!)).map((b) => b.id);
    c.setAttribute('aria-pressed', String(ids.length > 0 && ids.every((id) => sel.has(id))));
  }
  summary();
}

// ------------------------------------------------------------------ panel

function chosen(): GridBlock[] {
  return blocks.filter((b) => sel.has(b.id));
}

function missing(b: GridBlock, d: BlockDownloads | undefined, kind: 'terrain' | 'imageryHigh'): number {
  return Math.max(0, b.land - (d?.tiles[kind] ?? 0));
}

function summary(): void {
  const list = chosen();
  const land = list.reduce((s, b) => s + b.land, 0);
  const baseMissing = list.reduce((s, b) => s + missing(b, status.downloads[b.id], 'terrain'), 0);
  const highMissing = list.reduce((s, b) => s + missing(b, status.downloads[b.id], 'imageryHigh'), 0);
  const onDisk = list.reduce((s, b) => {
    const d = status.downloads[b.id];
    return s + (d ? Object.values(d.bytes).reduce((a, v) => a + v, 0) : 0);
  }, 0);
  const built = list.filter((b) => status.built[b.id]);
  const builtBytes = built.reduce((s, b) => s + (status.built[b.id]!.bytes ?? 0), 0);
  const rows: [string, string][] = [
    [t('world.blocks.summary.land'), `${land.toLocaleString(activeLocale())} km²`],
    [t('world.blocks.summary.downloaded'), fmtBytes(onDisk)],
    [t('world.blocks.summary.baseMissing'), t('world.blocks.about', { size: fmtMB(baseMissing * MB.base) })],
    [t('world.blocks.summary.highMissing'), t('world.blocks.about', { size: fmtMB(highMissing * MB.high) })],
    [t('world.blocks.summary.built'), builtBytes ? t('world.blocks.summary.builtOfSize', { built: built.length, count: list.length, size: fmtBytes(builtBytes) }) : t('world.blocks.summary.builtOf', { built: built.length, count: list.length })],
    [t('world.blocks.summary.package'), t('world.blocks.summary.packageSize', { size: fmtMB(land * MB.package), aerial: fmtMB(land * MB.aerial) })],
  ];
  const box = $<HTMLDivElement>('summary');
  box.replaceChildren();
  const big = document.createElement('div');
  big.className = 'big';
  big.textContent = t('world.blocks.selected', { count: list.length });
  box.appendChild(big);
  const table = document.createElement('table');
  for (const [k, v] of rows) {
    const tr = table.insertRow();
    tr.insertCell().textContent = k;
    tr.insertCell().textContent = v;
  }
  box.appendChild(table);
  $<HTMLPreElement>('command').textContent = list.length ? `npm run blocks -- download --blocks ${list.map((b) => b.id).join(',')} --yes\nnpm run blocks -- build --blocks ${list.map((b) => b.id).join(',')} --yes` : t('world.blocks.selectFirst');
  const busy = !!status.job?.running;
  for (const b of document.querySelectorAll<HTMLButtonElement>('.act')) b.disabled = busy || !list.length;
}

function chips(): void {
  const box = $<HTMLDivElement>('chips');
  for (const c of ov.cantons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.c = c.code;
    b.title = c.name;
    b.textContent = c.code;
    b.setAttribute('aria-pressed', 'false');
    box.appendChild(b);
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function changed(): void {
  paint();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void fetch('./api/blocks/selection', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks: [...sel].sort() }) });
  }, 500);
}

async function refresh(): Promise<void> {
  try {
    status = (await (await fetch('./api/blocks/status')).json()) as BlocksStatus;
  } catch {
    return;
  }
  paint();
  await showJob();
}

async function showJob(): Promise<void> {
  const res = (await (await fetch('./api/blocks/job')).json()) as { job: JobInfo | null };
  const job = res.job;
  const box = $<HTMLDivElement>('job');
  if (!job) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const params = { command: job.args[0] ?? '', time: new Date(job.started).toLocaleTimeString(activeLocale()), code: String(job.code) };
  $<HTMLParagraphElement>('job-title').textContent = t(job.running ? 'world.blocks.job.running' : job.code === 0 ? 'world.blocks.job.finished' : 'world.blocks.job.stopped', params);
  const log = $<HTMLPreElement>('job-log');
  log.textContent = (job.lines ?? []).slice(-60).join('\n');
  log.scrollTop = log.scrollHeight;
  if (job.running) setTimeout(() => void refresh(), 2000);
}

const ACTIONS: Record<string, { body: (ids: string[]) => object; text: (l: GridBlock[]) => string }> = {
  download: {
    body: (ids) => ({ command: 'download', blocks: ids, imagery: 'low' }),
    text: (l) => t('world.blocks.ask.download', { count: l.length, size: fmtMB(l.reduce((s, b) => s + missing(b, status.downloads[b.id], 'terrain'), 0) * MB.base) }),
  },
  'download-high': {
    body: (ids) => ({ command: 'download', blocks: ids, imagery: 'high' }),
    text: (l) => t('world.blocks.ask.downloadHigh', { count: l.length, size: fmtMB(l.reduce((s, b) => s + missing(b, status.downloads[b.id], 'imageryHigh'), 0) * MB.high) }),
  },
  build: {
    body: (ids) => ({ command: 'build', blocks: ids }),
    text: (l) => t('world.blocks.ask.build', { count: l.length, size: fmtMB(l.reduce((s, b) => s + b.land, 0) * MB.package) }),
  },
  'build-aerial': {
    body: (ids) => ({ command: 'build', blocks: ids, aerial: true }),
    text: (l) => t('world.blocks.ask.buildAerial', { count: l.length, size: fmtMB(l.reduce((s, b) => s + b.land, 0) * (MB.package + MB.aerial)) }),
  },
};

let pending: string | undefined;
function ask(act: string): void {
  pending = act;
  $<HTMLParagraphElement>('confirm-text').textContent = ACTIONS[act]!.text(chosen());
  $<HTMLDivElement>('confirm').hidden = false;
}

async function run(): Promise<void> {
  const act = pending;
  $<HTMLDivElement>('confirm').hidden = true;
  pending = undefined;
  if (!act) return;
  const res = await fetch('./api/blocks/job', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ACTIONS[act]!.body(chosen().map((b) => b.id))) });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    $<HTMLParagraphElement>('job-title').textContent = t('world.blocks.job.notStarted', { error: err.error ?? res.statusText });
    $<HTMLDivElement>('job').hidden = false;
    return;
  }
  await refresh();
}

// ------------------------------------------------------------------ input

function bind(): void {
  let drag: { x: number; y: number; vx: number; vy: number; moved: boolean } | undefined;
  const toSvg = (cx: number, cy: number) => {
    const r = svg.getBoundingClientRect();
    // the viewBox is fitted into the element keeping its aspect (meet): find the scale and offsets
    const s = Math.max(view.w / r.width, view.h / r.height);
    const ox = (r.width * s - view.w) / 2;
    const oy = (r.height * s - view.h) / 2;
    return { x: view.x - ox + (cx - r.left) * s, y: view.y - oy + (cy - r.top) * s, s };
  };
  svg.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) {
        svg.classList.add('dragging');
        const { s } = toSvg(e.clientX, e.clientY);
        view.x = drag.vx - dx * s;
        view.y = drag.vy - dy * s;
        setView();
      }
      return;
    }
    const id = (e.target as Element).getAttribute('data-id');
    if (!id) {
      tip.hidden = true;
      return;
    }
    const b = blocks.find((k) => k.id === id)!;
    const d = status.downloads[id];
    const built = status.built[id];
    const lines = [
      `${id} · ${b.cantons.join(', ')}`,
      t('world.blocks.tip.land', { area: b.land }),
      d ? t('world.blocks.tip.downloads', { terrain: d.tiles.terrain, land: b.land, low: d.tiles.imagery, high: d.tiles.imageryHigh, years: d.years.join(', ') }) : t('world.blocks.tip.nothing'),
      built ? [t('world.blocks.tip.built', { count: built.cells.length }), ...(built.aerial ? [t('world.blocks.tip.aerial')] : []), ...(built.built ? [new Date(built.built).toLocaleDateString(activeLocale())] : [])].join(', ') : t('world.blocks.tip.notBuilt'),
    ];
    tip.textContent = lines.join('\n');
    tip.style.whiteSpace = 'pre-line';
    const wrap = svg.getBoundingClientRect();
    tip.style.left = `${Math.min(e.clientX - wrap.left + 14, wrap.width - 290)}px`;
    tip.style.top = `${e.clientY - wrap.top + 14}px`;
    tip.hidden = false;
  });
  svg.addEventListener('pointerup', (e) => {
    const wasDrag = drag?.moved;
    drag = undefined;
    svg.classList.remove('dragging');
    if (wasDrag) return;
    const id = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.getAttribute('data-id');
    if (!id) return;
    if (sel.has(id)) sel.delete(id);
    else sel.add(id);
    changed();
  });
  svg.addEventListener('pointerleave', () => (tip.hidden = true));
  const zoom = (f: number, cx?: number, cy?: number) => {
    const r = svg.getBoundingClientRect();
    const p = toSvg(cx ?? r.left + r.width / 2, cy ?? r.top + r.height / 2);
    const w = Math.min(W * 1.5, Math.max(BLOCK_SIZE / unit, view.w * f));
    const k = w / view.w;
    view = { x: p.x - (p.x - view.x) * k, y: p.y - (p.y - view.y) * k, w, h: view.h * k };
    setView();
  };
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoom(e.deltaY > 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY);
  }, { passive: false });
  $<HTMLButtonElement>('zoom-in').addEventListener('click', () => zoom(1 / 1.5));
  $<HTMLButtonElement>('zoom-out').addEventListener('click', () => zoom(1.5));
  $<HTMLButtonElement>('zoom-reset').addEventListener('click', () => {
    view = { x: 0, y: 0, w: W, h: H };
    setView();
  });
  for (const cb of document.querySelectorAll<HTMLInputElement>('#layers input')) cb.addEventListener('change', () => svg.classList.toggle(`hide-${cb.dataset.layer}`, !cb.checked));
  $<HTMLDivElement>('chips').addEventListener('click', (e) => {
    const code = (e.target as HTMLElement).dataset?.c;
    if (!code) return;
    const ids = blocks.filter((b) => b.cantons.includes(code)).map((b) => b.id);
    const all = ids.every((id) => sel.has(id));
    for (const id of ids) {
      if (all) sel.delete(id);
      else sel.add(id);
    }
    changed();
  });
  $<HTMLButtonElement>('clear').addEventListener('click', () => {
    sel.clear();
    changed();
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('.act')) b.addEventListener('click', () => ask(b.dataset.act!));
  $<HTMLButtonElement>('confirm-yes').addEventListener('click', () => void run());
  $<HTMLButtonElement>('confirm-no').addEventListener('click', () => {
    pending = undefined;
    $<HTMLDivElement>('confirm').hidden = true;
  });
  $<HTMLButtonElement>('copy').addEventListener('click', () => void navigator.clipboard.writeText($<HTMLPreElement>('command').textContent ?? '').catch(() => {}));
}
