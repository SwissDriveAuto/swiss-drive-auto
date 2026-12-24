import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DEFAULT_OPTIONS, fromStored, SETTINGS_VERSION, toStored } from './settings-data.ts';

describe('settings entry', () => {
  it('stores the differences from the defaults, and leaves out what the game cannot read', () => {
    assert.deepEqual(toStored(fromStored(undefined).settings), { version: SETTINGS_VERSION });
    const { settings, warnings } = fromStored({ version: SETTINGS_VERSION, options: { night: true, quality: 'best', nonsense: 1 }, bindings: { map: { keys: ['KeyJ'] } } });
    assert.equal(warnings.length, 2);
    assert.equal(settings.options.quality, DEFAULT_OPTIONS.quality);
    assert.deepEqual(toStored(settings), { version: SETTINGS_VERSION, options: { night: true }, bindings: { map: { keys: ['KeyJ'] } } });
  });

  it('needs no package and no browser module', () => {
    const seen = new Set<string>();
    const visit = (url: URL): void => {
      if (seen.has(url.href)) return;
      seen.add(url.href);
      for (const m of readFileSync(url, 'utf8').matchAll(/^(?:import|export) (?!type )[^;]*? from '([^']+)'/gm)) {
        assert.match(m[1]!, /^\./, `${url.pathname} imports ${m[1]}`);
        visit(new URL(m[1]!, url));
      }
    };
    visit(new URL('./settings-data.ts', import.meta.url));
    assert.ok(seen.size > 3);
  });
});
