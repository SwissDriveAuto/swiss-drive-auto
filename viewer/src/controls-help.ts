/**
 * The on-screen help, the gamepad layout and the driving hints, made from
 * the current bindings (bindings.ts), so they show what the keys and buttons
 * do now, not the defaults. The row builders are pure (tested); `render*`
 * fill the page's elements.
 */
import { actionLabel, actionNeg, actionPos, actionShort, actionSpec, canBind, groupLabel, keyChips, keyText, padModesOf, padName, padText, parsePad, SPECS, type ActionId, type ActionSpec, type Bindings, type GroupId } from './bindings.ts';
import { activeLocale, t, type EngineKey } from './locale.ts';
import { writePadText } from './pad-picture.ts';

export interface HelpRow {
  /** Key groups: each is shown as adjacent keys, groups separated by " / ". */
  chips: string[][];
  label: string;
  /** Related keys in brackets: "(Shift run, Space jump)". */
  with?: { chips: string[][]; label: string }[];
}

/** The labels of help rows shared by several actions (catalog keys). */
const ROW_LABELS: Record<string, EngineKey> = { levels: 'bindings.help.levels' };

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
      const fresh: HelpRow = { chips: [...chips], label: a.helpRow && ROW_LABELS[a.helpRow] ? t(ROW_LABELS[a.helpRow]!) : actionLabel(a) };
      byKey.set(key, fresh);
      rows.push(fresh);
    }
  }
  for (const a of SPECS) {
    const row = a.group === group && a.helpWith ? byKey.get(a.helpWith) : undefined;
    const chips = keyChips(b, a.id as ActionId, layout);
    if (row && chips.length) (row.with ??= []).push({ chips, label: actionShort(a) });
  }
  for (const r of rows) r.chips = compressDigits(r.chips);
  return rows;
}

/** The paste into the game (game-paste.ts): a combination of the browser, which nobody can bind. */
export const pasteRow = (): HelpRow => ({ chips: [['Ctrl+V']], label: t('bindings.help.paste') });

/** Placing the house by hand (house-placer.ts). */
export const HOUSE_PLACE_ACTIONS: readonly ActionId[] = SPECS.filter((a) => a.group === 'place').map((a) => a.id as ActionId);

/** What only a house has a use for: the help lists none of it without one. */
export const HOUSE_ACTIONS: readonly ActionId[] = [...SPECS.filter((a) => a.helpRow === 'levels').map((a) => a.id as ActionId), 'stairs', 'roof', 'colours', ...HOUSE_PLACE_ACTIONS];

/** The actions the help leaves out: those of features the game runs without and, without a house, the house's. */
export const helpHidden = (hidden: Iterable<ActionId>, house: boolean): ActionId[] => [...hidden, ...(house ? [] : HOUSE_ACTIONS)];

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
  if (a.kind === 'axis' && r?.type === 'button') return r.invert ? actionNeg(a) : actionPos(a);
  return actionShort(a);
}

/** Where a pad input is listed: the two axes of a stick share a row. */
function rowName(a: ActionSpec, source: string): { name: string; order: number } {
  const r = parsePad(a.kind, source)!;
  if (r.type === 'axis' && !r.dir && r.index < 4) return { name: t(r.index < 2 ? 'bindings.pad.leftStick' : 'bindings.pad.rightStick'), order: r.index < 2 ? 0 : 1 };
  return { name: padName(r, true), order: r.type === 'button' ? 10 + r.index : 100 + r.index * 2 + (r.dir! > 0 ? 1 : 0) };
}

/** The gamepad layout: one row per input, with what it does on foot / flying and driving. */
export function padLayoutRows(b: Bindings, hide: readonly ActionId[] = []): PadRow[] {
  const rows = new Map<string, PadRow & { order: number }>();
  const bikeLean = t('bindings.help.bikeLean');
  for (const a of SPECS) {
    // placing the house: its panel names the buttons
    if (a.group === 'place' || (!canBind(a, 'pad') && !a.fixed) || hide.includes(a.id as ActionId)) continue;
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
      if (a.id === 'look') row.drive.includes(bikeLean) || row.drive.push(bikeLean);
    }
  }
  return [...rows.values()].sort((x, y) => x.order - y.order).map(({ input, foot, drive, design }) => ({ input, foot, drive, design }));
}

/** The driving hints: "W S / ↑ ↓ throttle / brake", one per driving action with keys, and getting out (without `vehicle-look`, which is for the split screen). */
const DRIVE_IDS: readonly ActionId[] = [...SPECS.filter((a) => a.group === 'drive' && a.id !== 'vehicle-look').map((a) => a.id as ActionId), 'drive'];
const driveLabel = (id: ActionId) => (id === 'drive' ? t('bindings.help.getOut') : actionShort(actionSpec(id)));

export function driveKeyHints(b: Bindings, layout?: ReadonlyMap<string, string>): { id: ActionId; chips: string[][]; label: string }[] {
  return DRIVE_IDS.map((id) => ({ id, chips: keyChips(b, id, layout), label: driveLabel(id) })).filter((h) => h.chips.length);
}

/** The same for the pad: "RT − LT throttle / brake", "Left stick X steer". */
export function drivePadHints(b: Bindings): { id: ActionId; text: string; label: string }[] {
  return DRIVE_IDS.map((id) => ({ id, text: padText(b, id), label: driveLabel(id) })).filter((h) => h.text);
}

/** What the line of keys is about: a train that waits near and is not looked at, or the one that the player goes with (`to`: where it goes, a text; `stands`: the same key lets it go on; `shared`: on the split screen nobody walks, who gets off flies). */
export type TrainLine = { at: 'near' } | { at: 'ride'; to: string; stands: boolean; shared?: boolean };

/** The names of an action on the device in use; what has none there is named on the other one. */
export function deviceChips(b: Bindings, id: ActionId, pad: boolean, layout?: ReadonlyMap<string, string>): string[][] {
  const button = padHintText(b, id);
  const chips = keyChips(b, id, layout);
  return button && (pad || !chips.length) ? [[button]] : chips;
}

/** The same as text for a note, or "(not bound)". */
export const deviceKeys = (b: Bindings, id: ActionId, pad: boolean, layout?: ReadonlyMap<string, string>): string => (pad && padHintText(b, id)) || keyText(b, id, layout) || padHintText(b, id) || t('bindings.notBound');

/** Looking around: the stick by its name when both of its axes do it. */
function lookChips(b: Bindings, pad: boolean, layout?: ReadonlyMap<string, string>): string[][] {
  const sources = [...b.turn.pad, ...b.look.pad].map((s) => parsePad('axis', s));
  if (pad && sources.length === 2 && sources.every((r) => r?.type === 'axis' && !r.dir && (r.index === 2 || r.index === 3))) return [[t('bindings.pad.rightStick')]];
  return [...deviceChips(b, 'turn', pad, layout), ...deviceChips(b, 'look', pad, layout)];
}

/** The action whose key takes somebody from a train into the air: on a half of the keyboard, which has no key for flying, the one that gets in and out. */
export const flyAwayAction = (b: Bindings, pad: boolean): 'fly' | 'drive' => (deviceChips(b, 'fly', pad).length ? 'fly' : 'drive');

/** The line near a train and on it: each key with what it does; one without keys is a sentence. */
export function trainHints(b: Bindings, line: TrainLine, pad: boolean, layout?: ReadonlyMap<string, string>): { chips: string[][]; label: string }[] {
  if (line.at === 'near') return [{ chips: [], label: t('game.train.near') }];
  const hint = (id: ActionId, label: EngineKey) => ({ chips: deviceChips(b, id, pad, layout), label: t(label) });
  const hints = [
    { chips: [], label: line.to },
    hint('jump', line.stands ? 'game.train.do.goOn' : 'game.train.do.stop'),
    ...(line.shared ? [hint(flyAwayAction(b, pad), 'game.train.do.fly')] : [hint('drive', 'game.train.do.leave'), hint('fly', 'game.train.do.fly')]),
    { chips: lookChips(b, pad, layout), label: t('game.train.do.look') },
  ];
  return hints.filter((h) => h.chips.length || h.label === line.to);
}

// ---------------------------------------------------------------- DOM

function kbd(text: string): HTMLElement {
  const k = document.createElement('kbd');
  writePadText(k, text);
  return k;
}

/**
 * Appends a catalog text whose placeholders stand for elements (key chips): `{keys} locks the mouse` with
 * `{ keys: node }`; the words around them stay in the language's order.
 */
export function appendText(parent: HTMLElement, text: string, parts: Readonly<Record<string, Node>>): void {
  text.split(/(\{\w+\})/).forEach((piece) => {
    const part = /^\{(\w+)\}$/.exec(piece)?.[1];
    const node = part === undefined ? undefined : parts[part];
    if (node) parent.append(node);
    else if (piece) parent.append(piece);
  });
}

/** Key chips in a fragment: keys of a group side by side, groups separated by " / ". */
export function chipsNode(chips: string[][]): DocumentFragment {
  const f = document.createDocumentFragment();
  chips.forEach((group, i) => {
    if (i) f.append(' / ');
    for (const k of group) f.append(kbd(k));
  });
  return f;
}

/** A label lowercased at its start to go on in a sentence; German keeps the capital of its nouns. */
const inSentence = (text: string): string => (activeLocale() === 'de' ? text : text.charAt(0).toLocaleLowerCase(activeLocale()) + text.slice(1));

/** Appends key chips: keys of a group side by side, groups separated by " / ". */
const appendChips = (parent: HTMLElement, chips: string[][]): void => parent.append(chipsNode(chips));

/** Fills the help table (on foot and flying, then general) and the driving paragraph. */
/** `hide`: actions of features the game runs without (not listed). */
export function renderHelp(table: HTMLTableElement, drive: HTMLElement, lock: HTMLElement, b: Bindings, layout?: ReadonlyMap<string, string>, hide: readonly ActionId[] = []): void {
  table.replaceChildren();
  for (const group of ['foot', 'general', 'map', 'design', 'place'] as const) {
    const rows = keyHelpRows(b, group, layout, ['mouse-lock', ...hide]);
    if (group === 'general') rows.push(pasteRow());
    if (rows.length && group !== 'foot' && group !== 'general') {
      const tr = table.insertRow();
      const th = tr.appendChild(document.createElement('th'));
      th.colSpan = 2;
      th.textContent = t(group === 'map' ? 'bindings.help.whileOpen' : 'bindings.help.whileOn', { group: groupLabel(group) });
    }
    for (const row of rows) {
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
  drive.replaceChildren();
  appendText(drive, t('bindings.help.drivingLead'), { keys: chipsNode(keyChips(b, 'drive', layout)) });
  drive.append(' ');
  for (const h of driveKeyHints(b, layout)) {
    if (h.id === 'drive') continue;
    appendText(drive, t('bindings.help.hint', { action: inSentence(actionLabel(actionSpec(h.id))) }), { keys: chipsNode(h.chips) });
    drive.append('; ');
  }
  drive.append(t('bindings.help.drivingTail'));
  lock.replaceChildren();
  const lockKeys = keyChips(b, 'mouse-lock', layout);
  if (lockKeys.length) appendText(lock, t('bindings.help.mouseLock'), { keys: chipsNode(lockKeys), esc: kbd('Esc') });
}

/** Fills the gamepad layout table. */
export function renderPadLayout(table: HTMLTableElement, b: Bindings, hide: readonly ActionId[] = []): void {
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  for (const text of ['', groupLabel('foot'), groupLabel('drive'), t('bindings.help.padColumnDesign')]) head.appendChild(document.createElement('th')).textContent = text;
  const body = table.createTBody();
  for (const row of padLayoutRows(b, hide)) {
    const tr = body.insertRow();
    writePadText(tr.insertCell(), row.input);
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
    appendText(el, t('bindings.help.hint', { action: h.label }), { keys: chipsNode(h.chips) });
  });
  const pad = document.createElement('span');
  pad.className = 'pad-only';
  pad.append(document.createElement('br'), t('bindings.help.pad'), ' ');
  drivePadHints(b).forEach((h, i) => {
    if (i) pad.append(' · ');
    appendText(pad, t('bindings.help.hint', { action: h.label }), { keys: kbd(h.text) });
  });
  el.append(pad);
}

/** Fills the same line near a train and on it, for the device in use. A hint never breaks, and the points between them go away at the end of a line (style.css). */
export function renderTrainKeys(el: HTMLElement, b: Bindings, line: TrainLine, pad: boolean, layout?: ReadonlyMap<string, string>): void {
  const row = document.createElement('div');
  trainHints(b, line, pad, layout).forEach(({ chips, label }, i) => {
    const hint = document.createElement('span');
    if (chips.length) appendText(hint, t('bindings.help.hint', { action: label }), { keys: chipsNode(chips) });
    else hint.append(label);
    if (i) row.append(' ');
    row.append(hint);
  });
  const clip = Object.assign(document.createElement('div'), { className: 'train-keys' });
  clip.append(row);
  el.replaceChildren(clip);
}

/** The pad binding of an action for a hint: "RT", "Menu (hold)" for a long press; "" when unbound. */
export function padHintText(b: Bindings, id: ActionId, both = false): string {
  const text = padText(b, id, both);
  return text && actionSpec(id).longPress ? t('game.hint.hold', { keys: text }) : text;
}

/** Keys of an action for a note ("F", "W/S"), or "(not bound)". */
export const noteKeys = (b: Bindings, id: ActionId, layout?: ReadonlyMap<string, string>): string => keyText(b, id, layout) || t('bindings.notBound');
