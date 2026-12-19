import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Dil',
  'settings.language.auto': 'Otomatik (tarayıcı: {name})',
  'settings.language.note': 'Sayfa yeni dilde yeniden yüklenir.',
};
