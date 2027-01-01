/**
 * The teleport of one person on the split screen, while the others go on: with the vehicle onto a road, or in the air for
 * who flies (teleport.ts), behind a loading screen over their own part until the picture there is finished. The world does not
 * hurry for it as it does for the jump of one player (`WorldStreamer.coverView`): that would make the others stutter.
 */
import { coverScreen } from './cover-screen.ts';
import { seatFlies, seatPosition, seatYaw, type Seat } from './game-seat.ts';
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

/** Puts the person beside somebody else; false when there is no room. */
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
  private from: { x: number; y: number; z: number; yaw: number } | undefined;
  /** They were put somewhere in this call of `go`: in the air nothing holds them first. */
  private arrived = false;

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
      // (they stand as long as `busy`)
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
      mode: () => (seatFlies(seat) ? 'fly' : 'drive'),
      player: () => this.pose(),
      hold: (x, y, z, yaw) => {
        this.hold = { x, y, z, yaw };
        // the world loads around the vehicle, or who flies
        if (!seatFlies(seat)) seat.driving!.vehicle.position.set(x, y, z);
        seat.walker!.position.set(x, y, z);
      },
      place: (p) => {
        this.hold = undefined;
        // (back where they were: no place beside anybody, and they read why)
        this.arrived = p.how !== 'back';
        if (!this.arrived || !this.beside?.()) this.put(p.x, p.y, p.z, p.yaw);
        host.placed();
        // (what is seen from here)
        host.watch(true);
      },
      setFlyY: (y) => void (seat.walker!.position.y = y),
      // (the screen says that it loads)
      note: (text) => {
        if (!this.teleporter.holding && !this.arrived) host.say(text, true);
      },
    });
  }

  private pose(): { x: number; y: number; z: number; yaw: number } {
    const { x, y, z } = seatPosition(this.seat);
    return { x, y, z, yaw: seatFlies(this.seat) ? seatYaw(this.seat) : this.seat.driving!.vehicle.yaw };
  }

  /** The vehicle onto the road at (x, z), on a bridge at its height `y`, or who flies to the height `y` there. */
  private put(x: number, y: number | undefined, z: number, yaw: number): void {
    const { walker, desktop, driving } = this.seat;
    if (seatFlies(this.seat)) {
      // (else the train takes them back)
      this.seat.ride = undefined;
      walker!.position.set(x, y ?? 0, z);
      desktop.yaw = yaw;
      return;
    }
    if (y !== undefined) driving!.placeBack(x, y, z, yaw);
    else driving!.placeClear(x, z, yaw);
    walker!.position.copy(driving!.vehicle.position);
    desktop.yaw = desktop.pitch = 0;
  }

  /** On the way: the vehicle stands, and the person can do nothing. */
  get busy(): boolean {
    return this.teleporter.holding || this.wait.waiting;
  }

  /** The screen is over their part. */
  get covered(): boolean {
    return this.shown;
  }

  /** Takes the person to (x, z), or beside somebody there. Resolves with whether they came there, when they are put down. */
  async go(x: number, z: number, label: string, beside?: Beside): Promise<boolean> {
    const pose = this.pose();
    const from = this.from ?? pose;
    const near = Math.hypot(x - pose.x, z - pose.z) <= JUMP_WAIT.near;
    this.beside = beside;
    this.arrived = false;
    const going = this.teleporter.go(x, z, { label, aim: 'ground' });
    if (!this.teleporter.holding && !this.arrived) this.beside = undefined;
    else {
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
    // (the height in the air follows what loads there)
    if (!this.busy) return void (this.teleporter.watching && this.teleporter.update(now));
    const p = this.host.picture();
    this.teleporter.update(now, p?.ready);
    const { x, z } = seatPosition(this.seat);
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
    if (hold && from && back) this.put(from.x, from.y, from.z, from.yaw);
  }

  private end(): void {
    this.hold = this.from = this.beside = undefined;
    this.host.watch(false);
  }
}
