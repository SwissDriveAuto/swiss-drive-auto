/** The block browser page (blocks.html) names only texts the catalogs have, so blocks-page.ts can translate all of them. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { messages } from './i18n/en/index.ts';

test('blocks.html: every data-i18n key is in the English catalog', () => {
  const html = readFileSync(path.join(import.meta.dirname, '..', 'blocks.html'), 'utf8');
  const keys = [...html.matchAll(/data-i18n(?:-aria)?="([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(keys.length > 20);
  for (const key of keys) assert.ok(Object.hasOwn(messages, key), `${key} is in the catalog`);
});
