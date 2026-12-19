import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Limbă',
  'settings.language.auto': 'Automat (browser: {name})',
  'settings.language.note': 'Pagina se reîncarcă în noua limbă.',
};
