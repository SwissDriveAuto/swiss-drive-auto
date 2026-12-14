/**
 * The location panel at the top left: the location line of a world package
 * with the address layer and the coordinates, each switched on and off in
 * the settings. Updated a few times a second, not every frame.
 */
import type { AddressManifest } from '../../tools/village/world/address-format.ts';
import type { Hud } from './hud.ts';
import { AddressTiles, formatCoordinates, LOCATION_INTERVAL_MS, LocationTracker, type Where } from './location.ts';

/** Where the player is for the panel: the world-frame position (y: the feet or the car, LN02) and how high the eyes are above the ground. */
export interface PanelPlayer extends Where {
  y: number;
}

export class LocationHud {
  private readonly hud: Hud;
  private origin: { e0: number; n0: number } | undefined;
  private tracker: LocationTracker | undefined;
  private last = -Infinity;
  private shown = '';

  constructor(hud: Hud) {
    this.hud = hud;
  }

  /** The package: its origin (for the coordinates) and its address layer, if it has one. */
  setPackage(origin: { e0: number; n0: number } | undefined, address: AddressManifest | undefined, baseUrl: string): void {
    this.origin = origin;
    this.tracker = address ? new LocationTracker(new AddressTiles(address, baseUrl)) : undefined;
  }

  /** Whether the package has an address layer (the line can show anything). */
  get hasAddresses(): boolean {
    return !!this.tracker;
  }

  /** The location line as last shown ('' when off or unknown). */
  get line(): string {
    return this.tracker?.text ?? '';
  }

  update(now: number, show: { coords: boolean; address: boolean }, p: PanelPlayer | undefined): void {
    if (!p) return this.hud.setLocation('', '');
    if (show.address) this.tracker?.update(now, p);
    // a switch takes effect at once, the rest a few times a second
    const which = `${show.coords}${show.address}`;
    if (now - this.last < LOCATION_INTERVAL_MS && which === this.shown) return;
    this.shown = which;
    this.last = now;
    const coords = show.coords && this.origin ? formatCoordinates(this.origin, p.x, p.y, p.z) : '';
    this.hud.setLocation(show.address ? this.line : '', coords);
  }
}
