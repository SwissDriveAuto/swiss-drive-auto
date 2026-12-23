import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { CONTROL_ACTIONS, controlText, readKeyboardLayout } from './control-text.ts';
import { useLocale } from './locale.ts';
import { SETTINGS_KEY } from './storage-keys.ts';

const stored = (bindings: object) => {
  const data = new Map([[SETTINGS_KEY, JSON.stringify({ version: 1, bindings })]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
};

describe('control text', () => {
  after(() => useLocale('en'));

  it('gives the default keys', () => {
    assert.equal(controlText('map'), 'M');
    assert.equal(controlText('forward'), 'W S / ↑ ↓');
  });

  it('gives a changed key, read again at each call', () => {
    const storage = stored({ map: { keys: ['KeyN'] } });
    assert.equal(controlText('map', { storage }), 'N');
    storage.setItem(SETTINGS_KEY, JSON.stringify({ version: 1, bindings: { map: { keys: ['KeyJ'] } } }));
    assert.equal(controlText('map', { storage }), 'J');
  });

  it('gives nothing for an action without a key or a button, or an unknown name', () => {
    assert.equal(controlText('measure'), '');
    assert.equal(controlText('sprint'), '');
    assert.equal(controlText('lean', { gamepad: true }), '');
    assert.equal(controlText('map', { storage: stored({ map: { keys: [], pad: [] } }) }), '');
    assert.equal(controlText('map', { storage: stored({ map: { pad: [] } }), gamepad: true }), '');
    assert.equal(controlText('no-such-action' as 'map'), '');
  });

  it('gives the gamepad text, with "hold" for a long press', () => {
    assert.equal(controlText('map', { gamepad: true }), 'View');
    assert.equal(controlText('throttle', { gamepad: true }), 'RT − LT');
    assert.equal(controlText('settings', { gamepad: true }), 'Menu (hold)');
    assert.equal(controlText('map', { storage: stored({ map: { pad: ['b0'] } }), gamepad: true }), 'A');
  });

  it('names a key as the keyboard layout does', () => {
    const storage = stored({ map: { keys: ['KeyY'] } });
    assert.equal(controlText('map', { storage, layout: new Map([['KeyY', 'z']]) }), 'Z');
  });

  it('gives the defaults when the storage is broken', () => {
    const broken = {
      getItem: (): string => {
        throw new Error('blocked');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    assert.equal(controlText('map', { storage: broken }), 'M');
    assert.equal(controlText('map', { storage: { ...broken, getItem: () => '{not json' } }), 'M');
    assert.equal(controlText('map', { storage: {} as typeof broken }), 'M');
  });

  it('follows the active language', async () => {
    assert.equal(controlText('jump'), 'Space');
    await useLocale('de');
    assert.notEqual(controlText('jump'), 'Space');
  });

  it('lists every action once', () => {
    assert.ok(CONTROL_ACTIONS.includes('map'));
    assert.equal(new Set(CONTROL_ACTIONS).size, CONTROL_ACTIONS.length);
  });

  it('has no keyboard layout outside a browser that tells it', async () => {
    assert.equal(await readKeyboardLayout(), undefined);
  });
});
