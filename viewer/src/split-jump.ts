/**
 * The teleport of one person on the split screen, while the others drive on: with the vehicle, always onto a road
 * (teleport.ts), behind a loading screen over their own part until the picture there is finished. The world does not
 * hurry for it as it does for the jump of one player (`WorldStreamer.coverView`): that would make the others stutter.
 */
import { coverScreen } from './cover-screen.ts';
import type { Seat } from './game-seat.ts';
import { JUMP_WAIT, JumpWait } from './jump-wait.ts';
import { t } from './locale.ts';
import { TELEPORT, Teleporter, type TeleportHost } from './teleport.ts';

/** The opening of a block is this share of the progress. */
const OPENING_SHARE = 0.25;

export interface SplitJumpHost extends Pick<TeleportHost, 'extent' | 'covers' | 'reaches' | 'ready' | 'ground' | 'bound' | 'queries'> {
  /** Over the part of the person: the screen goes in here. */
  part: HTMLElement;
  /** What the person sees is watched from now on (again), or no longer. */
  watch(on: boolean): void;
  /** How far that picture is; undefined: nothing to wait for. */
  picture(): { ready: boolean; done: number; total: number } | undefined;
  /** The share of the block at (x, z) that is open, 0…1. */
  openShare(x: number, z: number): number;
  say(text: string, always?: boolean): void;
  /** The world hears at once where the person is. */
  reportSoon(): void;
  /** They were put somewhere: no word about an arrival there. */
  placed(): void;
}

/** Puts the vehicle beside somebody else; false when there is no room. */
export type Beside = () => boolean;

export class SplitJump {
  /** Where the person is held while the ground there loads. */
  hold: { x: number; y: number; z: number; yaw: number } | undefined;
  private readonly seat: Seat;
  private readonly host: SplitJumpHost;
  private readonly teleporter: Teleporter;
  private readonly wait: JumpWait;
  private shown = false;
  private far = false;
  private beside: Beside | undefined;
  private from: { x: number; z: number; yaw: number } | undefined;

  constructor(seat: Seat, host: SplitJumpHost) {
    this.seat = seat;
    this.host = host;
    this.wait = new JumpWait({
      open: (label) => {
        this.shown = true;
        const screen = coverScreen(host.part, label ? t('map.teleport.loadingTo', { place: label }) : t('map.teleport.loading'));
        return {
          progress: screen.progress,
          done: () => {
            this.shown = false;
            return screen.done();
          },
        };
      },
      // (their vehicle stands as long as `busy`)
      holdInput: () => () => undefined,
    });
    this.teleporter = new Teleporter({
      extent: host.extent,
      covers: host.covers,
      ...(host.reaches ? { reaches: host.reaches } : {}),
      ready: host.ready,
      ground: host.ground,
      bound: host.bound,
      queries: host.queries,
      mode: () => 'drive',
      player: () => ({ x: this.vehicle.position.x, y: this.vehicle.position.y, z: this.vehicle.position.z, yaw: this.vehicle.yaw }),
      hold: (x, y, z, yaw) => {
        this.hold = { x, y, z, yaw };
        // the world loads around the vehicle
        this.vehicle.position.set(x, y, z);
        seat.walker!.position.set(x, y, z);
      },
      place: (p) => {
        this.hold = undefined;
        if (!this.beside?.()) seat.driving!.placeClear(p.x, p.z, p.yaw);
        seat.walker!.position.copy(this.vehicle.position);
        seat.desktop.yaw = seat.desktop.pitch = 0;
        host.placed();
        // (what is seen from here)
        host.watch(true);
      },
      setFlyY: () => undefined,
      // (the screen says that it loads)
      note: (text) => {
        if (!this.teleporter.holding) host.say(text, true);
      },
    });
  }

  private get vehicle() {
    return this.seat.driving!.vehicle;
  }

  /** On the way: the vehicle stands, and the person can do nothing. */
  get busy(): boolean {
    return this.teleporter.holding || this.wait.waiting;
  }

  /** The screen is over their part. */
  get covered(): boolean {
    return this.shown;
  }

  /** Takes the vehicle to (x, z), or beside somebody there. Resolves with whether it came there, when it stands. */
  async go(x: number, z: number, label: string, beside?: Beside): Promise<boolean> {
    const { position, yaw } = this.vehicle;
    const from = this.from ?? { x: position.x, z: position.z, yaw };
    const near = Math.hypot(x - position.x, z - position.z) <= JUMP_WAIT.near;
    this.beside = undefined;
    const going = this.teleporter.go(x, z, { label, aim: 'ground' });
    if (this.teleporter.holding) {
      this.beside = beside;
      this.from = from;
      this.far = this.teleporter.far;
      this.host.watch(true);
      this.wait.begin(label, performance.now(), this.far ? TELEPORT.farHoldMs + 500 : JUMP_WAIT.maxMs, near ? JUMP_WAIT.nearDelayMs : 0);
      this.host.reportSoon();
    }
    return going;
  }

  /** Per frame, also in a pause. */
  update(now: number): void {
    if (!this.busy) return;
    this.teleporter.update(now);
    const p = this.host.picture();
    const { x, z } = this.vehicle.position;
    const open = this.far ? this.host.openShare(x, z) : 1;
    const files = !p ? 1 : open < 1 || !p.total ? 0 : p.done / p.total;
    this.wait.update(now, !this.teleporter.holding && (p?.ready ?? true), this.far ? OPENING_SHARE * open + (1 - OPENING_SHARE) * files : files);
    if (!this.busy) this.end();
  }

  /** Ends it at once. `back`: who is still held goes back where they were. */
  cancel(back: boolean): void {
    if (!this.busy) return;
    const { hold, from } = this;
    this.teleporter.cancel();
    this.wait.end();
    this.end();
    if (hold && from && back) this.seat.driving?.placeClear(from.x, from.z, from.yaw);
  }

  private end(): void {
    this.hold = this.from = this.beside = undefined;
    this.host.watch(false);
  }
}
