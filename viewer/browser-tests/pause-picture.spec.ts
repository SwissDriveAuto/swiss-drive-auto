/** Saving a picture in the pause (game-picture.ts). */
import { readFile } from 'node:fs/promises';
import { pictureMarks, type PictureFormat, type Size } from '../src/pause-picture.ts';
import { expect, test, text, type Game, type Vt } from './game.ts';

/** A logo made for this test: a plain sign in a colour that the game does not have. */
const LOGO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#ff00ff"/></svg>')}`;
const SIZES: Record<PictureFormat, Size> = { screen: { width: 1280, height: 720 }, '1.91:1': { width: 2400, height: 1260 }, '1:1': { width: 1080, height: 1080 }, '9:16': { width: 1080, height: 1920 } };
const FORMATS = Object.keys(SIZES) as PictureFormat[];
const box = (game: Game) => game.page.locator('#pause-picture');
const hint = (game: Game) => game.page.locator('#pause-hint');

/** All that a picture changes for a moment, and the vehicle. */
const state = (game: Game) =>
  game.vt((vt) => {
    const { renderer, camera, driving: d } = vt;
    const canvas = renderer.domElement;
    const gl = renderer.getContext();
    camera.updateWorldMatrix(true, false);
    return {
      canvas: [canvas.width, canvas.height, canvas.style.width, canvas.style.height, gl.drawingBufferWidth, gl.drawingBufferHeight, renderer.getPixelRatio()],
      viewport: [...gl.getParameter(gl.VIEWPORT)],
      target: renderer.getRenderTarget(),
      camera: [camera.fov, camera.aspect, camera.near, camera.far, ...camera.projectionMatrix.elements, ...camera.matrixWorld.elements],
      detail: vt.worldStreamer.viewHeight ?? null,
      shadow: vt.graphics.sun.shadow.mapSize.x,
      clock: vt.graphics.uniforms.vtTime.value,
      car: d && [d.x, d.y, d.z, d.yaw, d.pitch, d.roll, d.speedKmh],
    };
  });

interface Pixels {
  width: number;
  height: number;
  /** The mean colour of some boxes, and how much of each box is nearly white and nearly black. */
  boxes: { mean: number[]; white: number; dark: number }[];
  /** How many different colours are in the picture (in steps of 8). */
  colours: number;
}
/** Reads a PNG in the browser. */
const pixels = (game: Game, png: Buffer, boxes: { x: number; y: number; width: number; height: number }[]): Promise<Pixels> =>
  game.page.evaluate(async ([data, areas]) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data!), (c) => c.charCodeAt(0))]));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const pen = canvas.getContext('2d')!;
    pen.drawImage(image, 0, 0);
    const all = pen.getImageData(0, 0, image.width, image.height).data;
    const colours = new Set<number>();
    for (let i = 0; i < all.length; i += 4) colours.add(((all[i]! >> 3) << 10) | ((all[i + 1]! >> 3) << 5) | (all[i + 2]! >> 3));
    return {
      width: image.width,
      height: image.height,
      colours: colours.size,
      boxes: areas.map((a) => {
        const { data: d } = pen.getImageData(Math.round(a.x), Math.round(a.y), Math.max(1, Math.round(a.width)), Math.max(1, Math.round(a.height)));
        const sum = [0, 0, 0];
        let [white, dark] = [0, 0];
        for (let i = 0; i < d.length; i += 4) {
          for (let k = 0; k < 3; k++) sum[k]! += d[i + k]!;
          if (Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 235) white++;
          if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) < 110) dark++;
        }
        const n = d.length / 4;
        return { mean: sum.map((s) => s / n), white: white / n, dark: dark / n };
      }),
    };
  }, [png.toString('base64'), boxes] as const);

async function pauseInTheCar(game: Game, query: Record<string, string> = {}): Promise<void> {
  await game.open({ x: 420, y: 20 }, query);
  await game.drive();
  await game.vt((vt, logo) => vt.pause.picture.useLogo(logo), LOGO);
  await game.press('KeyJ');
  await game.until('paused', (vt) => vt.pause.on);
}

test('a picture of each format: its size, the scene, the logo and the credits, no box; then the game is as before', async ({ game }) => {
  test.slow();
  const { page } = game;
  await pauseInTheCar(game, { quality: 'medium' });
  await game.press('Enter');
  await expect(box(game)).toBeVisible();
  await expect(hint(game)).toHaveCount(0);
  await page.waitForTimeout(1000);
  const before = await state(game);
  for (const format of FORMATS) {
    const size = SIZES[format];
    await box(game).getByRole('radio', { name: format === 'screen' ? text('game.picture.screen') : format, exact: true }).click();
    await expect(box(game)).toContainText(`${size.width} × ${size.height}`);
    const download = page.waitForEvent('download');
    await box(game).getByRole('button', { name: text('game.picture.save'), exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`^swiss-drive-auto-\\d{8}-\\d{6}-${size.width}x${size.height}\\.png$`));
    const png = await readFile(await file.path());
    // where the last line of the credits ends: at the right edge, however many sources this map has
    const marks = pictureMarks(size, { width: 200, height: 100 }, ['© swisstopo'], () => 5);
    const logo = marks.logo!;
    const line = { x: marks.credits!.x - marks.credits!.font * 5, y: marks.credits!.y - marks.credits!.font * 1.1, width: marks.credits!.font * 5, height: marks.credits!.font };
    const inside = { x: logo.x + 2, y: logo.y + 2, width: logo.width - 4, height: logo.height - 4 };
    const middle = { x: size.width * 0.4, y: size.height * 0.4, width: size.width * 0.2, height: size.height * 0.2 };
    const found = await pixels(game, png, [inside, line, { x: 0, y: 0, width: size.width, height: 20 }, { ...middle, x: 0, y: size.height * 0.75 }, { ...middle, x: size.width * 0.8, y: size.height * 0.7 }]);
    expect({ width: found.width, height: found.height }).toEqual(size);
    expect(found.colours, `${format}: a scene`).toBeGreaterThan(200);
    const [sign, credits, sky, left, right] = found.boxes;
    expect(sign!.mean, `${format}: the logo`).toEqual([255, 0, 255]);
    expect(credits!.white, `${format}: white letters`).toBeGreaterThan(0.08);
    expect(credits!.dark, `${format}: with a dark edge`).toBeGreaterThan(0.08);
    for (const [name, b] of Object.entries({ sky, left, right })) expect(Math.max(...b!.mean), `${format}: something is drawn at the ${name}`).toBeGreaterThan(30);
    await expect(box(game)).toContainText(file.suggestedFilename());
    expect(await state(game), `${format}: all is as before`).toEqual(before);
  }
  await game.press('Escape');
  await expect(box(game), 'Escape closes the box first').toHaveCount(0);
  expect(await game.vt((vt) => vt.pause.on)).toBe(true);
  await game.press('Escape');
  await game.until('then the game goes on', (vt) => !vt.pause.on);
  await game.hold('KeyW', 'the car drives', (vt) => vt.driving.speedKmh > 20);
});

test('the picture of the whole screen looks like the screen', async ({ game }) => {
  const { page } = game;
  await pauseInTheCar(game, { quality: 'medium' });
  await game.press('KeyH');
  await expect(hint(game)).toHaveCount(0);
  await page.waitForTimeout(1500);
  const screen = await page.screenshot();
  await game.press('Enter');
  const data = await game.vt(async (vt) => {
    const { blob } = await vt.pause.picture.take();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let out = '';
    for (const b of bytes) out += String.fromCharCode(b);
    return btoa(out);
  });
  const far = await page.evaluate(async ([a, b]) => {
    const read = async (data: string) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data!), (c) => c.charCodeAt(0))]));
      const pen = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      pen.drawImage(image, 0, 0);
      // (without the lowest part, where the logo and the credits are)
      return pen.getImageData(0, 0, image.width, Math.floor(image.height * 0.8)).data;
    };
    const [x, y] = [await read(a!), await read(b!)];
    let differ = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.max(...[0, 1, 2].map((k) => Math.abs(x[i + k]! - y[i + k]!))) > 24) differ++;
    return x.length === y.length ? differ / (x.length / 4) : 1;
  }, [screen.toString('base64'), data]);
  expect(far, 'the share of pixels that differ').toBeLessThan(0.01);
});

test('the frame, the keys and the gamepad; the box goes away while the camera moves', async ({ game }) => {
  const { page } = game;
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    (window as unknown as { padButtons: typeof buttons }).padButtons = buttons;
    navigator.getGamepads = () => [{ connected: true, id: 'pad', index: 0, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 } as unknown as Gamepad, null, null, null];
  });
  const pad = async (index: number) => {
    for (const down of [true, false]) {
      await page.evaluate(([i, on]) => void Object.assign((window as unknown as { padButtons: object[] }).padButtons[i as number]!, { pressed: on, value: Number(on) }), [index, down] as const);
      await page.waitForTimeout(120);
    }
  };
  const chosen = () => box(game).locator('[aria-checked=true]');
  await pauseInTheCar(game);
  await hint(game).getByRole('button', { name: text('game.picture.title') }).click();
  await expect(chosen()).toHaveText(text('game.picture.screen'));
  await game.press('Digit4');
  await expect(chosen()).toHaveText('9:16');
  const frame = await page.locator('#pause-frame').boundingBox();
  expect(frame).toEqual({ x: 437.5, y: 0, width: 405, height: 720 });
  const place = (await box(game).boundingBox())!;
  expect(place.x, 'the box is beside the frame').toBeGreaterThan(frame!.x + frame!.width);
  // the camera moves: only the frame stays
  await page.keyboard.down('KeyD');
  await expect(box(game)).toHaveCSS('opacity', '0');
  await expect(page.locator('#pause-frame')).toBeVisible();
  await page.keyboard.up('KeyD');
  await expect(box(game)).toHaveCSS('opacity', '1');
  // a click on the picture keeps the box, H shows the hint in its place, Enter brings it back with its format
  await page.mouse.click(640, 300);
  await expect(box(game)).toBeVisible();
  await game.press('KeyH');
  await expect(hint(game)).toBeVisible();
  await expect(box(game)).toHaveCount(0);
  await game.press('Enter');
  await expect(chosen()).toHaveText('9:16');
  const file = page.waitForEvent('download');
  await game.press('Enter');
  expect((await file).suggestedFilename()).toContain('1080x1920');
  await box(game).getByRole('button', { name: text('game.picture.close') }).click();
  await expect(box(game)).toHaveCount(0);
  // the gamepad: A opens, the D-pad chooses, A saves, B closes and then goes on
  await pad(1);
  await game.until('B goes on without the box', (vt) => !vt.pause.on);
  await game.press('KeyJ');
  await game.until('paused', (vt) => vt.pause.on);
  await pad(0);
  await pad(15);
  await expect(chosen(), 'after the last one comes the first').toHaveText(text('game.picture.screen'));
  await pad(14);
  await pad(14);
  await expect(chosen()).toHaveText('1:1');
  const next = page.waitForEvent('download');
  await pad(0);
  expect((await next).suggestedFilename()).toContain('1080x1080');
  await expect(box(game).getByRole('button', { name: text('game.picture.save'), exact: true })).toBeEnabled();
  await pad(1);
  await expect(box(game)).toHaveCount(0);
  expect(await game.vt((vt) => vt.pause.on)).toBe(true);
});

test('a host gets the picture and the view; a device that cannot make it says so, and all is as before', async ({ game }) => {
  await pauseInTheCar(game);
  await game.vt((vt) => {
    const w = window as unknown as { tools: unknown };
    vt.plugins.slots.add('pause.picture', { render: (tools: unknown) => ((w.tools = tools), Object.assign(document.createElement('button'), { textContent: 'Send' })) });
    vt.plugins.slots.add('pause.picture', { render: () => undefined });
  });
  await game.press('Enter');
  await expect(box(game).getByRole('button', { name: 'Send' })).toBeVisible();
  await game.press('Digit2');
  const got = await game.page.evaluate(async () => {
    const { tools } = window as unknown as { tools: { format: string; take(): Promise<Vt> } };
    const [a, b] = await Promise.all([tools.take(), tools.take()]);
    return { same: a === b, now: tools.format, type: a.blob.type, bytes: a.blob.size, format: a.format, width: a.width, height: a.height, view: JSON.parse(JSON.stringify(a.view)) };
  });
  expect(got).toMatchObject({ same: true, now: '1.91:1', type: 'image/png', format: '1.91:1', width: 2400, height: 1260, view: { version: 1, vehicle: { kind: 'car', model: 'coupe' }, season: 'summer', time: 'day', weather: 'sunny' } });
  expect(got.bytes).toBeGreaterThan(20_000);
  const fov = await game.vt((vt) => vt.camera.fov);
  expect(got.view.camera.aspect).toBeCloseTo(1200 / 630, 9);
  expect(Math.tan((got.view.camera.fov * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360), 'the angle of the picture, not of the window').toBeCloseTo(672 / 720, 9);
  expect(got.view.map).toBeTruthy();
  // no memory for a file: smaller ones are tried, then the box says it
  const before = await state(game);
  await game.page.evaluate(() => {
    const w = window as unknown as { sizes: number[]; real: typeof HTMLCanvasElement.prototype.toBlob };
    w.sizes = [];
    w.real = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (done) {
      w.sizes.push(this.width);
      done(null);
    };
  });
  await game.press('Enter');
  await expect(box(game)).toContainText(text('game.picture.failed'));
  const sizes = await game.page.evaluate(() => (window as unknown as { sizes: number[] }).sizes);
  expect(sizes.length).toBe(3);
  expect(sizes[2]!).toBeLessThan(sizes[1]!);
  expect(sizes[1]!).toBeLessThan(2400);
  expect(await state(game), 'after the failure').toEqual(before);
  // the box closes while a picture is made: the host hears it
  await game.page.evaluate(() => void (HTMLCanvasElement.prototype.toBlob = (window as unknown as { real: typeof HTMLCanvasElement.prototype.toBlob }).real));
  const ended = await game.page.evaluate(() => {
    const p = (window as unknown as { tools: { take(): Promise<Vt> } }).tools.take().then(() => 'made', () => 'rejected');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
    return p;
  });
  expect(ended).toBe('rejected');
  await expect(box(game)).toHaveCount(0);
  expect(await state(game)).toEqual(before);
});
