/**
 * The works by others that the game uses (sounds, models, textures), and their list on the settings page. The one
 * source of the engine's entries is the two tables of CREDITS.md (engine-credits.ts reads them); here they are parsed
 * and drawn. Titles, authors, licences and changes are data: they are not translated.
 */
import { t } from './locale.ts';

/** A work by others, as the list shows it. Every text is shown as text, never as HTML. */
export interface WorkCredit {
  title: string;
  author: string;
  licence: string;
  /** Where the work comes from; only an http(s) address becomes a link. */
  url?: string;
  /** The licence's text; only an http(s) address becomes a link. */
  licenceUrl?: string;
  /** What was changed (a CC BY licence asks to say so). */
  changes?: string;
}

/** A row of CREDITS.md: a work and its files or folders in the repository. */
export interface CreditRow extends WorkCredit {
  files: string[];
}

/** The sections of CREDITS.md whose tables are works in the game: Title | Author | Files | Licence | Changes. */
const SECTIONS = ['Models and textures', 'Sounds'];
const LINK = /\[([^\]]*)\]\(([^)\s]*)\)/g;

const plain = (cell: string): string => cell.replace(LINK, '$1').replaceAll('`', '');
const linkOf = (cell: string): string | undefined => [...cell.matchAll(LINK)][0]?.[2];

/** The rows of the works tables of CREDITS.md. */
export function parseCredits(markdown: string): CreditRow[] {
  const rows: CreditRow[] = [];
  for (const section of markdown.split(/^## /m)) {
    if (!SECTIONS.includes(section.slice(0, section.indexOf('\n')).trim())) continue;
    // the first two lines of a table are its head and the separator
    for (const line of section.split('\n').filter((l) => l.startsWith('|')).slice(2)) {
      const [title = '', author = '', files = '', licence = '', changes = ''] = line.split('|').slice(1, -1).map((c) => c.trim());
      const url = linkOf(title);
      const licenceUrl = linkOf(licence);
      rows.push({
        title: plain(title),
        author: plain(author),
        licence: plain(licence),
        files: [...files.matchAll(/`([^`]+)`/g)].map((m) => m[1]!),
        ...(url ? { url } : {}),
        ...(licenceUrl ? { licenceUrl } : {}),
        ...(changes ? { changes: plain(changes) } : {}),
      });
    }
  }
  return rows;
}

/** A link in a new tab for an http(s) address; anything else stays text. */
function linked(text: string, url: string | undefined): Node {
  if (!url || !/^https?:\/\//i.test(url)) return document.createTextNode(text);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = text;
  return a;
}

/** The list of the settings page: a line with the title, one with author and licence, one with the changes. */
export function creditsList(works: readonly WorkCredit[]): HTMLElement {
  const list = document.createElement('ul');
  list.className = 'credits-list';
  for (const w of works) {
    const item = document.createElement('li');
    const title = document.createElement('div');
    title.append(linked(w.title, w.url));
    const by = document.createElement('div');
    by.className = 'small';
    by.append(`${w.author} · `, linked(w.licence, w.licenceUrl));
    item.append(title, by);
    if (w.changes) item.append(Object.assign(document.createElement('div'), { className: 'small', textContent: t('settings.credits.changes', { changes: w.changes }) }));
    list.append(item);
  }
  return list;
}
