/**
 * Every language has every key of the English catalog, no more, with the same placeholders, and every key sits in the
 * namespace its file names (`races.*` in races.ts), so two namespaces never overwrite each other's keys.
 */
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { LOCALES, type Catalog, type Message } from '../i18n.ts';

const dir = import.meta.dirname;
const namespaces = readdirSync(path.join(dir, 'en'))
  .filter((f) => f.endsWith('.ts') && f !== 'index.ts')
  .map((f) => f.slice(0, -3));

async function load(locale: string, ns: string): Promise<Catalog> {
  const mod = (await import(`./${locale}/${ns}.ts`)) as Record<string, Catalog>;
  return mod[ns]!;
}
/** The placeholders of a message (all forms of a plural); `count` may be left out of a form ("one gate"). */
function placeholders(m: Message): string[] {
  const texts = typeof m === 'string' ? [m] : Object.values(m);
  return [...new Set(texts.flatMap((t) => [...(t ?? '').matchAll(/\{(\w+)\}/g)].map((x) => x[1]!)))].filter((p) => p !== 'count').sort();
}

/** The plural forms whole counts from 0 to 1000 choose (a form only for millions or fractions is optional). */
function countForms(rules: Intl.PluralRules): Set<string> {
  const forms = new Set<string>(['other']);
  for (let n = 0; n <= 1000; n++) forms.add(rules.select(n));
  return forms;
}

/** All texts of a message: one, or the forms of a plural. */
const textsOf = (m: Message): string[] => (typeof m === 'string' ? [m] : Object.values(m));

/**
 * The longest a tab and a single word may be, in characters: more is wider than a phone, and a word does not wrap. The
 * longest of today have 20 and 21. A longer one needs a look at the panel, then a larger number here.
 */
const LONGEST = { tab: 24, word: 24 };

describe('engine catalogs', () => {
  for (const locale of LOCALES)
    it(`${locale}: no text is a key, and no tab or word is too long for a phone`, async () => {
      const { messages } = (await import(`./${locale}/index.ts`)) as { messages: Catalog };
      for (const [key, m] of Object.entries(messages))
        for (const text of textsOf(m)) {
          assert.ok(!(text in messages), `${locale} ${key}: shows the key ${text}`);
          if (key.includes('.tab.')) assert.ok(text.length <= LONGEST.tab, `${locale} ${key}: ${text.length} characters in a tab`);
          // (markup, placeholders, addresses and names of files are no words)
          for (const word of text.split(/[\s/–—-]+/)) if (!/[<{.@:]/.test(word)) assert.ok(word.length <= LONGEST.word, `${locale} ${key}: the word "${word}" has ${word.length} characters`);
        }
    });

  it('keep every key in its namespace, and the namespaces apart', async () => {
    const { messages } = await import('./en/index.ts');
    let total = 0;
    for (const ns of namespaces) {
      const en = await load('en', ns);
      for (const key of Object.keys(en)) assert.ok(key.startsWith(`${ns}.`), `${key} is in ${ns}.ts`);
      total += Object.keys(en).length;
    }
    assert.equal(Object.keys(messages).length, total);
  });

  for (const locale of LOCALES.filter((l) => l !== 'en')) {
    it(`${locale}: has every English key with the same placeholders`, async () => {
      for (const ns of namespaces) {
        const en = await load('en', ns);
        const tr = await load(locale, ns);
        assert.deepEqual(Object.keys(tr).sort(), Object.keys(en).sort(), `${locale}/${ns}.ts keys`);
        for (const [key, m] of Object.entries(en)) {
          const t = tr[key]!;
          assert.equal(typeof t, typeof m, `${locale} ${key}: string or plural like English`);
          if (typeof t !== 'string') {
            assert.ok(t.other, `${locale} ${key}: a plural has other`);
            // every form a count up to 1000 can choose is there (Intl.PluralRules), and none the language lacks
            const rules = new Intl.PluralRules(locale);
            const known = rules.resolvedOptions().pluralCategories as string[];
            for (const form of Object.keys(t)) assert.ok(known.includes(form), `${locale} ${key}: no plural form ${form} in ${locale}`);
            for (const form of countForms(rules)) assert.ok(form in t, `${locale} ${key}: plural form ${form} missing`);
          }
          for (const text of typeof t === 'string' ? [t] : Object.values(t)) assert.ok(text?.trim(), `${locale} ${key}: not empty`);
          assert.deepEqual(placeholders(t), placeholders(m), `${locale} ${key}: placeholders`);
        }
      }
      const { messages } = (await import(`./${locale}/index.ts`)) as { messages: Catalog };
      const { messages: en } = await import('./en/index.ts');
      assert.equal(Object.keys(messages).length, Object.keys(en).length);
    });
  }
});
