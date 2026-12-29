import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EventBus, playingMode, PluginHost, SlotRegistry, type ContextBase, type GamePlugin, type SettingsChangedEvent, type TeleportedEvent } from './plugins.ts';
import { defaultSettings, DEFAULT_OPTIONS } from './settings.ts';
import { newRace } from './race-model.ts';

const TELEPORT: TeleportedEvent = { x: 1, z: 2, e: 2_100_001, n: 1_099_998, label: 'an invented place', mode: 'fly' };
const SETTINGS: SettingsChangedEvent = { settings: defaultSettings(), options: { ...DEFAULT_OPTIONS } };

/** A log that keeps the messages instead of printing them. */
function logs() {
  const out: string[] = [];
  return { out, log: (m: string) => void out.push(m) };
}

const base = (): ContextBase<string> => ({
  game: 'handle',
  container: {} as HTMLElement,
  userStore: undefined,
  races: { addShared: async () => '', removeShared() {}, goToStart: async () => false, start: async () => {}, courseLength: async () => undefined },
  settings: { get: defaultSettings, options: () => ({ ...DEFAULT_OPTIONS }), apply: () => true },
  note() {},
  locale: 'en',
  signal: new AbortController().signal,
});

describe('EventBus', () => {
  it('delivers to subscribers and stops after unsubscribe', () => {
    const bus = new EventBus();
    const got: string[] = [];
    const off = bus.on('teleported', (e) => got.push(e.label));
    bus.emit('teleported', TELEPORT);
    off();
    bus.emit('teleported', TELEPORT);
    assert.deepEqual(got, ['an invented place']);
    assert.equal(bus.count('teleported'), 0);
  });

  it('keeps other events apart', () => {
    const bus = new EventBus();
    let n = 0;
    bus.on('settingsChanged', () => n++);
    bus.emit('teleported', TELEPORT);
    assert.equal(n, 0);
    bus.emit('settingsChanged', SETTINGS);
    assert.equal(n, 1);
  });

  it('a throwing listener is logged and the others still run', () => {
    const { out, log } = logs();
    const bus = new EventBus(log);
    const got: number[] = [];
    bus.on('teleported', () => got.push(1));
    bus.on('teleported', () => {
      throw new Error('boom');
    });
    bus.on('teleported', () => got.push(3));
    bus.emit('teleported', TELEPORT);
    assert.deepEqual(got, [1, 3]);
    assert.equal(out.length, 1);
    assert.match(out[0]!, /teleported/);
  });

  it('a listener may unsubscribe itself while the event is delivered', () => {
    const bus = new EventBus();
    const got: number[] = [];
    const off = bus.on('teleported', () => {
      got.push(1);
      off();
    });
    bus.on('teleported', () => got.push(2));
    bus.emit('teleported', TELEPORT);
    bus.emit('teleported', TELEPORT);
    assert.deepEqual(got, [1, 2, 2]);
  });

  it('each listener gets its own copy of the payload', () => {
    const bus = new EventBus();
    const seen: string[] = [];
    bus.on('teleported', (e) => {
      seen.push(e.label);
      e.label = 'forged';
    });
    bus.on('teleported', (e) => seen.push(e.label));
    const payload = { ...TELEPORT };
    bus.emit('teleported', payload);
    assert.deepEqual(seen, ['an invented place', 'an invented place']);
    assert.equal(payload.label, 'an invented place');
  });

  it('the same function subscribed twice is unsubscribed once per unsubscribe', () => {
    const bus = new EventBus();
    let n = 0;
    const fn = () => n++;
    const offA = bus.on('teleported', fn);
    bus.on('teleported', fn);
    offA();
    bus.emit('teleported', TELEPORT);
    assert.equal(n, 1);
  });
});

describe('SlotRegistry', () => {
  it('adds and removes in order and tells its watchers', () => {
    const slots = new SlotRegistry();
    const seen: string[] = [];
    slots.watch((s) => seen.push(s));
    const a = { element: {} as HTMLElement };
    const b = { element: {} as HTMLElement };
    const offA = slots.add('hud.corner', a);
    slots.add('hud.corner', b);
    assert.deepEqual(slots.get('hud.corner'), [a, b]);
    offA();
    offA();
    assert.deepEqual(slots.get('hud.corner'), [b]);
    assert.deepEqual(seen, ['hud.corner', 'hud.corner', 'hud.corner']);
  });

  it('refuses an unknown slot', () => {
    const slots = new SlotRegistry();
    assert.throws(() => slots.add('nowhere' as 'hud.corner', { element: {} as HTMLElement }), /no slot "nowhere"/);
  });
});

describe('PluginHost', () => {
  it('sets plugins up in order and disposes them in reverse order', async () => {
    const order: string[] = [];
    const plugin = (name: string): GamePlugin<string> => ({
      name,
      setup(ctx) {
        assert.equal(ctx.game, 'handle');
        order.push(`setup ${name}`);
        return () => order.push(`dispose ${name}`);
      },
    });
    const host = new PluginHost<string>();
    await host.setup([plugin('a'), plugin('b'), plugin('c')], base());
    host.dispose();
    host.dispose();
    assert.deepEqual(order, ['setup a', 'setup b', 'setup c', 'dispose c', 'dispose b', 'dispose a']);
  });

  it('awaits an async setup before the next one', async () => {
    const order: string[] = [];
    const host = new PluginHost<string>();
    await host.setup(
      [
        { name: 'slow', setup: async () => void (await new Promise((r) => setTimeout(r, 5)), order.push('slow')) },
        { name: 'fast', setup: () => void order.push('fast') },
      ],
      base(),
    );
    assert.deepEqual(order, ['slow', 'fast']);
  });

  it('removes what a plugin registered when the game is disposed', async () => {
    const host = new PluginHost<string>();
    await host.setup(
      [
        {
          name: 'p',
          setup(ctx) {
            ctx.on('teleported', () => undefined);
            ctx.slot('hud.corner', { element: {} as HTMLElement });
          },
        },
      ],
      base(),
    );
    assert.equal(host.events.count('teleported'), 1);
    assert.equal(host.slots.get('hud.corner').length, 1);
    host.dispose();
    assert.equal(host.events.count('teleported'), 0);
    assert.equal(host.slots.get('hud.corner').length, 0);
  });

  it('a plugin whose setup throws is logged and left out, with what it registered; the others run', async () => {
    const { out, log } = logs();
    const host = new PluginHost<string>(log);
    let disposed = false;
    await host.setup(
      [
        {
          name: 'broken',
          setup(ctx) {
            ctx.on('teleported', () => undefined);
            ctx.slot('hud.corner', { element: {} as HTMLElement });
            throw new Error('boom');
          },
        },
        { name: 'rejecting', setup: () => Promise.reject(new Error('later boom')) },
        { name: 'good', setup: () => () => void (disposed = true) },
      ],
      base(),
    );
    assert.deepEqual(host.names, ['good']);
    assert.equal(host.events.count('teleported'), 0);
    assert.equal(host.slots.get('hud.corner').length, 0);
    assert.equal(out.length, 2);
    assert.match(out[0]!, /"broken"/);
    assert.match(out[1]!, /"rejecting"/);
    host.dispose();
    assert.equal(disposed, true);
  });

  it('releases the input a plugin holds when the plugin fails or the game is disposed', async () => {
    const { log } = logs();
    const host = new PluginHost<string>(log);
    let held = 0;
    const holdInput = () => {
      held++;
      return () => void held--;
    };
    await host.setup(
      [
        { name: 'broken', setup(ctx) { ctx.holdInput!(); throw new Error('boom'); } },
        { name: 'card', setup: (ctx) => void ctx.holdInput!() },
      ],
      { ...base(), holdInput },
    );
    assert.equal(held, 1);
    host.dispose();
    assert.equal(held, 0);
  });

  it('takes the objects of a plugin away when it fails or the game is disposed, and keeps those of others', async () => {
    const { log } = logs();
    const host = new PluginHost<string>(log);
    const shown = new Map<object, number>();
    const objects = { available: true, ground: () => undefined, move: async () => true, show: (list: readonly unknown[], owner: object) => void shown.set(owner, list.length) };
    const one = [{}] as never;
    let late: (() => void) | undefined;
    await host.setup(
      [
        { name: 'broken', setup(ctx) { ctx.objects!.show(one); late = () => ctx.objects!.show(one); throw new Error('boom'); } },
        { name: 'good', setup: (ctx) => void ctx.objects!.show(one) },
      ],
      { ...base(), objects },
    );
    late!();
    assert.deepEqual([...shown.values()], [0, 1]);
    host.dispose();
    assert.deepEqual([...shown.values()], [0, 0]);
  });

  it('a plugin left out or disposed cannot register later (a late callback)', async () => {
    const { out, log } = logs();
    const host = new PluginHost<string>(log);
    const late: { ctx?: Parameters<GamePlugin<string>['setup']>[0] } = {};
    await host.setup(
      [
        {
          name: 'broken',
          setup(ctx) {
            late.ctx = ctx;
            throw new Error('boom');
          },
        },
      ],
      base(),
    );
    late.ctx!.on('teleported', () => undefined);
    late.ctx!.slot('hud.corner', { element: {} as HTMLElement });
    assert.equal(host.events.count('teleported'), 0);
    assert.equal(host.slots.get('hud.corner').length, 0);
    assert.equal(out.length, 3);
  });

  it('a game disposed while a setup runs undoes that plugin when its setup ends, and sets up no more', async () => {
    const host = new PluginHost<string>();
    const order: string[] = [];
    let finish: () => void = () => undefined;
    const done = host.setup(
      [
        {
          name: 'slow',
          async setup(ctx) {
            ctx.on('teleported', () => undefined);
            await new Promise<void>((r) => (finish = r));
            return () => void order.push('dispose slow');
          },
        },
        { name: 'later', setup: () => void order.push('setup later') },
      ],
      base(),
    );
    await new Promise((r) => setTimeout(r, 5));
    host.dispose();
    finish();
    await done;
    assert.deepEqual(order, ['dispose slow']);
    assert.equal(host.events.count('teleported'), 0);
    assert.deepEqual(host.names, []);
  });

  it('a throwing dispose is logged and the others are still disposed', async () => {
    const { out, log } = logs();
    const host = new PluginHost<string>(log);
    const order: string[] = [];
    await host.setup(
      [
        { name: 'a', setup: () => () => void order.push('a') },
        {
          name: 'b',
          setup: () => () => {
            throw new Error('boom');
          },
        },
      ],
      base(),
    );
    host.dispose();
    assert.deepEqual(order, ['a']);
    assert.equal(out.length, 1);
  });

  it('beforeStart waits for every entry, mounts and removes each, and a failing one counts as done', async () => {
    const { out, log } = logs();
    const host = new PluginHost<string>(log);
    const mounted: string[] = [];
    let resolveSignIn: () => void = () => undefined;
    await host.setup(
      [
        { name: 'sign-in', setup: (ctx) => void ctx.slot('beforeStart', { run: () => new Promise<void>((r) => (resolveSignIn = r)) }) },
        { name: 'broken', setup: (ctx) => void ctx.slot('beforeStart', { run: () => Promise.reject(new Error('boom')) }) },
      ],
      base(),
    );
    let done = false;
    const gate = host
      .beforeStart(() => {
        mounted.push('mount');
        return { element: {} as HTMLElement, remove: () => mounted.push('remove') };
      })
      .then(() => (done = true));
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(done, false);
    resolveSignIn();
    await gate;
    assert.deepEqual(mounted, ['mount', 'mount', 'remove', 'remove']);
    assert.equal(out.length, 1);
  });

  it('beforeRun hooks run one after the other, any no stops the run, a throwing one is logged and counts as yes', async () => {
    const { out, log } = logs();
    const host = new PluginHost<string>(log);
    const order: string[] = [];
    const event = { raceId: 'r', race: newRace('r', { format: 'f', version: 1, data: '' }), vehicle: 'kart' as const, start: 'normal' as const };
    await host.setup(
      [
        { name: 'a', setup: (ctx) => void ctx.beforeRun(async (e) => void order.push(`a:${e.raceId}`)) },
        {
          name: 'b',
          setup: (ctx) =>
            void ctx.beforeRun(() => {
              order.push('b');
              throw new Error('boom');
            }),
        },
        { name: 'c', setup: (ctx) => void ctx.beforeRun(async () => (order.push('c'), true)) },
      ],
      base(),
    );
    assert.equal(await host.beforeRun(event), true);
    assert.deepEqual(order, ['a:r', 'b', 'c']);
    assert.equal(out.length, 1);
    // a no ends it at once
    await host.setup([{ name: 'd', setup: (ctx) => void ctx.beforeRun(async () => (order.push('d'), false)) }, { name: 'e', setup: (ctx) => void ctx.beforeRun(() => void order.push('e')) }], base());
    order.length = 0;
    assert.equal(await host.beforeRun(event), false);
    assert.deepEqual(order, ['a:r', 'b', 'c', 'd']);
  });

  it('a hook gets its own copy of the race, and is removed with the plugin', async () => {
    const host = new PluginHost<string>(logs().log);
    const event = { raceId: 'r', race: newRace('r', { format: 'f', version: 1, data: '' }), vehicle: 'kart' as const, start: 'teleport' as const };
    let off: (() => void) | undefined;
    await host.setup(
      [
        {
          name: 'a',
          setup(ctx) {
            off = ctx.beforeRun((e) => void (e.race.name = 'changed'));
          },
        },
      ],
      base(),
    );
    await host.beforeRun(event);
    assert.equal(event.race.name, 'r');
    host.dispose();
    off?.();
    assert.equal(await host.beforeRun(event), true);
  });

  it('call returns the result, or undefined after logging a throw', () => {
    const { out, log } = logs();
    const host = new PluginHost<string>(log);
    assert.equal(host.call('x', () => 3), 3);
    assert.equal(
      host.call('a slot', () => {
        throw new Error('boom');
      }),
      undefined,
    );
    assert.deepEqual(out, ['a slot failed']);
  });
});

it('what the player does: a race before all, an editor before the way of moving', () => {
  const none = { racing: false, designing: false, placing: false, driving: false, onTrain: false, flying: false };
  const order = [['racing', 'race'], ['designing', 'design'], ['placing', 'place'], ['driving', 'drive'], ['onTrain', 'train'], ['flying', 'fly']] as const;
  for (const [i, [name, mode]] of order.entries()) {
    assert.equal(playingMode({ ...none, [name]: true }), mode);
    assert.equal(playingMode({ ...none, ...Object.fromEntries(order.slice(i).map(([n]) => [n, true])) }), mode);
  }
  assert.equal(playingMode(none), 'walk');
});
