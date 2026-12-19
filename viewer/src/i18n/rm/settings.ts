import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Lingua',
  'settings.language.auto': 'Automatic (navigatur: {name})',
  'settings.language.note': 'La pagina vegn chargiada da nov en la nova lingua.',
};
