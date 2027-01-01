/** Everybody at the screen as a map shows them: where they are, where they look, and their colour. A map gets the list; it knows no seats. */
import { seatPosition, seatYaw, type Seat } from './game-seat.ts';
import type { Races } from './races.ts';
import { PERSON_COLOURS } from './split-dialog.ts';

export interface Person {
  x: number;
  z: number;
  /** 0 looks north, positive turns left. */
  yaw: number;
  colour: string;
}

/** The colour of the person in this seat, everywhere. */
export const personColour = (seat: number): string => PERSON_COLOURS[seat % PERSON_COLOURS.length]!;

/** All people in the order of their seats; one alone has the plain white arrow. */
export function peopleOf(seats: readonly Seat[]): Person[] {
  return seats.map((s, i) => {
    const { x, z } = seatPosition(s);
    return { x, z, yaw: s.driving?.active ? s.driving.vehicle.yaw : seatYaw(s), colour: seats.length > 1 ? personColour(i) : '#ffffff' };
  });
}

/** Where everybody is, at their feet or wheels, for the garages, which never open or close around somebody. Who is being put on the line of a race is not there any more. */
export function garageVisitors(seats: readonly Seat[], races: Pick<Races, 'isPlacing'> | undefined): { x: number; y: number; z: number }[] {
  return seats.flatMap(({ driving, walker }) => (!driving?.active ? (walker?.position ?? []) : races?.isPlacing(driving) ? [] : driving.vehicle.position));
}

/** The arrow of a person on a map with north up, at (x, y) of the canvas; `k`: the device pixel ratio. */
export function drawPerson(c: CanvasRenderingContext2D, x: number, y: number, { yaw, colour }: Pick<Person, 'yaw' | 'colour'>, k: number): void {
  c.save();
  c.translate(x, y);
  // yaw 0 looks north (up on the map), positive turns left
  c.rotate(-yaw);
  c.beginPath();
  c.moveTo(0, -13 * k);
  c.lineTo(9 * k, 10 * k);
  c.lineTo(0, 5 * k);
  c.lineTo(-9 * k, 10 * k);
  c.closePath();
  c.fillStyle = colour;
  c.strokeStyle = '#0b1014';
  c.lineWidth = 2.5 * k;
  c.stroke();
  c.fill();
  c.restore();
}

/** Farther out than this, m for each pixel, a map does not go to show all people: they are too far apart. */
export const PEOPLE_MPP = 16;

/** How far out a map of `width` × `height` pixels, centred on `own`, must go so that all `others` are on it (at least `mpp`); too far apart: `mpp`. `edge`: what panels may cover at each side, px. */
export function mppForAll(own: Pick<Person, 'x' | 'z'>, others: readonly Pick<Person, 'x' | 'z'>[], width: number, height: number, mpp: number, edge = { side: 60, top: 60 }): number {
  const across = Math.max(40, width / 2 - edge.side);
  const down = Math.max(40, height / 2 - edge.top);
  const needed = Math.max(0, ...others.map((o) => Math.max(Math.abs(o.x - own.x) / across, Math.abs(o.z - own.z) / down)));
  return needed > PEOPLE_MPP ? mpp : Math.max(mpp, needed);
}
