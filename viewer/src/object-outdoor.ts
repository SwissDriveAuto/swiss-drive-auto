/**
 * The category "Street and garden" of the object catalogue (object-catalog.ts): a few simple things that prove the
 * lines, a fence and a hedge as continuous pieces, a bench and a post as single objects that can also stand in a row.
 * All are made in code. The ids are saved: a later category can take a type over, with its id.
 */
import { CylinderGeometry, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ObjectCategory, ObjectParts, PlotType, Rgb, StripBar, StripType } from './object-catalog.ts';
import { chosen, colourOf, DARK_GREEN, DARK_WOOD, GREEN, GREY, RED, WHITE, WOOD } from './object-colours.ts';
import { benchGeometry, coloured } from './street-furniture.ts';
import { lineDrawing } from './ui-buttons.ts';

/** The outline of a bar with a rectangular section. */
const bar = (across: number, from: number, to: number, colour: Rgb): StripBar => ({ outline: [[-across, from], [across, from], [across, to], [-across, to]], colour });

const FENCE_COLOURS = colourOf(WOOD, DARK_WOOD, WHITE, GREY);
export const FENCE: StripType = {
  id: 'wooden-fence',
  name: 'edit.object.type.woodenFence',
  icon: lineDrawing('<path d="M5 20V6l1.5-2L8 6v14M16 20V6l1.5-2L19 6v14M2 10h20M2 15h20"/>'),
  width: 0.12,
  height: { standard: 1.1, range: [0.5, 2.2] },
  options: [FENCE_COLOURS],
  strip(height, options) {
    const rgb = chosen(FENCE_COLOURS, options);
    const rails = Math.max(2, Math.round(height / 0.4));
    return {
      material: 'solid',
      bars: Array.from({ length: rails }, (_, i) => bar(0.02, (height * (i + 1)) / rails - 0.2, (height * (i + 1)) / rails - 0.08, rgb)),
      posts: { every: 2.2, half: 0.05, from: -0.5, to: height, colour: rgb },
    };
  },
};

/** Half of the width of a hedge, how much its upper edges are cut, and how far it goes on below the ground (it can stand across a slope), m. */
const HEDGE_SIZE = { half: 0.4, cut: 0.12, foot: 0.6 } as const;
const HEDGE_COLOURS = colourOf(GREEN, DARK_GREEN, { ...RED, rgb: [0.14, 0.024, 0.026] });
export const HEDGE: StripType = {
  id: 'hedge',
  name: 'edit.object.type.hedge',
  icon: lineDrawing('<path d="M3 20V9.5A2.5 2.5 0 0 1 6 7a3 3 0 0 1 5.5-1A3 3 0 0 1 17 7a2.5 2.5 0 0 1 4 2.5V20z"/><path d="M7.5 12v.01M12 10v.01M16.5 12.5v.01M10 15.5v.01M14.5 16v.01" stroke-width="2.4"/>'),
  width: 2 * HEDGE_SIZE.half,
  height: { standard: 1.5, range: [0.4, 4] },
  options: [HEDGE_COLOURS],
  strip: (height, options) => ({
    material: 'leaves',
    bars: [
      {
        outline: [[-HEDGE_SIZE.half, -HEDGE_SIZE.foot], [HEDGE_SIZE.half, -HEDGE_SIZE.foot], [HEDGE_SIZE.half, height - HEDGE_SIZE.cut], [HEDGE_SIZE.half - HEDGE_SIZE.cut, height], [HEDGE_SIZE.cut - HEDGE_SIZE.half, height], [-HEDGE_SIZE.half, height - HEDGE_SIZE.cut]],
        colour: chosen(HEDGE_COLOURS, options),
      },
    ],
  }),
};

/** One shape for each colour, the same every time: equal ones are drawn as instances. */
function shapes(make: (rgb: Rgb) => BufferGeometry): (rgb: Rgb) => BufferGeometry {
  const made = new Map<Rgb, BufferGeometry>();
  return (rgb) => {
    let g = made.get(rgb);
    if (!g) made.set(rgb, (g = make(rgb)));
    return g;
  };
}
/** The parts of a thing with one solid shape on its middle. */
const standing = (geometry: BufferGeometry): ObjectParts => ({ standing: [{ geometry, material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] });

const BENCH_COLOURS = colourOf(WOOD, DARK_WOOD, WHITE, GREEN, RED);
// its feet go on below the ground, for a steep slope
const bench = shapes((rgb) => benchGeometry(rgb, 0.7));
export const BENCH: PlotType = {
  id: 'bench',
  name: 'edit.object.type.bench',
  icon: lineDrawing('<path d="M3 14h18M3 10h18M3 6.5h18M5.5 14v5.5M18.5 14v5.5M5.5 5v9M18.5 5v9"/>'),
  presets: [[1.8, 0.6]],
  options: [BENCH_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(bench(chosen(BENCH_COLOURS, options))) },
  // (it looks to the right of the line)
  row: { every: { standard: 10, range: [2, 200] }, turn: 90 },
};

const POST_COLOURS = colourOf(GREY, WHITE, WOOD, RED);
const post = shapes((rgb) => {
  // from below the ground, for a slope
  const [r, h, foot] = [0.06, 0.9, 0.4];
  return mergeGeometries([coloured(new CylinderGeometry(r, r, h + foot, 10, 1, true).translate(0, (h - foot) / 2, 0), rgb), coloured(new CylinderGeometry(r * 0.55, r, 0.05, 10).translate(0, h + 0.025, 0), rgb)])!;
});
export const POST: PlotType = {
  id: 'post',
  name: 'edit.object.type.post',
  icon: lineDrawing('<path d="M9.5 20V6.5a2.5 2.5 0 0 1 5 0V20M9.5 10h5M6 20h12"/>'),
  presets: [[0.12, 0.12]],
  options: [POST_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(post(chosen(POST_COLOURS, options))) },
  row: { every: { standard: 2, range: [0.5, 100] }, turn: 0 },
};

export const OUTDOOR: ObjectCategory = { id: 'outdoor', name: 'edit.object.group.outdoor', types: [FENCE, HEDGE, BENCH, POST] };
