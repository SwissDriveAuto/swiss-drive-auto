import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Gjuha',
  'settings.language.auto': 'Automatike (shfletuesi: {name})',
  'settings.language.note': 'Faqja ringarkohet në gjuhën e re.',
};
