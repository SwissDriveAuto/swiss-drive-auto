/** The category "Garden and patio" of the object catalogue (object-catalog.ts); the shapes are in object-patio.ts. Its groups are whole gardens to place and change. */
import type { BufferGeometry } from 'three';
import type { ColourOption, ObjectCategory, PlotType, ReadyGroup, SharedMaterial, StandingPart } from './object-catalog.ts';
import { ANTHRACITE, BLUE, chosen, colourOf, DARK_WOOD, GREEN, GREY, RED, WHITE, WOOD, YELLOW } from './object-colours.ts';
import type { PlacedLine, PlacedObject, Size, Thing } from './object-doc.ts';
import { BLOOMS } from './object-garden.ts';
import { barbecue, fireBowl, gardenChair, gardenSofa, gardenTable, gardenTrampoline, gazebo, parasol, pergola, planted, planter, shed, sunLounger, terrace, trampolineNet, type Surface } from './object-patio.ts';
import { lineDrawing } from './ui-buttons.ts';

const TIMBER = colourOf(WOOD, DARK_WOOD, WHITE, GREY);
const FURNITURE = colourOf(WOOD, DARK_WOOD, WHITE, ANTHRACITE);
const WICKER = colourOf(ANTHRACITE, { ...DARK_WOOD, rgb: [0.11, 0.068, 0.042] }, GREY, WHITE);
const CLOTH = colourOf({ ...WHITE, rgb: [0.6, 0.57, 0.48] }, RED, { ...GREEN, rgb: [0.03, 0.13, 0.045] }, BLUE, YELLOW);
const PAINT = colourOf(ANTHRACITE, RED, BLUE, GREY);
const POT = colourOf(ANTHRACITE, { ...RED, rgb: [0.32, 0.115, 0.06] }, WHITE, WOOD);
const RUST = colourOf(ANTHRACITE, { ...RED, rgb: [0.16, 0.062, 0.028] });
const SURFACE: ColourOption = {
  sort: 'colour', id: 'surface', name: 'edit.object.option.surface', standard: 'slabs',
  colours: [
    { id: 'slabs', name: 'edit.object.surface.slabs', rgb: [0.3, 0.29, 0.265] },
    { id: 'boards', name: 'edit.object.surface.boards', rgb: [0.2, 0.125, 0.07] },
    { id: 'gravel', name: 'edit.object.surface.gravel', rgb: [0.27, 0.245, 0.2] },
  ],
};

const part = (geometry: BufferGeometry, material: SharedMaterial = 'solid'): StandingPart => ({ geometry, material, feet: [{ x: 0, z: 0, turn: 0 }] });
type Rest = Partial<Pick<PlotType, 'bare' | 'row' | 'near'>>;
/** Something with one shape and a choice of colours. */
const thing = (id: string, name: PlotType['name'], icon: string, presets: PlotType['presets'], colours: ColourOption, make: (rgb: ReturnType<typeof chosen>, size: Size) => BufferGeometry, rest: Rest = {}): PlotType => ({
  id, name, icon: lineDrawing(icon), presets, options: [colours], ...rest,
  builder: { sort: 'code', build: (size, options) => ({ standing: [part(make(chosen(colours, options), size))] }) },
});
/** With the safety net, which has a material of its own. */
const withNet = (type: PlotType): PlotType => {
  const { builder } = type;
  if (builder.sort !== 'code') return type;
  return { ...type, builder: { sort: 'code', build: (size, options) => ({ standing: [...builder.build(size, options).standing!, part(trampolineNet(size), 'net')] }) } };
};
/** In a row it looks to the right of the line. */
const row = (standard: number, least: number): Rest => ({ row: { every: { standard, range: [least, 100] }, turn: 90 } });

const o = (id: string, at: [number, number], size: Size, heading = 0, options?: PlacedObject['options']): PlacedObject => ({ id: '', kind: 'object', type: id, at, heading, size, ...(options ? { options } : {}) });
const line = (type: string, points: PlacedLine['points'], height: number, options?: PlacedLine['options']): PlacedLine => ({ id: '', kind: 'line', type, points, height, ...(options ? { options } : {}) });
/** A table with a chair at each place, `side` on the long sides. */
const table = (e: number, n: number, size: Size, side: number): Thing[] => [
  o('garden-table', [e, n], size),
  ...Array.from({ length: side }, (_, i) => e + (i - (side - 1) / 2) * 0.72).flatMap((x) => [o('garden-chair', [x, n - size[1] / 2 - 0.35], [0.57, 0.6]), o('garden-chair', [x, n + size[1] / 2 + 0.35], [0.57, 0.6], 180)]),
];

/** Metres east and north of the middle. */
const GROUPS: readonly ReadyGroup[] = [
  {
    id: 'patio',
    name: 'edit.object.ready.patio',
    icon: lineDrawing('<path d="M3 9a9 6 0 0 1 18 0zM12 3v13M5 16h14M7 16v5M17 16v5"/>'),
    of: [
      o('terrace', [0, 0], [8, 6]),
      o('pergola', [-1.7, 0.6], [4, 3.6]),
      ...table(-1.7, 0.6, [1.8, 0.9], 2),
      o('garden-sofa', [2.6, 2.3], [2, 0.8]),
      o('garden-sofa', [3.5, 0.6], [0.9, 0.8], 90),
      o('fire-bowl', [2.1, 0.6], [0.7, 0.7]),
      o('barbecue', [3.2, -2.2], [0.92, 0.62], 0, { colour: 'red' }),
      o('planter', [-3.6, -2.6], [0.5, 0.5]),
      o('planter', [0.9, -2.6], [0.5, 0.5]),
      o('planter', [-1.7, 2.7], [1.2, 0.4]),
    ],
  },
  {
    id: 'pool-garden',
    name: 'edit.object.ready.poolGarden',
    icon: lineDrawing('<path d="M2 17c2-2 4 2 6 0s4 2 6 0 4 2 8 0M2 21c2-2 4 2 6 0s4 2 6 0 4 2 8 0M4 12 12 5l8 7M8 9v4M16 9v4"/>'),
    of: [
      o('terrace', [0, 0], [9, 6.5], 0, { surface: 'boards' }),
      o('private-pool', [-1.6, -0.2], [3, 5], 0),
      ...[-0.9, 0.6].map((n) => o('sun-lounger', [2.9, n], [0.7, 1.95], 270)),
      o('parasol', [3.2, 2.1], [2.5, 2.5]),
      o('shed', [2.6, 6], [3, 2.4], 180),
      o('garden-trampoline', [-3.4, 6.2], [3, 3]),
      line('privacy-fence', [[-6, -5], [-6, 8.5], [6, 8.5], [6, -5]], 1.8),
      line('hedge', [[-6, -5.2], [-1.5, -5.2]], 1.2),
      line('hedge', [[1.5, -5.2], [6, -5.2]], 1.2),
    ],
  },
];

export const PATIO: ObjectCategory = {
  id: 'patio',
  name: 'edit.object.group.patio',
  groups: GROUPS,
  types: [
    {
      id: 'terrace',
      name: 'edit.object.type.terrace',
      icon: lineDrawing('<path d="M6 7h12l4 11H2zM4.200 12h15.600M10 7l-1.500 11M14 7l1.500 11"/>'),
      presets: [[4, 3], [6, 4], [8, 6]],
      limits: { width: [1, 40], length: [1, 40] },
      options: [SURFACE],
      bare: 0,
      builder: { sort: 'code', build: (size, options) => ({ ground: terrace(size, options.surface as Surface, chosen(SURFACE, options)) }) },
    },
    thing('shed', 'edit.object.type.shed', '<path d="M2 11 12 4l10 7M4 10v10h16V10M7 20v-7h4v7M14 13h3v3h-3z"/>', [[3, 2.4], [2, 1.8], [4, 3]], TIMBER, shed, { bare: 0 }),
    thing('pergola', 'edit.object.type.pergola', '<path d="M2 7h20M4.500 7v14M19.500 7v14M5 7V4M9 7V4M13 7V4M17 7V4M4.500 11l4-4M19.500 11l-4-4"/>', [[4, 3], [3, 3], [6, 4]], TIMBER, pergola),
    thing('gazebo', 'edit.object.type.gazebo', '<path d="M2 9 12 3l10 6zM4.500 9v12M19.500 9v12M9 9v12M15 9v12M4.500 16H9M15 16h4.500"/>', [[3.6, 3.6], [3, 3], [4.6, 4.6]], TIMBER, gazebo, { bare: 0 }),
    thing('garden-table', 'edit.object.type.gardenTable', '<path d="M2 8h20v2.500H2zM5 10.500V20M19 10.500V20"/>', [[1.8, 0.9], [0.8, 0.8], [2.4, 1]], FURNITURE, gardenTable),
    thing('garden-chair', 'edit.object.type.gardenChair', '<path d="M7 3v18M7 13h10v8M7 9h9M7 5.500h1"/>', [[0.57, 0.6]], FURNITURE, gardenChair, row(0.8, 0.6)),
    thing('garden-sofa', 'edit.object.type.gardenSofa', '<path d="M5 11V6h14v5M2.500 10.500H6V15h12v-4.500h3.500V19h-19zM12 6v9"/>', [[2, 0.8], [0.9, 0.8], [2.7, 0.8]], WICKER, gardenSofa),
    thing('sun-lounger', 'edit.object.type.sunLounger', '<path d="M2 15h13l6-7M5 15v4M14 15v4M2 12.500h11.500l5.500-6.500"/>', [[0.7, 1.95]], FURNITURE, sunLounger, row(1.3, 0.8)),
    thing('parasol', 'edit.object.type.parasol', '<path d="M2 11a10 8 0 0 1 20 0zM12 3v17M8 21h8M8.500 11c0-4 1.500-7 3.500-8 2 1 3.500 4 3.500 8"/>', [[3, 3], [2, 2], [4, 4]], CLOTH, parasol, row(4, 2)),
    thing('barbecue', 'edit.object.type.barbecue', '<path d="M4 11h16a8 6 0 0 1-16 0zM5 9a7 5 0 0 1 14 0zM12 4V2.500M9 16.500 6.500 21M15 16.500l2.500 4.500"/>', [[0.92, 0.62]], PAINT, barbecue),
    withNet(thing('garden-trampoline', 'edit.object.type.gardenTrampoline', '<path d="M3 3v18M21 3v18M9 3v11M15 3v11"/><ellipse cx="12" cy="14.500" rx="9" ry="2.500"/>', [[3, 3], [2.5, 2.5], [4.3, 4.3]], colourOf(BLUE, { ...GREEN, rgb: [0.04, 0.17, 0.04] }, RED, ANTHRACITE), gardenTrampoline)),
    {
      id: 'planter',
      name: 'edit.object.type.planter',
      icon: lineDrawing('<path d="M6 13h12l-1.500 8h-9zM12 13V8M12 9C8 9 7 7 7 4c3 0 5 1.500 5 5zM12 9c4 0 5-2 5-5-3 0-5 1.500-5 5z"/>'),
      presets: [[0.5, 0.5], [0.8, 0.8], [1.2, 0.4]],
      options: [POT],
      builder: { sort: 'code', build: (size, options) => ({ standing: [part(planter(chosen(POT, options), size)), part(planted(size, BLOOMS[0]!), 'leaves')] }) },
      row: { every: { standard: 2, range: [0.5, 100] }, turn: 0 },
    },
    thing('fire-bowl', 'edit.object.type.fireBowl', '<path d="M3 14h18l-4 4.500H7zM8 18.500 6 22M16 18.500l2 3.500M12 11.500c-3-1.500-2.500-4 0-8 2.500 4 3 6.500 0 8z"/>', [[0.7, 0.7], [1, 1]], RUST, fireBowl),
  ],
};
