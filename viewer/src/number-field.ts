/**
 * A field for a number with decimals that reads "12,5" and "12.5" alike, whatever the language of the browser: a field
 * of the type `number` drops the comma in an English one, so that 12,5 becomes 125.
 */
import { activeLocale } from './locale.ts';

/** The number in a text, with a comma or a point; undefined for anything else, an empty text too. */
export function readNumber(text: string): number | undefined {
  const s = text.trim().replace('−', '-').replace(',', '.');
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : undefined;
}

/** The number as the field shows it: in the player's language, with at most two decimals. */
export const showNumber = (v: number): string => new Intl.NumberFormat(activeLocale(), { maximumFractionDigits: 2, useGrouping: false }).format(v);

/** Whether the element is such a field. */
export const isNumberField = (e: unknown): e is HTMLInputElement => e instanceof HTMLInputElement && e.inputMode === 'decimal';

/** Writes a text into a field, but not over what is being typed there: that shows once the player leaves the field. Call it before the field's own `change` listener is added. */
export function writer(input: HTMLInputElement): (text: string) => void {
  let [typing, last] = [false, ''];
  input.addEventListener('input', () => (typing = true));
  input.addEventListener('change', () => (typing = false));
  input.addEventListener('blur', () => {
    // (typed back to what it was: no change)
    if (typing) input.value = last;
    typing = false;
  });
  return (text) => {
    last = text;
    if (!typing) input.value = text;
  };
}

export interface NumberInput {
  input: HTMLInputElement;
  /** Shows another number. */
  show(v: number): void;
  /** Applies the number `by` more, within the limits. */
  step(by: number): void;
}

/** The field. `apply` gets what the player typed (it may be outside the limits), or a step with the arrow keys; a text that is no number goes back to the last one. */
export function numberInput(opts: { min: number; max: number; step: number }, apply: (v: number) => void): NumberInput {
  const input = Object.assign(document.createElement('input'), { type: 'text', inputMode: 'decimal', autocomplete: 'off', className: 'race-number' });
  const write = writer(input);
  let last = 0;
  const show = (v: number): void => {
    last = v;
    write(showNumber(v));
  };
  const step = (by: number): void => {
    const v = Math.min(opts.max, Math.max(opts.min, (readNumber(input.value) ?? last) + by));
    input.value = showNumber(v);
    // (what was typed so far is part of the step)
    input.dispatchEvent(new Event('change'));
  };
  input.addEventListener('change', () => {
    const v = readNumber(input.value);
    if (v === undefined) return show(last);
    apply(v);
  });
  input.addEventListener('keydown', (e) => {
    if (e.code !== 'ArrowUp' && e.code !== 'ArrowDown') return;
    e.preventDefault();
    if (input.readOnly) return;
    step(e.code === 'ArrowUp' ? opts.step : -opts.step);
  });
  return { input, show, step };
}
