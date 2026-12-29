/** The trains, with a gamepad and with the keys: start one, stop it, go on and get off, with the help on the screen only (game-vehicles.ts, controls-help.ts). */
import { BUTTON, pads, plug, tap } from './fake-pads.ts';
import { expect, test, text, type Game } from './game.ts';
import { SETTINGS_KEY } from '../src/storage-keys.ts';

/** The test map with a straight track 150 m north of its centre, from west to east, and a station at each side. */
export async function layTrack(game: Game): Promise<void> {
  await game.page.route('**/manifest.json*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), rails: { files: ['rails/rails.json'], paths: 1, length: 1800, tunnel: 0, stations: 2 } } });
  });
  const point = (x: number) => [(x + 900) * 100, Math.round((530 + 0.01 * x + 0.02 * 150) * 100), 0];
  await game.page.route('**/rails/rails.json*', (route) =>
    route.fulfill({
      json: {
        format: 'yourmap-rails', version: 1, x0: -900, z0: -150,
        paths: [{ points: [...point(-900), ...point(0), ...point(900)], kind: 'main', spans: [], switches: [] }],
        stations: [{ name: 'West Halt', stops: [{ path: 0, at: 400, platform: [340, 460] }] }, { name: 'East Halt', stops: [{ path: 0, at: 1400, platform: [1340, 1460] }] }],
      },
    }),
  );
}

const line = (game: Game) => game.page.locator('#drive-keys');
const waits = (game: Game) => game.until('a train waits', (vt) => vt.trains?.list.length > 0 && vt.trains.list[0].cars[0].x !== 0);
/** Stands `off` m beside the train, `along` m from its middle to the front. */
const standBy = (game: Game, along: number | 'end', off = 5, up = 0) =>
  game.vt((vt, [along, off, up]) => {
    const t = vt.trains.list[0];
    const at = t.end(1);
    const half = t.model.length / 2;
    const s = along === 'end' ? 0 : half - (along as number);
    const [x, z] = [at.x - at.dx * s - at.dz * (off as number), at.z - at.dz * s + at.dx * (off as number)];
    vt.walker.fly = (up as number) > 0;
    vt.walker.position.set(x, vt.world.heightAt?.(x, z) ?? at.y + (up as number), z);
    vt.walker.position.y = at.y + (up as number) + 0.2;
  }, [along, off, up] as const);

test('a player with a gamepad starts a train, stops it, goes on and gets off, by the line on the screen', async ({ game }) => {
  await pads(game);
  await layTrack(game);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  await standBy(game, 0);
  await expect(line(game)).toHaveText(text('game.train.middle'));
  await standBy(game, 'end');
  await expect(line(game)).toHaveText(`V ${text('game.train.do.start')}`);
  await plug(game, 0);
  await tap(game, 0, BUTTON.b);
  await tap(game, 0, BUTTON.b);
  await expect(line(game), 'the button, once the gamepad is in use').toHaveText(`Y ${text('game.train.do.start')}`);
  await game.press('KeyI');
  await expect(line(game), 'and the key again').toHaveText(`V ${text('game.train.do.start')}`);
  await tap(game, 0, BUTTON.y);
  await expect(line(game)).toHaveText(`A ${text('game.train.do.stop')} · Y ${text('game.train.do.leave')} · ${text('bindings.pad.rightStick')} ${text('game.train.do.look')}`);
  await expect(game.page.locator('#message'), 'the note says nothing twice').toBeHidden();
  await game.until('the train goes', (vt) => vt.trains.list[0].v !== 0);
  await tap(game, 0, BUTTON.a);
  await expect(line(game), 'it stands').toContainText(`A ${text('game.train.do.goOn')}`);
  // a box over the game takes the line away
  await game.press('Comma');
  await expect(line(game)).toBeHidden();
  await game.press('Escape');
  await expect(line(game)).toBeVisible();
  await tap(game, 0, BUTTON.a);
  await expect(line(game)).toContainText(`A ${text('game.train.do.stop')}`);
  await tap(game, 0, BUTTON.a);
  await expect(line(game)).toContainText(`A ${text('game.train.do.goOn')}`);
  await tap(game, 0, BUTTON.y);
  await expect(line(game)).toHaveText(`Y ${text('game.train.do.start')}`);
  await game.vt((vt) => (vt.walker.position.z += 200));
  await expect(line(game), 'away from the train').toBeHidden();
});

test('without the help on the screen, short notes name the button', async ({ game }) => {
  await pads(game);
  await layTrack(game);
  await game.page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ version: 1, options: { helpLevel: 0 } })), SETTINGS_KEY);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  await plug(game, 0);
  await tap(game, 0, BUTTON.b);
  await tap(game, 0, BUTTON.b);
  await standBy(game, 'end');
  await expect(game.page.locator('#message')).toHaveText(text('game.train.start', { keys: 'Y' }));
  await expect(line(game)).toBeHidden();
  await tap(game, 0, BUTTON.y);
  await expect(game.page.locator('#message')).toHaveText(text('game.train.riding', { stop: 'A', leave: 'Y' }));
});
