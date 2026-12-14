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
 */

/**
 * What the viewer is doing: which actions act depends on it. `design` is
 * not a way of moving but a layer over walking, flying and driving: while
 * the 3D race designer is on, its actions win over the others on the same
 * key or pad button (pad buttons are scarce), and the rest act as before.
 * `map` is the full-screen map (map-screen.ts), which pauses the rest: its
 * actions share no keys or buttons with the other modes.
 */
export type Mode = 'walk' | 'fly' | 'drive' | 'design' | 'map';
/** The ways of moving (one of them is always the mode). */
export const MODES: readonly Mode[] = ['walk', 'fly', 'drive'];
export const ALL_MODES: readonly Mode[] = [...MODES, 'design'];

export type GroupId = 'foot' | 'drive' | 'design' | 'map' | 'general';
export const GROUPS: Readonly<Record<GroupId, { label: string; modes: readonly Mode[] }>> = {
  foot: { label: 'On foot and flying', modes: ['walk', 'fly'] },
  drive: { label: 'Driving', modes: ['drive'] },
  design: { label: 'Race designer (3D)', modes: ['design'] },
  map: { label: 'Map (M)', modes: ['map'] },
  general: { label: 'General', modes: ALL_MODES },
};

/** `button`: acts once per press. `held`: on while down. `axis`: a value −1…1 (keys: one set each way). */
export type ActionKind = 'button' | 'held' | 'axis';
/** The response curve of an axis bound to a stick (see `PadOptions`). */
export type StickCurve = 'move' | 'look' | 'steer';

export interface ActionSpec {
  readonly id: string;
  /** Settings page and help table. */
  readonly label: string;
  /** A few words for the pad layout, the driving hints and notes. */
  readonly short: string;
  readonly group: GroupId;
  readonly kind: ActionKind;
  /** Axis: what the positive and the negative direction do. */
  readonly pos?: string;
  readonly neg?: string;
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
  (_, i): ActionSpec & { id: LevelId } => ({ id: `level-${i}` as LevelId, label: `Level ${i + 1}`, short: `level ${i + 1}`, group: 'foot', kind: 'button', keys: [`Digit${i + 1}`], helpRow: 'levels' }),
);

/** Every bindable action with its defaults. The order is the order on the settings page and in the help. */
export const ACTIONS = [
  // on foot and flying
  { id: 'forward', label: 'Walk forward and back', short: 'walk', group: 'foot', kind: 'axis', pos: 'forward', neg: 'back', keys: ['KeyW', 'ArrowUp'], negKeys: ['KeyS', 'ArrowDown'], pad: ['-a1'], curve: 'move' },
  { id: 'turn', label: 'Turn left and right', short: 'turn', group: 'foot', kind: 'axis', pos: 'right', neg: 'left', keys: ['KeyD', 'ArrowRight'], negKeys: ['KeyA', 'ArrowLeft'], pad: ['a2'], padModes: MODES, curve: 'look' },
  { id: 'look', label: 'Look up and down', short: 'look up / down', group: 'foot', kind: 'axis', pos: 'up', neg: 'down', keys: ['KeyI'], negKeys: ['KeyK'], pad: ['-a3'], padModes: MODES, curve: 'look' },
  { id: 'strafe', label: 'Step sideways', short: 'step sideways', group: 'foot', kind: 'axis', pos: 'right', neg: 'left', keys: ['KeyE'], negKeys: ['KeyQ'], pad: ['a0'], curve: 'move' },
  { id: 'run', label: 'Run (flying: five times faster)', short: 'run', group: 'foot', kind: 'held', keys: ['ShiftLeft', 'ShiftRight'], pad: ['b7'], padModes: ['walk'], helpWith: 'forward' },
  { id: 'sprint', label: 'Run until you let go of the stick (flying: faster on / off)', short: 'run till you let go; flying: faster on / off', group: 'foot', kind: 'button', pad: ['b10'], only: 'pad' },
  { id: 'jump', label: 'Jump', short: 'jump', group: 'foot', kind: 'button', modes: ['walk'], keys: ['Space'], pad: ['b0'], helpWith: 'forward' },
  { id: 'crouch', label: 'Crouch / stand', short: 'crouch / stand', group: 'foot', kind: 'button', modes: ['walk'], keys: ['KeyC'], pad: ['b1'] },
  { id: 'fly', label: 'Fly / no-clip (forward follows the view)', short: 'fly / walk', group: 'foot', kind: 'button', keys: ['KeyF'], pad: ['b2'] },
  { id: 'fly-faster', label: 'Flying: faster', short: 'flying: faster', group: 'foot', kind: 'button', modes: ['fly'], keys: ['Equal'] },
  { id: 'fly-slower', label: 'Flying: slower', short: 'flying: slower', group: 'foot', kind: 'button', modes: ['fly'], keys: ['Minus'] },
  { id: 'climb', label: 'Flying: up and down', short: 'flying: up / down', group: 'foot', kind: 'axis', modes: ['fly'], pos: 'flying up', neg: 'flying down', keys: ['Space'], negKeys: ['KeyZ'], pad: ['b7', '-b6', 'b5', '-b4'], helpWith: 'fly' },
  ...LEVELS,
  { id: 'level-up', label: 'Next level', short: 'next level', group: 'foot', kind: 'button', keys: ['PageUp'], pad: ['b12'], helpRow: 'levels' },
  { id: 'level-down', label: 'Previous level', short: 'previous level', group: 'foot', kind: 'button', keys: ['PageDown'], pad: ['b13'], helpRow: 'levels' },
  { id: 'stairs', label: 'Walk the stairs from this level automatically', short: 'walk the stairs', group: 'foot', kind: 'button', keys: ['KeyG'], pad: ['b15'] },
  // driving
  { id: 'throttle', label: 'Throttle, brake and reverse', short: 'throttle / brake', group: 'drive', kind: 'axis', pos: 'throttle', neg: 'brake, reverse', keys: ['KeyW', 'ArrowUp'], negKeys: ['KeyS', 'ArrowDown'], pad: ['b7', '-b6'] },
  { id: 'steer', label: 'Steer', short: 'steer', group: 'drive', kind: 'axis', pos: 'right', neg: 'left', keys: ['KeyD', 'ArrowRight'], negKeys: ['KeyA', 'ArrowLeft'], pad: ['a0'], curve: 'steer' },
  { id: 'handbrake', label: 'Handbrake', short: 'handbrake', group: 'drive', kind: 'held', keys: ['Space'], pad: ['b0'] },
  { id: 'lean', label: 'Motorbike: lean back (wheelie; in the air nose up) and forward (with the brake a stoppie; in the air nose down). Pad: the right stick up / down', short: 'lean back / forward', group: 'drive', kind: 'axis', pos: 'lean back, wheelie', neg: 'lean forward', keys: ['KeyQ'], negKeys: ['KeyE'], only: 'keys' },
  { id: 'drive-view', label: 'Chase / hood camera (motorbike: over the bars)', short: 'camera', group: 'drive', kind: 'button', keys: ['KeyX'], pad: ['b1'] },
  { id: 'vehicle', label: 'Switch vehicle: car / motocross motorbike (also before getting in)', short: 'car / motorbike', group: 'drive', kind: 'button', modes: MODES, padModes: ['walk', 'drive'], keys: ['F3'], pad: ['b4'] },
  { id: 'drive-reset', label: 'Back onto the nearest road', short: 'back on the road', group: 'drive', kind: 'button', keys: ['KeyU'], pad: ['b2'] },
  { id: 'drive-run', label: 'New checkpoint run (in a race: restart it)', short: 'new run / restart', group: 'drive', kind: 'button', keys: ['KeyN'], pad: ['b8'] },
  { id: 'race-start', label: 'At a race start: start it (on foot or flying: get in and start; pad: Y there)', short: 'start the race', group: 'drive', kind: 'button', modes: MODES, keys: ['Enter', 'NumpadEnter'] },
  { id: 'race-abort', label: 'Abort the race (pad: hold)', short: 'abort the race (hold)', group: 'drive', kind: 'button', keys: ['Backspace'], pad: ['b8'], longPress: true },
  // the race designer in the world (it acts over walking, flying and driving)
  { id: 'design-add', label: 'Add a checkpoint here (where and how you stand or the car stands)', short: 'add checkpoint here', group: 'design', kind: 'button', keys: ['Insert'], pad: ['b11'] },
  { id: 'design-add-ramp', label: 'Add a ramp here', short: 'add ramp here', group: 'design', kind: 'button', keys: ['Home'] },
  { id: 'design-prev', label: 'Select the previous gate or ramp', short: 'select previous', group: 'design', kind: 'button', keys: ['BracketLeft'], pad: ['b14'] },
  { id: 'design-next', label: 'Select the next gate or ramp', short: 'select next', group: 'design', kind: 'button', keys: ['BracketRight'], pad: ['b15'] },
  { id: 'design-nearest', label: 'Select the nearest gate or ramp', short: 'select nearest', group: 'design', kind: 'button', keys: ['Slash'] },
  { id: 'design-narrower', label: 'Selection narrower (0.5 m)', short: 'narrower', group: 'design', kind: 'button', keys: ['Semicolon'], pad: ['b13'] },
  { id: 'design-wider', label: 'Selection wider (0.5 m)', short: 'wider', group: 'design', kind: 'button', keys: ['Quote'], pad: ['b12'] },
  { id: 'design-default-width', label: 'Selection back to the race default width', short: 'race default width', group: 'design', kind: 'button', keys: ['Backslash'] },
  { id: 'design-move-here', label: 'Move the selection here (position and heading)', short: 'move here', group: 'design', kind: 'button', keys: ['Period'] },
  { id: 'design-nudge-forward', label: 'Nudge the selection 0.5 m forward (as you look)', short: 'nudge forward', group: 'design', kind: 'button', keys: ['Numpad8'] },
  { id: 'design-nudge-back', label: 'Nudge the selection 0.5 m back', short: 'nudge back', group: 'design', kind: 'button', keys: ['Numpad2'] },
  { id: 'design-nudge-left', label: 'Nudge the selection 0.5 m left', short: 'nudge left', group: 'design', kind: 'button', keys: ['Numpad4'] },
  { id: 'design-nudge-right', label: 'Nudge the selection 0.5 m right', short: 'nudge right', group: 'design', kind: 'button', keys: ['Numpad6'] },
  { id: 'design-turn-left', label: 'Turn the selection 5° left', short: 'turn left', group: 'design', kind: 'button', keys: ['Numpad7'] },
  { id: 'design-turn-right', label: 'Turn the selection 5° right', short: 'turn right', group: 'design', kind: 'button', keys: ['Numpad9'] },
  { id: 'design-delete', label: 'Delete the selection (press twice)', short: 'delete (twice)', group: 'design', kind: 'button', keys: ['Delete'], pad: ['b10'] },
  { id: 'design-remove', label: 'Remove the building or tree in the middle of the view (press twice; a tree: only in this race)', short: 'remove object (twice)', group: 'design', kind: 'button', keys: ['F4', 'Numpad0'] },
  { id: 'design-remove-map', label: 'Remove the tree in the middle of the view from the map (everywhere, always)', short: 'remove tree from the map', group: 'design', kind: 'button', keys: ['F8', 'NumpadDecimal'] },
  { id: 'design-save', label: 'Save the race', short: 'save', group: 'design', kind: 'button', keys: ['End'], pad: ['b8'] },
  { id: 'design-test', label: 'Test-drive from the selected checkpoint', short: 'test-drive from here', group: 'design', kind: 'button', keys: ['F9'] },
  // the map
  { id: 'map-teleport', label: 'Teleport to the chosen point (the destination)', short: 'teleport here', group: 'map', kind: 'button', keys: ['KeyT'], pad: ['b5'] },
  // general
  { id: 'drive', label: 'Get into a car on the nearest road / out again (pad: at a race start, starts the race)', short: 'get into the car / out', group: 'general', kind: 'button', keys: ['KeyV'], pad: ['b3'] },
  { id: 'design', label: 'Race designer in the world on / off (the race chosen on the map)', short: 'race designer', group: 'general', kind: 'button', keys: ['F2'] },
  { id: 'map', label: 'Map: places, destination and route (M or Esc closes it)', short: 'map', group: 'general', kind: 'button', keys: ['KeyM'], pad: ['b8'], padModes: ['walk', 'fly'] },
  { id: 'roof', label: 'Hide / show the roof', short: 'roof on / off', group: 'general', kind: 'button', keys: ['KeyR'], pad: ['b14'], padModes: ['walk', 'fly'] },
  { id: 'colours', label: 'Colours: by surface kind / plan finishes', short: 'colours', group: 'general', kind: 'button', keys: ['KeyJ'] },
  { id: 'roads', label: 'Village: show / hide roads and paths', short: 'roads', group: 'general', kind: 'button', keys: ['KeyT'] },
  { id: 'buildings', label: 'Buildings: facades / coloured / plain', short: 'building look', group: 'general', kind: 'button', keys: ['KeyB'] },
  { id: 'ground', label: 'Ground: game textures / aerial imagery low / high', short: 'ground look', group: 'general', kind: 'button', keys: ['KeyY'] },
  { id: 'quality', label: 'Graphics quality: low / medium / high', short: 'graphics quality', group: 'general', kind: 'button', keys: ['KeyO'], pad: ['b11'], padModes: MODES },
  { id: 'measure', label: 'Measure the frame rate for 30 s', short: 'measure', group: 'general', kind: 'button', keys: ['KeyP'] },
  { id: 'stats', label: 'Show / hide the frame-rate box', short: 'frame-rate box', group: 'general', kind: 'button', keys: ['Backquote'] },
  { id: 'coords', label: 'Show / hide the coordinates', short: 'coordinates', group: 'general', kind: 'button' },
  { id: 'address', label: 'Show / hide the location line (address, street, motorway exit)', short: 'location line', group: 'general', kind: 'button' },
  { id: 'tree-collisions', label: 'Tree collisions on / off (trunks stop the walker and the car)', short: 'tree collisions', group: 'general', kind: 'button' },
  { id: 'mouse-lock', label: 'Lock the mouse for looking (Esc releases it)', short: 'lock the mouse', group: 'general', kind: 'button', keys: ['KeyL'], only: 'keys' },
  { id: 'help', label: 'Help: full, driving keys only, none (steps through them; remembered)', short: 'help', group: 'general', kind: 'button', keys: ['KeyH'], pad: ['b9'] },
  { id: 'settings', label: 'Settings: re-map keys and gamepad', short: 'settings (hold)', group: 'general', kind: 'button', keys: ['Comma'], pad: ['b9'], longPress: true, fixed: true },
] as const satisfies readonly ActionSpec[];

export type ActionId = (typeof ACTIONS)[number]['id'];
/** Everything `onAction` handles: the bindable actions and the VR controller's overlay toggle. */
export type Action = ActionId | 'hud';

/** The table, typed for reading. */
export const SPECS: readonly ActionSpec[] = ACTIONS;
const BY_ID = new Map<string, ActionSpec>(SPECS.map((a) => [a.id, a]));
export const actionSpec = (id: ActionId): ActionSpec => BY_ID.get(id)!;
export const isActionId = (id: string): id is ActionId => BY_ID.has(id);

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
 */
export function keyActions(b: Bindings, code: string, mode: Mode, design = false): ActionId[] {
  const bound = SPECS.filter((a) => a.kind === 'button' && a.only !== 'pad' && b[a.id as ActionId].keys.includes(code));
  // the designer's keys win while it is on; outside it they do nothing
  const designing = design ? bound.filter((a) => modesOf(a).includes('design')) : [];
  const here = designing.length ? designing : bound.filter((a) => modesOf(a).includes(mode));
  return (here.length ? here : bound.filter((a) => design || a.group !== 'design')).map((a) => a.id as ActionId);
}

/** Keys that cannot be bound, with the reason. */
export const RESERVED_KEYS: Readonly<Record<string, string>> = {
  Escape: 'Esc releases the mouse and cancels; the browser keeps it',
  Tab: 'Tab moves between buttons and fields',
  F5: 'the browser reloads the page with F5',
  F11: 'the browser uses F11 for full screen',
  F12: 'the browser opens its developer tools with F12',
  MetaLeft: 'the system uses this key',
  MetaRight: 'the system uses this key',
  OSLeft: 'the system uses this key',
  OSRight: 'the system uses this key',
  ContextMenu: 'the system uses this key',
  ControlLeft: 'Ctrl with W, T, N or R closes, opens or reloads browser tabs',
  ControlRight: 'Ctrl with W, T, N or R closes, opens or reloads browser tabs',
  AltLeft: 'Alt opens browser menus',
  AltRight: 'Alt opens browser menus',
};

/** Why a key cannot be bound (undefined when it can). */
export function refuseKey(b: Bindings, code: string, mods: { ctrl?: boolean; alt?: boolean; meta?: boolean } = {}): string | undefined {
  if (!code || code === 'Unidentified') return 'the browser does not tell which key this is';
  const reserved = RESERVED_KEYS[code];
  if (reserved) return reserved;
  if (mods.ctrl || mods.alt || mods.meta) return 'combinations with Ctrl, Alt or the system key cannot be bound (the browser uses many of them, such as Ctrl+W)';
  const fixed = SPECS.find((a) => a.fixed && b[a.id as ActionId].keys.includes(code));
  if (fixed) return `${keyName(code)} is kept for: ${fixed.label}`;
  return undefined;
}

const KEY_NAMES: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Space: 'Space',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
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
  Backspace: 'Backspace',
  Delete: 'Del',
  Insert: 'Ins',
  CapsLock: 'Caps Lock',
  NumpadEnter: 'Num Enter',
};

/**
 * A short name for a key code: the layout's character where the browser tells
 * it (`layout`, from `navigator.keyboard.getLayoutMap()`), else the US layout's.
 * `short` merges left and right Shift ("Shift").
 */
export function keyName(code: string, layout?: ReadonlyMap<string, string>, short = false): string {
  if (short && (code === 'ShiftLeft' || code === 'ShiftRight')) return 'Shift';
  const printable = /^(Key[A-Z]|Digit\d|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|IntlBackslash|Minus|Equal|Backquote)$/.test(code);
  const local = printable ? layout?.get(code)?.trim() : undefined;
  if (local) return local.toUpperCase();
  const known = KEY_NAMES[code];
  if (known) return known;
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(code);
  if (m) return (m[1] ?? m[2])!;
  return code.replace(/^Numpad/, 'Num ');
}

/** The keys of an action as display groups: an axis gives one pair per slot ("W S", "A D"), others one name per key (merged names once). */
export function keyChips(b: Bindings, id: ActionId, layout?: ReadonlyMap<string, string>): string[][] {
  const { keys, neg } = b[id];
  const name = (k: string) => keyName(k, layout, true);
  const spec = actionSpec(id);
  if (spec.kind === 'axis') {
    // left before right ("A D"), otherwise the positive way first ("W S", "I K")
    const leftFirst = spec.pos === 'right';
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

/** Standard-mapping names: Xbox, then PlayStation. */
const BUTTON_NAMES: readonly (readonly [string, string])[] = [
  ['A', 'Cross'],
  ['B', 'Circle'],
  ['X', 'Square'],
  ['Y', 'Triangle'],
  ['LB', 'L1'],
  ['RB', 'R1'],
  ['LT', 'L2'],
  ['RT', 'R2'],
  ['View', 'Share / Create'],
  ['Menu', 'Options'],
  ['Left stick click', 'L3'],
  ['Right stick click', 'R3'],
  ['D-pad ↑', 'D-pad ↑'],
  ['D-pad ↓', 'D-pad ↓'],
  ['D-pad ←', 'D-pad ←'],
  ['D-pad →', 'D-pad →'],
  ['Home', 'PS'],
];
const AXIS_NAMES = ['Left stick X', 'Left stick Y', 'Right stick X', 'Right stick Y'];
const HALF_NAMES = [
  ['Left stick ←', 'Left stick →'],
  ['Left stick ↑', 'Left stick ↓'],
  ['Right stick ←', 'Right stick →'],
  ['Right stick ↑', 'Right stick ↓'],
];

export function buttonName(index: number, playStation = false): string {
  const n = BUTTON_NAMES[index];
  return n ? n[playStation ? 1 : 0] : `Button ${index}`;
}

/** A display name for a pad input or source: "RT", "Left stick ↑", "Right stick Y (inverted)". `both` adds the PlayStation name ("A / Cross"). */
export function padName(r: PadRef, both = false): string {
  if (r.type === 'button') {
    const x = buttonName(r.index);
    const ps = buttonName(r.index, true);
    return both && ps !== x ? `${x} / ${ps}` : x;
  }
  if (r.dir) return HALF_NAMES[r.index]?.[r.dir > 0 ? 1 : 0] ?? `Axis ${r.index} ${r.dir > 0 ? '+' : '−'}`;
  return AXIS_NAMES[r.index] ?? `Axis ${r.index}`;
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
