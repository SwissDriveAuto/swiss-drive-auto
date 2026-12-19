import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { acceptLanguages, format, formatList, LOCALE_NAMES, LOCALES, matchLocale, translator } from './i18n.ts';

describe('matchLocale', () => {
  it('finds a language by its base tag, Serbian in Latin script, and nothing for unknown tags', () => {
    assert.equal(matchLocale(['de-CH', 'en']), 'de');
    assert.equal(matchLocale(['xx', 'pt-BR']), 'pt');
    assert.equal(matchLocale(['sr-Cyrl-RS']), 'sr-Latn');
    assert.equal(matchLocale(['sr-latn']), 'sr-Latn');
    assert.equal(matchLocale(['ja', 'zh']), undefined);
    assert.equal(matchLocale([]), undefined);
  });
});

describe('acceptLanguages', () => {
  it('orders by weight and drops * and q=0', () => {
    assert.deepEqual(acceptLanguages('fr-CH, fr;q=0.9, en;q=0.8, de;q=0.95, *;q=0.5, ru;q=0'), ['fr-CH', 'de', 'fr', 'en']);
    assert.deepEqual(acceptLanguages(undefined), []);
    // the weight's name in any case
    assert.deepEqual(acceptLanguages('de;Q=0, fr;Q=0.9'), ['fr']);
  });
});

describe('format', () => {
  it('fills placeholders and keeps unknown ones', () => {
    assert.equal(format('en', 'Hello {name}, {x}', { name: 'Ada' }), 'Hello Ada, {x}');
  });
  it('chooses plural forms by the language rules', () => {
    const ru = { one: '{count} ворота', few: '{count} ворот (few)', many: '{count} ворот', other: '{count} ворот (other)' };
    assert.equal(format('ru', ru, { count: 1 }), '1 ворота');
    assert.equal(format('ru', ru, { count: 3 }), '3 ворот (few)');
    assert.equal(format('ru', ru, { count: 5 }), '5 ворот');
    assert.equal(format('en', { one: '{count} gate', other: '{count} gates' }, { count: 2 }), '2 gates');
    // a form the catalog lacks falls back to other
    assert.equal(format('ru', { one: 'a', other: 'b' }, { count: 5 }), 'b');
  });
});

describe('translator', () => {
  it('falls back to English, then to the key', () => {
    const en = { 'a.x': 'X', 'a.y': 'Y' } as const;
    const tr = translator('it', { 'a.x': 'Ics' } as unknown as typeof en, en);
    assert.equal(tr('a.x'), 'Ics');
    assert.equal(tr('a.y'), 'Y');
    assert.equal((tr as (k: string) => string)('a.z'), 'a.z');
  });
  it('chooses an English fallback plural by the English rules', () => {
    const en = { 'a.gates': { one: '{count} gate', other: '{count} gates' } } as const;
    // Russian would choose "one" for 21
    const tr = translator('ru', {} as unknown as typeof en, en);
    assert.equal(tr('a.gates', { count: 21 }), '21 gates');
  });
});

describe('formatList', () => {
  it('joins the language way, and with commas where the runtime lacks it', () => {
    assert.equal(formatList('en', ['a', 'b', 'c']), 'a, b, and c');
    assert.match(formatList('rm', ['a', 'b']), /a.*b/);
  });
});

describe('LOCALES', () => {
  it('names every language and starts with English', () => {
    assert.equal(LOCALES[0], 'en');
    for (const l of LOCALES) assert.ok(LOCALE_NAMES[l]);
  });
});
