import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState } from './game-state.ts';
import { makeRaceDialogs, type RaceDialogsHost } from './game-race-dialogs.ts';
import { fakePage } from './test-dom.ts';

const dom = fakePage();

/** The dialogs with an empty user store, and how often the races heard of a change of the players. */
function dialogs(localPlayers: boolean) {
  const heard = { times: 0 };
  const host = {
    container: dom.body,
    userStore: { list: async () => [], put: async () => undefined },
    features: { localPlayers },
    game: { races: { driverChanged: () => heard.times++ } } as unknown as GameState,
    hud: { setNote: (text: string) => assert.fail(text) },
    plugins: {},
    confirmDialog: {},
    updatePause: () => undefined,
  } as unknown as RaceDialogsHost;
  return { ...makeRaceDialogs(host), heard };
}

test('the races hear when another player drives, so their times are the ones of that player', async () => {
  const { players, heard } = dialogs(true);
  await players!.load();
  await players!.add('Sam');
  const before = heard.times;
  const driver = players!.current.id;
  await players!.next();
  assert.notEqual(players!.current.id, driver);
  assert.equal(heard.times, before + 1);
});

test('without the players of this computer there is no list and no dialog of them', () => {
  const { players, playersDialog } = dialogs(false);
  assert.deepEqual([players, playersDialog], [undefined, undefined]);
});
