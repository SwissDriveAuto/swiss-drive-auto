/**
 * The works by others that the game uses (models, textures, sounds, software), and their list on the credits page. The
 * one source of the engine's entries is the tables of CREDITS.md (engine-credits.ts reads them); here they are parsed
 * and drawn. Titles, authors, licences and changes are data: they are not translated.
 */
import type { ObjectReality } from '../../tools/object/standard.ts';
import { webLink } from './credits.ts';
import { t } from './locale.ts';
import { iconButton } from './ui-buttons.ts';

/** What a work is: its group on the credits page. */
export type WorkKind = 'landmark' | 'model' | 'sound' | 'object' | 'software';

/** A work by others, as the list shows it. Every text is shown as text, never as HTML. */
export interface WorkCredit {
  title: string;
  author: string;
  licence: string;
  /** Where the work comes from; only an http(s) address becomes a link. */
  url?: string;
  /** The licence's text; only an http(s) address becomes a link. */
  licenceUrl?: string;
  /** A line under the title, such as the data that the shapes come from. */
  note?: string;
  /** What was changed (a CC BY licence asks to say so). */
  changes?: string;
  /** Undefined: listed under "More works". `object`: a 3D object of the community that stands in the map. */
  kind?: WorkKind;
  /** The id of the landmark or the extra object that it is in the map: the game offers a teleport to it. */
  object?: string;
  /** A building that is made up or gone, outside or inside: a line says so. */
  reality?: ObjectReality;
}

/** The way to where a work stands, with the words of its button; without `go` its area is not in the map yet, and the button is grey. Undefined: no button. */
export type GoToWork = (work: WorkCredit) => { title: string; go?(): void } | undefined;

/** A row of CREDITS.md: a work and its files or folders in the repository. */
export interface CreditRow extends WorkCredit {
  files: string[];
}

/** The sections of CREDITS.md whose tables are works in the game: Title | Author | Files | Licence | Changes. For software, `Files` is the name of the package. */
const SECTIONS: Readonly<Record<string, WorkKind>> = { 'Models and textures': 'model', Sounds: 'sound', Software: 'software' };
const LINK = /\[([^\]]*)\]\(([^)\s]*)\)/g;

const plain = (cell: string): string => cell.replace(LINK, '$1').replaceAll('`', '');
const linkOf = (cell: string): string | undefined => [...cell.matchAll(LINK)][0]?.[2];

/** The rows of the works tables of CREDITS.md. */
export function parseCredits(markdown: string): CreditRow[] {
  const rows: CreditRow[] = [];
  for (const section of markdown.split(/^## /m)) {
    const title = section.slice(0, section.indexOf('\n')).trim();
    if (!Object.hasOwn(SECTIONS, title)) continue;
    const kind = SECTIONS[title]!;
    // the first two lines of a table are its head and the separator
    for (const line of section.split('\n').filter((l) => l.startsWith('|')).slice(2)) {
      const [work = '', author = '', files = '', licence = '', changes = ''] = line.split('|').slice(1, -1).map((c) => c.trim());
      const [name = '', note] = work.split('<br>');
      const url = linkOf(work);
      const licenceUrl = linkOf(licence);
      const object = /\/landmarks\/([^/`]+)\//.exec(files)?.[1];
      rows.push({
        title: plain(name),
        ...(note ? { note: plain(note) } : {}),
        author: plain(author),
        licence: plain(licence),
        kind: files.includes('/landmarks/') ? 'landmark' : kind,
        files: [...files.matchAll(/`([^`]+)`/g)].map((m) => m[1]!),
        ...(object ? { object } : {}),
        ...(url ? { url } : {}),
        ...(licenceUrl ? { licenceUrl } : {}),
        ...(changes ? { changes: plain(changes) } : {}),
      });
    }
  }
  return rows;
}

/** What is made up or gone, in the language of the player. */
export function realityTexts({ outside, inside }: ObjectReality): string[] {
  return [
    ...(outside === 'made-up' ? [t('credits.work.madeUp')] : outside === 'former' ? [t('credits.work.former')] : []),
    ...(inside === outside ? [] : inside === 'made-up' ? [t('credits.work.insideMadeUp')] : inside === 'former' ? [t('credits.work.insideFormer')] : []),
  ];
}

/** The list of works: the title with the licence as a small label, the author, the changes, and at the right the way to it. */
export function creditsList(works: readonly WorkCredit[], goTo?: GoToWork): HTMLElement {
  const list = document.createElement('ul');
  list.className = 'credits-list';
  const add = (parent: HTMLElement, tag: string, className: string, ...content: (Node | string)[]) => {
    const e = document.createElement(tag);
    e.className = className;
    e.append(...content);
    parent.append(e);
    return e;
  };
  for (const w of works) {
    const item = add(list, 'li', '');
    const title = add(item, 'div', 'credits-work', webLink(w.title, w.url), ' ');
    add(title, 'span', 'credits-licence', webLink(w.licence, w.licenceUrl));
    if (w.note) add(item, 'div', 'small', w.note);
    if (w.reality) for (const text of [...realityTexts(w.reality), ...(w.reality.note ? [w.reality.note] : [])]) add(item, 'div', 'small', text);
    add(item, 'div', 'small', w.author);
    const way = goTo?.(w);
    if (way) {
      item.classList.add('credits-go');
      item.append(iconButton('teleport', way.title, () => way.go?.(), !way.go));
    }
    if (w.changes) add(item, 'div', 'small credits-changes', t('credits.work.changes', { changes: w.changes }));
  }
  return list;
}
