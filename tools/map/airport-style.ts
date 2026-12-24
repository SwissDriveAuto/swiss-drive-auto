/**
 * The walls of airports: looks of their own beside the wall materials (facade-style.ts), only for buildings that
 * OpenStreetMap names (world/airport-buildings.ts). They are in the same style code of a wall, which is then negative:
 * the lowest 3 bits are the look, the next 4 its `more`, the rest the seed. A viewer that does not know them draws the
 * wall material with the same number. Browser-safe.
 */
import { packStyle, unpackStyle, type FacadeMaterial, FACADE_MATERIALS } from './facade-style.ts';

/**
 * `terminal`: long rows of glass between bands of light metal. `hangar`: metal; `more` 1 is a wall of doors.
 * `tower`: plain concrete; `more` is how much of it below its top edge is the glass of the cabin. `bridge`: a boarding
 * bridge that the data has as a solid block; what is lower than `more` above the building's base is drawn as open, with posts.
 */
export type AirportLook = 'terminal' | 'hangar' | 'tower' | 'bridge';
const AS: Readonly<Record<AirportLook, FacadeMaterial>> = { terminal: 'modern', hangar: 'industrial', tower: 'plaster', bridge: 'shed' };
/** The number of a look, that of the wall material which older viewers draw. */
export const lookCode = (look: AirportLook): number => FACADE_MATERIALS.indexOf(AS[look]);
/** Metres for each step of `more`. */
export const TOWER_STEP = 0.5;
export const BRIDGE_STEP = 0.75;

export interface AirportStyle {
  look: AirportLook;
  /** 0 to 15. */
  more?: number;
}

const AIRPORT = 0x8000;
/** The style code of an airport's wall: fits an int16. */
export const packAirport = ({ look, more = 0 }: AirportStyle, seed: number): number => packStyle(lookCode(look), Math.max(0, Math.min(15, Math.round(more))), seed) - AIRPORT;
export const isAirportCode = (code: number): boolean => code < 0;

export function unpackAirport(code: number): Required<AirportStyle> & { seed: number } {
  const { material, storey, seed } = unpackStyle(code + AIRPORT);
  return { look: (Object.keys(AS) as AirportLook[]).find((l) => lookCode(l) === material)!, more: storey, seed };
}
