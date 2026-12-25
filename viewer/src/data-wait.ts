/**
 * What the player reads while map data is on its way: which message (`DataWait`, no DOM) and its panel.
 *
 * | What happens | Message |
 * |---|---|
 * | the vehicle waits for data (also after a refusal, 429, 503 that is tried again) | `loading` |
 * | it has waited for `SLOW_MS` | `slow` |
 * | it waits, and the browser is offline or a file it needs had `NETWORK_ERRORS` network errors in a row | `offline` |
 * | a file it needs is missing or broken for good: the vehicle drives on without it | `missing`, once per file |
 * | it does not wait, but the block ahead is being opened | `loading` with `block` |
 *
 * A message appears after `SHOW_AFTER_MS` and stays for `STAY_MS` at least, so short waits do not flicker.
 */
import { blockPlaces } from './block-names.ts';
import type { LoadFailureReason } from './load-failure.ts';
import { t } from './locale.ts';

export type DataMessageKind = 'loading' | 'slow' | 'offline' | 'missing';

export interface DataMessage {
  kind: DataMessageKind;
  /** The vehicle stands still until the data is there. */
  waiting: boolean;
  /** The id of the map block that is being opened ahead. */
  block?: string;
  /** Why the last try of a file the vehicle waits for failed, if one did. */
  reason?: LoadFailureReason;
}

export const SHOW_AFTER_MS = 400;
export const STAY_MS = 1500;
/** A wait that ended this short ago keeps its message (the next tile of a slow drive follows). */
export const LINGER_MS = 700;
export const SLOW_MS = 15000;
export const MISSING_MS = 6000;
export const NETWORK_ERRORS = 3;

export interface DataWaitInput {
  /** The vehicle waits for data. */
  waiting: boolean;
  /** `navigator.onLine`. */
  online: boolean;
  /** Network errors in a row of the files it waits for (the most of one file). */
  networkErrors: number;
  reason?: LoadFailureReason | undefined;
  /** Files around the vehicle that are missing or broken for good. */
  lost: readonly string[];
  /** The block ahead that is being opened. */
  block?: string | undefined;
}

const same = (a: DataMessage | undefined, b: DataMessage | undefined): boolean => a?.kind === b?.kind && a?.waiting === b?.waiting && a?.block === b?.block && a?.reason === b?.reason;

export class DataWait {
  private waitingSince: number | undefined;
  /** Since when there is something to say, and when there last was. */
  private wantedSince: number | undefined;
  private wantedLast = -Infinity;
  private missingUntil = -Infinity;
  private readonly told = new Set<string>();
  private shown: DataMessage | undefined;
  private shownAt = -Infinity;

  /** The message to show at `now` (ms); the same object while it does not change. */
  update(now: number, input: DataWaitInput): DataMessage | undefined {
    this.waitingSince = input.waiting ? (this.waitingSince ?? now) : undefined;
    // told once the vehicle drives on: while it waits, that is what the player reads
    const lost = input.waiting ? [] : input.lost.filter((f) => !this.told.has(f));
    for (const f of lost) this.told.add(f);
    if (lost.length) this.missingUntil = now + MISSING_MS;
    const wanted = this.wanted(now, input);
    if (wanted) {
      this.wantedSince ??= now;
      this.wantedLast = now;
    } else if (now - this.wantedLast >= LINGER_MS) this.wantedSince = undefined;
    if (same(wanted, this.shown)) return this.shown;
    const stays = this.shown && (now - this.shownAt < STAY_MS || (!wanted && now - this.wantedLast < LINGER_MS));
    if (stays) {
      // the same message with another reason is not a new one to read
      if (wanted?.kind === this.shown!.kind && wanted.block === this.shown!.block) this.shown = wanted;
      return this.shown;
    }
    if (wanted && !this.shown && now - this.wantedSince! < SHOW_AFTER_MS) return undefined;
    if (wanted?.kind !== this.shown?.kind || wanted?.block !== this.shown?.block) this.shownAt = now;
    this.shown = wanted;
    return wanted;
  }

  /** Nothing to say any more (the player left the vehicle, paused or teleports). */
  reset(): void {
    this.waitingSince = this.wantedSince = this.shown = undefined;
    this.wantedLast = this.missingUntil = this.shownAt = -Infinity;
  }

  private wanted(now: number, i: DataWaitInput): DataMessage | undefined {
    if (i.waiting) {
      const kind = !i.online || i.networkErrors >= NETWORK_ERRORS ? 'offline' : now - this.waitingSince! >= SLOW_MS ? 'slow' : 'loading';
      return { kind, waiting: true, ...(i.reason ? { reason: i.reason } : {}) };
    }
    if (now < this.missingUntil) return { kind: 'missing', waiting: false };
    return i.block ? { kind: 'loading', waiting: false, block: i.block } : undefined;
  }
}

/** The engine's own text of a message. */
export function dataMessageText(m: DataMessage): string {
  if (m.kind === 'loading' && m.block) return t('game.dataWait.block', { block: blockPlaces(m.block) });
  return t(`game.dataWait.${m.kind}`);
}

/** The panel `#data-wait`. */
export class DataWaitPanel {
  private readonly el: HTMLElement;
  private readonly text: HTMLElement;
  private readonly retry: HTMLElement;
  private readonly hostText: ((message: DataMessage) => string | undefined) | undefined;
  private readonly wait = new DataWait();
  private shown: DataMessage | undefined;

  /** `hostText`: a host's own text ('' shows nothing; undefined: the engine's). */
  constructor(container: HTMLElement, hostText: ((message: DataMessage) => string | undefined) | undefined, onRetry: () => void, signal: AbortSignal) {
    this.el = container.querySelector<HTMLElement>('#data-wait')!;
    this.text = container.querySelector<HTMLElement>('#data-wait-text')!;
    this.retry = container.querySelector<HTMLElement>('#data-wait-retry')!;
    this.hostText = hostText;
    this.retry.addEventListener('click', onRetry, { signal });
  }

  /** Per frame; without `input` there is nothing to wait for. */
  update(now: number, input: DataWaitInput | undefined): void {
    if (!input) this.wait.reset();
    const m = input && this.wait.update(now, input);
    if (m === this.shown) return;
    this.shown = m;
    const text = m ? this.textOf(m) : '';
    this.el.hidden = !text;
    if (!m || !text) return;
    if (this.text.textContent !== text) this.text.textContent = text;
    this.el.dataset.kind = m.kind;
    // only a failed file can be asked for again
    this.retry.hidden = !m.waiting || m.kind === 'loading' || !m.reason;
  }

  private textOf(m: DataMessage): string {
    try {
      const own = this.hostText?.({ ...m });
      if (own !== undefined) return own;
    } catch (err) {
      console.error('[viewer] dataMessage failed', err);
    }
    return dataMessageText(m);
  }
}
