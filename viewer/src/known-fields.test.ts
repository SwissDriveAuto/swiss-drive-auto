import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeGhost } from './ghost.ts';
import { knownFields, STAMP_DATA_MAX, type RaceCollection } from './known-fields.ts';
import { addResult, checkResult, RACE_FORMAT, type RaceDoc } from './race-model.ts';
import { validateDoc } from './user-store.ts';

const AT = '2026-01-01T00:00:00.000Z';
const STAMP = { format: 'yourmap-world', version: 2, origin: { e0: 2_600_000, n0: 1_200_000 }, data: 'invented 2026' };
const BUILD = { '2600-1200': { roads: 'aaaa', terrain: 'bbbb' } };
const POSE = { x: 1, z: 2, yaw: 0.5 };

/** Every field that a race can have. */
const RACE: RaceDoc = {
  format: RACE_FORMAT, version: 1, id: 'made-up', name: 'Made up', created: AT, updated: AT, package: STAMP, kind: 'sprint', laps: 1, gateWidth: 14,
  start: POSE, finish: { ...POSE, width: 20, tone: 'danger' }, checkpoints: [POSE, { ...POSE, width: 10, tone: 'warning' }],
  ramps: [{ ...POSE, length: 10, width: 5, angle: 15, boost: { mode: 'percent', value: 50 } }], showRamps: true,
};
const best = { time: 60, splits: [30, 60], at: AT, build: BUILD };
const recent = [{ time: 60, at: AT, build: BUILD }, { time: 61, at: AT }];
const vehicle = { best, buildBest: recent[0]!, recent };
const RESULT = checkResult({ ...addResult(undefined, 'made-up', STAMP, 60, [30, 60]).doc, players: { 'player-1': { ...vehicle, bike: vehicle, classes: { 'car-notrees': vehicle } }, 'player-2': { recent: [] } } });
const GHOST = makeGhost('made-up', 0.1, [{ ...POSE, y: 0, pitch: 0, roll: 0 }], STAMP, new Date(AT), { vehicle: 'bike', trees: false, realistic: true });
const DOCS = { races: RACE, drafts: RACE, results: RESULT, ghosts: GHOST } as const satisfies Record<RaceCollection, object>;

const EXTRA = 'smuggled';
/** The document with one more field in every object of it, but the maps by id, which the checks read in full. */
function stuffed(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => stuffed(v));
  if (typeof value !== 'object' || value === null || key === 'build') return value;
  const out = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stuffed(v, k)]));
  return key === 'players' || key === 'classes' ? out : { ...out, [EXTRA]: { text: 'x'.repeat(100) } };
}

for (const [collection, doc] of Object.entries(DOCS) as [RaceCollection, RaceDoc][]) {
  test(`${collection}: every known field stays`, () => {
    assert.deepEqual(knownFields(collection, doc), doc);
    assert.equal(JSON.stringify(knownFields(collection, doc)).length, JSON.stringify(doc).length, 'no field that is undefined comes or goes');
  });

  test(`${collection}: a field that the format does not have goes, wherever it is`, () => {
    // the check lets it pass, as the local game needs it
    const checked = JSON.parse(validateDoc(collection, doc.id, stuffed(doc))) as RaceDoc;
    assert.match(JSON.stringify(checked), new RegExp(EXTRA));
    assert.deepEqual(knownFields(collection, checked), JSON.parse(JSON.stringify(doc)));
  });
}

test('a date is written again, so that no other text comes through', () => {
  for (const text of ['visit evil 1', '2026-01-01 (call me now)']) {
    const doc = { ...RACE, created: text, updated: text };
    assert.doesNotThrow(() => validateDoc('races', doc.id, doc), 'an old file stays readable');
    const iso = new Date(text).toISOString();
    assert.deepEqual(knownFields('races', doc), { ...RACE, created: iso, updated: iso });
    const { players } = knownFields('results', { ...RESULT, players: { 'player-1': { best: { ...best, at: text }, recent: [{ time: 60, at: text }] } } });
    assert.deepEqual([players['player-1']!.best!.at, players['player-1']!.recent[0]!.at], [iso, iso]);
  }
});

test('a long list of datasets ends after a whole one, and a text that is no list is left out', () => {
  const data = Array.from({ length: 100 }, (_, i) => `invented${i} 2026`).join(', ');
  const kept = knownFields('races', { ...RACE, package: { ...STAMP, data } }).package.data;
  assert.ok(kept.length <= STAMP_DATA_MAX && kept.length > STAMP_DATA_MAX - 20);
  assert.ok(data.startsWith(`${kept}, `));
  assert.equal(knownFields('races', { ...RACE, package: { ...STAMP, data: 'x'.repeat(2000) } }).package.data, '');
});
