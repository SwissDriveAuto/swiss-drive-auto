/**
 * What each player on the split screen drives: the kind of vehicle, a model of car and of motorbike, and a colour for
 * each kind. The first player has the settings of the game for one player. Every further place has values of its own,
 * saved in the browser beside the settings. No page here, tested under `node:test`.
 */
import { colourName } from './colour-choice.ts';
import { t, type EngineKey } from './locale.ts';
import { BIKE_LOOKS, CAR_LOOKS, chosenVehicle, MODEL_COLOUR, readOptions, VEHICLE_CHOICES, type Options, type SettingsStorage } from './settings.ts';
import { SPLIT_VEHICLES_KEY } from './storage-keys.ts';
import type { VehicleKind } from './vehicle.ts';
import type { VehicleList } from './vehicle-list.ts';
import { otherPaint, paintOf, type PaintOption } from './vehicle-paint.ts';
import { colourOf, VEHICLE_COLOURS } from './web-colours.ts';

const VERSION = 1;
const KEYS = ['vehicle', 'carModel', 'bikeModel', 'carPaint', 'bikePaint', 'kartPaint'] as const satisfies readonly (keyof Options)[];
export type VehicleChoice = Pick<Options, (typeof KEYS)[number]>;
export type ModelOption = 'carModel' | 'bikeModel';

export const VEHICLE_NAMES = { car: 'settings.option.vehicle.choice.car', bike: 'settings.option.vehicle.choice.motorbike', kart: 'settings.option.vehicle.choice.kart' } as const satisfies Record<VehicleKind, EngineKey>;
const MODEL_OF = { car: 'carModel', bike: 'bikeModel', kart: undefined } as const satisfies Record<VehicleKind, ModelOption | undefined>;
const PAINT_OF = { car: 'carPaint', bike: 'bikePaint', kart: 'kartPaint' } as const satisfies Record<VehicleKind, PaintOption>;

/** The models that can be chosen, by id, with their names: the built-in ones, those `added` from files, and the chosen one also when it is not there now. */
export function modelNames(key: ModelOption, chosen: string, added: readonly { id: string; name: string }[]): Map<string, string> {
  const own: readonly string[] = key === 'carModel' ? CAR_LOOKS : BIKE_LOOKS;
  const all = new Map([...own.map((id): [string, string] => [id, t(`settings.option.${key}.choice.${id}` as EngineKey)]), ...added.map((v): [string, string] => [v.id, v.name])]);
  if (!all.has(chosen)) all.set(chosen, t('settings.option.vehicleMissing', { name: chosen }));
  return all;
}

export type ChoiceRowId = 'vehicle' | 'model' | 'colour';
/** A line of what a player can choose. */
export interface ChoiceRow {
  id: ChoiceRowId;
  label: string;
  value: string;
  /** The colour to show beside its name. */
  colour?: number;
}

export interface SplitChoicesHost {
  storage: SettingsStorage | undefined;
  /** The settings of the game now. */
  options(): Options;
  vehicles: Pick<VehicleList, 'of' | 'paint'>;
  /** Puts a change of the first player into the settings. */
  saveFirst(change: Partial<VehicleChoice>): void;
  /** Shows the choice of the player in this place on their vehicle, if they have one. */
  show(place: number): void;
}

export class SplitChoices {
  private readonly host: SplitChoicesHost;
  /** What was saved for each place, as it was read. */
  private readonly saved = new Map<number, unknown>();
  /** What the further players drive while they play. */
  private readonly playing = new Map<number, VehicleChoice>();

  constructor(host: SplitChoicesHost) {
    this.host = host;
    try {
      const data = JSON.parse(host.storage?.getItem(SPLIT_VEHICLES_KEY) ?? 'null') as { version?: unknown; players?: unknown } | null;
      if (data?.version !== VERSION || typeof data.players !== 'object') return;
      for (const [number, choice] of Object.entries(data.players ?? {})) if (/^[2-9]$/.test(number)) this.saved.set(Number(number) - 1, choice);
    } catch {
      // not readable, or the browser blocks it: everybody starts with the defaults
    }
  }

  /** What the player in this place (0: the first) drives. Who has never chosen starts with the vehicles of the first player in other colours. */
  of(place: number): VehicleChoice {
    if (place <= 0) return readOptions(this.host.options(), KEYS);
    const now = this.playing.get(place);
    if (now) return now;
    const before = this.of(place - 1);
    const paint = (key: PaintOption) => otherPaint(paintOf(key, before, this.host.vehicles.paint(key, before)));
    return readOptions(this.saved.get(place), KEYS, { ...this.of(0), carPaint: paint('carPaint'), bikePaint: paint('bikePaint'), kartPaint: paint('kartPaint') });
  }

  kind(place: number): VehicleKind {
    return chosenVehicle(this.of(place));
  }

  /** Changes the choice of a place, remembers it and shows it. */
  change(place: number, change: Partial<VehicleChoice>): void {
    if (place <= 0) return this.host.saveFirst(change);
    const choice = { ...this.of(place), ...change };
    this.saved.set(place, choice);
    if (this.playing.has(place)) this.playing.set(place, choice);
    try {
      this.host.storage?.setItem(SPLIT_VEHICLES_KEY, JSON.stringify({ version: VERSION, players: Object.fromEntries([...this.saved].map(([p, choice]) => [p + 1, choice])) }));
    } catch {
      // storage full or blocked: it holds for this visit
    }
    this.host.show(place);
  }

  setKind(place: number, kind: VehicleKind): void {
    if (this.kind(place) !== kind) this.change(place, { vehicle: VEHICLE_CHOICES.indexOf(kind) });
  }

  /** The player in this place plays from now on (`on`), or no more: meanwhile a change of the first one does not change their vehicle. */
  play(place: number, on: boolean): void {
    if (on) this.playing.set(place, this.of(place));
    else this.playing.delete(place);
  }

  private models(key: ModelOption, chosen: string): Map<string, string> {
    return modelNames(key, chosen, this.host.vehicles.of(key === 'carModel' ? 'car' : 'bike'));
  }

  /** What the player in this place can choose now: no model where there is only one. */
  rows(place: number): ChoiceRow[] {
    const c = this.of(place);
    const kind = chosenVehicle(c);
    const model = MODEL_OF[kind];
    const names = model && this.models(model, c[model]);
    const key = PAINT_OF[kind];
    const own = c[key] === MODEL_COLOUR;
    const colour = paintOf(key, c, this.host.vehicles.paint(key, c));
    return [
      { id: 'vehicle', label: t('game.split.kind'), value: t(VEHICLE_NAMES[kind]) },
      ...(model && names!.size > 1 ? [{ id: 'model', label: t('game.split.model'), value: names!.get(c[model])! } as const] : []),
      { id: 'colour', label: t('game.split.colour'), value: own ? t('settings.colour.model') : colourName(colour), colour },
    ];
  }

  /** The next one (`by` 1) or the one before of a row, round and round. */
  step(place: number, row: ChoiceRowId, by: 1 | -1): void {
    const c = this.of(place);
    const kind = chosenVehicle(c);
    if (row === 'vehicle') return this.change(place, { vehicle: next(VEHICLE_CHOICES.map((_, i) => i), VEHICLE_CHOICES.indexOf(kind), by) });
    const model = MODEL_OF[kind];
    if (row === 'colour') this.change(place, { [PAINT_OF[kind]]: next([MODEL_COLOUR, ...VEHICLE_COLOURS.map(colourOf)], c[PAINT_OF[kind]], by) });
    else if (model) this.change(place, { [model]: next([...this.models(model, c[model]).keys()], c[model], by) });
  }
}

/** The entry of `list` after or before `now`; for one that is not in it, the first or the last. */
function next<T>(list: readonly T[], now: T, by: 1 | -1): T {
  const at = list.indexOf(now);
  return at < 0 ? list.at(by > 0 ? 0 : -1)! : list[(at + by + list.length) % list.length]!;
}
