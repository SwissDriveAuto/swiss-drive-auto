/**
 * The control of a colour option on the settings page. Closed it is one line: a swatch with the colour, and a button for
 * the default one. The swatch opens a grid of web colours, the picker of the browser and a field for a code or a name.
 * All show the same colour, however it was chosen.
 */
import { t } from './locale.ts';
import { ALL_COLOURS, colourCode, colourOf, parseColour, VEHICLE_COLOURS } from './web-colours.ts';

export interface ColourChoice {
  /** The id of the swatch, for the label beside it; the other controls get theirs from it. */
  id: string;
  label: string;
  /** The chosen colour; undefined: the default one. */
  value: number | undefined;
  /** The default colour. */
  own: number;
  disabled: boolean;
  open: boolean;
  /** The swatch was clicked: the page draws the choice again, open or closed. */
  onOpen(open: boolean): void;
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

/** The name of a web colour, or else the code. */
export const colourName = (colour: number): string => ALL_COLOURS.find((name) => colourOf(name) === colour) ?? colourCode(colour);

/** `line`: the swatch and the default button; `panel`: all colours, only while it is open. */
export function colourChoice({ id, label, value, own, disabled, open, onOpen, all, onAll, choose }: ColourChoice): { line: HTMLElement; panel: HTMLElement | undefined } {
  const line = make('div', { className: 'colour-line' });
  const swatch = make('button', { type: 'button', id, className: 'colour-swatch', title: t('settings.colour.choose'), disabled, ariaExpanded: String(open) }, id);
  const sample = make('span', { className: 'colour-sample' });
  const name = make('span', {});
  swatch.append(sample, name);

  const standard = make('button', { type: 'button', className: 'clear', textContent: t('settings.option.default'), title: t('settings.colour.reset') }, `${id}:d`);
  line.append(swatch, standard);

  const panel = make('div', { className: 'colour-panel', id: `${id}-panel` });

  // radio buttons: one stop for the Tab key, and the arrow keys choose
  const grid = make('div', { className: 'colour-grid', role: 'radiogroup', ariaLabel: label });
  const more = make('button', { type: 'button', className: 'colour-more', disabled }, `${id}:more`);

  const picker = make('input', { type: 'color', id: `${id}-picker`, disabled, title: t('settings.colour.choose'), ariaLabel: label }, `${id}:picker`);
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
    standard.disabled = disabled || value === undefined;
    sample.style.background = colourCode(colour);
    name.textContent = colourName(colour);
    swatch.ariaLabel = `${label}: ${name.textContent}`;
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

  standard.addEventListener('click', () => {
    set(undefined);
    // a button that is off loses the focus
    swatch.focus();
  });
  swatch.addEventListener('click', () => onOpen(!open));
  more.addEventListener('click', () => setAll(!all));
  picker.addEventListener('input', () => set(parseInt(picker.value.slice(1), 16)));
  code.addEventListener('change', () => {
    const colour = parseColour(code.value);
    if (colour === undefined) return setWrong(t('settings.colour.wrong', { code: '#c0392b', name: 'darkred' }));
    set(colour);
    // a name that is typed is marked in the grid too
    if (!all && !isIn(VEHICLE_COLOURS, colour) && isIn(ALL_COLOURS, colour)) setAll(true);
  });

  if (!open) {
    showChosen();
    return { line, panel: undefined };
  }
  const typed = make('div', { className: 'colour-own' });
  typed.append(picker, code);
  panel.append(grid, more, typed, wrong);
  swatch.setAttribute('aria-controls', panel.id);
  showGrid();
  return { line, panel };
}
