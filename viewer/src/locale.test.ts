import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activeLocale, gameLocale, saveLanguage, storedLanguage, t, useLocale } from './locale.ts';
import { LANGUAGE_KEY } from './storage-keys.ts';

class MemoryStorage {
  readonly data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe('locale', () => {
  it('starts from the stored choice, else the browser, else English', () => {
    const s = new MemoryStorage();
    assert.equal(gameLocale(s, ['fr-CH']), 'fr');
    assert.equal(gameLocale(s, ['ja']), 'en');
    assert.ok(saveLanguage(s, 'lt'));
    assert.equal(s.data.get(LANGUAGE_KEY), 'lt');
    assert.equal(gameLocale(s, ['fr-CH']), 'lt');
    s.data.set(LANGUAGE_KEY, 'xx');
    assert.equal(storedLanguage(s), undefined);
    assert.ok(saveLanguage(s, undefined));
    assert.equal(s.data.has(LANGUAGE_KEY), false);
  });

  it('switches the texts with the language and back', async () => {
    assert.equal(t('settings.language'), 'Language');
    assert.equal(await useLocale('de'), 'de');
    assert.equal(activeLocale(), 'de');
    assert.equal(t('settings.language'), 'Sprache');
    await useLocale('en');
    assert.equal(t('settings.language'), 'Language');
  });
});
