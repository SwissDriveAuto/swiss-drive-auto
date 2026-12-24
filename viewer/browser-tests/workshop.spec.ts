/** The objects of the workshop (local app): chosen in the settings, downloaded by the local server, standing in the map. The release and the server are the test's own. */
import path from 'node:path';
import { preview, type PreviewServer } from 'vite';
import { sha256 } from '../../tools/workshop/source.ts';
import { LICENCE, model, modelKey, Site, type Made } from '../../tools/workshop/test-release.ts';
import { viewerPackages } from '../package-server.ts';
import { expect, test as base, text, type Game } from './game.ts';
import { freePorts, SOFTWARE, TEST_DIR } from './places.ts';

const root = path.resolve(import.meta.dirname, '..');
const timeout = SOFTWARE ? 80_000 : 20_000;
const TITLE = text('world.workshop.title');

const standing = (e: number, n: number, name: string): Made => ({ fields: { real: true, name }, place: { map: 'lv95', at: [2601000 + e, 1201000 + n], heading: 180 } });
const OBJECTS: Record<string, Made> = {
  fountain: standing(437, 26, 'Fountain <b>one</b>'),
  'second-fountain': { ...standing(441, 26, 'Second fountain'), licence: LICENCE },
  'no-place': {},
};
const LIST = { format: 'ymyr-object-list', version: 1, objects: ['fountain', 'second-fountain'] };
const file = (value: unknown) => ({ name: 'my-list.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });

interface Workshop {
  site: Site;
  /** Opens the game on the server of this test, beside the objects. */
  open(): Promise<void>;
  shown(): Promise<string[]>;
  choose(list: unknown): Promise<void>;
}
const test = base.extend<{ workshop: Workshop }>({
  workshop: async ({ game }, use, info) => {
    const site = new Site();
    site.release(OBJECTS);
    const workshop = await site.serve();
    const port = await freePorts(1);
    const user = path.join(TEST_DIR, `user-workshop-${info.workerIndex}-${port}`);
    const server: PreviewServer = await preview({ configFile: false, root, logLevel: 'silent', plugins: [viewerPackages({ map: path.join(TEST_DIR, 'map'), user, workshop })], build: { outDir: path.join(TEST_DIR, 'dist') }, preview: { host: '127.0.0.1', port, strictPort: true } });
    await use({
      site,
      async open() {
        await game.page.goto(`http://127.0.0.1:${port}/?quality=lowest&at=${game.position({ x: 438, y: 20, up: 3 })}`);
        await game.ready();
      },
      shown: () => game.vt((vt) => vt.shownExtraObjects().map((o: { id: string }) => o.id).sort()),
      async choose(list) {
        const chooser = game.page.waitForEvent('filechooser');
        await game.page.getByRole('button', { name: text('world.workshop.choose') }).click();
        await (await chooser).setFiles(file(list));
      },
    });
    await server.close();
    site.close();
  },
});
const part = (game: Game) => game.page.locator('.workshop-objects');
const button = (game: Game, key: Parameters<typeof text>[0]) => part(game).getByRole('button', { name: text(key), exact: true });
/** Waits until the page says this where it can be seen: a hidden element has text too. */
const says = (game: Game, words: string | RegExp) => expect(part(game)).toContainText(words, { timeout, useInnerText: true });
const count = (n: number) => text('world.workshop.count', { count: n });

test('a list of two objects: both stand in the map, also without the workshop; a second update downloads nothing; removing takes them away', async ({ game, workshop }, info) => {
  const { site } = workshop;
  await workshop.open();
  await game.settings(TITLE);
  await says(game, text('world.workshop.none'));
  await expect(button(game, 'world.workshop.update')).toBeHidden();
  await game.page.screenshot({ path: info.outputPath('empty.png') });
  await workshop.choose(LIST);
  await says(game, count(2));

  // the game asked for this area before: it is loaded again
  await says(game, text('world.workshop.reload'));
  // not while the draft of a race cannot be saved
  await game.vt((vt) => void (vt.races.flushDraft = async () => false));
  await button(game, 'world.workshop.reload.button').click();
  await says(game, text('world.workshop.draftFailed'));
  await game.vt((vt) => void delete vt.races.flushDraft);
  await Promise.all([game.page.waitForEvent('load'), button(game, 'world.workshop.reload.button').click()]);
  await game.ready();
  await expect.poll(workshop.shown, { timeout }).toEqual(['fountain', 'second-fountain']);
  await game.page.screenshot({ path: info.outputPath('in-the-map.png') });

  await game.settings(TITLE);
  site.asked.length = 0;
  await button(game, 'world.workshop.update').click();
  await expect.poll(() => site.asked.length, { timeout }).toBe(4);
  await says(game, count(2));
  expect(site.models).toBe(0);
  await expect(button(game, 'world.workshop.reload.button')).toBeHidden();

  // the names are text, and the licence shows its words
  await part(game).locator('summary', { hasText: text('world.workshop.credits') }).click();
  await says(game, 'Fountain <b>one</b>');
  await part(game).locator('summary', { hasText: text('world.workshop.licenceText') }).click();
  await says(game, 'Copyright Person Two');

  // without the workshop: said in words, and they still stand there after loading again
  site.close();
  await button(game, 'world.workshop.update').click();
  await says(game, text('world.workshop.problem.connection'));
  await game.reload();
  await expect.poll(workshop.shown, { timeout }).toEqual(['fountain', 'second-fountain']);

  await game.settings(TITLE);
  await button(game, 'world.workshop.remove').click();
  await says(game, text('world.workshop.remove.ask'));
  await button(game, 'settings.cancel').click();
  await says(game, count(2));
  await button(game, 'world.workshop.remove').click();
  await button(game, 'world.workshop.remove.yes').click();
  await says(game, text('world.workshop.none'));
  await Promise.all([game.page.waitForEvent('load'), button(game, 'world.workshop.reload.button').click()]);
  await game.ready();
  await game.settings(TITLE);
  await says(game, text('world.workshop.none'));
  expect(await workshop.shown()).toEqual([]);
});

test('a running download shows how far it is, goes on while the settings are closed, and can be stopped; what is not shown is said', async ({ game, workshop }, info) => {
  const { site } = workshop;
  // half of a model, until the test lets it go on
  const whole = model('second-fountain');
  let finish = (): void => {};
  site.files.set(modelKey('second-fountain'), (_req, res) => {
    res.writeHead(200).write(whole.subarray(0, 5000));
    finish = () => void res.end(whole.subarray(5000));
  });
  await workshop.open();
  await game.settings(TITLE);
  await button(game, 'world.workshop.all').click();
  await expect(part(game).getByRole('progressbar')).toHaveAttribute('value', /\d+/, { timeout });
  await says(game, /3 of 4 files/);
  await expect(button(game, 'world.workshop.all')).toBeDisabled();
  await game.page.screenshot({ path: info.outputPath('running.png') });
  await button(game, 'world.workshop.stop').click();
  await says(game, text('world.workshop.problem.stopped'));

  await button(game, 'world.workshop.update').click();
  await expect(part(game).getByRole('progressbar')).toHaveAttribute('value', /\d+/, { timeout });
  await game.press('Escape');
  finish();
  await game.settings(TITLE);
  await says(game, count(3));
  await says(game, text('world.workshop.hidden.noPlace', { count: 1 }));
  await game.page.screenshot({ path: info.outputPath('done.png') });

  // a phone: nothing is wider than the screen
  await game.page.setViewportSize({ width: 360, height: 740 });
  expect(await part(game).evaluate((e) => [e, ...e.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().right > innerWidth).length)).toBe(0);
  await game.page.screenshot({ path: info.outputPath('phone.png') });
});

test('an object that the workshop has withdrawn: the settings say it, and after loading again it is gone from the map', async ({ game, workshop }, info) => {
  await workshop.open();
  await game.settings(TITLE);
  await workshop.choose(LIST);
  await says(game, text('world.workshop.reload'));
  await Promise.all([game.page.waitForEvent('load'), button(game, 'world.workshop.reload.button').click()]);
  await game.ready();
  await expect.poll(workshop.shown, { timeout }).toEqual(['fountain', 'second-fountain']);

  workshop.site.withdraw(sha256(model('fountain')));
  await game.settings(TITLE);
  await button(game, 'world.workshop.update').click();
  await says(game, text('world.workshop.note.withdrawn', { objects: 'fountain' }));
  await says(game, count(1));
  await expect(part(game)).not.toContainText('removed on request');
  await game.page.screenshot({ path: info.outputPath('withdrawn.png') });
  await Promise.all([game.page.waitForEvent('load'), button(game, 'world.workshop.reload.button').click()]);
  await game.ready();
  await expect.poll(workshop.shown, { timeout }).toEqual(['second-fountain']);
});

test('an object that the player tries and the objects of the workshop stand beside each other, and each goes without the other', async ({ game, workshop }) => {
  const own = () => game.vt((vt) => vt.worldStreamer.landmarks.extrasShown(0, 0, true).filter((o: { state: string }) => o.state === 'preview').length);
  const there = async (objects: string[], tried: number) => {
    await expect.poll(workshop.shown, { timeout }).toEqual(objects);
    await expect.poll(own, { timeout }).toBe(tried);
  };
  const again = async (click: () => Promise<void>) => {
    await Promise.all([game.page.waitForEvent('load'), click()]);
    await game.ready();
  };
  const both = ['fountain', 'second-fountain'];
  await workshop.open();
  await game.settings(TITLE);
  await workshop.choose(LIST);
  await says(game, text('world.workshop.reload'));
  await again(() => button(game, 'world.workshop.reload.button').click());
  await there(both, 0);

  const page = await game.settings(text('edit.own.title'));
  await page.locator('.own-objects input[type=file]').setInputFiles(path.resolve(root, '../examples/objects/wooden-fountain/model.glb'));
  await expect(game.page.locator('#object-place')).toBeVisible({ timeout });
  await game.press('End');
  await there(both, 1);
  await game.reload();
  await there(both, 1);

  // the tried one goes, the others stay
  await game.settings(text('edit.own.title'));
  await page.getByRole('button', { name: text('edit.own.remove', { name: 'model' }) }).click();
  await page.getByRole('button', { name: text('world.savedMaps.confirmRemove') }).click();
  await there(both, 0);

  // and the other way round
  await page.locator('.own-objects input[type=file]').setInputFiles(path.resolve(root, '../examples/objects/wooden-fountain/model.glb'));
  await expect(game.page.locator('#object-place')).toBeVisible({ timeout });
  await game.press('End');
  await there(both, 1);
  await game.settings(TITLE);
  await button(game, 'world.workshop.remove').click();
  await button(game, 'world.workshop.remove.yes').click();
  await says(game, text('world.workshop.reload'));
  await again(() => button(game, 'world.workshop.reload.button').click());
  await there([], 1);
});

test('a list with an address is refused in words, and a server without a workshop has no such page', async ({ game, workshop }) => {
  // the refusal is an answer with an error
  game.allowErrors(/422/);
  await workshop.open();
  await game.settings(TITLE);
  await workshop.choose({ ...LIST, from: 'https://example.test/' });
  await says(game, text('world.workshop.problem.list'));
  await says(game, text('world.workshop.none'));
  expect(workshop.site.asked).toEqual([]);

  await game.open();
  await game.press('Comma');
  await expect(game.page.locator('.settings-tabs').getByRole('tab').first()).toBeVisible();
  await expect(game.page.locator('.settings-tabs').getByRole('tab', { name: TITLE })).toHaveCount(0);
});
