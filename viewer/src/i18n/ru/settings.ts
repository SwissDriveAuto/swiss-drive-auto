import type { Messages } from '../../i18n.ts';
import type { settings as en } from '../en/settings.ts';

export const settings: Messages<typeof en> = {
  'settings.language': 'Язык',
  'settings.language.auto': 'Автоматически (браузер: {name})',
  'settings.language.note': 'Страница перезагрузится на новом языке.',
};
