/**
 * The game's languages and the translation of its texts: pure functions, no DOM and no storage, so a host's server
 * (its mails) uses the same list and the same rules as the browser (package export `./i18n`).
 *
 * A catalog maps keys to messages. A message is a string with `{name}` placeholders, or plural forms chosen by the
 * `count` parameter with the language's own rules (`Intl.PluralRules`: Russian needs one / few / many, Romanian one /
 * few / other, English one / other). Every language has every key: a catalog of another language is typed
 * `Messages<typeof en>`, so a missing or extra key fails the type check.
 */

/** The languages, English first (the default and the fallback). Append new ones; never reorder or remove. */
export const LOCALES = ['en', 'it', 'fr', 'de', 'es', 'pt', 'ro', 'rm', 'ru', 'sq', 'sr-Latn', 'lt', 'tr'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Each language's name in itself, for a language picker. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  it: 'Italiano',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
  pt: 'Português',
  ro: 'Română',
  rm: 'Rumantsch',
  ru: 'Русский',
  sq: 'Shqip',
  'sr-Latn': 'Srpski',
  lt: 'Lietuvių',
  tr: 'Türkçe',
};

/** Plural forms, by `Intl.PluralRules` category; `other` is required, the rest as the language needs them. */
export interface Plural {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}
export type Message = string | Plural;
export type Catalog = Readonly<Record<string, Message>>;
/** Another language's catalog for the English one: the same keys; a plural stays plural (with its own forms). */
export type Messages<T extends Catalog> = { readonly [K in keyof T]: T[K] extends string ? string : Plural };
/** Values for a message's placeholders; `count` also chooses the plural form. */
export type Params = Readonly<Record<string, string | number>>;

export const isLocale = (value: unknown): value is Locale => typeof value === 'string' && (LOCALES as readonly string[]).includes(value);

/**
 * The first supported language of a list of language tags (`navigator.languages`, an `Accept-Language` header's
 * tags in order), or undefined. `de-CH` finds `de`; `sr`, `sr-RS` and `sr-Latn-RS` find `sr-Latn`; `pt-BR` finds `pt`.
 */
export function matchLocale(tags: readonly string[]): Locale | undefined {
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag) continue;
    const exact = LOCALES.find((l) => l.toLowerCase() === tag.toLowerCase());
    if (exact) return exact;
    const base = tag.split(/[-_]/)[0]!.toLowerCase();
    if (base === 'sr') return 'sr-Latn';
    if (isLocale(base)) return base;
  }
  return undefined;
}

/** The languages of an `Accept-Language` header, by weight (highest first; `*` and weight 0 left out). */
export function acceptLanguages(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part, i) => {
      const [tag = '', ...rest] = part.trim().split(';');
      const q = rest.map((p) => p.trim().toLowerCase()).find((p) => p.startsWith('q='));
      return { tag: tag.trim(), q: q ? Number(q.slice(2)) : 1, i };
    })
    .filter((x) => x.tag && x.tag !== '*' && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((x) => x.tag);
}

const pluralRules = new Map<Locale, Intl.PluralRules>();
function pluralForm(locale: Locale, n: number, forms: Plural): string {
  let rules = pluralRules.get(locale);
  if (!rules) pluralRules.set(locale, (rules = new Intl.PluralRules(locale)));
  return forms[rules.select(n)] ?? forms.other;
}

/** A message with its placeholders filled (`{name}`; an unknown placeholder stays as written). */
export function format(locale: Locale, message: Message, params?: Params): string {
  const text = typeof message === 'string' ? message : pluralForm(locale, Number(params?.count ?? 0), message);
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => (name in params ? String(params[name]) : all));
}

export type Translate<K extends string> = (key: K, params?: Params) => string;

/**
 * A translator over one language's catalog with the English one behind it: a key the language lacks (a catalog
 * loaded from an older build) falls back to English, a key neither has comes back as itself.
 */
export function translator<T extends Catalog>(locale: Locale, messages: Messages<T> | T, english: T): Translate<Extract<keyof T, string>> {
  return (key, params) => {
    const own = (messages as Catalog)[key];
    if (own !== undefined) return format(locale, own, params);
    // the English fallback's plural forms follow the English rules
    const m = english[key];
    return m === undefined ? key : format(DEFAULT_LOCALE, m, params);
  };
}

/**
 * A list joined the language's way ("a, b and c"); `Intl.ListFormat`, falling back to commas where a runtime lacks the
 * language (Romansh).
 */
export function formatList(locale: Locale, items: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction'): string {
  try {
    return new Intl.ListFormat(locale, { type }).format(items);
  } catch {
    return items.join(', ');
  }
}
