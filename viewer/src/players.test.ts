import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addPlayer, checkPlayers, choosePlayer, cleanName, defaultPlayers, FIRST_PLAYER, LocalPlayers, mergePlayers, nameKey, nearPlayer, nextPlayer, PLAYER_LIMITS, PLAYERS_ID, renamePlayer, type PlayersDoc } from './players.ts';
import { MemoryUserStore, validateDoc } from './user-store.ts';

const NOW = new Date('2026-01-01T00:00:00Z');

/** A list of fictional players. */
function sample(...names: string[]): PlayersDoc {
  let doc = defaultPlayers('Sample A', NOW);
  for (const n of names) doc = addPlayer(doc, n, NOW)!.doc;
  return doc;
}

describe('the players list', () => {
  it('starts with player 1, who has the results of the files before the players', () => {
    const doc = defaultPlayers('  Player   1 ', NOW);
    assert.deepEqual(doc.players.map((p) => [p.id, p.name]), [[FIRST_PLAYER, 'Player 1']]);
    assert.equal(doc.current, FIRST_PLAYER);
    assert.doesNotThrow(() => validateDoc('players', PLAYERS_ID, doc));
  });

  it('adds players with ids never used before and a colour of their own; a new player drives', () => {
    const doc = sample('Sample B', 'Sample C');
    assert.deepEqual(doc.players.map((p) => p.id), [FIRST_PLAYER, 'player-2', 'player-3']);
    assert.equal(new Set(doc.players.map((p) => p.colour)).size, 3);
    assert.equal(doc.current, 'player-3');
    // after a merge the id is not given again
    const merged = mergePlayers(doc, 'player-3', FIRST_PLAYER, NOW);
    assert.equal(addPlayer(merged, 'Sample D', NOW)!.player.id, 'player-4');
    assert.throws(() => checkPlayers({ ...doc, counter: 2 }), /counter/);
    assert.equal(addPlayer(doc, '   ', NOW), undefined, 'no empty name');
    let full = doc;
    while (full.players.length < PLAYER_LIMITS.players) full = addPlayer(full, `Sample ${full.players.length}`, NOW)!.doc;
    assert.equal(addPlayer(full, 'One too many', NOW), undefined, 'the list is full');
    assert.doesNotThrow(() => checkPlayers(structuredClone(full)));
  });

  it('finds a near name without case and accents, or one letter apart', () => {
    const doc = sample('Zoë', 'Sample Driver');
    assert.equal(nameKey('  ZOË  '), 'zoe');
    assert.equal(cleanName('  a   b '), 'a b');
    assert.equal(nearPlayer('zoe', doc.players)?.name, 'Zoë');
    assert.equal(nearPlayer('SAMPLE DRIVER', doc.players)?.name, 'Sample Driver');
    assert.equal(nearPlayer('Sample Drivr', doc.players)?.name, 'Sample Driver', 'one letter missing');
    assert.equal(nearPlayer('Sample Drivers', doc.players)?.name, 'Sample Driver', 'one letter more');
    assert.equal(nearPlayer('Sample Briver', doc.players)?.name, 'Sample Driver', 'one letter changed');
    assert.equal(nearPlayer('Zoa', doc.players), undefined, 'short names must match');
    assert.equal(nearPlayer('Someone else', doc.players), undefined);
    assert.equal(nearPlayer('', doc.players), undefined);
  });

  it('renames, chooses the driver, goes round, merges', () => {
    const doc = sample('Sample B', 'Sample C');
    assert.equal(renamePlayer(doc, 'player-2', ' Sample Bee ', NOW).players[1]!.name, 'Sample Bee');
    assert.equal(renamePlayer(doc, 'player-2', '  ', NOW), doc, 'no empty name');
    assert.equal(choosePlayer(doc, 'player-2', NOW).current, 'player-2');
    assert.equal(choosePlayer(doc, 'player-9', NOW), doc);
    assert.equal(nextPlayer(doc), FIRST_PLAYER, 'after the last, the first');
    assert.equal(nextPlayer(choosePlayer(doc, FIRST_PLAYER, NOW)), 'player-2');
    const merged = mergePlayers(doc, 'player-3', 'player-2', NOW);
    assert.deepEqual(merged.players.map((p) => p.id), [FIRST_PLAYER, 'player-2']);
    assert.equal(merged.current, 'player-2', 'the driver merged away: the one merged into drives');
    assert.equal(mergePlayers(doc, 'player-3', 'player-3', NOW), doc);
  });

  it('rejects broken lists', () => {
    const doc = sample('Sample B');
    assert.throws(() => checkPlayers({ ...doc, current: 'player-9' }), /current/);
    assert.throws(() => checkPlayers({ ...doc, players: [] }), /players/);
    assert.throws(() => checkPlayers({ ...doc, players: [doc.players[0], doc.players[0]] }), /id/);
    assert.throws(() => checkPlayers({ ...doc, players: [{ ...doc.players[0], colour: 'red' }] }), /colour/);
    assert.throws(() => checkPlayers({ ...doc, players: [{ ...doc.players[0], name: ' ' }] }), /name/);
    assert.throws(() => checkPlayers({ ...doc, id: 'other' }), /id/);
  });
});

describe('the players in the user store', () => {
  it('is player 1 until a change, then keeps the list; a merge moves the results first', async () => {
    const store = new MemoryUserStore();
    const players = new LocalPlayers(store, 'Player 1');
    await players.load();
    assert.equal(players.current.id, FIRST_PLAYER);
    assert.deepEqual(await store.list('players'), [], 'nothing written before a change');
    let changes = 0;
    players.subscribe(() => changes++);
    const b = await players.add('Sample B');
    assert.equal(players.current.id, b!.id);
    assert.equal((await players.next()).id, FIRST_PLAYER);
    const again = new LocalPlayers(store, 'Player 1');
    await again.load();
    assert.deepEqual(again.list.map((p) => p.name), ['Player 1', 'Sample B']);
    assert.equal(again.current.id, FIRST_PLAYER);
    const moved: string[] = [];
    await players.merge(b!.id, FIRST_PLAYER, async (from, into) => void moved.push(`${from}>${into}`));
    assert.deepEqual(moved, ['player-2>player-1']);
    assert.deepEqual(players.list.map((p) => p.id), [FIRST_PLAYER]);
    assert.equal(changes, 3);
    // a results move that fails leaves the list as it was
    const c = await players.add('Sample C');
    assert.equal(c!.id, 'player-3');
    await assert.rejects(players.merge('player-3', FIRST_PLAYER, () => Promise.reject(new Error('disk full'))), /disk full/);
    assert.equal(players.list.length, 2);
  });

  it('changes the list as stored now, so another tab loses nothing and ids stay apart', async () => {
    const store = new MemoryUserStore();
    const one = new LocalPlayers(store, 'Player 1');
    const two = new LocalPlayers(store, 'Player 1');
    await Promise.all([one.load(), two.load()]);
    await one.add('Sample B');
    assert.equal((await two.add('Sample C'))!.id, 'player-3');
    assert.deepEqual(two.list.map((p) => p.name), ['Player 1', 'Sample B', 'Sample C']);
  });

  it('changes nothing while the list cannot be read, and reads it again later', async () => {
    const store = new MemoryUserStore();
    await new LocalPlayers(store, 'Player 1').add('Sample B');
    const get = store.get.bind(store);
    store.get = () => Promise.reject(new Error('offline'));
    const players = new LocalPlayers(store, 'Player 1');
    await assert.rejects(players.load(), /offline/);
    await assert.rejects(players.add('Sample C'), /offline/);
    store.get = get;
    await players.load();
    assert.deepEqual(players.list.map((p) => p.name), ['Player 1', 'Sample B']);
  });
});
