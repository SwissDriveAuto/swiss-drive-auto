/** The rows in which a player on the split screen chooses their vehicle: in the dialog before the start, and in the box while they play (split-vehicles.ts). */
import { t } from './locale.ts';
import type { ChoiceRow, ChoiceRowId } from './split-choice.ts';
import { colourCode } from './web-colours.ts';

const add = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, className: string, text = ''): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), { className, textContent: text });
  parent.append(e);
  return e as HTMLElementTagNameMap[K];
};

/** `selected`: the row that the keys change, while the player chooses. A click on a row takes its next value. */
export function choiceRows(rows: readonly ChoiceRow[], selected: ChoiceRowId | undefined, onNext: (row: ChoiceRowId) => void): HTMLElement {
  const root = Object.assign(document.createElement('div'), { className: 'split-choice' });
  for (const { id, label, value, colour } of rows) {
    const b = add(root, 'button', id === selected ? 'split-choice-row selected' : 'split-choice-row');
    b.type = 'button';
    // (the keys of the players are not for the page's focus)
    b.tabIndex = -1;
    b.title = id === 'vehicle' ? t('game.split.vehicle') : label;
    b.setAttribute('aria-label', `${b.title}: ${value}`);
    add(b, 'span', 'split-choice-label', label);
    const shown = add(b, 'span', 'split-choice-value');
    if (colour !== undefined) add(shown, 'span', 'colour-sample').style.background = colourCode(colour);
    add(shown, 'span', '', value);
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => onNext(id));
  }
  return root;
}
