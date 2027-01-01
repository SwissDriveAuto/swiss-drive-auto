/** The pause with its free camera (game-pause.ts). */
import { DEFAULT_RAMP } from '../src/ramp.ts';
import { expect, gate, test, text, type Game, type Vt } from './game.ts';
import { stoppedClock, type ClockWindow } from './stopped-clock.ts';

const hint = (game: Game) => game.page.locator('#pause-hint');
const eye = (vt: Vt) => vt.camera.getWorldPosition(vt.camera.position.clone()).toArray() as number[];

/** Drives a race over a ramp, frame by frame; with `pause` it stands still in the middle of the jump while the camera moves. */
async function jumpRace(game: Game, pause: boolean) {
  await game.page.addInitScript(stoppedClock);
  game.addRace({ id: 'jump', name: 'Jump race', ramps: [{ ...DEFAULT_RAMP, ...gate(480), width: 8 }] });
  await game.open({ x: 420, y: 15 });
  await game.press('Enter');
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
  await game.vt((vt) => {
    const w = window as unknown as { finished: unknown[] };
    w.finished = [];
    vt.plugins.events.on('raceFinished', (e: unknown) => w.finished.push(e));
  });
  // everything near the street is loaded before the clock stops
  await game.page.waitForTimeout(3000);
  return game.vt(async (vt, withPause) => {
    const clock = (window as unknown as ClockWindow).testClock;
    const key = (type: 'keydown' | 'keyup', code: string) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
    const press = (code: string) => (key('keydown', code), key('keyup', code));
    const canvas = vt.renderer.domElement as HTMLElement;
    /** A whole number: the steps are then the same, whenever they come. */
    const step = () => clock.step(16);
    const state = () => {
      const d = vt.driving;
      return [d.x, d.y, d.z, d.yaw, d.pitch, d.roll, d.speedKmh, vt.races.run.elapsed ?? -1] as number[];
    };
    const world = () => {
      const { street, trees } = vt.worldStreamer;
      return [vt.graphics.uniforms.vtTime.value, street.cycle.value, trees.uniforms.vtTreeTime.value] as number[];
    };
    const eye = () => vt.camera.getWorldPosition(vt.camera.position.clone()).toArray() as number[];
    clock.start();
    // the last frame that was asked for before
    await new Promise((r) => setTimeout(r, 200));
    vt.races.restart();
    for (let i = 0; i < 100; i++) await step();
    key('keydown', 'KeyW');
    const frames: number[][] = [];
    const cameras: number[][] = [];
    let flying = 0;
    const paused = { states: [] as number[][], worlds: [] as number[][], far: 0, before: [] as number[], after: [] as number[], jump: 0, fov: 0 };
    for (let i = 0; i < 3000 && !(window as unknown as { finished: unknown[] }).finished.length; i++) {
      await step();
      frames.push(state());
      cameras.push(eye());
      if (!vt.driving.grounded && vt.races.run.elapsed) flying++;
      if (!withPause || flying !== 12 || paused.states.length) continue;
      paused.before = world();
      const vehicle = state();
      const from = eye();
      press('KeyJ');
      for (let k = 0; k < 400; k++) {
        if (k === 60) canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 4000, cancelable: true }));
        if (k === 80) key('keydown', 'KeyD');
        if (k === 200) key('keyup', 'KeyD');
        if (k === 210) key('keydown', 'Equal');
        if (k === 250) key('keyup', 'Equal');
        await step();
        paused.states.push(state());
        paused.worlds.push(world());
        const e = eye();
        if (!k) paused.jump = Math.hypot(...e.map((v, n) => v - from[n]!));
        paused.far = Math.max(paused.far, Math.hypot(e[0]! - vehicle[0]!, e[1]! - vehicle[1]!, e[2]! - vehicle[2]!));
      }
      paused.fov = vt.camera.fov;
      press('Escape');
      // the camera goes back, with the world still
      await step();
      paused.states.push(state());
      paused.after = world();
    }
    key('keyup', 'KeyW');
    const finished = (window as unknown as { finished: { time: number; splits: number[]; paused: boolean }[] }).finished[0];
    return { frames, cameras, flying, paused, finished, fov: vt.camera.fov };
  }, pause);
}

test('a jump in a race lands at the same place with and without a pause in the air; the time is the same, and the run has the mark', async ({ game }) => {
  test.slow();
  const plain = await jumpRace(game, false);
  expect(plain.flying, 'the car jumps').toBeGreaterThan(20);
  expect(plain.finished?.paused).toBe(false);
  await game.page.evaluate(() => sessionStorage.clear());
  const stopped = await jumpRace(game, true);
  const { paused } = stopped;
  expect(paused.states.length).toBe(401);
  for (const s of paused.states) expect(s, 'nothing moves in the pause').toEqual(paused.states[0]);
  for (const w of paused.worlds) expect(w, 'the wind and the lights stand').toEqual(paused.before);
  expect(paused.after).toEqual(paused.before);
  expect(paused.jump, 'the picture does not jump').toBeLessThan(1e-6);
  expect(paused.far, 'the camera went away').toBeGreaterThan(100);
  expect(paused.fov, 'and zoomed').toBeLessThan(60);
  expect(stopped.fov, 'as before').toBe(plain.fov);
  const first = stopped.frames.findIndex((f, i) => f.some((v, k) => v !== plain.frames[i]?.[k]));
  expect({ first, now: stopped.frames[first] }, 'the first frame that differs').toEqual({ first: -1, now: undefined });
  expect(stopped.frames.length).toBe(plain.frames.length);
  const camera = stopped.cameras.findIndex((f, i) => f.some((v, k) => Math.abs(v - plain.cameras[i]![k]!) > 1e-6));
  expect(camera, 'the camera of the game is the same, too').toBe(-1);
  // (the first run is the best time already)
  expect(stopped.finished).toEqual({ ...plain.finished, record: false, paused: true });
});

test('the pause hides all boxes and has the free camera; Escape, the key and the × go on', async ({ game }) => {
  const { page } = game;
  await game.open({ x: 420, y: 20 });
  await game.drive();
  const shown = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.yourmap-game > *, .yourmap-game > * *')].filter((e) => !e.closest('#app, #pause-hint') && e.checkVisibility({ visibilityProperty: true })).map((e) => e.id || e.className));
  expect((await shown()).length).toBeGreaterThan(3);
  await game.press('KeyJ');
  await expect(hint(game)).toBeVisible();
  expect(await shown(), 'only the picture and the hint').toEqual([]);
  // the hint goes and comes with H, and by itself
  await game.press('KeyH');
  await expect(hint(game)).toHaveCount(0);
  await page.mouse.click(640, 300);
  await expect(hint(game), 'a click shows it').toBeVisible();
  await expect(hint(game), 'it goes away by itself').toHaveCount(0, { timeout: 20_000 });
  // up and away, always above the ground, and the vehicle in the middle
  const speed = await game.vt((vt) => vt.driving.speedKmh);
  await game.hold('Space', 'up', (vt) => vt.camera.getWorldPosition(vt.camera.position.clone()).y > vt.driving.y + 12);
  await page.mouse.move(640, 300);
  await page.mouse.wheel(0, 1500);
  await page.mouse.down();
  await page.mouse.move(700, 20, { steps: 5 });
  await page.mouse.up();
  await game.hold('KeyZ', 'down again', (vt) => vt.camera.getWorldPosition(vt.camera.position.clone()).y < vt.driving.y + 4);
  const [x, y, z] = await game.vt(eye) as [number, number, number];
  expect(y - (await game.vt((vt, p) => vt.village.terrainHeightAt(p.x, p.z), { x, z }) as number), 'above the ground').toBeGreaterThan(0.45);
  expect(await game.vt((vt) => vt.driving.speedKmh)).toBe(speed);
  const view = await game.vt((vt) => vt.pause.recipe());
  expect(view).toMatchObject({ version: 1, player: { mode: 'drive' }, vehicles: [{ kind: 'car', model: 'ghepardo', driven: true }], options: { treeSeason: 0, night: false, snowing: false } });
  // keys of the game do nothing
  await game.press('KeyM', 'KeyV', 'Comma', 'F2');
  expect(await game.vt((vt) => [vt.nav.mapOpen, vt.driving.active, vt.settings.open, vt.pause.on])).toEqual([false, true, false, true]);
  await game.press('Escape');
  await game.until('Escape goes on', (vt) => !vt.pause.on);
  await expect(page.locator('#settings-button')).toBeVisible();
  // from the menu, and with the ×
  await page.locator('#settings-button').click();
  await page.getByRole('menuitem', { name: text('game.pause.title') }).click();
  await hint(game).getByRole('button', { name: text('game.pause.continue') }).click();
  await game.until('the × goes on', (vt) => !vt.pause.on);
  await game.hold('KeyW', 'the car drives', (vt) => vt.driving.speedKmh > 20);
});

test('the key for the next engine sound does nothing in the pause, and works again after it', async ({ game }) => {
  await game.page.addInitScript(() => localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options: { vehicle: 2 }, bindings: { 'engine-sound': { keys: ['F7'], neg: [], pad: [] } } })));
  await game.open({ x: 420, y: 20 });
  await game.drive();
  await game.until('the go-kart', (vt) => vt.driving.kind === 'kart');
  await game.press('KeyJ');
  await game.until('paused', (vt) => vt.pause.on);
  await game.press('F7');
  await expect(hint(game)).toBeVisible();
  expect(await game.vt((vt) => [vt.pause.on, vt.settings.options.kartSound])).toEqual([true, 0]);
  await game.press('Escape');
  await game.until('Escape goes on', (vt) => !vt.pause.on);
  await game.press('F7');
  await expect.poll(() => game.option('kartSound')).toBe(1);
});

test('the pause on foot starts with the own view; a teleport ends it, and an editor keeps it away', async ({ game }) => {
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 0, y: -60 });
  await game.until('on the ground', (vt) => vt.walker.onGround);
  await game.press('Space');
  await game.press('Pause');
  await game.until('paused', (vt) => vt.pause.on);
  const height = () => game.vt((vt) => vt.walker.position.y);
  const y = await height();
  await game.hold('KeyS', 'the camera goes back', (vt) => Math.hypot(vt.camera.getWorldPosition(vt.camera.position.clone()).x - vt.walker.position.x, vt.camera.getWorldPosition(vt.camera.position.clone()).z - vt.walker.position.z) > 5);
  expect(await height(), 'still in the jump').toBe(y);
  await game.vt((vt) => vt.teleport(20, 100, 60, 1));
  await game.until('put elsewhere, the player goes on', (vt) => !vt.pause.on);
  await expect(hint(game)).toHaveCount(0);
  await game.vt((vt) => vt.races.edit('street'));
  await game.press('F2');
  await game.until('the designer is on', (vt) => vt.designer.on);
  await game.press('KeyJ');
  await game.note(text('game.pause.editor'));
  expect(await game.vt((vt) => vt.pause.on)).toBe(false);
});
