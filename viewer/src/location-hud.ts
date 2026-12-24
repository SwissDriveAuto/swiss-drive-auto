/**
 * The location panel at the top left: the location line of a world package
 * with the address layer and the coordinates, each switched on and off in
 * the settings. In the house the location line starts with the room's name
 * (rooms.ts), in this panel only: it is not part of `line`, which the map
 * shows too. Updated a few times a second, not every frame.
 */
import type { AddressManifest } from '../../tools/map/world/address-format.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import type { Hud } from './hud.ts';
import type { TileSource } from './world-package.ts';
import { AddressTiles, formatCoordinates, LOCATION_INTERVAL_MS, LocationTracker, type Where } from './location.ts';

/** Where the player is for the panel: the world-frame position (y: the feet or the car, LN02) and how high the eyes are above the ground. */
export interface PanelPlayer extends Where {
  y: number;
}

export class LocationHud {
  private readonly hud: Hud;
  private origin: { e0: number; n0: number } | undefined;
  private projection: LocalFrame | undefined;
  private tracker: LocationTracker | undefined;
  private last = -Infinity;
  private shown = '';
  /** The road tunnel the player is in, by name (world packages with tunnels). */
  tunnelAt: ((x: number, y: number, z: number) => string | undefined) | undefined;
  private tunnel: string | undefined;
  /** The room of the house the player is in, by name ('' in none). */
  roomAt: ((x: number, y: number, z: number) => string) | undefined;

  constructor(hud: Hud) {
    this.hud = hud;
  }

  /** The package: its origin (for the coordinates), its address layer, if it has one, and its own map projection outside Switzerland. */
  setPackage(origin: { e0: number; n0: number } | undefined, address: AddressManifest | undefined, source: TileSource, projection?: LocalFrame): void {
    this.origin = origin;
    this.projection = projection;
    this.tracker = address ? new LocationTracker(new AddressTiles(address, source)) : undefined;
  }

  /** Whether the package has an address layer (the line can show anything). */
  get hasAddresses(): boolean {
    return !!this.tracker;
  }

  /** The location line as last shown ('' when off or unknown); in a road tunnel its name first. */
  get line(): string {
    const text = this.tracker?.text ?? '';
    return this.tunnel ? (text ? `${this.tunnel} · ${text}` : this.tunnel) : text;
  }

  update(now: number, show: { coords: boolean; address: boolean }, p: PanelPlayer | undefined): void {
    if (!p) return this.hud.setLocation('');
    if (show.address) this.tracker?.update(now, p);
    // a switch takes effect at once, the rest a few times a second
    const which = `${show.coords}${show.address}`;
    if (now - this.last < LOCATION_INTERVAL_MS && which === this.shown) return;
    this.shown = which;
    this.last = now;
    this.tunnel = this.tunnelAt?.(p.x, p.y + 1, p.z);
    const coords = show.coords && this.origin ? formatCoordinates(this.origin, p.x, p.y, p.z, this.projection) : undefined;
    const room = p.driving ? '' : (this.roomAt?.(p.x, p.y, p.z) ?? '');
    this.hud.setLocation(show.address ? [room, this.line].filter(Boolean).join(' · ') : '', coords);
  }
}
