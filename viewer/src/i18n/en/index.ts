/** The engine's English catalog: the source every other language translates (see viewer/src/i18n/README.md). */
import { game } from './game.ts';
import { settings } from './settings.ts';
import { bindings } from './bindings.ts';
import { races } from './races.ts';
import { map } from './map.ts';
import { edit } from './edit.ts';
import { world } from './world.ts';
import { credits } from './credits.ts';

export const messages = { ...game, ...settings, ...bindings, ...races, ...map, ...edit, ...world, ...credits } as const;
