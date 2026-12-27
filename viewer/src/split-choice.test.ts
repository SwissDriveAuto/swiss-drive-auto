import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_OPTIONS, MODEL_COLOUR, type Options } from './settings.ts';
import { SplitChoices } from './split-choice.ts';
import { SplitPeople } from './split-people.ts';
import { SPLIT_PEOPLE_KEY, SPLIT_VEHICLES_KEY } from './storage-keys.ts';
import { otherPaint, paintOf } from './vehicle-paint.ts';
import { colourOf, VEHICLE_COLOURS } from './web-colours.ts';

/** A browser with `saved`; `added`: cars from files. */
function setup({ saved, added = [], options = {} }: { saved?: string; added?: string[]; options?: Partial<Options> } = {}) {
  const data = new Map<string, string>(saved === undefined ? [] : [[SPLIT_VEHICLES_KEY, saved]]);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  const settings: Options = { ...DEFAULT_OPTIONS, ...options };
  const shown: number[] = [];
  const make = () =>
    new SplitChoices({
      people: new SplitPeople(storage),
      options: () => settings,
      vehicles: { of: (kind) => (kind === 'car' ? added.map((id) => ({ id, kind, name: `The ${id}` })) : []), paint: () => undefined },
      show: (place) => void shown.push(place),
    });
  return { data, settings, shown, make, choices: make() };
}
const values = (c: SplitChoices, place: number) => c.rows(place).map(({ id, value }) => [id, value]);

describe('the vehicles of the split screen', () => {
  it('a further player starts with the vehicles of the first one, in colours that nobody mixes up', () => {
    const { choices, settings } = setup({ options: { vehicle: 1, bikeModel: 'naked' } });
    const [one, two, three] = [0, 1, 2].map((p) => choices.of(p));
    assert.deepEqual([two!.vehicle, two!.bikeModel, two!.carModel], [1, 'naked', 'coupe']);
    for (const key of ['carPaint', 'bikePaint', 'kartPaint'] as const) {
      assert.equal(two![key], otherPaint(paintOf(key, one!)));
      assert.equal(new Set([one, two, three].map((c) => paintOf(key, c!))).size, 3, key);
    }
    settings.carPaint = two!.carPaint;
    assert.notEqual(choices.of(1).carPaint, two!.carPaint, 'as long as nothing is chosen it follows the first one');
  });

  it('a change of a further player is theirs, and is there the next time', () => {
    const g = setup();
    const before = { ...g.settings };
    g.choices.step(1, 'vehicle', 1);
    g.choices.step(1, 'model', 1);
    g.choices.step(1, 'colour', 1);
    assert.deepEqual(g.shown, [1, 1, 1]);
    assert.deepEqual(g.settings, before, 'the settings of one player are as before');
    const saved = g.choices.of(1);
    assert.deepEqual([saved.vehicle, saved.bikeModel], [1, 'naked']);
    // (later the first one changes too)
    Object.assign(g.settings, { vehicle: 2, carModel: 'other', bikePaint: 0x123456 });
    assert.deepEqual(g.make().of(1), saved);
    assert.equal(g.make().kind(1), 'bike');
  });

  it('while a further player plays, the first one changes only their own vehicle', () => {
    const { choices, settings, data } = setup();
    const started = choices.of(1);
    choices.play(1, true);
    Object.assign(settings, { vehicle: 1, carModel: 'other', carPaint: started.carPaint });
    assert.deepEqual(choices.of(1), started);
    assert.equal(data.size, 0, 'they have chosen nothing');
    choices.step(1, 'vehicle', -1);
    assert.equal(choices.kind(1), 'kart');
    choices.play(1, false);
    assert.equal(choices.kind(1), 'kart', 'their choice stays');
    choices.play(2, true);
    choices.play(2, false);
    settings.vehicle = 2;
    assert.equal(choices.kind(2), 'kart', 'who has chosen nothing follows the first one again');
  });

  it('a change of the first player leaves the settings as they are, and is there the next time', () => {
    const g = setup();
    const before = { ...g.settings };
    g.choices.step(0, 'colour', 1);
    assert.equal(g.choices.of(0).carPaint, colourOf(VEHICLE_COLOURS[0]!));
    g.choices.step(0, 'colour', -1);
    assert.equal(g.choices.of(0).carPaint, MODEL_COLOUR);
    g.choices.setKind(0, 'kart');
    assert.deepEqual(g.settings, before);
    assert.equal(g.make().kind(0), 'kart');
  });

  it('the vehicles go with the name to the other side, and a new name starts with those of its side', () => {
    const { choices } = setup();
    choices.setKind(0, 'kart');
    choices.setKind(1, 'bike');
    const [left, right] = [choices.of(0), choices.of(1)];
    choices.type(0, 'Ann');
    choices.type(1, 'Ben');
    assert.deepEqual([choices.of(0), choices.of(1)], [left, right]);
    choices.step(1, 'colour', 1);
    const ben = choices.of(1);
    choices.choose(0, choices.who(1)!.id);
    assert.deepEqual([choices.who(0)!.name, choices.who(1)!.name], ['Ben', 'Ann']);
    assert.deepEqual([choices.of(0), choices.of(1)], [ben, left]);
  });

  it('what is saved and cannot be read is as at the first time', () => {
    const clean = setup().choices.of(1);
    for (const saved of ['', '{', '[]', '3', '{"version":9,"players":{"2":{"vehicle":1}}}', '{"version":1}', '{"version":1,"players":null}', '{"version":1,"players":{"2":7}}', '{"version":1,"players":{"2":{"vehicle":"bike","carModel":"../x","carPaint":-5,"kartPaint":1.5}}}'])
      assert.deepEqual(setup({ saved }).choices.of(1), clean, saved);
    const some = setup({ saved: '{"version":1,"players":{"2":{"vehicle":2,"carPaint":true,"mouseLook":3},"1":{"vehicle":1}}}' }).choices;
    assert.deepEqual(some.of(1), { ...clean, vehicle: 2 });
    assert.equal(some.of(0).vehicle, 0, 'the first one has the settings');
  });

  it('works without a storage, or with one that is full', () => {
    const g = setup();
    const full = new SplitChoices({ people: new SplitPeople({ getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => undefined }), options: () => g.settings, vehicles: { of: () => [], paint: () => undefined }, show: () => undefined });
    full.step(1, 'vehicle', -1);
    assert.equal(full.kind(1), 'kart');
  });

  it('offers the models from files too, and no model where there is one only', () => {
    assert.deepEqual(values(setup().choices, 0).map(([id]) => id), ['vehicle', 'colour']);
    const g = setup({ added: ['van'] });
    assert.equal(values(g.choices, 1)[1]![1], 'Coupé (built in)');
    g.choices.step(1, 'model', 1);
    assert.equal(values(g.choices, 1)[1]![1], 'The van');
    g.choices.step(1, 'model', 1);
    assert.equal(g.choices.of(1).carModel, 'coupe', 'round and round');
    g.choices.step(1, 'model', 1);
    // a car that is not there any more is kept, and says so
    const { sides } = JSON.parse(g.data.get(SPLIT_PEOPLE_KEY)!) as { sides: { vehicles: object }[] };
    const later = setup({ saved: JSON.stringify({ version: 1, players: { 2: sides[1]!.vehicles } }) }).choices;
    assert.equal(values(later, 1)[1]![1], 'van (not available)');
    later.step(1, 'model', 1);
    assert.equal(later.of(1).carModel, 'coupe');
    g.choices.setKind(1, 'kart');
    assert.deepEqual(values(g.choices, 1).map(([id]) => id), ['vehicle', 'colour']);
  });
});
