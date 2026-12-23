/**
 * Editing a race (pure): the operations both designers (the 2D map and the
 * 3D world) use, with the selection, the width inherit rule and undo / redo
 * for the session.
 *
 * Inherit rule: a new checkpoint takes the width of the checkpoint created
 * before it as that one is now: a custom width, or none (the race default).
 * Setting that one back to the race default ("use race default") ends the
 * custom width for the ones created after it.
 */
import { isNumberField } from './number-field.ts';
import { GATE_TONES, LIMITS, raceProblem, runGates, type Gate, type GateTone, type Pose, type RaceDoc, type RaceKind, type RaceProblem } from './race-model.ts';
import { DEFAULT_RAMP, RAMP_LIMITS, type Ramp } from './ramp.ts';
import { rampLeg, type LegDeps } from './race-approach.ts';
import { t } from './locale.ts';

export type Selection = { kind: 'start' } | { kind: 'finish' } | { kind: 'checkpoint'; index: number } | { kind: 'ramp'; index: number };

const clamp = (v: number, lim: { min: number; max: number }) => Math.min(lim.max, Math.max(lim.min, v));
const round = (v: number, step: number) => Math.round(v / step) * step;
/** Positions are kept to the centimetre, angles to a thousandth of a radian. */
const tidyPose = <T extends Pose>(p: T): T => ({ ...p, x: round(p.x, 0.01), z: round(p.z, 0.01), yaw: round(Math.atan2(Math.sin(p.yaw), Math.cos(p.yaw)), 0.001) });

/**
 * Turns the start round (180°, so it stays along its street) when it faces away from the gate after it: the first
 * checkpoint, else a sprint's finish. A start clicked on a road takes one of the road's two directions; this picks the
 * one towards the course. Forward is (−sin yaw, −cos yaw). Gates closer than a metre say nothing about the way.
 */
/** Where the start and the gate after it are (`faceNextGate`), as a key that changes when either is placed or moved. */
function startAndNext(r: RaceDoc): string {
  const g = r.checkpoints[0] ?? (r.kind === 'sprint' ? r.finish : undefined);
  return JSON.stringify([r.start?.x, r.start?.z, g?.x, g?.z]);
}

export function faceNextGate(r: RaceDoc): void {
  const s = r.start;
  const g = r.checkpoints[0] ?? (r.kind === 'sprint' ? r.finish : undefined);
  if (!s || !g) return;
  const dx = g.x - s.x;
  const dz = g.z - s.z;
  if (Math.hypot(dx, dz) < 1) return;
  if (-Math.sin(s.yaw) * dx - Math.cos(s.yaw) * dz < 0) Object.assign(s, tidyPose({ ...s, yaw: s.yaw + Math.PI }));
}

interface Snapshot {
  race: string;
  selection: Selection | undefined;
  lastCreated: number | undefined;
}

const MAX_UNDO = 200;

export class RaceEditor {
  race: RaceDoc;
  selection: Selection | undefined;
  /** Index of the checkpoint created last (the inherit source), kept through reorders and deletes. */
  lastCreated: number | undefined;
  /** Edited since the last `markSaved`. */
  dirty = false;
  /** The race has no name of the player's yet: it takes the automatic one (race-naming.ts) as its start and finish are placed. */
  autoName = false;
  /** Called after every change (an edit, undo, redo, a new selection). */
  onChange: (() => void) | undefined;
  private readonly undoStack: Snapshot[] = [];
  private readonly redoStack: Snapshot[] = [];
  private readonly now: () => Date;

  constructor(race: RaceDoc, now: () => Date = () => new Date()) {
    this.race = structuredClone(race);
    this.now = now;
    this.lastCreated = race.checkpoints.length ? race.checkpoints.length - 1 : undefined;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** The width a new checkpoint gets now: undefined is the race default. */
  get inheritedWidth(): number | undefined {
    return this.lastCreated === undefined ? undefined : this.race.checkpoints[this.lastCreated]?.width;
  }

  private snapshot(): Snapshot {
    return { race: JSON.stringify(this.race), selection: this.selection && { ...this.selection }, lastCreated: this.lastCreated };
  }

  private restore(s: Snapshot): void {
    this.race = JSON.parse(s.race) as RaceDoc;
    this.selection = s.selection;
    this.lastCreated = s.lastCreated;
  }

  /** Runs one edit as an undo step. */
  private edit(fn: (r: RaceDoc) => void, opts: { turn?: boolean } = {}): void {
    const before = this.snapshot();
    const ends = startAndNext(this.race);
    fn(this.race);
    // only when the start or the gate after it is placed or moved: a rename or a colour keeps a heading set by hand
    if (!opts.turn && startAndNext(this.race) !== ends) faceNextGate(this.race);
    if (JSON.stringify(this.race) === before.race && before.lastCreated === this.lastCreated) {
      this.changed();
      return;
    }
    this.race.updated = this.now().toISOString();
    this.undoStack.push(before);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack.length = 0;
    this.dirty = true;
    this.changed();
  }

  private changed(): void {
    this.onChange?.();
  }

  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.redoStack.push(this.snapshot());
    this.restore(s);
    this.dirty = true;
    this.changed();
    return true;
  }

  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.undoStack.push(this.snapshot());
    this.restore(s);
    this.dirty = true;
    this.changed();
    return true;
  }

  markSaved(): void {
    this.dirty = false;
  }

  select(s: Selection | undefined): void {
    this.selection = s && this.exists(s) ? s : undefined;
    this.changed();
  }

  private exists(s: Selection): boolean {
    const r = this.race;
    if (s.kind === 'start') return !!r.start;
    if (s.kind === 'finish') return !!r.finish;
    if (s.kind === 'checkpoint') return s.index >= 0 && s.index < r.checkpoints.length;
    return s.index >= 0 && s.index < r.ramps.length;
  }

  /** Everything selectable in order: start, checkpoints, finish, ramps. */
  items(): Selection[] {
    return raceItems(this.race);
  }

  /** Selects the next (+1) or previous (−1) item, wrapping round. */
  step(dir: 1 | -1): void {
    const items = this.items();
    if (!items.length) return this.select(undefined);
    const cur = this.selection ? items.findIndex((s) => sameSelection(s, this.selection!)) : -1;
    const i = cur < 0 ? (dir > 0 ? 0 : items.length - 1) : (cur + dir + items.length) % items.length;
    this.select(items[i]);
  }

  /** Selects the first or the last item in the race order. */
  stepToEnd(end: 'first' | 'last'): void {
    this.select(this.items().at(end === 'first' ? 0 : -1));
  }

  /** The pose of a selection (undefined when it does not exist). */
  pose(s: Selection | undefined = this.selection): (Pose & { width?: number }) | undefined {
    return s && itemPose(this.race, s);
  }

  // ---------------------------------------------------------------- race settings

  rename(name: string): void {
    const n = name.trim().slice(0, LIMITS.name);
    if (!n) return;
    this.autoName = false;
    this.edit((r) => (r.name = n));
  }

  /** The automatic name: changed without an undo step (undoing the start brings the old name back with it). */
  setAutoName(name: string): void {
    const n = name.trim().slice(0, LIMITS.name);
    if (!n || n === this.race.name) return;
    this.race.name = n;
    this.dirty = true;
    this.changed();
  }

  setKind(kind: RaceKind): void {
    this.edit((r) => {
      r.kind = kind;
      if (kind === 'sprint') r.laps = 1;
      else r.laps = Math.max(r.laps, 2);
    });
  }

  setLaps(laps: number): void {
    if (!Number.isFinite(laps)) return;
    this.edit((r) => (r.laps = r.kind === 'circuit' ? Math.round(clamp(laps, LIMITS.laps)) : 1));
  }

  setDefaultWidth(w: number): void {
    if (!Number.isFinite(w)) return;
    this.edit((r) => (r.gateWidth = round(clamp(w, LIMITS.gateWidth), 0.1)));
  }

  setShowRamps(on: boolean): void {
    this.edit((r) => (r.showRamps = on));
  }

  // ---------------------------------------------------------------- gates

  /** Adds a checkpoint at `pose` (at the end, or before `at`), with the inherited width; selects it. */
  addCheckpoint(pose: Pose, at?: number): void {
    this.edit((r) => {
      const width = this.inheritedWidth;
      const g: Gate = tidyPose({ x: pose.x, z: pose.z, yaw: pose.yaw });
      if (width !== undefined) g.width = width;
      const i = at === undefined ? r.checkpoints.length : Math.max(0, Math.min(r.checkpoints.length, at));
      r.checkpoints.splice(i, 0, g);
      this.lastCreated = i;
      this.selection = { kind: 'checkpoint', index: i };
    });
  }

  /**
   * Where a new checkpoint goes in the order (its index): right after the
   * selected checkpoint, first when the start is selected, else at the end.
   */
  get insertIndex(): number {
    const s = this.selection;
    if (s?.kind === 'checkpoint' && this.exists(s)) return s.index + 1;
    if (s?.kind === 'start') return 0;
    return this.race.checkpoints.length;
  }

  /** Where a new checkpoint goes, in words ("checkpoint 10, after checkpoint 9"). */
  get insertText(): string {
    const i = this.insertIndex;
    const n = this.race.checkpoints.length;
    if (i === n) return n ? t('races.insert.end', { n: i + 1, last: n }) : t('races.insert.first', { n: i + 1 });
    return i === 0 ? t('races.insert.afterStart', { n: i + 1 }) : t('races.insert.after', { n: i + 1, prev: i });
  }

  /** The gate a new checkpoint follows (the one before it in the order, else the start). */
  get insertAfterPose(): Pose | undefined {
    const i = this.insertIndex;
    return i > 0 ? this.race.checkpoints[i - 1] : this.race.start;
  }

  /** Adds a checkpoint at `pose` where `insertIndex` says; selects it. */
  addCheckpointHere(pose: Pose): void {
    this.addCheckpoint(pose, this.insertIndex);
  }

  /** Inserts a checkpoint between checkpoint `index` and the one after it, at `pose` (default: half way). */
  insertAfter(index: number, pose?: Pose): void {
    const r = this.race;
    const a = r.checkpoints[index];
    if (!a) return;
    const b = r.checkpoints[index + 1] ?? (r.kind === 'sprint' ? r.finish : r.start);
    const p = pose ?? (b ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, yaw: Math.atan2(-(b.x - a.x), -(b.z - a.z)) } : { x: a.x, z: a.z, yaw: a.yaw });
    this.addCheckpoint(p, index + 1);
  }

  setStart(pose: Pose): void {
    this.edit((r) => {
      r.start = tidyPose({ x: pose.x, z: pose.z, yaw: pose.yaw });
      this.selection = { kind: 'start' };
    });
  }

  setFinish(pose: Pose | undefined): void {
    this.edit((r) => {
      if (!pose) {
        delete r.finish;
        if (this.selection?.kind === 'finish') this.selection = undefined;
        return;
      }
      const g: Gate = tidyPose({ x: pose.x, z: pose.z, yaw: pose.yaw });
      if (r.finish?.width !== undefined) g.width = r.finish.width;
      r.finish = g;
      this.selection = { kind: 'finish' };
    });
  }

  /** Moves the selection (or `s`) to (x, z), keeping its heading unless `yaw` is given. */
  move(x: number, z: number, yaw?: number, s: Selection | undefined = this.selection): void {
    if (!s || !this.exists(s)) return;
    const p0 = this.pose(s)!;
    // only turned on the spot (rotate, the turn keys): the player's heading stays, even facing away from the next gate
    const turn = round(x, 0.01) === p0.x && round(z, 0.01) === p0.z;
    this.edit(
      () => {
        const p = this.pose(s)!;
        Object.assign(p, tidyPose({ ...p, x, z, yaw: yaw ?? p.yaw }));
      },
      { turn },
    );
  }

  /** Corrects the place of an item just placed or moved to `from`, as part of that step: also in the steps kept for undo and redo. An item that is elsewhere by now stays. */
  settle(from: Pick<Pose, 'x' | 'z'>, to: Pick<Pose, 'x' | 'z'>): void {
    const [a, b] = [from, to].map(({ x, z }) => ({ x: round(x, 0.01), z: round(z, 0.01) }));
    if (a!.x === b!.x && a!.z === b!.z) return;
    const correct = (r: RaceDoc): boolean => {
      const there = [r.start, ...r.checkpoints, r.finish, ...r.ramps].filter((p) => p?.x === a!.x && p.z === a!.z);
      for (const p of there) Object.assign(p!, b);
      return there.length > 0;
    };
    for (const step of [...this.undoStack, ...this.redoStack]) {
      const race = JSON.parse(step.race) as RaceDoc;
      if (correct(race)) step.race = JSON.stringify(race);
    }
    if (!correct(this.race)) return;
    this.dirty = true;
    this.changed();
  }

  /** Moves by (dx, dz) and turns by `dyaw`. */
  nudge(dx: number, dz: number, dyaw = 0, s: Selection | undefined = this.selection): void {
    const p = this.pose(s);
    if (p) this.move(p.x + dx, p.z + dz, p.yaw + dyaw, s);
  }

  rotate(yaw: number, s: Selection | undefined = this.selection): void {
    const p = this.pose(s);
    if (p) this.move(p.x, p.z, yaw, s);
  }

  /** The width of a gate selection as drawn (its own or the race default); undefined for others. */
  widthOf(s: Selection | undefined = this.selection): number | undefined {
    if (!s || s.kind === 'ramp') return s ? this.race.ramps[s.index]?.width : undefined;
    if (s.kind === 'start') return this.race.start ? this.race.gateWidth : undefined;
    const g = s.kind === 'finish' ? this.race.finish : this.race.checkpoints[s.index];
    return g ? (g.width ?? this.race.gateWidth) : undefined;
  }

  /** Sets a custom width on the selected gate (the start line follows the race default, so it sets that); a ramp's width. */
  setWidth(w: number, s: Selection | undefined = this.selection): void {
    if (!s || !Number.isFinite(w)) return;
    if (s.kind === 'ramp') return this.setRamp(s.index, { width: w });
    if (s.kind === 'start') return this.setDefaultWidth(w);
    this.edit((r) => {
      const g = s.kind === 'finish' ? r.finish : r.checkpoints[s.index];
      if (g) g.width = round(clamp(w, LIMITS.gateWidth), 0.1);
    });
  }

  /** Width ± `step` m. */
  widen(step: number, s: Selection | undefined = this.selection): void {
    const w = this.widthOf(s);
    if (w !== undefined) this.setWidth(w + step, s);
  }

  /** The selected gate follows the race default again. */
  useDefaultWidth(s: Selection | undefined = this.selection): void {
    if (!s || (s.kind !== 'checkpoint' && s.kind !== 'finish')) return;
    this.edit((r) => {
      const g = s.kind === 'finish' ? r.finish : r.checkpoints[s.index];
      if (g) delete g.width;
    });
  }

  /** Colours checkpoint `index` as a warning or a danger; undefined back to the usual yellow. */
  setTone(index: number, tone: GateTone | undefined): void {
    if (!this.race.checkpoints[index] || (tone !== undefined && !GATE_TONES.includes(tone))) return;
    this.edit((r) => {
      const g = r.checkpoints[index]!;
      if (tone) g.tone = tone;
      else delete g.tone;
    });
  }

  /** Moves checkpoint `from` to position `to`. */
  reorder(from: number, to: number): void {
    const n = this.race.checkpoints.length;
    if (from < 0 || from >= n || to < 0 || to >= n || from === to) return;
    this.edit((r) => {
      const [g] = r.checkpoints.splice(from, 1);
      r.checkpoints.splice(to, 0, g!);
      const lc = this.lastCreated;
      if (lc !== undefined) this.lastCreated = lc === from ? to : lc > from && lc <= to ? lc - 1 : lc < from && lc >= to ? lc + 1 : lc;
      this.selection = { kind: 'checkpoint', index: to };
    });
  }

  /** Deletes the selection (or `s`). */
  remove(s: Selection | undefined = this.selection): void {
    if (!s || !this.exists(s)) return;
    this.edit((r) => {
      if (s.kind === 'start') delete r.start;
      else if (s.kind === 'finish') delete r.finish;
      else if (s.kind === 'ramp') r.ramps.splice(s.index, 1);
      else {
        r.checkpoints.splice(s.index, 1);
        const lc = this.lastCreated;
        // the inherit source goes with it: the one before takes its place
        if (lc !== undefined) this.lastCreated = lc === s.index ? (s.index > 0 ? s.index - 1 : r.checkpoints.length ? 0 : undefined) : lc > s.index ? lc - 1 : lc;
      }
      const items = this.items();
      this.selection = s.kind === 'checkpoint' && r.checkpoints.length ? { kind: 'checkpoint', index: Math.min(s.index, r.checkpoints.length - 1) } : s.kind === 'ramp' && r.ramps.length ? { kind: 'ramp', index: Math.min(s.index, r.ramps.length - 1) } : items[0];
    });
  }

  // ---------------------------------------------------------------- ramps

  /** Adds a ramp at `pose` with the settings of the last ramp (or the defaults); selects it. */
  addRamp(pose: Pose): void {
    this.edit((r) => {
      const prev = r.ramps[r.ramps.length - 1];
      const base = prev ? { length: prev.length, width: prev.width, angle: prev.angle, boost: { ...prev.boost } } : structuredClone(DEFAULT_RAMP);
      r.ramps.push({ ...tidyPose({ x: pose.x, z: pose.z, yaw: pose.yaw }), ...base } as Ramp);
      this.selection = { kind: 'ramp', index: r.ramps.length - 1 };
    });
  }

  /** Changes a ramp's size, angle or boost (clamped to the limits). */
  setRamp(index: number, change: Partial<Pick<Ramp, 'length' | 'width' | 'angle' | 'boost'>>): void {
    if (!this.race.ramps[index]) return;
    this.edit((r) => {
      const ramp = r.ramps[index]!;
      if (change.length !== undefined && Number.isFinite(change.length)) ramp.length = round(clamp(change.length, RAMP_LIMITS.length), 0.1);
      if (change.width !== undefined && Number.isFinite(change.width)) ramp.width = round(clamp(change.width, RAMP_LIMITS.width), 0.1);
      if (change.angle !== undefined && Number.isFinite(change.angle)) ramp.angle = round(clamp(change.angle, RAMP_LIMITS.angle), 0.5);
      if (change.boost) {
        const b = change.boost;
        const lim = b.mode === 'off' ? { min: 0, max: 400 } : RAMP_LIMITS.boost[b.mode];
        ramp.boost = { mode: b.mode, value: Number.isFinite(b.value) ? round(clamp(b.value, lim), 1) : ramp.boost.value };
      }
    });
  }
}

/**
 * True when Ctrl/Cmd+Z, Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z is pressed in a number
 * field or a list: these keep no useful undo of their own, so the race
 * editor's undo / redo takes them (text fields such as names keep theirs).
 */
export function editorUndoInField(e: KeyboardEvent): boolean {
  const letter = shortcutLetter(e);
  if (!(e.ctrlKey || e.metaKey) || (letter !== 'z' && letter !== 'y')) return false;
  const t = e.target;
  return isNumberField(t) || t instanceof HTMLSelectElement;
}

/**
 * The letter of a Ctrl / Cmd shortcut as the keyboard layout prints it (Ctrl+Z
 * is undo on a QWERTZ keyboard too, where Z sits where QWERTY has Y); the
 * key's position for layouts without Latin letters (Cyrillic). Game controls
 * keep using positions (bindings.ts); only shortcuts named by a letter use this.
 */
export function shortcutLetter(e: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  const m = /^Key([A-Z])$/.exec(e.code);
  return m ? m[1]!.toLowerCase() : '';
}

export const sameSelection = (a: Selection | undefined, b: Selection | undefined): boolean =>
  !!a && !!b && a.kind === b.kind && ('index' in a ? a.index : -1) === ('index' in b ? b.index : -1);

/** Everything on a race's course in order: start, checkpoints, finish, ramps. */
export const raceItems = (r: RaceDoc): Selection[] => [
  ...(r.start ? [{ kind: 'start' } as const] : []),
  ...r.checkpoints.map((_, index) => ({ kind: 'checkpoint', index }) as const),
  ...(r.finish ? [{ kind: 'finish' } as const] : []),
  ...r.ramps.map((_, index) => ({ kind: 'ramp', index }) as const),
];

/** Where an item of a race stands (undefined when it does not exist). */
export const itemPose = (r: RaceDoc, s: Selection): (Pose & { width?: number }) | undefined =>
  s.kind === 'start' ? r.start : s.kind === 'finish' ? r.finish : s.kind === 'checkpoint' ? r.checkpoints[s.index] : r.ramps[s.index];

/** A label for a selection: "Start", "Checkpoint 3", "Finish", "Ramp 2". */
export function selectionLabel(s: Selection | undefined): string {
  if (!s) return t('races.sel.none');
  if (s.kind === 'start') return t('races.sel.start');
  if (s.kind === 'finish') return t('races.sel.finish');
  return t(s.kind === 'ramp' ? 'races.sel.ramp' : 'races.sel.checkpoint', { n: s.index + 1 });
}

/** A selection named inside a sentence: "checkpoint 3" in English (languages that capitalise nouns keep them). */
export function selectionName(s: Selection | undefined): string {
  if (!s) return t('races.selInline.none');
  if (s.kind === 'start') return t('races.selInline.start');
  if (s.kind === 'finish') return t('races.selInline.finish');
  return t(s.kind === 'ramp' ? 'races.selInline.ramp' : 'races.selInline.checkpoint', { n: s.index + 1 });
}

/** Why a race cannot be driven, in the player's language ('' when it can). */
export const problemText = (r: RaceDoc): string => problemWords(raceProblem(r));
export function problemWords(p: RaceProblem | ''): string {
  return p ? t(({ 'no-start': 'races.problem.noStart', 'circuit-checkpoint': 'races.problem.circuitCheckpoint', 'no-gates': 'races.problem.noGates' } as const)[p]) : '';
}

/**
 * Where "Test from here" drives from for a selection (races.ts `StartOptions`):
 * from the start line with nothing (or the start) selected, from before run
 * gate `from` for a checkpoint or the finish (the gate after the last
 * checkpoint: a circuit's is its line), from behind ramp `ramp`.
 */
export function testFrom(race: RaceDoc, s: Selection | undefined): { from?: number; ramp?: number } {
  if (!s || s.kind === 'start') return {};
  if (s.kind === 'checkpoint') return s.index < race.checkpoints.length ? { from: s.index } : {};
  if (s.kind === 'finish') return race.finish || race.kind === 'circuit' ? { from: race.checkpoints.length } : {};
  return s.index < race.ramps.length ? { ramp: s.index } : {};
}

/** "Test from here": its tooltip naming where it drives from, or why it cannot yet (then `disabled`). */
export function testTip(race: RaceDoc, s: Selection | undefined, deps: LegDeps = {}): { tip: string; disabled: boolean } {
  const problem = problemText(race);
  if (problem) return { tip: t('races.button.testNotYetTip', { problem }), disabled: true };
  const f = testFrom(race, s);
  // a ramp after the finish (a jump at the end) is tested too: no gate follows it
  if (f.ramp !== undefined) return { tip: t(rampLeg(race, f.ramp, deps) === runGates(race).length ? 'races.button.testFromRampAfterTip' : 'races.button.testFromRampTip', { n: f.ramp + 1 }), disabled: false };
  if (f.from === undefined) return { tip: t('races.button.testFromStartTip'), disabled: false };
  if (f.from >= race.checkpoints.length) return { tip: t('races.button.testFromFinishTip'), disabled: false };
  return { tip: t('races.button.testFromCheckpointTip', { n: f.from + 1 }), disabled: false };
}
