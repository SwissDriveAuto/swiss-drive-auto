/**
 * The on-screen help, the gamepad layout and the driving hints, made from
 * the current bindings (bindings.ts), so they show what the keys and buttons
 * do now, not the defaults. The row builders are pure (tested); `render*`
 * fill the page's elements.
 */
import { actionSpec, canBind, GROUPS, keyChips, keyText, padModesOf, padName, padText, parsePad, SPECS, type ActionId, type ActionSpec, type Bindings, type GroupId } from './bindings.ts';

export interface HelpRow {
  /** Key groups: each is shown as adjacent keys, groups separated by " / ". */
  chips: string[][];
  label: string;
  /** Related keys in brackets: "(Shift run, Space jump)". */
  with?: { chips: string[][]; label: string }[];
}

const ROW_LABELS: Record<string, string> = { levels: 'Jump to a level of the house (lands you in it)' };

/** Collapses single-digit keys in a row of three or more ("1 2 … 9" → "1…9"). */
function compressDigits(chips: string[][]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < chips.length; ) {
    let j = i;
    while (j + 1 < chips.length && chips[j]!.length === 1 && chips[j + 1]!.length === 1 && /^\d$/.test(chips[j]![0]!) && Number(chips[j + 1]![0]) === Number(chips[j]![0]) + 1) j++;
    if (j - i >= 2) out.push([`${chips[i]![0]}…${chips[j]![0]}`]);
    else for (let k = i; k <= j; k++) out.push(chips[k]!);
    i = j + 1;
  }
  return out;
}

/**
 * The help table's keyboard rows of a group: one per action with keys (actions
 * sharing a help row merged; an action with `helpWith` in brackets in that
 * action's row). `skip`: actions the help shows elsewhere.
 */
export function keyHelpRows(b: Bindings, group: GroupId, layout?: ReadonlyMap<string, string>, skip: readonly string[] = ['mouse-lock']): HelpRow[] {
  const rows: HelpRow[] = [];
  const byKey = new Map<string, HelpRow>();
  for (const a of SPECS) {
    if (a.group !== group || a.only === 'pad' || a.helpWith || skip.includes(a.id)) continue;
    const chips = keyChips(b, a.id as ActionId, layout);
    if (!chips.length) continue;
    const key = a.helpRow ?? a.id;
    const row = byKey.get(key);
    if (row) row.chips.push(...chips);
    else {
      const fresh: HelpRow = { chips: [...chips], label: (a.helpRow && ROW_LABELS[a.helpRow]) || a.label };
      byKey.set(key, fresh);
      rows.push(fresh);
    }
  }
  for (const a of SPECS) {
    const row = a.group === group && a.helpWith ? byKey.get(a.helpWith) : undefined;
    const chips = keyChips(b, a.id as ActionId, layout);
    if (row && chips.length) (row.with ??= []).push({ chips, label: a.short });
  }
  for (const r of rows) r.chips = compressDigits(r.chips);
  return rows;
}

export interface PadRow {
  input: string;
  foot: string[];
  drive: string[];
  /** While the race designer is on (over the other two). */
  design: string[];
}

/** What a pad source does, in a few words: a trigger of an axis says its direction ("throttle", "brake, reverse"). */
function sourceLabel(a: ActionSpec, source: string): string {
  const r = parsePad(a.kind, source);
  if (a.kind === 'axis' && r?.type === 'button') return (r.invert ? a.neg : a.pos) ?? a.short;
  return a.short;
}

/** Where a pad input is listed: the two axes of a stick share a row. */
function rowName(a: ActionSpec, source: string): { name: string; order: number } {
  const r = parsePad(a.kind, source)!;
  if (r.type === 'axis' && !r.dir && r.index < 4) return { name: r.index < 2 ? 'Left stick' : 'Right stick', order: r.index < 2 ? 0 : 1 };
  return { name: padName(r, true), order: r.type === 'button' ? 10 + r.index : 100 + r.index * 2 + (r.dir! > 0 ? 1 : 0) };
}

const BIKE_LEAN = 'motorbike: lean (down: wheelie)';

/** The gamepad layout: one row per input, with what it does on foot / flying and driving. */
export function padLayoutRows(b: Bindings, hide: readonly ActionId[] = []): PadRow[] {
  const rows = new Map<string, PadRow & { order: number }>();
  for (const a of SPECS) {
    if ((!canBind(a, 'pad') && !a.fixed) || hide.includes(a.id as ActionId)) continue;
    const modes = padModesOf(a);
    for (const s of b[a.id as ActionId].pad) {
      if (!parsePad(a.kind, s)) continue;
      const { name, order } = rowName(a, s);
      const row = rows.get(name) ?? { input: name, foot: [], drive: [], design: [], order };
      rows.set(name, row);
      const label = sourceLabel(a, s);
      if (modes.includes('walk') || modes.includes('fly')) row.foot.includes(label) || row.foot.push(label);
      if (modes.includes('drive')) row.drive.includes(label) || row.drive.push(label);
      if (a.group === 'design') row.design.includes(label) || row.design.push(label);
      // on the motorbike the stick that looks up and down leans instead (src/gamepad.ts)
      if (a.id === 'look') row.drive.includes(BIKE_LEAN) || row.drive.push(BIKE_LEAN);
    }
  }
  return [...rows.values()].sort((x, y) => x.order - y.order).map(({ input, foot, drive, design }) => ({ input, foot, drive, design }));
}

/** The driving hints: "W S / ↑ ↓ throttle / brake", one per driving action with keys, and getting out. */
const DRIVE_IDS: readonly ActionId[] = [...SPECS.filter((a) => a.group === 'drive').map((a) => a.id as ActionId), 'drive'];
const driveLabel = (id: ActionId) => (id === 'drive' ? 'get out' : actionSpec(id).short);

export function driveKeyHints(b: Bindings, layout?: ReadonlyMap<string, string>): { id: ActionId; chips: string[][]; label: string }[] {
  return DRIVE_IDS.map((id) => ({ id, chips: keyChips(b, id, layout), label: driveLabel(id) })).filter((h) => h.chips.length);
}

/** The same for the pad: "RT − LT throttle / brake", "Left stick X steer". */
export function drivePadHints(b: Bindings): { id: ActionId; text: string; label: string }[] {
  return DRIVE_IDS.map((id) => ({ id, text: padText(b, id), label: driveLabel(id) })).filter((h) => h.text);
}

// ---------------------------------------------------------------- DOM

function kbd(text: string): HTMLElement {
  const k = document.createElement('kbd');
  k.textContent = text;
  return k;
}

/** Appends key chips: keys of a group side by side, groups separated by " / ". */
function appendChips(parent: HTMLElement, chips: string[][]): void {
  chips.forEach((group, i) => {
    if (i) parent.append(' / ');
    for (const k of group) parent.append(kbd(k));
  });
}

/** Fills the help table (on foot and flying, then general) and the driving paragraph. */
/** `hide`: actions of features the game runs without (not listed). */
export function renderHelp(table: HTMLTableElement, drive: HTMLElement, lock: HTMLElement, b: Bindings, layout?: ReadonlyMap<string, string>, hide: readonly ActionId[] = []): void {
  table.replaceChildren();
  for (const group of ['foot', 'general', 'map', 'design'] as const) {
    if (group === 'design' || group === 'map') {
      const tr = table.insertRow();
      const th = tr.appendChild(document.createElement('th'));
      th.colSpan = 2;
      th.textContent = group === 'map' ? `${GROUPS.map.label}, while it is open` : `${GROUPS.design.label}, while it is on`;
    }
    for (const row of keyHelpRows(b, group, layout, ['mouse-lock', ...hide])) {
      const tr = table.insertRow();
      appendChips(tr.insertCell(), row.chips);
      const cell = tr.insertCell();
      cell.textContent = row.label;
      row.with?.forEach((w, i) => {
        cell.append(i ? ', ' : ' (');
        appendChips(cell, w.chips);
        cell.append(` ${w.label}`);
      });
      if (row.with?.length) cell.append(')');
    }
  }
  drive.replaceChildren('Driving (');
  appendChips(drive, keyChips(b, 'drive', layout));
  drive.append('): ');
  for (const h of driveKeyHints(b, layout)) {
    if (h.id === 'drive') continue;
    appendChips(drive, h.chips);
    drive.append(` ${actionSpec(h.id).label.toLowerCase()}; `);
  }
  drive.append('drag the mouse to look around the car. Drive through the green gate, then the yellow checkpoints.');
  lock.replaceChildren();
  const lockKeys = keyChips(b, 'mouse-lock', layout);
  if (lockKeys.length) {
    appendChips(lock, lockKeys);
    lock.append(' locks the mouse so it looks without holding a button (');
    lock.append(kbd('Esc'), ' releases it).');
  }
}

/** Fills the gamepad layout table. */
export function renderPadLayout(table: HTMLTableElement, b: Bindings, hide: readonly ActionId[] = []): void {
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  for (const t of ['', 'On foot and flying', 'Driving', 'Race designer']) head.appendChild(document.createElement('th')).textContent = t;
  const body = table.createTBody();
  for (const row of padLayoutRows(b, hide)) {
    const tr = body.insertRow();
    tr.insertCell().textContent = row.input;
    tr.insertCell().textContent = row.foot.join('; ');
    tr.insertCell().textContent = row.drive.join('; ');
    tr.insertCell().textContent = row.design.join('; ');
  }
}

/** Fills the driving hints (bottom left while driving). */
export function renderDriveKeys(el: HTMLElement, b: Bindings, layout?: ReadonlyMap<string, string>): void {
  el.replaceChildren();
  driveKeyHints(b, layout).forEach((h, i) => {
    if (i) el.append(' · ');
    appendChips(el, h.chips);
    el.append(` ${h.label}`);
  });
  const pad = document.createElement('span');
  pad.className = 'pad-only';
  pad.append(document.createElement('br'), 'Pad: ');
  drivePadHints(b).forEach((h, i) => {
    if (i) pad.append(' · ');
    pad.append(kbd(h.text), ` ${h.label}`);
  });
  el.append(pad);
}

/** Keys of an action for a note ("F", "W/S"), or "(not bound)". */
export const noteKeys = (b: Bindings, id: ActionId, layout?: ReadonlyMap<string, string>): string => keyText(b, id, layout) || '(not bound)';
