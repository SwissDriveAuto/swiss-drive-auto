/**
 * The page "Workshop objects" of the settings (local app): choose a list file or all objects, see what is there and what
 * is not shown, update, stop, remove, and who made them. The local server does the work (viewer/workshop-server.ts) and
 * goes on when the settings are closed; while the page is open it is asked how far it is.
 *
 * Names, authors, sources and licence texts are words of strangers: they are only ever set as text.
 */
import type { GameHandle } from './game.ts';
import { formatList } from './i18n.ts';
import { objectCredits, type ExtraObject } from './extra-objects.ts';
import { activeLocale, t } from './locale.ts';
import type { GamePlugin } from './plugins.ts';
import { iconButton } from './ui-buttons.ts';
import { creditsList } from './works-credits.ts';
import { HIDDEN_REASONS, WorkshopRefused, type NoteGroup, type WorkshopObjects, type WorkshopState } from './workshop-objects.ts';

/** How often the server is asked while an update runs, ms. */
const POLL = 700;
/** "All objects" is a list too. */
const ALL = '{ "format": "ymyr-object-list", "version": 1, "objects": "all" }';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children);
  return e;
}

function textButton(label: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', '', label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** Bytes for the player: small models have only some kB. */
const size = (n: number): string => new Intl.NumberFormat(activeLocale(), { style: 'unit', unit: n < 1e6 ? 'kilobyte' : 'megabyte', maximumFractionDigits: n < 1e6 ? 0 : 1 }).format(n < 1e6 ? Math.ceil(n / 1e3) : n / 1e6);

const noteText = ({ kind, count, ids }: NoteGroup): string => t(`world.workshop.note.${kind}`, { objects: formatList(activeLocale(), [...ids, ...(count > ids.length ? [t('world.workshop.more', { count: count - ids.length })] : [])]) });

export function workshopPlugin(workshop: WorkshopObjects): GamePlugin<GameHandle> {
  return {
    name: 'workshop-objects',
    setup(ctx) {
      const summary = el('span');
      const update = iconButton('restart', t('world.workshop.update'), () => act(workshop.update));
      const stop = iconButton('clear', t('world.workshop.stop'), () => act(workshop.stop));
      const remove = iconButton('delete', t('world.workshop.remove'), () => {
        ask.hidden = false;
        no.focus();
      });
      const actions = el('span', 'workshop-actions', update, stop, remove);
      const no = textButton(t('settings.cancel'), () => {
        ask.hidden = true;
        remove.focus();
      });
      const ask = el('div', 'workshop-ask', el('span', '', t('world.workshop.remove.ask')), textButton(t('world.workshop.remove.yes'), () => {
        ask.hidden = true;
        act(workshop.remove);
      }), no);
      const bar = el('progress');
      bar.setAttribute('aria-label', t('world.workshop.looking'));
      const file = el('input');
      file.type = 'file';
      file.accept = '.json,application/json';
      file.hidden = true;
      file.addEventListener('change', () => {
        const [list] = file.files ?? [];
        file.value = '';
        if (list) act(() => workshop.choose(list));
      });
      const choose = [textButton(t('world.workshop.choose'), () => file.click()), textButton(t('world.workshop.all'), () => act(() => workshop.choose(ALL)))];
      const message = el('p');
      message.setAttribute('role', 'status');
      const reload = el('div', 'workshop-ask', el('span', '', t('world.workshop.reload')), textButton(t('world.workshop.reload.button'), () => void loadAgain()));
      const facts = el('ul', 'small workshop-facts');
      const credits = el('details', 'settings-fold', el('summary', '', t('world.workshop.credits')));
      credits.addEventListener('toggle', () => void showCredits());
      const content = el('div', 'workshop-objects', el('p', 'small', t('world.workshop.intro')), el('p', 'small', t('world.workshop.obstacles')), el('div', 'settings-actions', ...choose, file), el('div', 'workshop-row', summary, actions), ask, bar, message, reload, facts, credits);

      let last: WorkshopState | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      /** The newest question: an answer that comes after a later one says nothing. */
      let asked = 0;
      let creditsShown = false;

      const say = (text: string, warn = true): void => {
        if (message.textContent !== text) message.textContent = text;
        message.classList.toggle('warn', warn);
        message.hidden = !text;
      };

      const draw = (s: WorkshopState): void => {
        last = s;
        const { running, problem, objects } = s;
        const progress = running?.progress;
        summary.textContent = running
          ? progress ? t('world.workshop.progress', { files: progress.files, allFiles: progress.allFiles, done: size(progress.bytes), all: size(progress.allBytes) }) : t('world.workshop.looking')
          : !s.choice && !objects ? t('world.workshop.none') : [t('world.workshop.count', { count: objects }), ...(s.choice ? [t(`world.workshop.choice.${s.choice}`)] : [])].join(' · ');
        for (const b of choose) b.disabled = !!running;
        update.hidden = !!running || !s.choice;
        stop.hidden = !running;
        remove.hidden = !!running || (!s.choice && !objects);
        if (remove.hidden) ask.hidden = true;
        bar.hidden = !running;
        // (without a value the bar only says that something happens)
        if (progress?.allBytes) Object.assign(bar, { max: progress.allBytes, value: progress.bytes });
        else bar.removeAttribute('value');
        say(running || !problem ? '' : t(`world.workshop.problem.${problem}`), problem !== 'stopped');
        reload.hidden = !!running || !workshop.isOld(s);
        const lines = running ? [] : [...HIDDEN_REASONS.flatMap((r) => (s.hidden[r] ? [t(`world.workshop.hidden.${r}`, { count: s.hidden[r] })] : [])), ...s.notes.map(noteText)];
        facts.replaceChildren(...lines.map((l) => el('li', '', l)));
        facts.hidden = !lines.length;
        credits.hidden = !!running || !objects;
        if (running) creditsShown = false;
        void showCredits();
        if (running) askAgain(POLL);
      };
      /** Only while the page can be seen: the server goes on without it. */
      const askAgain = (ms: number): void => {
        clearTimeout(timer);
        if (!ctx.signal.aborted && content.isConnected && content.checkVisibility()) timer = setTimeout(() => act(workshop.state), ms);
      };

      const act = (question: () => Promise<WorkshopState>): void => {
        const mine = ++asked;
        clearTimeout(timer);
        question().then(
          (s) => {
            if (mine === asked) draw(s);
          },
          (err: unknown) => {
            if (mine !== asked || ctx.signal.aborted) return;
            console.warn('[workshop objects]', err);
            say(t(err instanceof WorkshopRefused ? `world.workshop.problem.${err.problem}` : 'world.workshop.noServer'));
            // a running update (perhaps of another tab) is followed again, once this could be read
            if (last?.running || (err instanceof WorkshopRefused && err.problem === 'busy')) askAgain(5000);
          },
        );
      };

      /** The list of the authors, made when it is opened: there can be thousands. */
      const showCredits = async (): Promise<void> => {
        if (!credits.open || !last || credits.hidden || creditsShown) return;
        creditsShown = true;
        try {
          const list = (await workshop.credits()).map((c) => {
            const item = el('div', '', creditsList(objectCredits([c as unknown as ExtraObject])));
            if (c.text) item.append(licence(c.text));
            return item;
          });
          credits.replaceChildren(credits.firstElementChild!, ...list);
        } catch (err) {
          creditsShown = false;
          console.warn('[workshop objects]', err);
        }
      };
      const licence = (hash: string): HTMLElement => {
        const text = el('pre', 'workshop-licence');
        const fold = el('details', 'small', el('summary', '', t('world.workshop.licenceText')), text);
        fold.addEventListener('toggle', () => {
          if (!fold.open || text.textContent) return;
          workshop.licenceText(hash).then((words) => (text.textContent = words), (err: unknown) => {
            console.warn('[workshop objects]', err);
            text.textContent = t('world.workshop.noServer');
          });
        });
        return fold;
      };

      /** As a change of the language does it: an edit of a race that is not written yet would be lost. */
      const loadAgain = async (): Promise<void> => {
        const races = ctx.game.debug.races as { flushDraft(): Promise<boolean> } | undefined;
        if (races && !(await races.flushDraft())) return say(t('world.workshop.draftFailed'));
        location.reload();
      };

      for (const e of [stop, update, remove, ask, bar, reload, facts, credits, message]) e.hidden = true;
      ctx.slot('settings.sections', { id: 'workshop-objects', title: t('world.workshop.title'), content, onShow: () => act(workshop.state) });
      return () => clearTimeout(timer);
    },
  };
}
