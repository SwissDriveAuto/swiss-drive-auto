import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Lingua',
  'settings.language.auto': 'Automatica (browser: {name})',
  'settings.language.note': 'La pagina si ricarica nella nuova lingua.',
};
