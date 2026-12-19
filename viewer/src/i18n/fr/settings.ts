import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Langue',
  'settings.language.auto': 'Automatique (navigateur : {name})',
  'settings.language.note': 'La page se recharge dans la nouvelle langue.',
};
