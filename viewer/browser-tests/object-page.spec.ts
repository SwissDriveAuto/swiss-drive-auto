/** The page of `npm run object -- show`: the example object, then the same with a mistake in it. It has a server of its own. */
import { expect, test } from '@playwright/test';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { testFolder } from '../../tools/lib/test-folder.ts';
import { showObject } from '../../tools/object/show.ts';
import { freePorts } from './places.ts';

const EXAMPLE = path.resolve(import.meta.dirname, '../../examples/objects/wooden-fountain');

// one after the other: their servers prepare the libraries in one shared folder, and two at once can take the files from each other (504 of Vite)
// (while other tests use the graphics card and the processor, a load of this page takes up to 20 s, and a test loads it twice)
test.describe.configure({ mode: 'default', timeout: 180_000 });

test('an object stands on the ground, and a reload shows what became wrong', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const dir = path.join(testFolder('yourmap-object-page-'), 'wooden-fountain');
  cpSync(EXAMPLE, dir, { recursive: true });
  const port = await freePorts(1);
  const close = await showObject(dir, { port, open: false, log: () => {} });
  try {
    const shown = () => page.waitForFunction(() => (window as { shown?: { triangles?: number; error?: string } }).shown).then((h) => h.jsonValue());
    await page.goto(`http://127.0.0.1:${port}/object.html`);
    // the object, the car and the person
    expect((await shown())!.triangles).toBeGreaterThan(5000);
    await expect(page.locator('#text')).toHaveText('Wooden fountain · 2 × 1 × 1.36 m');
    const file = path.join(dir, 'object.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"height": 1.36 },\n  "author"', '"height": 5 },\n  "author"'));
    await page.reload();
    expect((await shown())!.error).toContain('object.json says 2 m, 1 m and 5 m');
    expect(errors).toEqual([]);
  } finally {
    await close();
  }
});

test('a vehicle stands there as in the game, and its wheels turn', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const port = await freePorts(1);
  const close = await showObject(path.resolve(import.meta.dirname, '../public/models/vehicles/marmotta'), { port, open: false, log: () => {} });
  try {
    const shot = async (time: number) => {
      await page.goto(`http://127.0.0.1:${port}/object.html?time=${time}`);
      const shown = await page.waitForFunction(() => (window as { shown?: { triangles?: number; error?: string } }).shown).then((h) => h.jsonValue());
      expect(shown!.error).toBeUndefined();
      return page.locator('canvas').screenshot();
    };
    expect((await shot(0)).equals(await shot(1.1)), 'the wheels and the steering moved').toBe(false);
    await expect(page.locator('#text')).toContainText('Marmotta');
    expect(errors).toEqual([]);
  } finally {
    await close();
  }
});
