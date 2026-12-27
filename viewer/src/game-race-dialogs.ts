/**
 * The dialogs of the races over everything else: "All times" of a race (race-board-dialog.ts) and the players of this
 * computer (players-dialog.ts), with the players themselves. Both take the keys while they are open.
 */
import type { ConfirmDialog } from './confirm-dialog.ts';
import type { GameFeatures } from './game.ts';
import type { GameState } from './game-state.ts';
import type { Hud } from './hud.ts';
import { t } from './locale.ts';
import { FIRST_PLAYER, LocalPlayers, PLAYER_COLOURS } from './players.ts';
import { PlayersDialog } from './players-dialog.ts';
import type { PluginHost, RaceRef } from './plugins.ts';
import { LeaderboardDialog } from './race-board-dialog.ts';
import { localLeaderboard, type LeaderboardSource, type NamedResults } from './race-board.ts';
import type { UserStore } from './user-store.ts';

export interface RaceDialogsHost {
  container: HTMLElement;
  userStore: UserStore | undefined;
  features: Pick<GameFeatures, 'localPlayers'>;
  game: Pick<GameState, 'races'>;
  hud: Hud;
  plugins: Pick<PluginHost, 'slots' | 'call'>;
  confirmDialog: ConfirmDialog;
  /** The times of the split screen in a race, by name. */
  splitResults(raceId: string): readonly NamedResults[];
  /** A dialog opened or closed: the game stops or goes on. */
  updatePause(): void;
}

export function makeRaceDialogs({ container, userStore, features, game, hud, plugins, confirmDialog, splitResults, updatePause }: RaceDialogsHost) {
  /** A race's "All times" dialog (race-board-dialog.ts), over everything; it takes the keys while it is open. */
  const boardDialog = new LeaderboardDialog();
  boardDialog.onToggle = (open) => {
    if (open && document.pointerLockElement) document.exitPointerLock();
    updatePause();
  };
  container.appendChild(boardDialog.root);
  /** Opens a race's "All times": the source of the first `races.leaderboard` entry with one, else the times of this computer, those of the split screen too; the entries' tabs. */
  function openBoard(race: RaceRef): void {
    const entries = plugins.slots.get('races.leaderboard');
    let source: LeaderboardSource | undefined;
    for (const entry of entries) {
      source = plugins.call('a races.leaderboard entry', () => entry.source?.(structuredClone(race)));
      if (source) break;
    }
    const tabs = entries.flatMap((entry) => plugins.call('a races.leaderboard entry', () => entry.tabs?.(structuredClone(race))) ?? []);
    const local = players ? { list: players.list, me: players.current.id } : { list: [{ id: FIRST_PLAYER, name: t('races.board.you'), colour: PLAYER_COLOURS[0]! }], me: FIRST_PLAYER };
    boardDialog.open({ name: race.name, source: source ?? localLeaderboard(game.races?.allResultsOf(race.id), local.list, local.me, splitResults(race.id)), get build() { return game.races?.mapBuild; }, tabs });
  }
  /** The players of this computer (players.ts), with a user store and the feature on. */
  const players = userStore && features.localPlayers ? new LocalPlayers(userStore, t('races.players.firstName')) : undefined;
  /** The "Players" dialog (players-dialog.ts), over everything; it takes the keys while it is open. */
  const playersDialog = players
    ? new PlayersDialog({
        players,
        async merge(from, into) {
          if (!game.races) throw new Error('the races are not loaded');
          const r = game.races;
          await players.merge(from, into, (f, i) => r.mergePlayerResults(f, i));
        },
        ask(question, onYes, opts) {
          if (document.pointerLockElement) document.exitPointerLock();
          confirmDialog.ask(question, onYes, opts);
        },
        note: (text) => hud.setNote(text),
      })
    : undefined;
  if (players && playersDialog) {
    playersDialog.onToggle = (open) => {
      if (open && document.pointerLockElement) document.exitPointerLock();
      updatePause();
    };
    container.appendChild(playersDialog.root);
    players.subscribe(() => game.races?.driverChanged());
    void players.load().catch((err: unknown) => hud.setNote(t('races.players.failed', { error: err instanceof Error ? err.message : String(err) })));
  }
  return { players, playersDialog, boardDialog, openBoard };
}
