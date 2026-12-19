import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Jezik',
  'settings.language.auto': 'Automatski (pregledač: {name})',
  'settings.language.note': 'Stranica se ponovo učitava na novom jeziku.',
};
