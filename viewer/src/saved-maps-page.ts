/**
 * The "Saved maps" page of the settings (Download Map / Manage Maps) for a published world: a plugin, so the local
 * app and a hosted one add the same page (`savedMapsPlugin(new SavedMaps(world))`). Per block: area, size, what is
 * saved, a download's progress, and the actions (save, pause, resume, update, repair, remove); above it the browser's
 * storage, below it what saved maps can and cannot do.
 */
import type { PluginContext, GamePlugin } from './plugins.ts';
import { formatBytes, type SavedBlock, type SavedMaps } from './saved-maps.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children);
  return e;
}

/** What players should know about saved maps (shown under the list). */
export const SAVED_MAPS_NOTES: readonly string[] = [
  'Saved maps stay in this browser. The browser may still remove them when the device runs low on space; the list then shows the block as partial and Repair downloads the missing files again.',
  'Internet is still needed to sign in, to share races, to record times and for every area that is not saved.',
  'Saved copies stay on this device: if access to a map is withdrawn, new downloads stop, but what was saved is not taken back.',
];

const percent = (done: number, total: number) => `${total ? Math.floor((100 * done) / total) : 100} %`;

/** The status text of a block, and whether it is a warning. */
export function blockStatus(b: SavedBlock): { text: string; warn: boolean } {
  const p = b.progress;
  if (p?.state === 'removing') return { text: 'removing…', warn: false };
  if (p?.state === 'downloading') return { text: p.files ? `saving ${percent(p.bytesDone, p.bytes)}, ${formatBytes(p.remaining)} left` : 'saving: checking what is stored…', warn: false };
  if (p?.state === 'paused') return { text: `paused at ${percent(p.bytesDone, p.bytes)}, ${formatBytes(p.remaining)} left`, warn: false };
  if (p?.state === 'failed' && p.error) return { text: p.error, warn: true };
  const newest = b.saved.at(-1);
  if (!newest) return { text: 'not saved', warn: false };
  if (newest.state === 'complete') return { text: b.updateAvailable ? 'saved; an update is available' : 'saved', warn: false };
  const share = newest.savedBytes !== undefined ? ` (${percent(newest.savedBytes, newest.bytes)})` : '';
  const older = b.saved.find((s) => s.state === 'complete' && s !== newest);
  if (newest.evicted) return { text: `partial${share}: the browser removed some files`, warn: true };
  return { text: `partial${share}${older ? '; the previous version is still saved' : ''}`, warn: false };
}

/** The settings page "Saved maps" for `maps`. */
export function savedMapsPlugin(maps: SavedMaps, opts: { title?: string } = {}): GamePlugin {
  return {
    name: 'saved-maps',
    setup(ctx: PluginContext) {
      const content = el('div', 'saved-maps');
      const intro = el('p', 'small', 'Save blocks of the map in this browser: they start without waiting for downloads and play when the connection is slow or gone.');
      const storageLine = el('p', 'small');
      const table = el('table', 'settings-table saved-maps-table');
      const message = el('p', 'small');
      const clearButton = el('button', '', 'Remove all saved maps');
      clearButton.type = 'button';
      const notes = el('ul', 'small saved-maps-notes', ...SAVED_MAPS_NOTES.map((n) => el('li', '', n)));
      content.append(intro, storageLine, table, message, el('div', 'settings-actions', clearButton), notes);

      let confirming: string | undefined;
      let confirmTimer: ReturnType<typeof setTimeout> | undefined;
      /** A destructive button asks again on its first press (`key` names what it removes). */
      const confirmed = (key: string, button: HTMLButtonElement): boolean => {
        if (confirming === key) {
          confirming = undefined;
          return true;
        }
        confirming = key;
        button.textContent = 'Press again to remove';
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          confirming = undefined;
          void render();
        }, 4000);
        return false;
      };
      /** Runs an action; its failure is shown under the list (`quiet`: a download, whose failure the block's row shows). */
      const act = (fn: () => Promise<unknown>, quiet = false) => {
        message.textContent = '';
        message.classList.remove('warn');
        fn().catch((err: unknown) => {
          if (quiet || (err instanceof DOMException && err.name === 'AbortError')) return;
          message.textContent = err instanceof Error ? err.message : String(err);
          message.classList.add('warn');
        });
      };
      const button = (label: string, title: string, onClick: (b: HTMLButtonElement) => void, key: string) => {
        const b = el('button', '', key.startsWith('remove:') && confirming === key ? 'Press again to remove' : label);
        b.type = 'button';
        b.title = title;
        b.dataset.key = key;
        b.addEventListener('click', () => onClick(b));
        return b;
      };
      clearButton.addEventListener('click', () => {
        if (confirmed('all', clearButton)) act(() => maps.clear());
      });

      const actions = (b: SavedBlock): HTMLButtonElement[] => {
        const out: HTMLButtonElement[] = [];
        const id = b.block;
        const newest = b.saved.at(-1);
        if (b.progress?.state === 'removing') return out;
        if (maps.downloading(id)) out.push(button('Pause', 'Stop the download; Resume goes on from here', () => maps.pause(id), `pause:${id}`));
        else if (b.active || newest) {
          const label = !newest ? 'Save' : b.progress?.state === 'paused' ? 'Resume' : newest.evicted ? 'Repair' : b.updateAvailable ? 'Update' : newest.state === 'partial' ? 'Resume' : undefined;
          // Repair and Resume go on with the revision shown; Save and Update take the active one
          const rev = label === 'Resume' ? (b.progress?.state === 'paused' && b.progress.revision ? b.progress.revision : newest?.revision) : label === 'Repair' ? newest?.revision : undefined;
          if (label) out.push(button(label, label === 'Update' ? 'Download the new version; the saved one stays until it is complete' : 'Download the block into this browser', () => act(() => maps.download(id, rev), true), `save:${id}`));
        }
        if (newest || maps.downloading(id))
          out.push(
            button('Remove', 'Remove the saved block from this browser', (btn) => {
              if (confirmed(`remove:${id}`, btn)) act(() => maps.remove(id));
            }, `remove:${id}`),
          );
        return out;
      };

      let rendering: Promise<void> | undefined;
      let again = false;
      /** Draws the list (`check`: count the saved files, which finds evicted ones). */
      const render = async (check = false): Promise<void> => {
        if (rendering) {
          again = true;
          return rendering;
        }
        rendering = (async () => {
          let blocks: SavedBlock[];
          let est: Awaited<ReturnType<SavedMaps['estimate']>>;
          try {
            [blocks, est] = await Promise.all([maps.blocks({ check }), maps.estimate()]);
          } catch (err) {
            // the saved maps' records could not be read (storage blocked or broken): say so; showing the page again retries
            message.textContent = `The saved maps could not be read: ${err instanceof Error ? err.message : String(err)}`;
            message.classList.add('warn');
            return;
          }
          const focused = (document.activeElement as HTMLElement | null)?.dataset?.key;
          const rows = blocks.map((b) => {
            const st = blockStatus(b);
            const status = el('td', st.warn ? 'warn saved-maps-status' : 'saved-maps-status', st.text);
            return el(
              'tr',
              '',
              el('td', '', b.block),
              el('td', '', b.cells !== undefined ? `${b.cells} km²` : ''),
              el('td', '', b.bytes !== undefined ? formatBytes(b.bytes) : b.saved.length ? formatBytes(b.saved.at(-1)!.bytes) : ''),
              status,
              el('td', 'saved-maps-actions', ...actions(b)),
            );
          });
          const head = el('tr', '', ...['Block', 'Area', 'Size', 'Saved', ''].map((h) => el('th', '', h)));
          table.replaceChildren(el('thead', '', head), el('tbody', '', ...rows));
          if (!blocks.length) table.replaceChildren(el('tbody', '', el('tr', '', el('td', '', 'No published blocks (the map’s catalog could not be read, and nothing is saved).'))));
          const used = est.usage !== undefined && est.quota !== undefined ? `This site uses ${formatBytes(est.usage)} of the ${formatBytes(est.quota)} the browser allows. ` : '';
          const kept = est.persisted === true ? 'The browser keeps saved maps when space runs low.' : est.persisted === false ? 'The browser may remove saved maps when space runs low (saving asks it to keep them).' : '';
          storageLine.textContent = used + kept;
          clearButton.disabled = !blocks.some((b) => b.saved.length);
          clearButton.textContent = confirming === 'all' ? 'Press again to remove' : 'Remove all saved maps';
          if (focused) (content.querySelector(`[data-key="${CSS.escape(focused)}"]`) as HTMLElement | null)?.focus();
        })().finally(() => {
          rendering = undefined;
          if (again) {
            again = false;
            void render();
          }
        });
        return rendering;
      };

      const off = maps.onChange(() => {
        if (content.isConnected) void render();
      });
      ctx.slot('settings.sections', {
        id: 'saved-maps',
        title: opts.title ?? 'Saved maps',
        content,
        onShow: () => void render(true),
      });
      return () => {
        off();
        clearTimeout(confirmTimer);
      };
    },
  };
}
