/**
 * What every browser test uses: the `game` of a worker (its page, its server, its user folder) and `text`, the English
 * texts of the engine. A test fails when the page writes an error to its console, throws, or misses a file.
 */
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { translator } from '../src/i18n.ts';
import { messages } from '../src/i18n/en/index.ts';
import { SETTINGS_KEY } from '../src/storage-keys.ts';
import type { Options } from '../src/settings.ts';
import { housePort, SOFTWARE, userFolder, workerPort } from './places.ts';

export { expect };
/** An English text of the engine, so that a new wording breaks no test. */
export const text = translator('en', messages, messages);

/** `window.vt` (viewer/README.md): not a stable API, so not typed. */
export type Vt = any;

/** Metres east and north of the map's centre, as in make-map.ts. */
export interface Place {
  x: number;
  y: number;
  /** Above the ground, m; 0 stands on it (default). */
  up?: number;
  /** Degrees from north (default 0). */
  heading?: number;
}

export class Game {
  readonly page: Page;
  private readonly worker: number;
  /** What went wrong in the page, as one line each. */
  readonly errors: string[] = [];
  private readonly allowed: RegExp[] = [];

  constructor(page: Page, worker: number) {
    this.page = page;
    this.worker = worker;
    page.on('console', (m) => m.type() === 'error' && this.errors.push(`console: ${m.text()} (${m.location().url})`));
    page.on('pageerror', (e) => this.errors.push(`not caught: ${e.stack ?? e.message}`));
    page.on('response', (r) => r.status() >= 400 && this.errors.push(`HTTP ${r.status()}: ${r.request().method()} ${r.url()}`));
  }

  /** This test expects errors like this one (a file that it takes away, …). */
  allowErrors(...like: RegExp[]): void {
    this.allowed.push(...like);
  }

  unexpectedErrors(): string[] {
    return this.errors.filter((e) => !this.allowed.some((a) => a.test(e)));
  }

  /** Opens the game on the test map and waits until it can be played. */
  async open(at?: Place, query: Record<string, string> = {}): Promise<void> {
    const params = new URLSearchParams({ quality: 'lowest', ...(at ? { at: this.position(at) } : {}), ...query });
    for (const [k, v] of [...params]) if (v === '') params.delete(k);
    await this.page.goto(`http://127.0.0.1:${workerPort(this.worker)}/?${params}`);
    await this.ready();
  }

  /** Opens the sample house, without a map. */
  async openHouse(query = ''): Promise<void> {
    await this.page.goto(`http://127.0.0.1:${housePort}/?quality=lowest${query}`);
    await this.ready();
  }

  /** Loads the page again, as F5 does. */
  async reload(): Promise<void> {
    await this.page.reload();
    await this.ready();
  }

  /** The place as the game's links and the search write it: `E,N,height,heading` (LV95). */
  position({ x, y, up = 0, heading = 0 }: Place): string {
    return `${2601000 + x},${1201000 + y},${up},${heading}`;
  }

  async ready(): Promise<void> {
    await this.page.waitForFunction(() => 'vt' in window);
    await this.vt((vt) => vt.ready);
    await expect(this.page.locator('#splash'), 'the start screen goes away').toBeHidden();
  }

  /** Runs `fn` in the page with `window.vt`. */
  vt<R, A = undefined>(fn: (vt: Vt, arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    return this.page.evaluate(`(${fn.toString()})(window.vt, ${JSON.stringify(arg) ?? 'undefined'})`) as Promise<R>;
  }

  /** Waits until `fn` is true in the page; `what` says in words what did not come. */
  async until<A = undefined>(what: string, fn: (vt: Vt, arg: A) => unknown, arg?: A, timeout = 20_000): Promise<void> {
    await expect.poll(() => this.vt(`async (vt, arg) => !!(await (${fn.toString()})(vt, arg))` as unknown as typeof fn, arg), { message: what, timeout: SOFTWARE ? timeout * 4 : timeout, intervals: [50, 100, 200] }).toBe(true);
  }

  press(...keys: string[]): Promise<void> {
    return keys.reduce((before, key) => before.then(() => this.page.keyboard.press(key)), Promise.resolve());
  }

  /** The note at the top right shows this text of the engine (or a text like it). */
  async note(like: string | RegExp): Promise<void> {
    await expect(this.page.locator('#message'), 'the note at the top right').toContainText(like);
  }

  /** The option as the settings have it now. */
  option<K extends keyof Options>(name: K): Promise<Options[K]> {
    return this.vt((vt, n) => vt.settings.options[n], name) as Promise<Options[K]>;
  }

  /** The options that the browser keeps for the next visit. */
  savedOptions(): Promise<Partial<Options>> {
    return this.page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').options ?? {}, SETTINGS_KEY);
  }

  /** The documents that the server keeps in this worker's user folder. */
  saved<T = Record<string, unknown>>(collection: string): T[] {
    const dir = path.join(userFolder(this.worker), collection);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as T);
  }

  /** The settings page, on the tab with this name. */
  async settings(tab: string): Promise<Locator> {
    const page = this.page.locator('.settings-panel');
    if (!(await page.isVisible())) await this.press('Comma');
    await page.locator('.settings-tabs').getByRole('button', { name: tab }).click();
    return page;
  }

  /** Clicks on the open map at a place of the test map. */
  async clickMap(x: number, y: number, options?: Parameters<Page['mouse']['click']>[2] & { modifiers?: string[] }): Promise<void> {
    const at = await this.mapPoint(x, y);
    await this.page.mouse.click(at.x, at.y, options);
  }

  /** Where a place is on the screen while the map is open, CSS pixels. */
  mapPoint(x: number, y: number): Promise<{ x: number; y: number }> {
    return this.vt((vt, p) => {
      const v = vt.nav.map.state;
      return { x: v.width / 2 + (p.x - v.cx) / v.mpp, y: v.height / 2 + (-p.y - v.cz) / v.mpp };
    }, { x, y });
  }

  /** Opens the map with a view of the place, `mpp` metres for each pixel. */
  async openMap(x = 0, y = 0, mpp = 2): Promise<void> {
    if (!(await this.vt((vt) => vt.nav.mapOpen))) await this.press('KeyM');
    await this.until('the map is open and has its size', (vt) => vt.nav.mapOpen && vt.nav.roads && vt.nav.map.state.width > 1);
    await this.vt((vt, v) => {
      vt.nav.map.show(v.x, -v.y);
      vt.nav.map.zoom(v.mpp / vt.nav.map.state.mpp);
    }, { x, y, mpp });
  }
}

export const test = base.extend<{ game: Game }>({
  game: async ({ page }, use, info) => {
    // every test starts with an empty user folder and an empty browser
    rmSync(userFolder(info.parallelIndex), { recursive: true, force: true });
    const game = new Game(page, info.parallelIndex);
    await use(game);
    if (info.status === 'passed') expect(game.unexpectedErrors(), 'the page has no errors').toEqual([]);
    else for (const e of game.unexpectedErrors()) console.log(`  the page said: ${e}`);
  },
});
