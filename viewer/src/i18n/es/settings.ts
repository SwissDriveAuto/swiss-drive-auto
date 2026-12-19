import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Idioma',
  'settings.language.auto': 'Automático (navegador: {name})',
  'settings.language.note': 'La página se recarga en el nuevo idioma.',
};
