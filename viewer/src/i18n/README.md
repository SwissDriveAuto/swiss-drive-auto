# The game's languages

Every text a player sees comes from a catalog here, in every language of `LOCALES` (`viewer/src/i18n.ts`). English is the source and the fallback.

| Code | Language | Notes |
|---|---|---|
| `en` | English | the source; the default |
| `it` | Italiano | |
| `fr` | Français | |
| `de` | Deutsch | Swiss usage: `ss`, never `ß` |
| `es` | Español | |
| `pt` | Português | European Portuguese (Portugal) |
| `ro` | Română | with ș and ț (comma below) |
| `rm` | Rumantsch | Rumantsch Grischun |
| `ru` | Русский | |
| `sq` | Shqip | |
| `sr-Latn` | Srpski | Latin script |
| `lt` | Lietuvių | |
| `tr` | Türkçe | |

## Layout

- `en/<namespace>.ts`: the English texts of one namespace, `export const <namespace> = { ... } as const`. Every key starts with `<namespace>.`.
- `<locale>/<namespace>.ts`: the same keys in another language, typed `Messages<typeof en>`: a missing or extra key fails the type check.
- `<locale>/index.ts`: all namespaces of a language. English is bundled; the others are loaded when chosen (`locale.ts`).
- `catalogs.test.ts` checks that every language has every key with the same placeholders.
- `GLOSSARY.md`: the game's terms in every language. Use them, so a race is called the same everywhere.

## Writing texts

- Never write a player-visible text in code. Add a key to the English namespace and the same key, translated, to **every** other language in the same change. Use it with `t('races.list.empty')` (`locale.ts`).
- Keys: `<namespace>.<area>.<name>`, lowercase words, camelCase inside a part (`races.start.button`, `settings.option.mouseLook.label`).
- Whole sentences with placeholders, never sentences glued from pieces: `'Teleported to {place}'`, not `'Teleported to ' + place`. Word order differs between languages.
- Plurals: give `count` and a plural message. English has `{ one, other }`; each language gives the forms its rules use (`Intl.PluralRules`): Russian and Lithuanian `one`, `few`, `many`, `other`; Serbian and Romanian `one`, `few`, `other`; most others `one`, `other`. A form may leave out `{count}` ("one gate").
- Look texts up when they are shown, never at module load: a constant holding text becomes a function or holds a key.
- Lists: `formatList(activeLocale(), items)`.
- Keep as they are: units (`km/h`, `m`), key codes the browser names, place and street names, data credits (`© swisstopo`), console and log messages, errors meant for developers.
- Tests run in English (the default locale), so they keep asserting the English texts.

## A new language

Append its code to `LOCALES` and its name to `LOCALE_NAMES` (`i18n.ts`), add a folder with every namespace and an `index.ts`, add its loader in `locale.ts`, a column in `GLOSSARY.md` and a row above.
