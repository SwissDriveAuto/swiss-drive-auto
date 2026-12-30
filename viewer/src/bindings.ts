/**
 * The input bindings model (pure, no DOM): one table of every action the
 * viewer's keyboard and gamepad can trigger, with its defaults. Everything
 * that reads input or shows keys goes through it: the keyboard and the pad
 * (input.ts, gamepad.ts), the on-screen help and pad layout (controls-help.ts)
 * and the settings page (settings-page.ts). viewer/README.md lists the same
 * defaults by hand.
 *
 * To add an action, add one entry to `ACTIONS` and handle its id where actions
 * are handled (main.ts `onAction` for a button, or read it with
 * `keyValue` / `keyHeld` and the pad intent for a held key or an axis).
 *
 * Keyboard bindings are `KeyboardEvent.code` values (the physical key, so
 * W A S D stay in place on any layout). Gamepad inputs are short strings:
 * `b7` is button 7, `a1+` / `a1-` an axis pushed past half way one way or
 * the other (for buttons and held actions), and an axis action's sources are
 * `a0` (an axis, −1…1), `b7` (an analogue button or trigger, 0…1), each
 * with a leading `-` when inverted.
 *
 * The texts (an action's label, its few words, an axis's directions, the
 * names of keys and pad buttons) are in the `bindings` catalog
 * (i18n/<locale>/bindings.ts), looked up when shown: `actionLabel`,
 * `actionShort`, `actionPos`, `actionNeg`, `groupLabel`.
 */
import { t, type EngineKey } from './locale.ts';

/**
 * What the viewer is doing: which actions act depends on it. `design` is
 * not a way of moving but a layer over walking, flying and driving: while
 * the 3D race designer is on, its actions win over the others on the same
 * key or pad button (pad buttons are scarce), and the rest act as before.
 * `place` is such a layer too: the tool that places the house (house-placer.ts).
 * All its keys and buttons, the held ones and the axes included, do nothing
 * else while it is on.
 * `map` is the full-screen map (map-screen.ts), which pauses the rest: its
 * actions share no keys or buttons with the other modes.
 */
export type Mode = 'walk' | 'fly' | 'drive' | 'design' | 'place' | 'map';
/** A tool that is on over walking, flying and driving, with keys of its own. */
export type Layer = 'design' | 'place';
/** The ways of moving (one of them is always the mode). */
export const MODES: readonly Mode[] = ['walk', 'fly', 'drive'];
export const ALL_MODES: readonly Mode[] = [...MODES, 'design'];

export type GroupId = 'foot' | 'drive' | 'design' | 'place' | 'map' | 'general';
export const GROUPS: Readonly<Record<GroupId, { modes: readonly Mode[] }>> = {
  foot: { modes: ['walk', 'fly'] },
  drive: { modes: ['drive'] },
  design: { modes: ['design'] },
  place: { modes: ['place'] },
  map: { modes: ['map'] },
  general: { modes: ALL_MODES },
};
/** A group's heading (settings page, help). */
export const groupLabel = (group: GroupId): string => t(`bindings.group.${group}`);

/** `button`: acts once per press. `held`: on while down. `axis`: a value −1…1 (keys: one set each way). */
export type ActionKind = 'button' | 'held' | 'axis';
/** The response curve of an axis bound to a stick (see `PadOptions`). */
export type StickCurve = 'move' | 'look' | 'steer';

export interface ActionSpec {
  readonly id: string;
  readonly group: GroupId;
  readonly kind: ActionKind;
  /** Axis: its keys are shown negative first ("A D": left before right); otherwise the positive way first ("W S"). */
  readonly leftFirst?: boolean;
  /** Where it acts; default: its group's modes. */
  readonly modes?: readonly Mode[];
  /** Where the gamepad binding acts, when not in `modes` (the right stick also looks around the car). */
  readonly padModes?: readonly Mode[];
  /** Default keys (an axis: the positive direction), at most two. */
  readonly keys?: readonly string[];
  /** Axis: default keys for the negative direction, at most two. */
  readonly negKeys?: readonly string[];
  /** Default gamepad binding: one input, or up to four sources for an axis. */
  readonly pad?: readonly string[];
  /** Axis: the response curve when bound to a stick (default `move`). */
  readonly curve?: StickCurve;
  /** Only on this device (the other cannot be bound). */
  readonly only?: 'keys' | 'pad';
  /** Pad: acts after the button is held for `LONG_PRESS_MS`, not on the press. */
  readonly longPress?: boolean;
  /** Not re-mappable (the settings key, so the page is always reachable). */
  readonly fixed?: boolean;
  /** Actions with the same help row are shown together in the help table. */
  readonly helpRow?: string;
  /** Shown in brackets in the help row of this action ("W S walk (Shift run, Space jump)"). */
  readonly helpWith?: string;
}

/** The levels of the house (index from 0): 1…9 on the number row. */
type LevelId = `level-${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;
const LEVELS = Array.from(
  { length: 9 },
  (_, i): ActionSpec & { id: LevelId } => ({ id: `level-${i}` as LevelId, group: 'foot', kind: 'button', keys: [`Digit${i + 1}`], helpRow: 'levels' }),
);

/** Every bindable action with its defaults. The order is the order on the settings page and in the help. */
export const ACTIONS = [
  // on foot and flying
  { id: 'forward', group: 'foot', kind: 'axis', keys: ['KeyW', 'ArrowUp'], negKeys: ['KeyS', 'ArrowDown'], pad: ['-a1'], curve: 'move' },
  { id: 'turn', group: 'foot', kind: 'axis', leftFirst: true, keys: ['KeyD', 'ArrowRight'], negKeys: ['KeyA', 'ArrowLeft'], pad: ['a2'], padModes: MODES, curve: 'look' },
  { id: 'look', group: 'foot', kind: 'axis', keys: ['KeyI'], negKeys: ['KeyK'], pad: ['-a3'], padModes: MODES, curve: 'look' },
  { id: 'strafe', group: 'foot', kind: 'axis', leftFirst: true, keys: ['KeyE'], negKeys: ['KeyQ'], pad: ['a0'], curve: 'move' },
  { id: 'run', group: 'foot', kind: 'held', keys: ['ShiftLeft', 'ShiftRight'], pad: ['b7'], padModes: ['walk'], helpWith: 'forward' },
  { id: 'sprint', group: 'foot', kind: 'button', pad: ['b10'], only: 'pad' },
  { id: 'jump', group: 'foot', kind: 'button', modes: ['walk'], keys: ['Space'], pad: ['b0'], helpWith: 'forward' },
  { id: 'crouch', group: 'foot', kind: 'button', modes: ['walk'], keys: ['KeyC'], pad: ['b1'] },
  { id: 'fly', group: 'foot', kind: 'button', keys: ['KeyF'], pad: ['b2'] },
  { id: 'fly-faster', group: 'foot', kind: 'button', modes: ['fly'], keys: ['Equal'] },
  { id: 'fly-slower', group: 'foot', kind: 'button', modes: ['fly'], keys: ['Minus'] },
  { id: 'climb', group: 'foot', kind: 'axis', modes: ['fly'], keys: ['Space'], negKeys: ['KeyZ'], pad: ['b7', '-b6', 'b5', '-b4'], helpWith: 'fly' },
  ...LEVELS,
  { id: 'level-up', group: 'foot', kind: 'button', keys: ['PageUp'], pad: ['b12'], helpRow: 'levels' },
  { id: 'level-down', group: 'foot', kind: 'button', keys: ['PageDown'], pad: ['b13'], helpRow: 'levels' },
  { id: 'stairs', group: 'foot', kind: 'button', keys: ['KeyG'], pad: ['b15'] },
  // driving
  { id: 'throttle', group: 'drive', kind: 'axis', keys: ['KeyW', 'ArrowUp'], negKeys: ['KeyS', 'ArrowDown'], pad: ['b7', '-b6'] },
  { id: 'steer', group: 'drive', kind: 'axis', leftFirst: true, keys: ['KeyD', 'ArrowRight'], negKeys: ['KeyA', 'ArrowLeft'], pad: ['a0'], curve: 'steer' },
  { id: 'handbrake', group: 'drive', kind: 'held', keys: ['Space'], pad: ['b0'] },
  { id: 'lean', group: 'drive', kind: 'axis', keys: ['KeyQ'], negKeys: ['KeyE'], only: 'keys' },
  { id: 'drive-view', group: 'drive', kind: 'button', keys: ['KeyX'], pad: ['b1'] },
  { id: 'vehicle', group: 'drive', kind: 'button', modes: MODES, padModes: ['walk', 'drive'], keys: ['F3'], pad: ['b4'] },
  { id: 'drive-reset', group: 'drive', kind: 'button', keys: ['KeyU'], pad: ['b2'] },
  { id: 'jump-hill', group: 'drive', kind: 'button', keys: ['KeyG'], pad: ['b15'] },
  { id: 'hill-strength', group: 'drive', kind: 'button', keys: ['KeyI'], pad: ['b14'] },
  { id: 'drive-run', group: 'drive', kind: 'button', keys: ['KeyN'], pad: ['b8'] },
  // (the map's own button restarts a race in a vehicle)
  { id: 'drive-map', group: 'drive', kind: 'button', pad: ['b12'], only: 'pad' },
  { id: 'vehicle-look', group: 'drive', kind: 'button', keys: ['F4'], pad: ['b13'] },
  { id: 'engine-sound', group: 'drive', kind: 'button' },
  { id: 'race-start', group: 'drive', kind: 'button', modes: MODES, keys: ['Enter', 'NumpadEnter'] },
  { id: 'race-abort', group: 'drive', kind: 'button', keys: ['Backspace'], pad: ['b8'], longPress: true },
  { id: 'race-driver', group: 'drive', kind: 'button', modes: MODES, keys: ['KeyP'], only: 'keys' },
  // the race designer in the world (it acts over walking, flying and driving)
  { id: 'design-add', group: 'design', kind: 'button', keys: ['Insert'], pad: ['b11'] },
  { id: 'design-add-ramp', group: 'design', kind: 'button', keys: ['Home'] },
  { id: 'design-prev', group: 'design', kind: 'button', keys: ['BracketLeft'], pad: ['b14'] },
  { id: 'design-next', group: 'design', kind: 'button', keys: ['BracketRight'], pad: ['b15'] },
  { id: 'design-nearest', group: 'design', kind: 'button', keys: ['Slash'] },
  { id: 'design-narrower', group: 'design', kind: 'button', keys: ['Semicolon'], pad: ['b13'] },
  { id: 'design-wider', group: 'design', kind: 'button', keys: ['Quote'], pad: ['b12'] },
  { id: 'design-default-width', group: 'design', kind: 'button', keys: ['Backslash'] },
  { id: 'design-move-here', group: 'design', kind: 'button', keys: ['Period'] },
  { id: 'design-nudge-forward', group: 'design', kind: 'button', keys: ['Numpad8'] },
  { id: 'design-nudge-back', group: 'design', kind: 'button', keys: ['Numpad2'] },
  { id: 'design-nudge-left', group: 'design', kind: 'button', keys: ['Numpad4'] },
  { id: 'design-nudge-right', group: 'design', kind: 'button', keys: ['Numpad6'] },
  { id: 'design-turn-left', group: 'design', kind: 'button', keys: ['Numpad7'] },
  { id: 'design-turn-right', group: 'design', kind: 'button', keys: ['Numpad9'] },
  { id: 'design-delete', group: 'design', kind: 'button', keys: ['Delete', 'F4'], pad: ['b10'], longPress: true },
  { id: 'design-remove-map', group: 'design', kind: 'button', keys: ['F8', 'NumpadDecimal'], pad: ['b11'], longPress: true },
  { id: 'design-save', group: 'design', kind: 'button', keys: ['End'], pad: ['b8'] },
  { id: 'design-test', group: 'design', kind: 'button', keys: ['F9'] },
  // placing the house (over walking and flying)
  { id: 'place-forward', group: 'place', kind: 'axis', keys: ['ArrowUp', 'Numpad8'], negKeys: ['ArrowDown', 'Numpad2'], pad: ['b12', '-b13'] },
  { id: 'place-side', group: 'place', kind: 'axis', leftFirst: true, keys: ['ArrowRight', 'Numpad6'], negKeys: ['ArrowLeft', 'Numpad4'], pad: ['b15', '-b14'] },
  { id: 'place-turn', group: 'place', kind: 'axis', leftFirst: true, keys: ['BracketRight', 'Numpad9'], negKeys: ['BracketLeft', 'Numpad7'], pad: ['b5', '-b4'] },
  { id: 'place-raise', group: 'place', kind: 'axis', keys: ['PageUp'], negKeys: ['PageDown'], pad: ['b3', '-b0'] },
  { id: 'place-fine', group: 'place', kind: 'held', keys: ['ShiftLeft', 'ShiftRight'], pad: ['b1'] },
  { id: 'place-ground', group: 'place', kind: 'button', keys: ['Home'], pad: ['b11'] },
  { id: 'place-here', group: 'place', kind: 'button', keys: ['Insert'], pad: ['b11'], longPress: true },
  { id: 'place-undo', group: 'place', kind: 'button', pad: ['b2'], only: 'pad' },
  { id: 'place-save', group: 'place', kind: 'button', keys: ['End'], pad: ['b8'] },
  // the map
  { id: 'map-teleport', group: 'map', kind: 'button', keys: ['KeyT'], pad: ['b5'] },
  // general
  { id: 'drive', group: 'general', kind: 'button', keys: ['KeyV'], pad: ['b3'] },
  { id: 'design', group: 'general', kind: 'button', keys: ['F2'] },
  { id: 'map', group: 'general', kind: 'button', keys: ['KeyM'], pad: ['b8'], padModes: ['walk', 'fly'] },
  { id: 'roof', group: 'general', kind: 'button', keys: ['KeyR'], pad: ['b14'], padModes: ['walk', 'fly'] },
  { id: 'colours', group: 'general', kind: 'button' },
  { id: 'roads', group: 'general', kind: 'button' },
  { id: 'buildings', group: 'general', kind: 'button', keys: ['KeyB'] },
  { id: 'ground', group: 'general', kind: 'button', keys: ['KeyY'] },
  { id: 'quality', group: 'general', kind: 'button', keys: ['KeyO'], pad: ['b11'], padModes: MODES },
  { id: 'measure', group: 'general', kind: 'button' },
  { id: 'record', group: 'general', kind: 'button' },
  { id: 'stats', group: 'general', kind: 'button' },
  { id: 'coords', group: 'general', kind: 'button' },
  { id: 'address', group: 'general', kind: 'button' },
  { id: 'tree-collisions', group: 'general', kind: 'button' },
  // (no button while flying: all of them are taken there)
  { id: 'pause', group: 'general', kind: 'button', keys: ['Pause', 'KeyJ'], pad: ['b5'], padModes: ['walk', 'drive'] },
  { id: 'mouse-lock', group: 'general', kind: 'button', keys: ['KeyL'], only: 'keys' },
  { id: 'help', group: 'general', kind: 'button', keys: ['KeyH'], pad: ['b9'] },
  { id: 'settings', group: 'general', kind: 'button', keys: ['Comma'], pad: ['b9'], longPress: true, fixed: true },
] as const satisfies readonly ActionSpec[];

export type ActionId = (typeof ACTIONS)[number]['id'];
/** Everything `onAction` handles: the bindable actions and the VR controller's overlay toggle. */
export type Action = ActionId | 'hud';

/** What a person does with their own vehicle, and in the air (split-fly.ts: `drive` and `fly` change between the two). */
const SEAT_ACTIONS: ReadonlySet<Action> = new Set<Action>(['jump', 'throttle', 'steer', 'handbrake', 'lean', 'drive-view', 'drive-reset', 'jump-hill', 'hill-strength', 'vehicle', 'vehicle-look', 'drive-map', 'drive', 'fly', 'forward', 'turn', 'look', 'strafe', 'run', 'climb']);
/** What is done to the game that everybody plays. */
const GAME_ACTIONS: ReadonlySet<Action> = new Set<Action>(['pause', 'map', 'settings', 'quality', 'buildings', 'ground', 'roads', 'race-start', 'race-abort', 'drive-run']);
/** Whose an action is when several people play at one screen; undefined: it does nothing then (walking, the house, the designers, measuring, the help: it lists the keys of one person). Alone, a person does all of them. */
export const actionOwner = (a: Action): 'seat' | 'game' | undefined => (SEAT_ACTIONS.has(a) ? 'seat' : GAME_ACTIONS.has(a) ? 'game' : undefined);

/** The table, typed for reading. */
export const SPECS: readonly ActionSpec[] = ACTIONS;
const BY_ID = new Map<string, ActionSpec>(SPECS.map((a) => [a.id, a]));
export const actionSpec = (id: ActionId): ActionSpec => BY_ID.get(id)!;
export const isActionId = (id: string): id is ActionId => BY_ID.has(id);

/** The catalog key of one of an action's texts: `bindings.action.<id in camelCase>.<part>` (the levels share one). */
function actionKey(a: ActionSpec, part: 'label' | 'short' | 'pos' | 'neg'): EngineKey {
  const id = /^level-\d$/.test(a.id) ? 'level' : a.id.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  return `bindings.action.${id}.${part}` as EngineKey;
}
const levelOf = (a: ActionSpec) => (/^level-(\d)$/.exec(a.id) ? { n: Number(a.id.slice(6)) + 1 } : undefined);
/** An action's name: the settings page and the help table. */
export const actionLabel = (a: ActionSpec): string => t(actionKey(a, 'label'), levelOf(a));
/** A few words for an action: the pad layout, the driving hints and notes. */
export const actionShort = (a: ActionSpec): string => t(actionKey(a, 'short'), levelOf(a));
/** What an axis does in its positive direction ("forward"); other actions: their few words. */
export const actionPos = (a: ActionSpec): string => (a.kind === 'axis' ? t(actionKey(a, 'pos')) : actionShort(a));
/** What an axis does in its negative direction ("back"); other actions: their few words. */
export const actionNeg = (a: ActionSpec): string => (a.kind === 'axis' ? t(actionKey(a, 'neg')) : actionShort(a));

/** How long a pad button is held for a long-press action, ms. */
export const LONG_PRESS_MS = 800;
/** At most this many keys per action (and per direction of an axis), and sources per pad axis. */
export const MAX_KEYS = 2;
export const MAX_PAD_SOURCES = 4;

/** The current bindings of one action. `neg` is used by axes only. */
export interface Binding {
  keys: string[];
  neg: string[];
  pad: string[];
}
export type Bindings = Record<ActionId, Binding>;
/** Which list of a binding: keys, the negative keys of an axis, or the pad. */
export type Field = keyof Binding;

export function defaultBinding(id: ActionId): Binding {
  const a = actionSpec(id);
  return { keys: [...(a.keys ?? [])], neg: [...(a.negKeys ?? [])], pad: [...(a.pad ?? [])] };
}

export function defaultBindings(): Bindings {
  return Object.fromEntries(ACTIONS.map((a) => [a.id, defaultBinding(a.id)])) as Bindings;
}

export function cloneBindings(b: Bindings): Bindings {
  return Object.fromEntries(Object.entries(b).map(([id, x]) => [id, { keys: [...x.keys], neg: [...x.neg], pad: [...x.pad] }])) as Bindings;
}

export const modesOf = (a: ActionSpec): readonly Mode[] => a.modes ?? GROUPS[a.group].modes;
export const padModesOf = (a: ActionSpec): readonly Mode[] => a.padModes ?? modesOf(a);
export const canBind = (a: ActionSpec, device: 'keys' | 'pad'): boolean => !a.fixed && (!a.only || a.only === device);

// ---------------------------------------------------------------- keyboard

/**
 * An axis from the keyboard: per slot, the positive key minus the negative
 * key, summed over the slots (W/S plus ↑/↓ by default), so −2…2; the caller
 * clamps or takes the sign. Held and button actions give 1 while any key is down.
 */
export function keyValue(b: Bindings, id: ActionId, down: ReadonlySet<string>): number {
  const { keys, neg } = b[id];
  let v = 0;
  for (const k of keys) if (down.has(k)) v += 1;
  for (const k of neg) if (down.has(k)) v -= 1;
  return v;
}

export const keyHeld = (b: Bindings, id: ActionId, down: ReadonlySet<string>): boolean => b[id].keys.some((k) => down.has(k));

/**
 * The button actions a key press triggers in `mode`: those bound to the key
 * that act in this mode, or else all bound to it, so that a key of a mode one
 * is not in still says why it does nothing (F while driving: "leave the car first").
 * An action for the gamepad only has no key in a person's own bindings (settings.ts), but in a half of the keyboard.
 */
export function keyActions(b: Bindings, code: string, mode: Mode, layer?: Layer): ActionId[] {
  const bound = SPECS.filter((a) => a.kind === 'button' && b[a.id as ActionId].keys.includes(code));
  // the tool's keys win while it is on; outside it they do nothing
  const own = layer ? bound.filter((a) => modesOf(a).includes(layer)) : [];
  if (layer === 'place' && placeTakesKey(b, code)) return own.map((a) => a.id as ActionId);
  const here = own.length ? own : bound.filter((a) => modesOf(a).includes(mode));
  return (here.length ? here : bound.filter((a) => a.group === layer || (a.group !== 'design' && a.group !== 'place'))).map((a) => a.id as ActionId);
}

const PLACE_SPECS = SPECS.filter((a) => a.group === 'place');
/** Whether the tool that places the house uses a key: nothing else does while it is on. */
export const placeTakesKey = (b: Bindings, code: string): boolean => PLACE_SPECS.some((a) => b[a.id as ActionId].keys.includes(code) || b[a.id as ActionId].neg.includes(code));
/** The same for a pad input or an axis source. */
export const placeTakesPad = (b: Bindings, input: PadRef): boolean => PLACE_SPECS.some((a) => b[a.id as ActionId].pad.some((s) => {
  const own = parsePad(a.kind, s);
  return !!own && padOverlap(own, input);
}));

/** Keys that cannot be bound, with the reason (a key of `bindings.refuse.*`). */
export const RESERVED_KEYS: Readonly<Record<string, string>> = {
  Escape: 'escape',
  Tab: 'tab',
  F5: 'f5',
  F11: 'f11',
  F12: 'f12',
  MetaLeft: 'system',
  MetaRight: 'system',
  OSLeft: 'system',
  OSRight: 'system',
  ContextMenu: 'system',
  ControlLeft: 'ctrl',
  ControlRight: 'ctrl',
  AltLeft: 'alt',
  AltRight: 'alt',
};

/** Why a key cannot be bound (undefined when it can). */
export function refuseKey(b: Bindings, code: string, mods: { ctrl?: boolean; alt?: boolean; meta?: boolean } = {}): string | undefined {
  if (!code || code === 'Unidentified') return t('bindings.refuse.unknown');
  const reserved = RESERVED_KEYS[code];
  if (reserved) return t(`bindings.refuse.${reserved}` as EngineKey);
  if (mods.ctrl || mods.alt || mods.meta) return t('bindings.refuse.combination');
  const fixed = SPECS.find((a) => a.fixed && b[a.id as ActionId].keys.includes(code));
  if (fixed) return t('bindings.refuse.fixed', { key: keyName(code), action: actionLabel(fixed) });
  return undefined;
}

/** Keys named by a word (`bindings.key.*`), looked up when shown. */
const KEY_WORDS: Readonly<Record<string, string>> = {
  Space: 'space',
  ShiftLeft: 'shiftLeft',
  ShiftRight: 'shiftRight',
  Enter: 'enter',
  PageUp: 'pageUp',
  PageDown: 'pageDown',
  Home: 'home',
  End: 'end',
  Backspace: 'backspace',
  Delete: 'delete',
  Insert: 'insert',
  CapsLock: 'capsLock',
  NumpadEnter: 'numpadEnter',
};
/** Keys named by a symbol. */
const KEY_NAMES: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  IntlBackslash: '<',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
};

/**
 * A short name for a key code: the layout's character where the browser tells
 * it (`layout`, from `navigator.keyboard.getLayoutMap()`), else the US layout's.
 * `short` merges left and right Shift ("Shift").
 */
export function keyName(code: string, layout?: ReadonlyMap<string, string>, short = false): string {
  if (short && (code === 'ShiftLeft' || code === 'ShiftRight')) return t('bindings.key.shift');
  const printable = /^(Key[A-Z]|Digit\d|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|IntlBackslash|Minus|Equal|Backquote)$/.test(code);
  const local = printable ? layout?.get(code)?.trim() : undefined;
  if (local) return local.toUpperCase();
  const word = KEY_WORDS[code];
  if (word) return t(`bindings.key.${word}` as EngineKey);
  const known = KEY_NAMES[code];
  if (known) return known;
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(code);
  if (m) return (m[1] ?? m[2])!;
  return code.startsWith('Numpad') ? t('bindings.key.numpad', { key: code.slice(6) }) : code;
}

/** The keys of an action as display groups: an axis gives one pair per slot ("W S", "A D"), others one name per key (merged names once). */
export function keyChips(b: Bindings, id: ActionId, layout?: ReadonlyMap<string, string>): string[][] {
  const { keys, neg } = b[id];
  const name = (k: string) => keyName(k, layout, true);
  const spec = actionSpec(id);
  if (spec.kind === 'axis') {
    // left before right ("A D"), otherwise the positive way first ("W S", "I K")
    const leftFirst = !!spec.leftFirst;
    const slots: string[][] = [];
    for (let i = 0; i < Math.max(keys.length, neg.length); i++) slots.push((leftFirst ? [neg[i], keys[i]] : [keys[i], neg[i]]).filter((k): k is string => !!k).map(name));
    return slots;
  }
  return [...new Set(keys.map(name))].map((n) => [n]);
}

/** The keys of an action as text: "W S / ↑ ↓", "Shift", "" when unbound. */
export const keyText = (b: Bindings, id: ActionId, layout?: ReadonlyMap<string, string>): string =>
  keyChips(b, id, layout)
    .map((s) => s.join(' '))
    .join(' / ');

// ---------------------------------------------------------------- gamepad inputs

/** A pad input or axis source taken apart. */
export interface PadRef {
  type: 'button' | 'axis';
  index: number;
  /** Axis halves (`a1+`, `a1-`). */
  dir?: 1 | -1;
  /** Axis sources with a leading `-`. */
  invert?: boolean;
}

const INPUT_RE = /^(?:b(\d{1,2})|a(\d{1,2})([+-]))$/;
const SOURCE_RE = /^(-?)([ab])(\d{1,2})$/;

/** A button or held action's pad input (`b3`, `a1-`), or undefined when malformed. */
export function parseInput(s: string): PadRef | undefined {
  const m = INPUT_RE.exec(s);
  if (!m) return undefined;
  return m[1] !== undefined ? { type: 'button', index: Number(m[1]) } : { type: 'axis', index: Number(m[2]), dir: m[3] === '+' ? 1 : -1 };
}

/** An axis action's pad source (`a0`, `-a1`, `b7`, `-b6`), or undefined when malformed. */
export function parseSource(s: string): PadRef | undefined {
  const m = SOURCE_RE.exec(s);
  if (!m) return undefined;
  return { type: m[2] === 'b' ? 'button' : 'axis', index: Number(m[3]), invert: m[1] === '-' };
}

export const parsePad = (kind: ActionKind, s: string): PadRef | undefined => (kind === 'axis' ? parseSource(s) : parseInput(s));

/** Writes a pad input for an action of `kind`: axes become halves for buttons and whole axes for axis actions. */
export function formatPad(kind: ActionKind, r: PadRef): string {
  if (r.type === 'button') return kind === 'axis' ? `${r.invert ? '-' : ''}b${r.index}` : `b${r.index}`;
  if (kind === 'axis') return `${(r.dir ?? (r.invert ? -1 : 1)) < 0 ? '-' : ''}a${r.index}`;
  return `a${r.index}${(r.dir ?? (r.invert ? -1 : 1)) < 0 ? '-' : '+'}`;
}

/** Whether two pad inputs share a physical button or axis (axis halves only with the same direction, whole axes with both). */
export function padOverlap(x: PadRef, y: PadRef): boolean {
  if (x.type !== y.type || x.index !== y.index) return false;
  return x.type === 'button' || x.dir === undefined || y.dir === undefined || x.dir === y.dir;
}

/** A name as printed on the pad (kept as it is), or a catalog text looked up when shown. */
type PadLabel = string | (() => string);
const dpad = (dir: string) => () => t('bindings.pad.dpad', { dir });
/** Standard-mapping names: Xbox, then PlayStation. */
const BUTTON_NAMES: readonly (readonly [PadLabel, PadLabel])[] = [
  ['A', () => t('bindings.pad.cross')],
  ['B', () => t('bindings.pad.circle')],
  ['X', () => t('bindings.pad.square')],
  ['Y', () => t('bindings.pad.triangle')],
  ['LB', 'L1'],
  ['RB', 'R1'],
  ['LT', 'L2'],
  ['RT', 'R2'],
  ['View', 'Share / Create'],
  ['Menu', 'Options'],
  [() => t('bindings.pad.leftStickClick'), 'L3'],
  [() => t('bindings.pad.rightStickClick'), 'R3'],
  [dpad('↑'), dpad('↑')],
  [dpad('↓'), dpad('↓')],
  [dpad('←'), dpad('←')],
  [dpad('→'), dpad('→')],
  [() => t('bindings.pad.home'), 'PS'],
];
/** The first four axes: the two sticks' X and Y, and their halves (negative, positive). */
const AXIS_PARTS = [
  ['X', '←', '→'],
  ['Y', '↑', '↓'],
  ['X', '←', '→'],
  ['Y', '↑', '↓'],
] as const;
const stickPart = (index: number, part: string) => t(index < 2 ? 'bindings.pad.leftStickPart' : 'bindings.pad.rightStickPart', { part });

export function buttonName(index: number, playStation = false): string {
  const n = BUTTON_NAMES[index]?.[playStation ? 1 : 0];
  return n === undefined ? t('bindings.pad.button', { n: index }) : typeof n === 'string' ? n : n();
}

/** A display name for a pad input or source: "RT", "Left stick ↑", "Right stick Y (inverted)". `both` adds the PlayStation name ("A / Cross"). */
export function padName(r: PadRef, both = false): string {
  if (r.type === 'button') {
    const x = buttonName(r.index);
    const ps = buttonName(r.index, true);
    return both && ps !== x ? `${x} / ${ps}` : x;
  }
  const parts = AXIS_PARTS[r.index];
  if (r.dir) return parts ? stickPart(r.index, parts[r.dir > 0 ? 2 : 1]) : t('bindings.pad.axisDir', { n: r.index, dir: r.dir > 0 ? '+' : '−' });
  return parts ? stickPart(r.index, parts[0]) : t('bindings.pad.axis', { n: r.index });
}

/** The pad binding of an action as text: "RT", "RT − LT", "Left stick Y"; "" when unbound. */
export function padText(b: Bindings, id: ActionId, both = false): string {
  const kind = actionSpec(id).kind;
  return b[id].pad
    .map((s) => parsePad(kind, s))
    .filter((r): r is PadRef => !!r)
    .map((r, i) => {
      const name = padName(r, both);
      const minus = kind === 'axis' && r.type === 'button' && r.invert;
      return i === 0 ? `${minus ? '−' : ''}${name}` : `${minus ? '−' : '+'} ${name}`;
    })
    .join(' ');
}

/** The pad inputs of an action side by side: "RB LB", "D-pad ↑ ↓" (a name's words said once). */
export function padChips(b: Bindings, id: ActionId): string {
  const names = b[id].pad.flatMap((s) => {
    const r = parsePad(actionSpec(id).kind, s);
    return r ? [padName(r)] : [];
  });
  const lead = /^.* /.exec(names[0] ?? '')?.[0];
  return lead && names.length > 1 && names.every((n) => n.startsWith(lead)) ? lead + names.map((n) => n.slice(lead.length)).join(' ') : names.join(' ');
}

// ---------------------------------------------------------------- editing

/** One place a binding can go: an action, a list and a position in it. */
export interface Slot {
  id: ActionId;
  field: Field;
  index: number;
}

/** The actions (other than `slot`'s own entry) that already use `input` where `slot`'s action acts on that device. */
export function findConflicts(b: Bindings, slot: Slot, input: string): Slot[] {
  const me = actionSpec(slot.id);
  const device = slot.field === 'pad' ? 'pad' : 'keys';
  const myModes = device === 'pad' ? padModesOf(me) : modesOf(me);
  const ref = device === 'pad' ? parsePad(me.kind, input) : undefined;
  const out: Slot[] = [];
  for (const other of SPECS) {
    const otherModes = device === 'pad' ? padModesOf(other) : modesOf(other);
    if (!otherModes.some((m) => myModes.includes(m))) continue;
    if (device === 'pad' && !!other.longPress !== !!me.longPress) continue;
    const fields: Field[] = device === 'pad' ? ['pad'] : ['keys', 'neg'];
    for (const field of fields) {
      b[other.id as ActionId][field].forEach((x, index) => {
        if (other.id === slot.id && field === slot.field && index === slot.index) return;
        const hit = device === 'pad' ? !!ref && !!parsePad(other.kind, x) && padOverlap(ref, parsePad(other.kind, x)!) : x === input;
        if (hit) out.push({ id: other.id as ActionId, field, index });
      });
    }
  }
  return out;
}

/** Converts a pad input to the form an action of `kind` takes (`a1-` ↔ `-a1`, `-b6` → `b6`). */
const convertPad = (s: string, from: ActionKind, to: ActionKind): string | undefined => {
  const r = parsePad(from, s);
  return r && formatPad(to, r);
};

/**
 * Puts `input` in `slot` (appending when the index is past the end) and
 * resolves conflicts with other actions: `replace` takes the input away from
 * them, `swap` gives them what the slot held before (or takes it away when
 * the slot was empty). Returns new bindings.
 */
export function assign(b: Bindings, slot: Slot, input: string, resolve: 'replace' | 'swap' = 'replace'): Bindings {
  const out = cloneBindings(b);
  const list = out[slot.id][slot.field];
  const previous = list[slot.index];
  const kind = actionSpec(slot.id).kind;
  for (const c of findConflicts(b, slot, input)) {
    const otherList = out[c.id][c.field];
    const otherKind = actionSpec(c.id).kind;
    const given = resolve === 'swap' && previous !== undefined ? (slot.field === 'pad' ? convertPad(previous, kind, otherKind) : previous) : undefined;
    if (c.id === slot.id && c.field === slot.field) {
      // the same action already has it elsewhere in this list: move it
      otherList[c.index] = given ?? '';
    } else if (given !== undefined) otherList[c.index] = given;
    else otherList[c.index] = '';
  }
  if (slot.index < list.length) list[slot.index] = input;
  else list.push(input);
  for (const a of ACTIONS) for (const f of ['keys', 'neg', 'pad'] as const) out[a.id][f] = dedupe(out[a.id][f].filter((x) => x !== ''));
  return out;
}

const dedupe = (xs: string[]): string[] => [...new Set(xs)];

/** Removes the binding at `slot`. */
export function clearSlot(b: Bindings, slot: Slot): Bindings {
  const out = cloneBindings(b);
  out[slot.id][slot.field].splice(slot.index, 1);
  return out;
}

/** Flips the sign of the pad source at `slot` (axis actions). */
export function invertSource(b: Bindings, slot: Slot): Bindings {
  const out = cloneBindings(b);
  const s = out[slot.id].pad[slot.index];
  if (s !== undefined) out[slot.id].pad[slot.index] = s.startsWith('-') ? s.slice(1) : `-${s}`;
  return out;
}

/** Back to the defaults: the keyboard, the pad, or both. */
export function resetBindings(b: Bindings, what: 'keys' | 'pad' | 'all'): Bindings {
  const out = cloneBindings(b);
  for (const a of ACTIONS) {
    const d = defaultBinding(a.id);
    if (what !== 'pad') {
      out[a.id].keys = d.keys;
      out[a.id].neg = d.neg;
    }
    if (what !== 'keys') out[a.id].pad = d.pad;
  }
  return out;
}

/** Whether a list may take one more entry. */
export function hasRoom(slot: Pick<Slot, 'id' | 'field'>, b: Bindings): boolean {
  const kind = actionSpec(slot.id).kind;
  const max = slot.field === 'pad' ? (kind === 'axis' ? MAX_PAD_SOURCES : 1) : MAX_KEYS;
  return b[slot.id][slot.field].length < max;
}
