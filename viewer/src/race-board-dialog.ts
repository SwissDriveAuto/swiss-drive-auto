/**
 * A race's "All times" dialog: its leaderboard over everything (the 3D view and the map). A filter picks "All
 * categories" or one category (each with its marker, plays and last play); the table has one row per player with the
 * best time (marked when it was driven on another build of the map or on the split screen) and the runs, the player's own row highlighted ("Jump to me" shows its page), in pages. It opens on "All
 * categories" below `BOARD_MANY_PLAYS` plays, else on the category played most. The rows come from a
 * `LeaderboardSource` (a host's, or the times of this computer); a host may add tabs. Escape or the × closes it; while it
 * is open it takes the key presses, so the game does not act on them.
 */
import { inputHeld } from './input-hold.ts';
import { BOARD_PAGE_SIZE, formatDay, openingClass, type BoardCategory, type BoardEntry, type BoardPage, type LeaderboardSource } from './race-board.ts';
import { compareBuilds, type RunBuild } from './race-build.ts';
import { classKey, formatRaceTime, type RaceClass } from './race-model.ts';
import { classMarker, RACE_CLASSES } from './race-rows.ts';
import { button, el, markerOf, pageOf } from './race-map.ts';
import type { PluginPage } from './plugins.ts';
import { activeLocale, t } from './locale.ts';
import { closeButton, iconMark, titleRow } from './ui-buttons.ts';

/** What the dialog shows: the race's name, its source and a host's extra tabs. */
export interface BoardDialogInput {
  name: string;
  source: LeaderboardSource;
  /** The build of the map now: times driven on another one are marked. Read for each page (blocks can join meanwhile). */
  build?: RunBuild | undefined;
  tabs?: readonly PluginPage[];
}

/** The engine's own tab. */
const TIMES = '';
const ALL = 'all';
/** The class of a filter option (its `classKey`); undefined for "All categories". */
const classOf = (v: string): RaceClass | undefined => RACE_CLASSES.find((c) => classKey(c) === v);

/** Calls a host's source; a throw becomes a rejection. */
const ask = <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(err);
  }
};

export class LeaderboardDialog {
  readonly root: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private input: BoardDialogInput | undefined;
  private tab = TIMES;
  private categories: readonly BoardCategory[] | undefined;
  private only: RaceClass | undefined;
  private page = 0;
  private data: BoardPage | undefined;
  private status: 'loading' | 'failed' | 'ok' = 'loading';
  /** Scroll to the player's own row once the page is drawn. */
  private jump = false;
  /** Aborted when another page is asked for or the dialog closes. */
  private request: AbortController | undefined;
  /** The element that had the focus before the dialog opened. */
  private before: HTMLElement | undefined;
  private readonly listening = new AbortController();
  /** Called when the dialog opens or closes (the game pauses the pad then). */
  onToggle: ((open: boolean) => void) | undefined;

  constructor() {
    this.root = el('div', { className: 'board-dialog', hidden: true });
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.box = el('div', { className: 'board-box' });
    this.root.append(this.box);
    // nothing below gets the clicks
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => this.key(e), { capture: true, signal: this.listening.signal });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Opens the dialog on a race (a dialog already open shows the new race). */
  open(input: BoardDialogInput): void {
    this.request?.abort();
    if (!this.isOpen) this.before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    this.input = input;
    this.tab = TIMES;
    this.categories = undefined;
    this.only = undefined;
    this.page = 0;
    this.data = undefined;
    this.root.hidden = false;
    this.root.setAttribute('aria-label', t('races.board.title', { name: input.name }));
    this.onToggle?.(true);
    this.loadCategories();
    this.box.querySelector<HTMLElement>('.board-close')?.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.request?.abort();
    this.request = undefined;
    this.root.hidden = true;
    this.input = undefined;
    this.box.replaceChildren();
    this.onToggle?.(false);
    if (this.before?.isConnected) this.before.focus();
    else (document.activeElement as HTMLElement | null)?.blur?.();
    this.before = undefined;
  }

  dispose(): void {
    this.close();
    this.listening.abort();
    this.root.remove();
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    // the game never sees a key while the dialog is open; Tab, Enter and the arrows keep their use in it
    e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.key === 'Tab') this.trapTab(e);
  }

  /** Tab and Shift+Tab go round the dialog's controls, never to what lies behind it. */
  private trapTab(e: KeyboardEvent): void {
    const controls = [...this.box.querySelectorAll<HTMLElement>('button:not(:disabled), select, input, a[href], [tabindex]:not([tabindex="-1"])')].filter((c) => c.offsetParent !== null);
    if (!controls.length) return;
    const at = controls.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? (e.shiftKey ? controls.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + controls.length) % controls.length;
    e.preventDefault();
    controls[next]!.focus();
  }

  /** A new request: the one before is dropped. */
  private next(): AbortSignal {
    this.request?.abort();
    this.request = new AbortController();
    return this.request.signal;
  }

  private loadCategories(): void {
    const input = this.input!;
    const signal = this.next();
    this.status = 'loading';
    this.render();
    ask(() => input.source.categories(signal)).then(
      (categories) => {
        if (signal.aborted) return;
        this.categories = categories;
        this.only = openingClass(categories);
        this.loadPage();
      },
      (err) => this.failed(signal, err),
    );
  }

  private loadPage(): void {
    const input = this.input!;
    const signal = this.next();
    this.status = 'loading';
    this.render();
    ask(() => input.source.page({ ...(this.only ? { class: { ...this.only } } : {}), page: this.page, size: BOARD_PAGE_SIZE, signal })).then(
      (data) => {
        if (signal.aborted) return;
        // the board got shorter while the page loaded: the last page there is
        const last = Math.max(0, Math.ceil(data.total / BOARD_PAGE_SIZE) - 1);
        if (!data.entries.length && this.page > last) {
          this.page = last;
          this.loadPage();
          return;
        }
        this.data = data;
        this.status = 'ok';
        this.render();
        if (this.jump) this.box.querySelector('tr.mine')?.scrollIntoView({ block: 'center' });
        this.jump = false;
      },
      (err) => this.failed(signal, err),
    );
  }

  private failed(signal: AbortSignal, err: unknown): void {
    if (signal.aborted) return;
    console.warn('[races] the leaderboard could not be loaded', err);
    this.status = 'failed';
    this.render();
  }

  private render(): void {
    const input = this.input;
    if (!input) return;
    const focused = document.activeElement;
    const keep = focused instanceof HTMLElement && this.box.contains(focused) ? focused.dataset.focus : undefined;
    const close = closeButton(t('races.board.closeTip'), () => this.close());
    close.classList.add('board-close');
    close.dataset.focus = 'close';
    const parts: Node[] = [titleRow(t('races.board.title', { name: input.name }), close, 'panel-title board-head')];
    const tabs = input.tabs ?? [];
    const page = tabs.find((p) => p.id === this.tab);
    if (!page) this.tab = TIMES;
    if (tabs.length) parts.push(this.tabBar(tabs));
    if (page) parts.push(page.content);
    else parts.push(...this.times());
    this.box.replaceChildren(...parts);
    if (keep) this.box.querySelector<HTMLElement>(`[data-focus="${keep}"]`)?.focus();
  }

  /** The engine's tab and the host's, when it adds any. */
  private tabBar(tabs: readonly PluginPage[]): HTMLElement {
    const bar = el('div', { className: 'race-tabs board-tabs' });
    bar.setAttribute('role', 'tablist');
    for (const { id, title } of [{ id: TIMES, title: t('races.board.tabTimes') }, ...tabs]) {
      const b = button(title, title, () => {
        this.tab = id;
        const shown = tabs.find((p) => p.id === id);
        try {
          shown?.onShow?.();
        } catch (err) {
          console.error(`[plugins] onShow of the leaderboard tab "${id}" failed`, err);
        }
        this.render();
      });
      b.dataset.focus = `tab:${id}`;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(id === this.tab));
      b.classList.toggle('active', id === this.tab);
      bar.append(b);
    }
    return bar;
  }

  /** The filter, "Jump to me", the table and the pages. */
  private times(): Node[] {
    const parts: Node[] = [];
    const data = this.data;
    if (this.categories) {
      const line = el('div', { className: 'board-filters' }, this.filter(this.categories));
      if (this.status === 'ok' && data?.mine !== undefined) {
        const mine = data.mine;
        const jump = button(t('races.board.jumpToMe'), t('races.board.jumpToMeTip'), () => {
          this.page = Math.floor(mine / BOARD_PAGE_SIZE);
          this.jump = true;
          this.loadPage();
        });
        jump.dataset.focus = 'jump';
        line.append(jump);
      }
      parts.push(line);
    }
    // while the next page loads, the last one stays (with its pager, so the focus stays on Previous or Next)
    if (this.status === 'loading') parts.push(el('p', { className: 'small board-status', textContent: t('races.board.loading') }));
    else if (this.status === 'failed') parts.push(el('p', { className: 'small board-status', textContent: t('races.board.failed') }));
    else if (data && !data.entries.length) parts.push(el('p', { className: 'small board-status', textContent: t('races.board.empty') }));
    if (data?.entries.length && this.status !== 'failed') parts.push(...this.table(data.entries));
    if (this.status !== 'failed' && data) {
      const span = pageOf(data.total, this.page, BOARD_PAGE_SIZE);
      if (span.pages > 1) parts.push(this.pager(span, data.total));
    }
    return parts;
  }

  /** "All categories" and the categories, each with its plays and last play. */
  private filter(categories: readonly BoardCategory[]): HTMLSelectElement {
    const option = (value: string, category: string, plays: number, last: string | undefined, marker = '') => {
      const text = !plays
        ? t('races.board.optionNone', { category })
        : last
          ? t('races.board.option', { category, count: plays, date: formatDay(last) })
          : t('races.board.optionCount', { category, count: plays });
      return el('option', { value, textContent: marker ? `${marker} ${text}` : text });
    };
    const plays = categories.reduce((n, c) => n + c.plays, 0);
    const last = categories.reduce<string | undefined>((m, c) => (c.last && (!m || Date.parse(c.last) > Date.parse(m)) ? c.last : m), undefined);
    const select = el(
      'select',
      { className: 'race-select board-filter', title: t('races.board.filterTip') },
      option(ALL, t('races.board.allCategories'), plays, last),
      ...categories.map((c) => {
        const marker = classMarker(c.class);
        return option(classKey(c.class), marker.label, c.plays, c.last, marker.text);
      }),
    );
    select.setAttribute('aria-label', t('races.board.filterTip'));
    select.dataset.focus = 'filter';
    select.value = this.only ? classKey(this.only) : ALL;
    select.addEventListener('change', () => {
      this.only = classOf(select.value);
      this.page = 0;
      this.data = undefined;
      this.loadPage();
    });
    return select;
  }

  /** Rank, player, category ("All categories" only), best time, runs; the player's own row highlighted. */
  private table(entries: readonly BoardEntry[]): HTMLElement[] {
    const all = !this.only;
    const other = (e: BoardEntry): boolean => compareBuilds(e.build, this.input?.build, e.class) === 'other';
    const tip = t('races.time.otherBuildTip');
    const th = (className: string, text: string) => el('th', { className, scope: 'col', textContent: text });
    const runs = new Intl.NumberFormat(activeLocale());
    const rows = entries.map((e) => {
      const marker = classMarker(e.class);
      const tr = el(
        'tr',
        { className: e.me ? 'mine' : '' },
        el('td', { className: 'bc-rank', textContent: String(e.rank) }),
        el('td', { className: 'bc-player', textContent: e.player }),
        ...(all ? [el('td', { className: 'bc-class' }, markerOf(marker))] : []),
        el('td', { className: 'bc-time' }, ...(e.splitScreen ? [iconMark('splitScreen', t('races.board.splitScreen')), ' '] : []), ...(other(e) ? [iconMark('history', tip), ' '] : []), formatRaceTime(e.time)),
        el('td', { className: 'bc-runs', textContent: runs.format(e.runs) }),
      );
      if (e.me) tr.setAttribute('aria-current', 'true');
      return tr;
    });
    const table = el(
      'table',
      { className: 'board-table' },
      el('thead', {}, el('tr', {}, th('bc-rank', t('races.board.rank')), th('bc-player', t('races.board.player')), ...(all ? [th('bc-class', t('races.board.category'))] : []), th('bc-time', t('races.board.time')), th('bc-runs', t('races.board.runs')))),
      el('tbody', {}, ...rows),
    );
    // the mark in words too: a phone shows no tooltip
    return entries.some(other) ? [table, el('p', { className: 'small board-status' }, iconMark('history', ''), ` ${tip}`)] : [table];
  }

  private pager(span: ReturnType<typeof pageOf>, total: number): HTMLElement {
    const go = (p: number) => {
      this.page = p;
      this.loadPage();
    };
    const prev = button(t('races.pager.previous'), t('races.pager.previousTip'), () => go(span.page - 1), span.page === 0);
    const next = button(t('races.pager.next'), t('races.pager.nextTip'), () => go(span.page + 1), span.page >= span.pages - 1);
    prev.dataset.focus = 'prev';
    next.dataset.focus = 'next';
    return el('div', { className: 'race-pager' }, prev, el('small', { textContent: t('races.pager.where', { from: span.from + 1, to: span.to, total, page: span.page + 1, pages: span.pages }) }), next);
  }
}
