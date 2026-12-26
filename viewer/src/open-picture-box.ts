/**
 * The box of a picture that is opened (game-open-picture.ts): how good it is drawn, the parts of the view that the player
 * can change, and what is not as it was. The rows have the names of the settings, and change none of them.
 */
import { t } from './locale.ts';
import type { PictureDifference } from './game-open-picture.ts';
import { PICTURE_GRAPHICS, SCENE_OPTIONS, type PictureGraphics, type SceneChanges, type SceneOption } from './picture-view.ts';
import type { Options } from './settings.ts';
import { optionChoices, optionLabel } from './settings-page.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

export interface OpenPictureBoxHost {
  /** "Close": the player goes on in their own game. */
  close(): void;
  graphics(choice: PictureGraphics): void;
  change(changes: SceneChanges): void;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

export class OpenPictureBox {
  private readonly root = make('div', { id: 'opened-picture', className: 'panel' });
  private readonly graphics: HTMLButtonElement[];
  private readonly rows = new Map<SceneOption, { row: HTMLElement; field: HTMLInputElement | HTMLSelectElement }>();
  private readonly list = make('div', { className: 'small opened-differences' });

  constructor(container: HTMLElement, host: OpenPictureBoxHost) {
    const { root } = this;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', t('game.opened.title'));
    // a click leaves the focus where it is, and what is chosen with keys does not move the camera (Escape closes)
    root.addEventListener('mousedown', (e) => (e.target as Element).closest('button') && e.preventDefault());
    root.addEventListener('keydown', (e) => e.code !== 'Escape' && (e.target !== root) && e.stopPropagation());
    const choices = make('div', { className: 'opened-graphics' });
    choices.setAttribute('role', 'radiogroup');
    choices.setAttribute('aria-label', t('game.opened.graphics'));
    this.graphics = PICTURE_GRAPHICS.map((choice) => {
      const b = make('button', { type: 'button', textContent: t(`game.opened.graphics.${choice}`) });
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => host.graphics(choice));
      return b;
    });
    choices.append(...this.graphics);
    const more = make('details', {}, make('summary', { textContent: t('game.opened.change') }));
    for (const key of SCENE_OPTIONS) {
      const names = optionChoices(key);
      const field = names ? make('select', {}, ...names.map((name, i) => make('option', { value: String(i), textContent: name }))) : make('input', { type: 'checkbox' });
      field.dataset.option = key;
      field.addEventListener('change', () => {
        host.change({ [key]: field instanceof HTMLSelectElement ? Number(field.value) : field.checked } as SceneChanges);
        // (else the keys of the camera would go on in the list)
        if (field instanceof HTMLSelectElement) field.blur();
      });
      const row = make('label', {}, optionLabel(key), field);
      this.rows.set(key, { row, field });
      more.append(row);
    }
    this.list.setAttribute('role', 'status');
    root.append(titleRow(t('game.opened.title'), closeButton(t('game.opened.close'), host.close)), choices, more, make('div', { className: 'small', textContent: t('game.opened.keeps') }), this.list);
    container.append(root);
  }

  /** What shows now. `has`: the looks of the ground that the map has (their numbers), and whether its buildings have more than one look. */
  show(graphics: PictureGraphics, o: Options, has: { ground: readonly number[]; buildings: boolean }): void {
    this.graphics.forEach((b, i) => b.setAttribute('aria-checked', String(PICTURE_GRAPHICS[i] === graphics)));
    for (const [key, { row, field }] of this.rows) {
      if (field instanceof HTMLSelectElement) field.value = String(o[key]);
      else field.checked = o[key] as boolean;
      if (key === 'buildingLook') row.hidden = !has.buildings;
      if (key !== 'groundLook') continue;
      row.hidden = has.ground.length < 2;
      for (const option of (field as HTMLSelectElement).options) option.disabled = !has.ground.includes(Number(option.value));
    }
  }

  /** What is not as it was in the picture. */
  set differences(list: readonly PictureDifference[]) {
    this.list.replaceChildren(...(list.length ? [t('game.opened.different'), make('ul', {}, ...list.map(({ text }) => make('li', { textContent: text })))] : []));
  }

  remove(): void {
    this.root.remove();
  }
}
