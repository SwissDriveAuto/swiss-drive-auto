import type { Messages } from '../../i18n.ts';
import type { EngineCatalog } from '../../locale.ts';
import { game } from './game.ts';
import { settings } from './settings.ts';
import { bindings } from './bindings.ts';
import { races } from './races.ts';
import { map } from './map.ts';
import { edit } from './edit.ts';
import { world } from './world.ts';
import { credits } from './credits.ts';

export const messages: Messages<EngineCatalog> = { ...game, ...settings, ...bindings, ...races, ...map, ...edit, ...world, ...credits };
