/**
 * The picker of the object catalogue: a search field over the types in their categories, each with its icon and name.
 * With the keyboard: type, arrow down into the list, the arrow keys through it, Enter to choose, Escape to clear.
 */
import { t } from './locale.ts';
import { searchObjects, type ObjectType } from './object-catalog.ts';
import { iconSvg } from './ui-buttons.ts';

export class ObjectPicker {
  readonly root = document.createElement('div');
  private readonly search = document.createElement('input');
  private readonly list = document.createElement('div');
  private readonly choose: (type: ObjectType) => void;
  private chosen: string | undefined;

  constructor(choose: (type: ObjectType) => void) {
    this.choose = choose;
    this.root.className = 'object-picker';
    this.search.type = 'search';
    this.search.placeholder = t('edit.object.search');
    this.search.setAttribute('aria-label', t('edit.object.search'));
    this.search.addEventListener('input', () => this.render());
    this.root.append(this.search, this.list);
    this.root.addEventListener('keydown', (e) => this.key(e));
    this.render();
  }

  /** Marks the type that is being placed. */
  mark(type: ObjectType | undefined): void {
    this.chosen = type?.id;
    for (const b of this.buttons()) b.setAttribute('aria-pressed', String(b.dataset.type === this.chosen));
  }

  focus(): void {
    this.search.focus();
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.list.querySelectorAll<HTMLButtonElement>('button')];
  }

  private render(): void {
    const found = searchObjects(this.search.value, (key) => t(key));
    this.list.replaceChildren(
      ...found.flatMap((category) => {
        const head = Object.assign(document.createElement('div'), { className: 'object-group', textContent: t(category.name) });
        const group = document.createElement('div');
        group.className = 'object-types';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', t(category.name));
        group.append(
          ...category.types.map((type) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.type = type.id;
            const icon = iconSvg(type.icon);
            b.append(...(icon ? [icon] : []), Object.assign(document.createElement('span'), { textContent: t(type.name) }));
            b.addEventListener('click', () => this.choose(type));
            return b;
          }),
        );
        return [head, group];
      }),
    );
    if (!found.length) this.list.append(Object.assign(document.createElement('small'), { textContent: t('edit.object.noMatch') }));
    for (const b of this.buttons()) b.setAttribute('aria-pressed', String(b.dataset.type === this.chosen));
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
