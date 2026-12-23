import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

describe('engine API', () => {
  it('ENGINE_API_VERSION is the package version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string; exports: Record<string, string> };
    const src = readFileSync(new URL('./version.ts', import.meta.url), 'utf8');
    assert.equal(/ENGINE_API_VERSION = '([^']+)'/.exec(src)?.[1], pkg.version);
  });

  it('the package exports point at files that exist', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { exports: Record<string, string> };
    for (const [name, file] of Object.entries(pkg.exports)) assert.doesNotThrow(() => readFileSync(new URL(`../../${file}`, import.meta.url)), name);
  });

  it('the changelog has an entry for the version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    const log = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');
    assert.match(log, new RegExp(`^## ${pkg.version.replaceAll('.', '\\.')}\\b`, 'm'));
  });
});
