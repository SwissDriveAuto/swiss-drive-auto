/**
 * The control of a colour option on the settings page: the default colour, a grid of web colours, the picker of the
 * browser and a field for a code or a name. All show the same colour, however it was chosen.
 */
import { t } from './locale.ts';
import { ALL_COLOURS, colourCode, colourOf, parseColour, VEHICLE_COLOURS } from './web-colours.ts';

export interface ColourChoice {
  /** The id of the picker, for the label beside it; the other controls get theirs from it. */
  id: string;
  label: string;
  /** The chosen colour; undefined: the default one. */
  value: number | undefined;
  /** The default colour. */
  own: number;
  disabled: boolean;
  /** Whether all colours are shown; the page remembers it. */
  all: boolean;
  onAll(all: boolean): void;
  choose(colour: number | undefined): void;
}

const isIn = (names: readonly string[], colour: number): boolean => names.some((name) => colourOf(name) === colour);

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, key?: string): HTMLElementTagNameMap[K] {
  const e: HTMLElement = Object.assign(document.createElement(tag), props);
  // the settings page keeps the focus on it after it is drawn again
  if (key) e.dataset.key = key;
  return e as HTMLElementTagNameMap[K];
}

export function colourChoice({ id, label, value, own, disabled, all, onAll, choose }: ColourChoice): HTMLElement {
  const box = make('div', { className: 'colour-choice' });

  const standard = make('button', { type: 'button', className: 'colour-default', title: t('settings.colour.reset'), disabled }, `${id}:d`);
  const sample = make('span', { className: 'colour-sample' });
  sample.style.background = colourCode(own);
  standard.append(sample, t('settings.colour.default'));

  // radio buttons: one stop for the Tab key, and the arrow keys choose
  const grid = make('div', { className: 'colour-grid', role: 'radiogroup', ariaLabel: label });
  const more = make('button', { type: 'button', className: 'colour-more', disabled }, `${id}:more`);

  const picker = make('input', { type: 'color', id, disabled }, id);
  const code = make('input', { type: 'text', className: 'colour-code', disabled, title: t('settings.colour.code'), ariaLabel: `${label}: ${t('settings.colour.code')}`, autocomplete: 'off', spellcheck: false, maxLength: 40 }, `${id}:code`);
  code.autocapitalize = 'none';
  const wrong = make('div', { className: 'small warn', id: `wrong-${id}`, role: 'alert', hidden: true });
  code.setAttribute('aria-describedby', wrong.id);

  const setWrong = (text: string): void => {
    wrong.textContent = text;
    wrong.hidden = !text;
    code.setAttribute('aria-invalid', String(!!text));
  };
  const showChosen = (): void => {
    const colour = value ?? own;
    standard.setAttribute('aria-pressed', String(value === undefined));
    for (const radio of grid.querySelectorAll('input')) radio.checked = parseColour(radio.value) === value;
    picker.value = code.value = colourCode(colour);
    setWrong('');
  };
  const showGrid = (): void => {
    grid.replaceChildren(
      ...(all ? ALL_COLOURS : VEHICLE_COLOURS).map((name) => {
        const radio = make('input', { type: 'radio', name: `${id}-web`, value: name, title: name, ariaLabel: name, disabled }, `${id}:${name}`);
        radio.style.backgroundColor = name;
        radio.addEventListener('change', () => set(colourOf(name)));
        return radio;
      }),
    );
    more.textContent = t(all ? 'settings.colour.fewer' : 'settings.colour.more');
    more.setAttribute('aria-expanded', String(all));
    showChosen();
  };
  const setAll = (next: boolean): void => {
    all = next;
    onAll(all);
    showGrid();
  };
  const set = (colour: number | undefined): void => {
    value = colour;
    choose(colour);
    showChosen();
  };

  standard.addEventListener('click', () => set(undefined));
  more.addEventListener('click', () => setAll(!all));
  picker.addEventListener('input', () => set(parseInt(picker.value.slice(1), 16)));
  code.addEventListener('change', () => {
    const colour = parseColour(code.value);
    if (colour === undefined) return setWrong(t('settings.colour.wrong', { code: '#c0392b', name: 'darkred' }));
    set(colour);
    // a name that is typed is marked in the grid too
    if (!all && !isIn(VEHICLE_COLOURS, colour) && isIn(ALL_COLOURS, colour)) setAll(true);
  });

  const line = make('div', { className: 'colour-own' });
  line.append(picker, code);
  box.append(standard, grid, more, line, wrong);
  showGrid();
  return box;
}
