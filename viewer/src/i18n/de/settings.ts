import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Sprache',
  'settings.language.auto': 'Automatisch (Browser: {name})',
  'settings.language.note': 'Die Seite wird in der neuen Sprache neu geladen.',
};
