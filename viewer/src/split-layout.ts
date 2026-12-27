/** Where on the screen each person's picture is, and how wide it looks. No rendering here, tested under `node:test`. */

/** A part of the picture, CSS pixels from its top left corner. */
export interface Part {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Wider than this, the parts are side by side, else one above the other. */
const SIDE_BY_SIDE = 1.5;
/** The camera's angle from the top to the bottom of the picture, degrees. */
export const VIEW_ANGLE = 70;
/** A part wider than this shows less at the top and the bottom instead of more at the sides, where the picture is drawn out. */
const WIDEST = 16 / 9;

/** The parts of `count` people on a picture of this size, in their order: from the left, or from the top. One person has it all. */
export function partsOf(count: number, width: number, height: number): Part[] {
  const beside = width / height > SIDE_BY_SIDE;
  const at = (i: number, whole: number) => Math.round((whole * i) / count);
  return Array.from({ length: count }, (_, i) =>
    beside ? { x: at(i, width), y: 0, width: at(i + 1, width) - at(i, width), height } : { x: 0, y: at(i, height), width, height: at(i + 1, height) - at(i, height) },
  );
}

/** The angle of the camera of a part with this ratio of width to height, degrees. */
export const viewAngle = (aspect: number): number => (Math.atan(Math.tan((VIEW_ANGLE * Math.PI) / 360) * Math.min(1, WIDEST / aspect)) * 360) / Math.PI;
