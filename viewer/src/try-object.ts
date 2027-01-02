/**
 * "Try an object": the player drops a GLB or the zip of an object on the game (or chooses the file on the plugin's page
 * of the settings), and it stands in the map, to be moved, turned and removed. A plugin, so every host can add it
 * (`tryObjectPlugin()`). Its objects are previews (`PluginContext.objects`): they stop nobody and are gone in a race.
 *
 * The files stay in this browser (IndexedDB) and are sent nowhere. They can come from a stranger: own-object-file.ts
 * checks them, with the check of the object standard.
 */
import { idbStore } from './content-cache.ts';
import { BUILDING_KINDS, type ExtraObject, type PluginObject } from './extra-objects.ts';
import { t } from './locale.ts';
import type { OwnModel, OwnProblem } from './own-object-file.ts';
import type { GamePlugin, PluginContext } from './plugins.ts';
import { sha256Hex } from './sha256.ts';
import { iconButton } from './ui-buttons.ts';
import { realityTexts } from './works-credits.ts';

/** The most objects at a time: each has a model in the memory of the page. */
export const MAX_OWN = 20;

/** An object as it is kept. */
export interface OwnObject extends OwnModel {
  id: string;
  place: ExtraObject['place'];
  sha256: string;
  glb: ArrayBuffer;
  /** ISO time: the list is in this order. */
  added: string;
}

/** Where the objects are kept. Every call rejects when it could not be done. */
export interface OwnObjectStore {
  all(): Promise<OwnObject[]>;
  put(object: OwnObject): Promise<void>;
  remove(id: string): Promise<void>;
}

/** In the browser, for the address of the page. */
export function browserOwnObjects(): OwnObjectStore {
  const run = idbStore('yourmap-own-objects', 'objects');
  return {
    all: () => run<OwnObject[]>('readonly', (s) => s.getAll()),
    put: async (object) => void (await run('readwrite', (s) => s.put(object, object.id))),
    remove: async (id) => void (await run('readwrite', (s) => s.delete(id))),
  };
}

/** As an entry of the engine. A GLB alone does not say who made it: nobody but the player sees it. A building is drawn in the place of what stands there; a bench or a garden can stand on a roof. */
export function entryOf({ id, kind, name, size, author, licence, sources, place, sha256, reality, garage }: OwnObject, model: string): PluginObject {
  return { id, kind, name, size, author: author ?? '?', licence: licence ?? 'CC0-1.0', sources, collision: place.replaces ? 'replaced' : 'none', place, model, sha256, state: 'preview', ...(reality ? { reality } : {}), ...(garage ? { garage } : {}), ...(BUILDING_KINDS.has(kind) && !place.replaces ? { hidesBuildings: true } : {}) };
}

export const problemText = (p: OwnProblem): string => t(`edit.own.problem.${p.why}`, { ...p });

const newId = (): string => `own-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
const metres = (v: number): string => String(+v.toFixed(v < 10 ? 1 : 0));

/** The page "Try an object" in the settings, and files dropped on the game. */
export function tryObjectPlugin(store: OwnObjectStore = browserOwnObjects()): GamePlugin {
  return {
    name: 'try-object',
    setup(ctx: PluginContext) {
      const { objects } = ctx;
      if (!objects) return;
      /** The objects, with the address of the model of each; `kept`: it is in the store. */
      const own = new Map<string, { object: OwnObject; url: string; kept: boolean }>();

      const content = document.createElement('div');
      content.className = 'own-objects';
      const line = (text: string, className = 'small'): HTMLElement => Object.assign(document.createElement('p'), { className, textContent: text });
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.glb,.zip,model/gltf-binary,application/zip', hidden: true });
      const choose = Object.assign(document.createElement('button'), { type: 'button', textContent: t('edit.own.choose') });
      const messages = Object.assign(document.createElement('div'), { role: 'status' });
      const list = document.createElement('ul');
      const actions = Object.assign(document.createElement('div'), { className: 'settings-actions' });
      actions.append(choose, input);
      content.append(line(t('edit.own.text')), actions, messages, list);

      const say = (texts: readonly string[], warn = true): void => {
        messages.replaceChildren(...texts.map((text) => line(text, warn ? 'small warn' : 'small')));
        if (texts[0]) ctx.note(texts[0]);
      };
      const show = (): void => {
        objects.show([...own.values()].map(({ object, url }) => entryOf(object, url)));
        render();
      };
      const keep = (object: OwnObject, kept: boolean): void => {
        const url = own.get(object.id)?.url ?? URL.createObjectURL(new Blob([object.glb], { type: 'model/gltf-binary' }));
        own.set(object.id, { object, url, kept });
      };

      /** A garage needs a height: that of the ground; where it stood already, all is as it was. */
      const withHeight = (place: ExtraObject['place'], was?: ExtraObject['place']): ExtraObject['place'] => {
        if (was && place.at.every((v, i) => Math.abs(v - was.at[i]!) < 0.005) && Math.abs(place.heading - was.heading) < 0.02) return was;
        const height = objects.heightAt?.(place.at);
        return { ...place, ...(height === undefined ? {} : { height: Math.round(height * 100) / 100 }) };
      };

      const move = async (id: string): Promise<void> => {
        await objects.move(id, async (place) => {
          const item = own.get(id);
          if (!item) return;
          const object = { ...item.object, place: item.object.garage ? withHeight(place, item.object.place) : place };
          // (what could not be kept at first is not kept now: that was told)
          if (item.kept) await store.put(object);
          keep(object, item.kept);
          show();
        });
      };

      const remove = async (id: string): Promise<void> => {
        const item = own.get(id);
        if (!item) return;
        try {
          if (item.kept) await store.remove(id);
        } catch (err) {
          return say([t('edit.own.removeFailed', { name: item.object.name, error: messageOf(err) })]);
        }
        own.delete(id);
        URL.revokeObjectURL(item.url);
        messages.replaceChildren();
        show();
      };

      /** The object whose button was pressed once: the next press removes it. */
      let asked: string | undefined;
      let askedTimer: ReturnType<typeof setTimeout> | undefined;
      const ask = (id: string | undefined): void => {
        clearTimeout(askedTimer);
        asked = id;
        if (id) askedTimer = setTimeout(() => ask(undefined), 4000);
        render();
      };
      const row = ({ id, name, author, size, reality }: OwnObject): HTMLElement => {
        const li = document.createElement('li');
        const facts = `${metres(size.width)} × ${metres(size.length)} × ${metres(size.height)} m`;
        const text = document.createElement('span');
        text.append(Object.assign(document.createElement('strong'), { textContent: name }), Object.assign(document.createElement('small'), { textContent: [author, facts, ...(reality ? realityTexts(reality) : [])].filter(Boolean).join(', ') }));
        const edit = iconButton('edit', t('edit.own.move', { name }), () => void move(id));
        const del = asked === id ? Object.assign(document.createElement('button'), { type: 'button', textContent: t('world.savedMaps.confirmRemove') }) : iconButton('delete', t('edit.own.remove', { name }), () => ask(id));
        if (asked === id)
          del.addEventListener('click', () => {
            ask(undefined);
            void remove(id);
          });
        edit.dataset.key = `edit:${id}`;
        del.dataset.key = `remove:${id}`;
        li.append(text, edit, del);
        return li;
      };
      function render(): void {
        const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
        list.replaceChildren(...[...own.values()].map((o) => row(o.object)));
        if (focused) list.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus();
      }

      const add = async (file: File, at?: { x: number; y: number }): Promise<void> => {
        const refuse = (problems: readonly OwnProblem[]): void => say(problems.map((p) => t('edit.own.bad', { file: file.name, problem: problemText(p) })));
        if (!objects.available) return say([t('edit.own.noMap')]);
        if (own.size >= MAX_OWN) return say([t('edit.own.full', { count: MAX_OWN })]);
        // loaded only now: without a file the check costs nothing
        const { MAX_FILE, readOwnFile, tooLarge } = await import('./own-object-file.ts');
        if (file.size > MAX_FILE) return refuse([tooLarge()]);
        const read = await readOwnFile(file.name, new Uint8Array(await file.arrayBuffer()));
        if (ctx.signal.aborted) return;
        if ('problems' in read) {
          console.warn(`try an object: ${file.name}:\n${read.details.join('\n')}`);
          return refuse(read.problems);
        }
        const { size } = read.object;
        // (with a garage it goes to its own place, where this map has that)
        const { home } = read;
        const found = home && objects.heightAt?.(home.at) !== undefined ? home : objects.ground(at, Math.hypot(size.width, size.length) / 2);
        if (!found) return say([t('edit.own.noMap')]);
        const place = home && found !== home ? withHeight(found) : found;
        const glb = read.glb.buffer;
        const object: OwnObject = { ...read.object, id: newId(), place, sha256: await sha256Hex(glb), glb, added: new Date().toISOString() };
        let failed: string | undefined;
        await store.put(object).catch((err: unknown) => (failed = messageOf(err)));
        if (ctx.signal.aborted) return;
        keep(object, failed === undefined);
        show();
        say([...(failed === undefined ? [] : [t('edit.own.storeFailed', { name: object.name, error: failed })]), ...(read.landmark ? [t('edit.own.landmark', { name: object.name })] : [])]);
        // (not waited for: another file may come while the player places this one)
        void move(object.id);
      };

      /** One file after the other. */
      let queue = Promise.resolve();
      const take = (files: FileList | null | undefined, at?: { x: number; y: number }): void => {
        const file = files?.[0];
        if (!file) return;
        queue = queue
          .then(() => (ctx.signal.aborted ? undefined : add(file, at)))
          .catch((err: unknown) => {
            // the file cannot be read any more, or the check could not be loaded
            console.warn('try an object:', err);
            say([t('edit.own.bad', { file: file.name, problem: t('edit.own.problem.broken') })]);
          });
      };
      choose.addEventListener('click', () => input.click());
      input.addEventListener('change', () => {
        take(input.files);
        // (the same file again is a change, too)
        input.value = '';
      });
      // a file that nobody takes would open in place of the game
      const { signal } = ctx;
      const hasFile = (e: DragEvent): boolean => !e.defaultPrevented && !!e.dataTransfer?.types.includes('Files');
      ctx.container.addEventListener(
        'dragover',
        (e) => {
          if (!hasFile(e)) return;
          e.preventDefault();
          e.dataTransfer!.dropEffect = 'copy';
        },
        { signal },
      );
      ctx.container.addEventListener(
        'drop',
        (e) => {
          if (!hasFile(e)) return;
          e.preventDefault();
          take(e.dataTransfer!.files, { x: e.clientX, y: e.clientY });
        },
        { signal },
      );

      store.all().then(
        (kept) => {
          if (signal.aborted) return;
          for (const object of kept.sort((a, b) => a.added.localeCompare(b.added))) keep(object, true);
          if (own.size) show();
        },
        (err: unknown) => console.warn('try an object: the objects of this browser could not be read:', err),
      );
      ctx.slot('settings.sections', { id: 'try-object', title: t('edit.own.title'), content, onShow: () => render() });
      return () => {
        clearTimeout(askedTimer);
        for (const { url } of own.values()) URL.revokeObjectURL(url);
        own.clear();
      };
    },
  };
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
