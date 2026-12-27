/**
 * The picker of the object catalogue: a search field over the types in their categories, each with its icon and name.
 * With the keyboard: type, arrow down into the list, the arrow keys through it, Enter to choose, Escape to clear.
 * The groups that the player saved are above the categories.
 */
import { foldName } from '../../tools/map/world/nav-format.ts';
import { t } from './locale.ts';
import { searchObjects, type ObjectType, type ReadyGroup } from './object-catalog.ts';
import type { SavedGroup } from './object-doc.ts';
import { iconButton, iconSvg } from './ui-buttons.ts';

export interface SavedGroups {
  list(): readonly SavedGroup[];
  place(group: SavedGroup): void;
  remove(group: SavedGroup): void;
}

/** A group of the catalogue in the form of one that the player saved, with its name in their language. */
const readyGroup = ({ id, name, of }: ReadyGroup): SavedGroup => ({ id, kind: 'saved-group', name: t(name), of });

export class ObjectPicker {
  readonly root = document.createElement('div');
  private readonly search = document.createElement('input');
  private readonly list = document.createElement('div');
  private readonly choose: (type: ObjectType) => void;
  private readonly saved: SavedGroups;
  private listed: readonly SavedGroup[] = [];
  private chosen: string | undefined;

  constructor(choose: (type: ObjectType) => void, saved: SavedGroups) {
    this.choose = choose;
    this.saved = saved;
    this.root.className = 'object-picker';
    this.search.type = 'search';
    this.search.placeholder = t('edit.object.search');
    this.search.setAttribute('aria-label', t('edit.object.search'));
    this.search.addEventListener('input', () => this.render());
    this.root.append(this.search, this.list);
    this.root.addEventListener('keydown', (e) => this.key(e));
    this.render();
  }

  /** Marks the type or the saved group that is being placed, and lists the saved groups of now. */
  mark(id: string | undefined): void {
    this.chosen = id;
    const now = this.saved.list();
    if (now.length !== this.listed.length || now.some((g, i) => g !== this.listed[i])) this.render();
    else this.press();
  }

  private press(): void {
    for (const b of this.buttons()) b.setAttribute('aria-pressed', String(b.dataset.type === this.chosen));
  }

  focus(): void {
    this.search.focus();
  }

  /** What can be placed (not the bins beside the saved groups). */
  private buttons(): HTMLButtonElement[] {
    return [...this.list.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.dataset.type !== undefined);
  }

  private render(): void {
    const found = searchObjects(this.search.value, (key) => t(key));
    this.listed = this.saved.list();
    const words = foldName(this.search.value).split(' ').filter(Boolean);
    const groups = this.listed.filter((g) => words.every((w) => foldName(`${g.name} ${t('edit.object.myGroups')}`).includes(w)));
    this.list.replaceChildren(
      ...(groups.length ? this.groupList(groups) : []),
      ...found.flatMap((category) => {
        const head = Object.assign(document.createElement('div'), { className: 'object-group', textContent: t(category.name) });
        const group = document.createElement('div');
        group.className = 'object-types';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', t(category.name));
        group.append(
          ...(category.groups ?? []).map((g) => this.typeButton(g, g.id, () => this.saved.place(readyGroup(g)))),
          ...category.types.map((type) => this.typeButton(type, type.id, () => this.choose(type))),
        );
        return [head, group];
      }),
    );
    if (!found.length && !groups.length) this.list.append(Object.assign(document.createElement('small'), { textContent: t('edit.object.noMatch') }));
    this.press();
  }

  private typeButton({ name, icon: drawing }: Pick<ReadyGroup, 'name' | 'icon'>, id: string, choose: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.type = id;
    const icon = iconSvg(drawing);
    b.append(...(icon ? [icon] : []), Object.assign(document.createElement('span'), { textContent: t(name) }));
    b.addEventListener('click', choose);
    return b;
  }

  private groupList(groups: readonly SavedGroup[]): HTMLElement[] {
    const head = Object.assign(document.createElement('div'), { className: 'object-group', textContent: t('edit.object.myGroups') });
    const rows = groups.map((g) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: g.name });
      b.dataset.type = g.id;
      b.addEventListener('click', () => this.saved.place(g));
      const row = Object.assign(document.createElement('div'), { className: 'object-row' });
      row.append(b, iconButton('delete', t('edit.object.forgetGroup', { name: g.name }), () => this.saved.remove(g)));
      return row;
    });
    const list = Object.assign(document.createElement('div'), { className: 'object-saved' });
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', t('edit.object.myGroups'));
    list.append(...rows);
    return [head, list];
  }

  private key(e: KeyboardEvent): void {
    const buttons = this.buttons();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const inSearch = document.activeElement === this.search;
    if (e.code === 'Escape' && inSearch && this.search.value) {
      this.search.value = '';
      this.render();
    } else if (e.code === 'Enter' && inSearch) {
      // the one that is left
      if (buttons.length === 1) buttons[0]!.click();
    } else if (e.code === 'ArrowDown') (buttons[at + 1] ?? buttons.at(-1))?.focus();
    else if (e.code === 'ArrowUp' && at >= 0) (buttons[at - 1] ?? this.search).focus();
    else return;
    // (the map would pan)
    e.preventDefault();
    e.stopPropagation();
  }
}
