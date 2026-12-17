/**
 * Plugins of the local app (main.ts): local-only UI that goes through the same plugin slots as any other host's
 * (plugins.ts, viewer/ENGINE.md).
 */
import type { GameHandle } from './game.ts';
import type { GamePlugin } from './plugins.ts';

/** A "Map blocks" page in the settings with a link to the block picker page at `url` (the local server's `blocks.html`). */
export function blockPickerPlugin(url: string): GamePlugin<GameHandle> {
  return {
    name: 'block-picker',
    setup(ctx) {
      const content = document.createElement('div');
      const text = document.createElement('p');
      text.textContent = 'The block picker chooses which 16 km blocks of the map are downloaded, built and served by this computer. It opens in a new tab; reload the game after a change.';
      const link = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener', textContent: 'Open the block picker' });
      content.append(text, link);
      ctx.slot('settings.sections', { id: 'blocks', title: 'Map blocks', content });
    },
  };
}
