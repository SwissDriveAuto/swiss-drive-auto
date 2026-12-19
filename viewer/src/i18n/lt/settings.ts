import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Kalba',
  'settings.language.auto': 'Automatiškai (naršyklė: {name})',
  'settings.language.note': 'Puslapis bus įkeltas iš naujo nauja kalba.',
};
