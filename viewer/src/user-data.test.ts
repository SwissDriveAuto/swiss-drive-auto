import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import { COLLECTIONS, isCollection, playable, RACE_RULES_VERSION, runGates, validateDoc } from './user-data.ts';
import { HttpUserStore } from './user-store.ts';

describe('user-data entry', () => {
  it('has the collections and validators', () => {
    assert.ok(isCollection('races') && !isCollection('nope'));
    assert.equal(typeof COLLECTIONS.races.check, 'function');
    assert.equal(typeof validateDoc, 'function');
    assert.equal(typeof playable, 'function');
  });

  it('has the race rules version and the gate list', () => {
    assert.ok(Number.isInteger(RACE_RULES_VERSION) && RACE_RULES_VERSION >= 1);
    assert.equal(typeof runGates, 'function');
  });

  it('imports no browser modules', () => {
    // the entry and what it pulls in must run in Node without a DOM: only these modules, value imports
    const files = ['user-data.ts', 'user-store.ts', 'race-model.ts', 'ghost.ts', 'map-doc.ts', 'object-doc.ts', 'object-area.ts', 'object-plot.ts', 'hash.ts', 'race-build.ts', 'removals.ts', 'ramp.ts', 'players.ts', 'road-changes.ts', 'road-place.ts', 'house-place.ts', 'benchmark-format.ts', 'race-summary.ts', 'race-estimate.ts', 'car-specs.ts'];
    const shared = ['format-id.ts', 'nav-format.ts', 'slug.ts'];
    for (const f of files) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      for (const m of src.matchAll(/^import (?!type )[^;]*from '([^']+)'/gm)) {
        const target = m[1]!.replace(/^\.\//, '');
        assert.ok(files.includes(target) || shared.some((x) => target.endsWith(`/${x}`)), `${f} imports ${m[1]}`);
      }
    }
  });
});

describe('HttpUserStore errors', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const answer = (body: unknown, status = 400) => {
    globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };

  it('reads { error: "text" }', async () => {
    answer({ error: 'not JSON' });
    await assert.rejects(new HttpUserStore('http://x/api/user/').list('races'), /list races: not JSON/);
  });

  it('reads { error: { code, message } }', async () => {
    answer({ error: { code: 'quota_exceeded', message: 'at most 200 documents' } }, 409);
    await assert.rejects(new HttpUserStore('http://x/api/user/').list('races'), /list races: at most 200 documents/);
  });

  it('falls back to the status', async () => {
    answer({ error: { code: 'x' } }, 500);
    await assert.rejects(new HttpUserStore('http://x/api/user/').list('races'), /list races: HTTP 500/);
  });
});
