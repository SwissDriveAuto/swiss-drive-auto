/**
 * The engine's language at run time: the active locale, its translator `t` and the player's stored choice.
 *
 * One language per page: `startGame` sets it (`useLocale`) before it builds any screen, and a change on the settings
 * page saves the choice and reloads the page. English is bundled; another language's catalog is loaded on demand
 * (one chunk per language). Texts are looked up when they are shown, never at module load, so they follow the locale.
 */
import { DEFAULT_LOCALE, isLocale, matchLocale, translator, type Locale, type Messages, type Params } from './i18n.ts';
import { messages as en } from './i18n/en/index.ts';
import { LANGUAGE_KEY, type KeyStorage } from './storage-keys.ts';

export type EngineCatalog = typeof en;
export type EngineKey = Extract<keyof EngineCatalog, string>;

type Loader = () => Promise<{ messages: Messages<EngineCatalog> }>;
const LOADERS: Readonly<Record<Exclude<Locale, 'en'>, Loader>> = {
  it: () => import('./i18n/it/index.ts'),
  fr: () => import('./i18n/fr/index.ts'),
  de: () => import('./i18n/de/index.ts'),
  es: () => import('./i18n/es/index.ts'),
  pt: () => import('./i18n/pt/index.ts'),
  ro: () => import('./i18n/ro/index.ts'),
  rm: () => import('./i18n/rm/index.ts'),
  ru: () => import('./i18n/ru/index.ts'),
  sq: () => import('./i18n/sq/index.ts'),
  'sr-Latn': () => import('./i18n/sr-Latn/index.ts'),
  lt: () => import('./i18n/lt/index.ts'),
  tr: () => import('./i18n/tr/index.ts'),
};

let current: Locale = DEFAULT_LOCALE;
let translate = translator<EngineCatalog>(DEFAULT_LOCALE, en, en);

/** The engine's text for `key` in the active language, placeholders filled (`count` chooses a plural form). */
export const t = (key: EngineKey, params?: Params): string => translate(key, params);

/** The active language. */
export const activeLocale = (): Locale => current;

/** The catalog of a language (English at once, the others loaded on demand). */
export async function engineMessages(locale: Locale): Promise<Messages<EngineCatalog> | EngineCatalog> {
  return locale === 'en' ? en : (await LOADERS[locale]()).messages;
}

/**
 * Makes `locale` the active language: loads its catalog and switches `t`. When the catalog cannot be loaded (a
 * network error) the game stays in English and says so in the console.
 */
export async function useLocale(locale: Locale): Promise<Locale> {
  try {
    const messages = await engineMessages(locale);
    current = locale;
    translate = translator<EngineCatalog>(locale, messages, en);
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
  } catch (err) {
    console.error(`[viewer] the ${locale} texts could not be loaded; English is shown`, err);
    current = DEFAULT_LOCALE;
    translate = translator<EngineCatalog>(DEFAULT_LOCALE, en, en);
  }
  return current;
}

/** The language the player chose (settings page), or undefined: the browser's. */
export function storedLanguage(storage: Pick<KeyStorage, 'getItem'> | undefined): Locale | undefined {
  try {
    const value = storage?.getItem(LANGUAGE_KEY);
    return isLocale(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Saves the player's language (undefined: follow the browser); false when the browser refuses. */
export function saveLanguage(storage: KeyStorage | undefined, locale: Locale | undefined): boolean {
  if (!storage) return false;
  try {
    if (locale) storage.setItem(LANGUAGE_KEY, locale);
    else storage.removeItem(LANGUAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * The language a game starts in: the player's stored choice, else the browser's first supported language, else
 * English. Hosts call it for their own screens before the game starts (a sign-in), so both show the same language.
 */
export function gameLocale(storage?: Pick<KeyStorage, 'getItem'>, languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language]): Locale {
  return storedLanguage(storage) ?? matchLocale(languages) ?? DEFAULT_LOCALE;
}
