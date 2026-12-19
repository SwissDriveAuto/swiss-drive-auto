/**
 * Plugins of the local app (main.ts): local-only UI that goes through the same plugin slots as any other host's
 * (plugins.ts, viewer/ENGINE.md).
 */
import type { GameHandle } from './game.ts';
import type { GamePlugin } from './plugins.ts';
import { t } from './locale.ts';

/** A "Map blocks" page in the settings with a link to the block picker page at `url` (the local server's `blocks.html`). */
export function blockPickerPlugin(url: string): GamePlugin<GameHandle> {
  return {
    name: 'block-picker',
    setup(ctx) {
      const content = document.createElement('div');
      const text = document.createElement('p');
      text.textContent = t('game.blocks.text');
      const link = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener', textContent: t('game.blocks.open') });
      content.append(text, link);
      ctx.slot('settings.sections', { id: 'blocks', title: t('game.blocks.title'), content });
    },
  };
}
