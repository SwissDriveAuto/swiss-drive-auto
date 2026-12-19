/**
 * The "Saved maps" page of the settings (Download Map / Manage Maps) for a published world: a plugin, so the local
 * app and a hosted one add the same page (`savedMapsPlugin(new SavedMaps(world))`). Per block: area, size, what is
 * saved, a download's progress, and the actions (save, pause, resume, update, repair, remove); above it the browser's
 * storage, below it what saved maps can and cannot do.
 */
import type { PluginContext, GamePlugin } from './plugins.ts';
import { t } from './locale.ts';
import { formatBytes, SavedMapsError, type SavedBlock, type SavedMaps } from './saved-maps.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children);
  return e;
}

/** What players should know about saved maps (shown under the list), in the active language. */
export const savedMapsNotes = (): string[] => [t('world.savedMaps.note.evicted'), t('world.savedMaps.note.online'), t('world.savedMaps.note.revoked')];

const percent = (done: number, total: number) => `${total ? Math.floor((100 * done) / total) : 100} %`;

/** The status text of a block, and whether it is a warning. */
export function blockStatus(b: SavedBlock): { text: string; warn: boolean } {
  const p = b.progress;
  if (p?.state === 'removing') return { text: t('world.savedMaps.status.removing'), warn: false };
  if (p?.state === 'downloading') return { text: p.files ? t('world.savedMaps.status.saving', { percent: percent(p.bytesDone, p.bytes), left: formatBytes(p.remaining) }) : t('world.savedMaps.status.checking'), warn: false };
  if (p?.state === 'paused') return { text: t('world.savedMaps.status.paused', { percent: percent(p.bytesDone, p.bytes), left: formatBytes(p.remaining) }), warn: false };
  if (p?.state === 'failed' && p.error) return { text: p.error, warn: true };
  const newest = b.saved.at(-1);
  if (!newest) return { text: t('world.savedMaps.status.notSaved'), warn: false };
  if (newest.state === 'complete') return { text: t(b.updateAvailable ? 'world.savedMaps.status.updateAvailable' : 'world.savedMaps.status.saved'), warn: false };
  const share = newest.savedBytes !== undefined ? { percent: percent(newest.savedBytes, newest.bytes) } : undefined;
  const older = b.saved.find((s) => s.state === 'complete' && s !== newest);
  if (newest.evicted) return { text: share ? t('world.savedMaps.status.evictedShare', share) : t('world.savedMaps.status.evicted'), warn: true };
  if (older) return { text: share ? t('world.savedMaps.status.partialShareOlder', share) : t('world.savedMaps.status.partialOlder'), warn: false };
  return { text: share ? t('world.savedMaps.status.partialShare', share) : t('world.savedMaps.status.partial'), warn: false };
}

/** The settings page "Saved maps" for `maps`. */
export function savedMapsPlugin(maps: SavedMaps, opts: { title?: string } = {}): GamePlugin {
  return {
    name: 'saved-maps',
    setup(ctx: PluginContext) {
      const content = el('div', 'saved-maps');
      const intro = el('p', 'small', t('world.savedMaps.intro'));
      const storageLine = el('p', 'small');
      const table = el('table', 'settings-table saved-maps-table');
      const message = el('p', 'small');
      const clearButton = el('button', '', t('world.savedMaps.removeAll'));
      clearButton.type = 'button';
      const notes = el('ul', 'small saved-maps-notes', ...savedMapsNotes().map((n) => el('li', '', n)));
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
        button.textContent = t('world.savedMaps.confirmRemove');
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
          // a refusal says why in the player's language; anything else is the browser's storage, its detail for the console
          if (!(err instanceof SavedMapsError)) console.warn('[saved maps]', err);
          message.textContent = err instanceof SavedMapsError ? err.message : t('world.savedMaps.changeFailed');
          message.classList.add('warn');
        });
      };
      const button = (label: string, title: string, onClick: (b: HTMLButtonElement) => void, key: string) => {
        const b = el('button', '', key.startsWith('remove:') && confirming === key ? t('world.savedMaps.confirmRemove') : label);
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
        if (maps.downloading(id)) out.push(button(t('world.savedMaps.action.pause'), t('world.savedMaps.action.pause.title'), () => maps.pause(id), `pause:${id}`));
        else if (b.active || newest) {
          const action = !newest ? 'save' : b.progress?.state === 'paused' ? 'resume' : newest.evicted ? 'repair' : b.updateAvailable ? 'update' : newest.state === 'partial' ? 'resume' : undefined;
          // Repair and Resume go on with the revision shown; Save and Update take the active one
          const rev = action === 'resume' ? (b.progress?.state === 'paused' && b.progress.revision ? b.progress.revision : newest?.revision) : action === 'repair' ? newest?.revision : undefined;
          if (action) out.push(button(t(`world.savedMaps.action.${action}`), t(action === 'update' ? 'world.savedMaps.action.update.title' : 'world.savedMaps.action.download.title'), () => act(() => maps.download(id, rev), true), `save:${id}`));
        }
        if (newest || maps.downloading(id))
          out.push(
            button(t('world.savedMaps.action.remove'), t('world.savedMaps.action.remove.title'), (btn) => {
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
            console.warn('[saved maps] the records could not be read', err);
            message.textContent = t('world.savedMaps.readFailed');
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
          const head = el('tr', '', ...[t('world.savedMaps.column.block'), t('world.savedMaps.column.area'), t('world.savedMaps.column.size'), t('world.savedMaps.column.saved'), ''].map((h) => el('th', '', h)));
          table.replaceChildren(el('thead', '', head), el('tbody', '', ...rows));
          if (!blocks.length) table.replaceChildren(el('tbody', '', el('tr', '', el('td', '', t('world.savedMaps.empty')))));
          const used = est.usage !== undefined && est.quota !== undefined ? t('world.savedMaps.storage.usage', { used: formatBytes(est.usage), quota: formatBytes(est.quota) }) : '';
          const kept = est.persisted === true ? t('world.savedMaps.storage.persisted') : est.persisted === false ? t('world.savedMaps.storage.notPersisted') : '';
          storageLine.textContent = [used, kept].filter(Boolean).join(' ');
          clearButton.disabled = !blocks.some((b) => b.saved.length);
          clearButton.textContent = t(confirming === 'all' ? 'world.savedMaps.confirmRemove' : 'world.savedMaps.removeAll');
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
        title: opts.title ?? t('world.savedMaps.title'),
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
