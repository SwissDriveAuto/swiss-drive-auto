/**
 * The player's keys and gamepad buttons as text for a host's own screens (public API, viewer/ENGINE.md): a thin layer
 * over the saved settings (settings.ts) and the names the help shows (bindings.ts, controls-help.ts). It needs no
 * running game.
 */
import { ACTIONS, isActionId, keyText, type ActionId } from './bindings.ts';
import { padHintText } from './controls-help.ts';
import { loadSettings, type SettingsStorage } from './settings.ts';

/** The names of the actions a host may ask for. */
export const CONTROL_ACTIONS: readonly ActionId[] = ACTIONS.map((a) => a.id);

export interface ControlTextOptions {
  /** Where the settings are saved: what `startGame` gets as `settingsStorage`. Undefined: the default bindings. */
  storage?: SettingsStorage | undefined;
  /** The gamepad's buttons instead of the keys. */
  gamepad?: boolean | undefined;
  /** The keyboard layout's key names (`readKeyboardLayout`); undefined: the US layout's. */
  layout?: ReadonlyMap<string, string> | undefined;
}

/**
 * The keys of an action ("M", "W S / ↑ ↓") or with `gamepad` its buttons ("RT − LT", "Menu (hold)"), as the player set
 * them, in the active language. '' when the action has none (and for a name that is no action). Never throws.
 */
export function controlText(action: ActionId, { storage, gamepad, layout }: ControlTextOptions = {}): string {
  if (!isActionId(action)) return '';
  const { bindings } = loadSettings(storage).settings;
  return gamepad ? padHintText(bindings, action) : keyText(bindings, action, layout);
}

/** The key names of the keyboard layout, where the browser tells them (Chromium); else undefined. Never rejects. */
export async function readKeyboardLayout(): Promise<ReadonlyMap<string, string> | undefined> {
  try {
    return await (globalThis.navigator as (Navigator & { keyboard?: { getLayoutMap?(): Promise<ReadonlyMap<string, string>> } }) | undefined)?.keyboard?.getLayoutMap?.();
  } catch {
    return undefined;
  }
}
