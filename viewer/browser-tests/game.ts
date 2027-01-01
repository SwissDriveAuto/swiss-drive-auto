/**
 * What every browser test uses: the `game` of a worker (its page, its server, its user folder) and `text`, the English
 * texts of the engine. A test fails when the page writes an error to its console, throws, or misses a file.
 */
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { translator } from '../src/i18n.ts';
import { messages } from '../src/i18n/en/index.ts';
import { SETTINGS_KEY } from '../src/storage-keys.ts';
import { addResult, newRace, type PackageStamp, type Pose, type RaceDoc, type ResultDoc } from '../src/race-model.ts';
import type { RunBuild } from '../src/race-build.ts';
import type { Options } from '../src/settings.ts';
import { housePort, SOFTWARE, userFolder, workerPort } from './places.ts';

export { expect };
/** An English text of the engine, so that a new wording breaks no test. */
export const text = translator('en', messages, messages);

/** `window.vt` (viewer/README.md): not a stable API, so not typed. */
export type Vt = any;

/** What a race made on the test map records about it. */
export const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2601000, n0: 1201000 }, data: 'swissALTI3D 2020, SWISSIMAGE 2021, swissBUILDINGS3D 3.0 Beta 2022, swissTLM3D 2024' };

/** A gate at a place of the test map, to be driven through eastwards. */
export const gate = (x: number, y = 20, yaw = -Math.PI / 2): Pose => ({ x, z: -y, yaw });

/** Metres east and north of the map's centre, as in make-map.ts. */
export interface Place {
  x: number;
  y: number;
  /** Flying this high above the ground, m; 0 walks (default). */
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
    await this.page.goto(this.address(at, query));
    await this.ready();
    if (at && !at.up) await this.vt((vt) => (vt.walker.fly = false));
  }

  /** The address of the game on the test map. */
  address(at?: Place, query: Record<string, string> = {}): string {
    const params = new URLSearchParams({ quality: 'lowest', ...(at ? { at: this.position(at) } : {}), ...query });
    for (const [k, v] of [...params]) if (v === '') params.delete(k);
    return `http://127.0.0.1:${workerPort(this.worker)}/?${params}`;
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
  vt<R, A = undefined>(fn: ((vt: Vt, arg: A) => R | Promise<R>) | string, arg?: A): Promise<R> {
    return this.page.evaluate(`(${fn.toString()})(window.vt, ${JSON.stringify(arg) ?? 'undefined'})`) as Promise<R>;
  }

  /** Waits until `fn` (a function, or its source) is true in the page; `what` says in words what did not come. */
  async until<A = undefined>(what: string, fn: ((vt: Vt, arg: A) => unknown) | string, arg?: A, timeout = 20_000): Promise<void> {
    await expect.poll(() => this.vt(`async (vt, arg) => !!(await (${fn.toString()})(vt, arg))`, arg), { message: what, timeout: SOFTWARE ? timeout * 4 : timeout, intervals: [50, 100, 200] }).toBe(true);
  }

  press(...keys: string[]): Promise<void> {
    return keys.reduce((before, key) => before.then(() => this.page.keyboard.press(key)), Promise.resolve());
  }

  /** Holds a key until `fn` is true in the page. */
  async hold(key: string, what: string, fn: (vt: Vt) => unknown): Promise<void> {
    await this.page.keyboard.down(key);
    try {
      await this.until(what, fn);
    } finally {
      await this.page.keyboard.up(key);
    }
  }

  /** Gets into the car (or onto the motorbike) on the street or at another place, facing `heading`, degrees from north. */
  async drive(at: Omit<Place, 'up'> = { x: 420, y: 20, heading: 90 }): Promise<void> {
    if (!(await this.vt((vt) => vt.driving?.active))) {
      await this.until('no jump holds the input', () => !document.querySelector('.input-held'));
      await this.press('KeyV');
      await this.until('V gets into the vehicle', (vt) => vt.driving?.active);
    }
    await this.vt((vt, p) => vt.placeCar(p.x, -p.y, (-(p.heading ?? 0) * Math.PI) / 180), at);
    // one frame of the game: the player is where the vehicle is, and no longer at the start of a race they were put away from
    await this.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
  }

  /**
   * Drives along the road by itself, with the keys that a player holds, up to `kmh`, until `fn` is true. Returns the
   * largest jump of the vehicle's height between two pictures, beyond a slope of 20 %, m.
   */
  async driveUntil(what: string, kmh: number, fn: ((vt: Vt) => unknown) | string): Promise<number> {
    await this.vt((vt, speed) => {
      const w = window as unknown as { pilot: { jump: number; stop(): void } };
      const down = new Set<string>();
      const key = (code: string, on: boolean) => {
        if (on === down.has(code)) return;
        if (on) down.add(code);
        else down.delete(code);
        window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true }));
      };
      let last: { x: number; y: number; z: number } | undefined;
      const pilot = {
        jump: 0,
        stop() {
          clearInterval(timer);
          for (const code of [...down]) key(code, false);
        },
      };
      const timer = setInterval(() => {
        const d = vt.driving;
        if (!d?.active) return;
        if (last) pilot.jump = Math.max(pilot.jump, Math.abs(d.y - last.y) - 0.2 * Math.hypot(d.x - last.x, d.z - last.z));
        last = { x: d.x, y: d.y, z: d.z };
        const ahead = vt.roadAhead(Math.max(8, d.speedKmh / 5));
        // positive: the point ahead lies to the left
        const turn = ahead ? Math.atan2(-(ahead.x - d.x), -(ahead.z - d.z)) - d.yaw : 0;
        const off = Math.atan2(Math.sin(turn), Math.cos(turn));
        key('KeyA', off > 0.03);
        key('KeyD', off < -0.03);
        const wanted = Math.abs(off) > 0.3 ? Math.min(25, speed) : speed;
        key('KeyW', d.speedKmh < wanted);
        key('KeyS', d.speedKmh > wanted + 10);
      }, 15);
      w.pilot = pilot;
    }, kmh);
    try {
      await this.until(what, fn, undefined, 45_000);
    } finally {
      await this.page.evaluate(() => (window as unknown as { pilot: { stop(): void } }).pilot.stop());
    }
    return this.page.evaluate(() => (window as unknown as { pilot: { jump: number } }).pilot.jump);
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

  /** Puts a document into the user folder, as if the game had saved it on an earlier day. */
  put(collection: string, doc: { id: string }): void {
    const dir = path.join(userFolder(this.worker), collection);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${doc.id}.json`), JSON.stringify(doc));
  }

  /** Puts a vehicle into the user folder: its description, and the bytes of its model. */
  addVehicle(id: string, object: Record<string, unknown>, model: string | Uint8Array): void {
    const dir = path.join(userFolder(this.worker), 'vehicles', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'object.json'), JSON.stringify({ id, ...object }));
    writeFileSync(path.join(dir, 'model.glb'), model);
  }

  /** Puts a race into the user folder; without gates of its own it runs east along the street. */
  addRace(race: Partial<RaceDoc> & { id: string }): RaceDoc {
    const doc: RaceDoc = {
      ...newRace(race.name ?? race.id, STAMP, new Date('2020-01-02T00:00:00Z')),
      start: gate(420),
      checkpoints: [gate(500), gate(560)],
      finish: gate(640),
      ...race,
    };
    this.put('races', doc);
    return doc;
  }

  /** Puts best times into the user folder, as if these runs were driven with the car on an earlier day: `[player, seconds, build of the map]`. */
  addResults(race: string, ...runs: [string, number, RunBuild?][]): void {
    const car = { vehicle: 'car', trees: true, realistic: false } as const;
    const doc = runs.reduce<ResultDoc | undefined>((prev, [player, time, build]) => addResult(prev, race, STAMP, time, [time], new Date('2020-01-03T00:00:00Z'), car, player, build).doc, undefined)!;
    this.put('results', doc);
  }

  /** The settings page, on the tab with this name. */
  async settings(tab: string): Promise<Locator> {
    const page = this.page.locator('.settings-panel');
    if (!(await page.isVisible())) await this.press('Comma');
    await page.locator('.settings-tabs').getByRole('tab', { name: tab }).click();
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
    // the browser sees the real gamepads of this computer: whoever plays on it meanwhile would move the player of the test
    await page.addInitScript(() => void (navigator.getGamepads = () => [null, null, null, null]));
    const game = new Game(page, info.parallelIndex);
    await use(game);
    if (info.status === 'passed') expect(game.unexpectedErrors(), 'the page has no errors').toEqual([]);
    else for (const e of game.unexpectedErrors()) console.log(`  the page said: ${e}`);
  },
});
