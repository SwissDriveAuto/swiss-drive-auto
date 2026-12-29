/**
 * What each person on the split screen has beside their speed: their own minimap, with a dot or an arrow and the distance
 * for everybody else (minimap.ts), or in its place only the arrows and the distances when the settings have it off; and
 * their place in words. In its own element for each part, so that the speeds (split-display.ts) and the displays of a
 * race do not know it.
 */
import { FLY_MAP_RANGE } from './game-displays.ts';
import { seatFlies, seatPosition, seatYaw, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { DRIVE_MAP_RANGE } from './drive-hud.ts';
import { LocationTracker, type AddressTiles } from './location.ts';
import type { LocationHud } from './location-hud.ts';
import { bearingTo, Minimap } from './minimap.ts';
import { peopleOf, personColour } from './people.ts';
import type { Navigation } from './navigation.ts';
import { formatDistance } from './route.ts';
import type { Options } from './settings.ts';
import type { Part } from './split-layout.ts';

/** From the bottom and the right of a part to its minimap, px. */
export const MAP_EDGE = { right: 12, bottom: 40 };

/** The size of the minimap in a part, px. */
export const mapSize = ({ width, height }: Pick<Part, 'width' | 'height'>): number => Math.round(Math.min(170, Math.max(96, Math.min(width, height) * 0.26)));

/** Somebody else without a minimap: an arrow and the distance in its place. */
interface Other {
  pointer: HTMLElement;
  distance: HTMLElement;
}

interface Guide {
  list: HTMLElement;
  others: Other[];
  place: HTMLElement;
  minimap: Minimap;
  address?: { tiles: AddressTiles; tracker: LocationTracker };
}

export interface SplitGuidesHost {
  container: HTMLElement;
  game: Pick<GameState, 'seats' | 'races' | 'addressTiles'>;
  /** The destination and the route of the person in a seat. */
  navOf(seat: number): Pick<Navigation, 'minimapRoute'> | undefined;
  options(): Pick<Options, 'minimap' | 'showAddress'>;
  /** The minimap of one player, for the national border. */
  minimap: Minimap;
  locationHud: Pick<LocationHud, 'tunnelAt'>;
  /** Metres above the ground of who is in the air. */
  height(seat: Seat): number;
}

export function makeSplitGuides({ container, game, navOf, options, minimap, locationHud, height }: SplitGuidesHost) {
  const root = Object.assign(document.createElement('div'), { id: 'split-guides' });
  container.append(root);
  let parts: readonly Part[] = [];
  let guides: Guide[] = [];
  /** The person whose minimap is drawn in this frame: one after the other. */
  let turn = 0;

  const add = (parent: HTMLElement, tag: string, className: string): HTMLElement => {
    const e = Object.assign(document.createElement(tag), { className });
    parent.append(e);
    return e;
  };

  function makeGuide(part: Part, i: number): Guide {
    const el = add(root, 'div', 'split-guide');
    el.style.setProperty('--person', personColour(i));
    Object.assign(el.style, { left: `${part.x}px`, top: `${part.y}px`, width: `${part.width}px`, height: `${part.height}px` });
    const map = mapSize(part);
    const list = add(el, 'div', 'panel split-others');
    Object.assign(list.style, { right: `${MAP_EDGE.right}px`, bottom: `${MAP_EDGE.bottom}px` });
    const others = parts.map((_, other): Other => {
      const e = add(list, 'div', 'split-other');
      e.style.setProperty('--person', personColour(other));
      e.hidden = other === i;
      return { pointer: add(e, 'span', 'split-other-pointer'), distance: add(e, 'span', 'split-other-distance') };
    });
    const place = add(el, 'div', 'panel split-place-name');
    place.hidden = true;
    const canvas = add(el, 'canvas', 'split-map') as HTMLCanvasElement;
    Object.assign(canvas.style, { width: `${map}px`, height: `${map}px`, right: `${MAP_EDGE.right}px`, bottom: `${MAP_EDGE.bottom}px` });
    return { list, others, place, minimap: new Minimap(canvas) };
  }

  /** Where all others are, seen from the direction of the vehicle in seat `i`. */
  function pointToOthers({ others }: Guide, i: number): void {
    const people = peopleOf(game.seats);
    const own = people[i]!;
    others.forEach((other, j) => {
      const to = people[j];
      if (j === i || !to) return;
      other.pointer.style.transform = `rotate(${bearingTo(own, to).angle.toFixed(2)}rad)`;
      const text = formatDistance(Math.hypot(to.x - own.x, to.z - own.z));
      if (other.distance.textContent !== text) other.distance.textContent = text;
    });
  }

  /** The place of `seat` in words, as the location line has it. */
  function namePlace(guide: Guide, seat: Seat, now: number, on: boolean): void {
    const tiles = on ? game.addressTiles : undefined;
    let text = '';
    if (tiles) {
      if (guide.address?.tiles !== tiles) guide.address = { tiles, tracker: new LocationTracker(tiles) };
      const { x, y, z } = seatPosition(seat);
      const flies = seatFlies(seat);
      guide.address.tracker.update(now, { x, z, driving: !flies, aboveGround: flies ? height(seat) : 0 });
      text = [locationHud.tunnelAt?.(x, y + 1, z), guide.address.tracker.text].filter(Boolean).join(' · ');
    }
    if (guide.place.textContent !== text) guide.place.textContent = text;
    guide.place.hidden = !text;
  }

  function drawMap(guide: Guide, i: number, now: number): void {
    const seat = game.seats[i]!;
    const { driving } = seat;
    if (!driving) return;
    const flies = seatFlies(seat);
    const { x, z } = flies ? seatPosition(seat) : driving.vehicle.drawn.position;
    const route = navOf(i)?.minimapRoute;
    guide.minimap.border = minimap.border;
    guide.minimap.draw(
      { x, z, yaw: flies ? seatYaw(seat) : driving.vehicle.drawn.yaw, range: flies ? FLY_MAP_RANGE : DRIVE_MAP_RANGE, colour: personColour(i) },
      {
        roads: driving.world.roads,
        ...(route ? { route } : {}),
        starts: game.races?.startsNear({ x, z }) ?? [],
        people: peopleOf(game.seats).filter((_, other) => other !== i),
      },
      now / 1000,
    );
  }

  return {
    /** Per frame, once everybody and their cameras are at their new places (one part: nothing). */
    update(shown: readonly Part[], now: number): void {
      if (shown !== parts) {
        parts = shown.length > 1 ? shown : [];
        root.replaceChildren();
        guides = parts.map(makeGuide);
        parts = shown;
      }
      if (!guides.length) return;
      const o = options();
      turn = (turn + 1) % guides.length;
      guides.forEach((guide, i) => {
        const seat = game.seats[i];
        if (!seat) return;
        namePlace(guide, seat, now, o.showAddress);
        guide.minimap.visible = o.minimap;
        guide.list.hidden = o.minimap;
        if (!o.minimap) pointToOthers(guide, i);
        if (o.minimap && i === turn) drawMap(guide, i, now);
      });
    },
  };
}
