/**
 * The area of the race list's "This area" box: the part of the map on screen. It follows the player's moves of the map
 * once the view stands still, but not the game's own (the map shows a picked race): those must not change the list.
 */

/** The map on screen: its middle (world coordinates), the zoom (m per pixel) and its size in pixels. */
export interface AreaView {
  x: number;
  z: number;
  mpp: number;
  width: number;
  height: number;
}

/** A box in world coordinates. */
export interface Area {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** How long the view must stand still, ms: a little less than the time between two drawings of a map at rest (250 ms, map-screen.ts), so the first of them counts. */
const STILL_MS = 200;

const boxOf = (v: AreaView): Area => ({ minX: v.x - (v.width / 2) * v.mpp, minZ: v.z - (v.height / 2) * v.mpp, maxX: v.x + (v.width / 2) * v.mpp, maxZ: v.z + (v.height / 2) * v.mpp });

export class RaceArea {
  /** The area of the list; undefined until the map is drawn. */
  box: Area | undefined;
  /** The view that the last drawing showed. */
  private view: AreaView | undefined;
  /** When the player's last move was seen, while the area does not follow it yet. */
  private movedAt: number | undefined;
  /** The game moves the map itself: the next drawing shows where to. */
  private ownMove = false;
  /** The view is where the game moved it: the area stays until the player moves the map. */
  private held = false;

  /** The game moves the map now, before the next drawing. */
  keep(): void {
    this.ownMove = true;
    this.movedAt = undefined;
  }

  /** The area is what the map shows now. */
  take(): void {
    // a move of the game that is not drawn yet: from the next drawing
    this.box = this.view && !this.ownMove ? boxOf(this.view) : undefined;
    this.movedAt = undefined;
    this.ownMove = this.held = false;
  }

  /** The map opens at a new place: the area comes with the first drawing. */
  reset(): void {
    this.view = undefined;
    this.take();
  }

  /** The map is drawn at time `now`, ms; true when the area changed. */
  seen(view: AreaView, now: number): boolean {
    const last = this.view;
    const own = this.ownMove;
    this.ownMove = false;
    if (!last || !this.box) {
      this.view = view;
      this.take();
      return true;
    }
    // less than half a pixel is no move
    const moved = Math.max(Math.abs(view.x - last.x), Math.abs(view.z - last.z)) > view.mpp / 2 || Math.abs(view.mpp / last.mpp - 1) > 1e-6;
    const resized = view.width !== last.width || view.height !== last.height;
    if (moved || resized) this.view = view;
    if (own) {
      this.held = true;
      return false;
    }
    if (moved) this.held = false;
    if (moved || (resized && !this.held)) this.movedAt = now;
    if (this.movedAt === undefined || now - this.movedAt < STILL_MS) return false;
    this.take();
    return true;
  }
}
