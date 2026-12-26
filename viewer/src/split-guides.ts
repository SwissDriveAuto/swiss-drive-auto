/**
 * What each person on the split screen has beside their speed: an arrow to everybody else with the distance, their place
 * in words and their own minimap (the last two when the settings have them on). In its own element for each part, so that
 * the speeds (split-display.ts) and the displays of a race do not know it.
 */
import { Vector3 } from 'three';
import type { Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { newPlace, placeGuide, type GuideFrame } from './guide.ts';
import { DRIVE_MAP_RANGE } from './drive-hud.ts';
import { LocationTracker, type AddressTiles } from './location.ts';
import type { LocationHud } from './location-hud.ts';
import { Minimap } from './minimap.ts';
import { peopleOf, personColour } from './people.ts';
import type { Navigation } from './navigation.ts';
import { formatDistance } from './route.ts';
import type { Options } from './settings.ts';
import type { Part } from './split-layout.ts';

/** The mark floats this high above the middle of a vehicle, m. */
const LIFT = 2.6;
/** Nearer than this, and in the picture, a vehicle needs no mark, m. */
const NEAR = 25;
/** A low part has the race's numbers at the left, and this much of it, or this many pixels, stays free at the top for them. */
const TOP = { px: 150, share: 0.42 };
/** From the bottom and the right of a part to its minimap, px. */
export const MAP_EDGE = { right: 12, bottom: 40 };

/** The size of the minimap in a part, px, and where the arrows may stand: under the numbers of a race, over the minimap and the speed. */
export function guideLayout({ width, height }: Pick<Part, 'width' | 'height'>): { map: number; frame: GuideFrame } {
  const map = Math.round(Math.min(170, Math.max(96, Math.min(width, height) * 0.26)));
  const top = Math.min(TOP.px, height * TOP.share);
  const bottom = Math.max(top + 20, height - MAP_EDGE.bottom - map - 30);
  return { map, frame: { left: 44 / width, right: 1 - 44 / width, top: top / height, bottom: bottom / height } };
}

interface Arrow {
  root: HTMLElement;
  pointer: HTMLElement;
  distance: HTMLElement;
}

interface Guide {
  part: Part;
  frame: GuideFrame;
  arrows: Arrow[];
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
}

export function makeSplitGuides({ container, game, navOf, options, minimap, locationHud }: SplitGuidesHost) {
  const root = Object.assign(document.createElement('div'), { id: 'split-guides' });
  container.append(root);
  let parts: readonly Part[] = [];
  let guides: Guide[] = [];
  /** The person whose minimap is drawn in this frame: one after the other. */
  let turn = 0;
  const at = new Vector3();
  const spot = newPlace();

  const add = (parent: HTMLElement, tag: string, className: string): HTMLElement => {
    const e = Object.assign(document.createElement(tag), { className });
    parent.append(e);
    return e;
  };

  function makeGuide(part: Part, i: number): Guide {
    const el = add(root, 'div', 'split-guide');
    el.style.setProperty('--person', personColour(i));
    Object.assign(el.style, { left: `${part.x}px`, top: `${part.y}px`, width: `${part.width}px`, height: `${part.height}px` });
    const { map, frame } = guideLayout(part);
    const arrows = parts.map((_, other): Arrow => {
      const e = add(el, 'div', 'split-other');
      e.style.setProperty('--person', personColour(other));
      e.hidden = true;
      return { root: e, pointer: add(e, 'span', 'split-other-pointer'), distance: add(e, 'span', 'split-other-distance') };
    });
    const place = add(el, 'div', 'panel split-place-name');
    place.hidden = true;
    const canvas = add(el, 'canvas', 'split-map') as HTMLCanvasElement;
    Object.assign(canvas.style, { width: `${map}px`, height: `${map}px`, right: `${MAP_EDGE.right}px`, bottom: `${MAP_EDGE.bottom}px` });
    return { part, frame, arrows, place, minimap: new Minimap(canvas) };
  }

  /** The arrows of `seat` to all others: over them, or at the edge of the part when they are out of the picture. */
  function pointToOthers({ part, frame, arrows }: Guide, seat: Seat): void {
    const own = seat.driving?.vehicle.drawn.position;
    seat.camera.updateWorldMatrix(true, false);
    arrows.forEach((arrow, i) => {
      const other = game.seats[i];
      const to = other?.driving?.active ? other.driving.vehicle.drawn.position : undefined;
      if (other === seat || !own || !to) return void (arrow.root.hidden = true);
      const metres = own.distanceTo(to);
      at.set(to.x, to.y + LIFT, to.z).applyMatrix4(seat.camera.matrixWorldInverse);
      const p = placeGuide(at.x, at.y, at.z, Math.tan((seat.camera.fov * Math.PI) / 360), seat.camera.aspect, frame, spot);
      arrow.root.hidden = p.on && metres < NEAR;
      if (arrow.root.hidden) return;
      // (never over the numbers of a race, the speed and the minimap)
      const y = Math.min(frame.bottom, Math.max(frame.top, p.y));
      const x = Math.min(frame.right, Math.max(frame.left, p.x));
      arrow.root.style.transform = `translate(${(x * part.width).toFixed(1)}px, ${(y * part.height).toFixed(1)}px)`;
      arrow.pointer.style.transform = `rotate(${(p.on ? Math.PI : p.angle).toFixed(2)}rad)`;
      const text = formatDistance(metres);
      if (arrow.distance.textContent !== text) arrow.distance.textContent = text;
    });
  }

  /** The place of `seat` in words, as the location line has it. */
  function namePlace(guide: Guide, seat: Seat, now: number, on: boolean): void {
    const tiles = on ? game.addressTiles : undefined;
    let text = '';
    if (tiles && seat.driving) {
      if (guide.address?.tiles !== tiles) guide.address = { tiles, tracker: new LocationTracker(tiles) };
      const { x, y, z } = seat.driving.vehicle.position;
      guide.address.tracker.update(now, { x, z, driving: true, aboveGround: 0 });
      text = [locationHud.tunnelAt?.(x, y + 1, z), guide.address.tracker.text].filter(Boolean).join(' · ');
    }
    if (guide.place.textContent !== text) guide.place.textContent = text;
    guide.place.hidden = !text;
  }

  function drawMap(guide: Guide, i: number, now: number): void {
    const { driving } = game.seats[i]!;
    if (!driving) return;
    const { drawn } = driving.vehicle;
    const route = navOf(i)?.minimapRoute;
    guide.minimap.border = minimap.border;
    guide.minimap.draw(
      { x: drawn.position.x, z: drawn.position.z, yaw: drawn.yaw, range: DRIVE_MAP_RANGE, colour: personColour(i) },
      {
        roads: driving.world.roads,
        ...(route ? { route } : {}),
        starts: game.races?.hud().starts ?? [],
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
        pointToOthers(guide, seat);
        namePlace(guide, seat, now, o.showAddress);
        guide.minimap.visible = o.minimap;
        if (o.minimap && i === turn) drawMap(guide, i, now);
      });
    },
  };
}
