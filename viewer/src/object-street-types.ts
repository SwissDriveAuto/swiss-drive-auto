/**
 * The category "Street furniture" of the object catalogue (object-catalog.ts). A bench, a street lamp, a fountain, a bus
 * stop and its shelter are the shapes that stand along the streets of the map (street-furniture.ts); the others are in
 * object-street.ts. The bench and the post were in the category "Street and garden" first; their ids are the same.
 */
import type { BufferGeometry } from 'three';
import type { ObjectCategory, ObjectParts, PlotType, SharedMaterial, StandingPart, SwitchOption } from './object-catalog.ts';
import { ANTHRACITE, BLUE, chosen, colourOf, DARK_GREEN, DARK_WOOD, GREY, RED, WHITE, WOOD } from './object-colours.ts';
import { BENCH, bench, POST } from './object-outdoor.ts';
import { advertisingPillar, bicycleRack, bollard, litterBin, modernBench, PARK_LAMP, parkLamp, posterBoard, publicClock, rackWidth } from './object-street.ts';
import { shape } from './object-shapes.ts';
import { FOUNTAIN_RADIUS, fountainGeometry, LAMP_HEAD, lampGeometry, SHELTER, shelterGeometry, stopGeometry } from './street-furniture.ts';
import { lineDrawing } from './ui-buttons.ts';

const part = (geometry: BufferGeometry, material: SharedMaterial = 'solid', x = 0, z = 0): StandingPart => ({ geometry, material, feet: [{ x, z, turn: 0 }] });
const standing = (...parts: StandingPart[]): ObjectParts => ({ standing: parts });

const BENCH_COLOURS = colourOf(WOOD, DARK_WOOD, GREY, WHITE);
const BIN_COLOURS = colourOf(GREY, DARK_GREEN, BLUE, RED);
// (dark ones: a lamp's light parts are its glass, `LAMP_GLASS`)
const LAMP_COLOURS = colourOf(GREY, ANTHRACITE, DARK_GREEN);
const BOLLARD_COLOURS = colourOf(ANTHRACITE, GREY, WHITE, RED);
const FRAME_COLOURS = colourOf(ANTHRACITE, GREY, DARK_GREEN);
const STOP_SIGN: SwitchOption = { sort: 'switch', id: 'sign', name: 'edit.object.option.stopSign', standard: true };

const MODERN_BENCH: PlotType = {
  id: 'modern-bench',
  name: 'edit.object.type.modernBench',
  icon: lineDrawing('<path d="M2 11h20v3H2zM5 14v5.5h3.5V14M15.5 14v5.5H19V14"/>'),
  presets: [[2.1, 0.5]],
  options: [BENCH_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(part(modernBench(chosen(BENCH_COLOURS, options)))) },
  row: { every: { standard: 10, range: [2.5, 200] }, turn: 90 },
};

const LITTER_BIN: PlotType = {
  id: 'litter-bin',
  name: 'edit.object.type.litterBin',
  icon: lineDrawing('<path d="M6.5 9.5 8 21h8l1.5-11.5M5 9.5h14M8 6.5h8l1 3H7zM10.5 13l.4 5M13.5 13l-.4 5"/>'),
  presets: [[0.5, 0.5]],
  options: [BIN_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(part(litterBin(chosen(BIN_COLOURS, options)))) },
  row: { every: { standard: 30, range: [1, 200] }, turn: 90 },
};

const STREET_LAMP: PlotType = {
  id: 'street-lamp',
  name: 'edit.object.type.streetLamp',
  icon: lineDrawing('<path d="M7 21V5.5a2 2 0 0 1 2-2h6M5 21h4M14 3.5h6l1 3h-8zM15 9.5l-1 3M19.5 9.5l1 3"/>'),
  presets: [[0.3, 0.3]],
  options: [LAMP_COLOURS],
  light: LAMP_HEAD,
  builder: {
    sort: 'code',
    build(_, options) {
      const rgb = chosen(LAMP_COLOURS, options);
      return standing(part(shape(`street-lamp ${rgb.join(' ')}`, () => [lampGeometry(rgb, 0.5)]), 'lamp'));
    },
  },
  // (its arm goes to the right of the line, over the street)
  row: { every: { standard: 25, range: [5, 200] }, turn: 0 },
};

const PARK: PlotType = {
  id: 'park-lamp',
  name: 'edit.object.type.parkLamp',
  icon: lineDrawing('<path d="M12 21V11M9.5 21h5M9.5 11h5l1-5h-7zM7 6h10l-5-3.5z"/>'),
  presets: [[0.6, 0.6]],
  options: [LAMP_COLOURS],
  light: { out: 0, up: PARK_LAMP.up, round: PARK_LAMP.reach },
  builder: { sort: 'code', build: (_, options) => standing(part(parkLamp(chosen(LAMP_COLOURS, options)), 'lamp')) },
  row: { every: { standard: 15, range: [5, 200] }, turn: 0 },
};

const BOLLARD: PlotType = {
  id: 'bollard',
  name: 'edit.object.type.bollard',
  icon: lineDrawing('<path d="M8.5 20V8a3.5 3.5 0 0 1 7 0v12M7.5 9.5h9v2.5h-9zM5.5 20h13"/>'),
  presets: [[0.25, 0.25]],
  options: [BOLLARD_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(part(bollard(chosen(BOLLARD_COLOURS, options)))) },
  row: { every: { standard: 1.5, range: [0.5, 100] }, turn: 0 },
};

const BICYCLE_RACK: PlotType = {
  id: 'bicycle-rack',
  name: 'edit.object.type.bicycleRack',
  icon: lineDrawing('<path d="M4 20V8a2.5 2.5 0 0 1 5 0v12M15 20V8a2.5 2.5 0 0 1 5 0v12M4 14h5M15 14h5M2 20h20"/>'),
  // (its hoops follow from its width)
  presets: [4, 2, 3, 6, 10].map((hoops) => [rackWidth(hoops), 0.8] as const) as unknown as PlotType['presets'],
  options: [],
  builder: { sort: 'code', build: ([width]) => standing(part(bicycleRack(width))) },
};

const stopPost = (): BufferGeometry => shape('bus-stop', () => [stopGeometry()]);
const BUS_SHELTER: PlotType = {
  id: 'bus-shelter',
  name: 'edit.object.type.busShelter',
  icon: lineDrawing('<path d="M2 5h20v2.5H2zM4.5 7.5V20M19.5 7.5V20M4.5 17h15M8 17v-3.5h8V17"/>'),
  presets: [[SHELTER.width + 0.2, SHELTER.depth + 0.3]],
  options: [STOP_SIGN],
  builder: {
    sort: 'code',
    build: (_, options) =>
      standing(
        // (with a bench in it, as on the map; one shape, so that both are level on a slope)
        part(shape('bus-shelter', () => [shelterGeometry(), bench(WOOD.rgb).clone().translate(0, 0, 0.3)])),
        // (the post at its right edge towards the street)
        ...(options.sign ? [part(stopPost(), 'solid', SHELTER.width / 2 + 0.4, -SHELTER.depth / 2)] : []),
      ),
  },
};

const BUS_STOP: PlotType = {
  id: 'bus-stop',
  name: 'edit.object.type.busStop',
  icon: lineDrawing('<path d="M12 21v-8M9 21h6M7 3h10v10H7zM9 5.5h6v4H9zM10 11v.01M14 11v.01"/>'),
  presets: [[0.5, 0.5]],
  options: [],
  builder: { sort: 'code', build: () => standing(part(stopPost())) },
};

const PUBLIC_CLOCK: PlotType = {
  id: 'public-clock',
  name: 'edit.object.type.publicClock',
  icon: lineDrawing('<circle cx="12" cy="8" r="5.5"/><path d="M12 13.5V21M9 21h6M12 8V5M12 8l2.3 1.4"/>'),
  presets: [[0.85, 0.3]],
  options: [FRAME_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(part(publicClock(chosen(FRAME_COLOURS, options)))) },
};

const ADVERTISING_PILLAR: PlotType = {
  id: 'advertising-pillar',
  name: 'edit.object.type.advertisingPillar',
  icon: lineDrawing('<path d="M6 7v14h12V7M4.5 7h15l-2-2.5h-11zM8.5 4.5a3.5 2.5 0 0 1 7 0M9 10h6v6H9zM6 19h12"/>'),
  presets: [[1.4, 1.4]],
  options: [FRAME_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(part(advertisingPillar(chosen(FRAME_COLOURS, options)))) },
};

const POSTER_BOARD: PlotType = {
  id: 'poster-board',
  name: 'edit.object.type.posterBoard',
  icon: lineDrawing('<path d="M5 3v18M19 3v18M5 4.5h14v12H5zM8 13.5l3-4 2 2.5 1.5-1.5 2 3z"/>'),
  presets: [[1.35, 0.2]],
  options: [FRAME_COLOURS],
  builder: { sort: 'code', build: (_, options) => standing(part(posterBoard(chosen(FRAME_COLOURS, options)))) },
  row: { every: { standard: 5, range: [1.5, 200] }, turn: 90 },
};

const FOUNTAIN: PlotType = {
  id: 'fountain',
  name: 'edit.object.type.fountain',
  icon: lineDrawing('<path d="M3 14h18l-2 6H5zM12 14V6M12 7c-1-3-5-2.5-5 1.5M12 7c1-3 5-2.5 5 1.5M7 11v.01M17 11v.01"/>'),
  presets: [[2 * FOUNTAIN_RADIUS, 2 * FOUNTAIN_RADIUS]],
  options: [],
  bare: 0,
  builder: { sort: 'code', build: () => standing(part(shape('fountain', () => [fountainGeometry(0.7)]))) },
};

export const STREET: ObjectCategory = {
  id: 'street',
  name: 'edit.object.group.street',
  types: [BENCH, MODERN_BENCH, LITTER_BIN, STREET_LAMP, PARK, POST, BOLLARD, BICYCLE_RACK, BUS_SHELTER, BUS_STOP, PUBLIC_CLOCK, ADVERTISING_PILLAR, POSTER_BOARD, FOUNTAIN],
};
