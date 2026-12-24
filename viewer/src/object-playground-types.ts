/** The category "Playground" of the object catalogue (object-catalog.ts): the equipment that the mapped playgrounds have too, drawn by the same code (object-playground.ts). */
import { PLAY_SIZES, swingWidth, type PlayItem } from '../../tools/map/world/objects-format.ts';
import type { ObjectCategory, PlotType } from './object-catalog.ts';
import { BLUE, chosen, colourOf, GREEN, RED, WOOD, YELLOW } from './object-colours.ts';
import type { Size } from './object-doc.ts';
import { playParts } from './object-playground.ts';
import { lineDrawing } from './ui-buttons.ts';

/** The painted parts; the map takes one of the first four. */
export const PLAY_COLOURS = colourOf(RED, BLUE, GREEN, YELLOW, WOOD);

const sizeOf = (item: PlayItem): Size => [...PLAY_SIZES[item]];
const [, SWING_DEPTH] = PLAY_SIZES.swing;
const swing = (seats: number): Size => [Number(swingWidth(seats).toFixed(1)), SWING_DEPTH];

const equipment = (id: PlayItem, name: PlotType['name'], icon: string, more: Partial<Pick<PlotType, 'presets' | 'limits' | 'bare'>> = {}): PlotType => ({
  id, name, icon: lineDrawing(icon), presets: [sizeOf(id)], options: id === 'sandpit' ? [] : [PLAY_COLOURS], ...more,
  builder: { sort: 'code', build: (size, options) => playParts(id, size, id === 'sandpit' ? WOOD.rgb : chosen(PLAY_COLOURS, options)) },
});

export const PLAYGROUND: ObjectCategory = {
  id: 'playground',
  name: 'edit.object.group.playground',
  types: [
    // (its seats follow from its width)
    equipment('swing', 'edit.object.type.swing', '<path d="M2 21 5.5 4h13L22 21M5.5 4 8 21M18.5 4 16 21M10 4v10M14 4v10M9 14h6"/>', { presets: [swing(2), swing(1), swing(3), swing(4)] }),
    equipment('basket-swing', 'edit.object.type.basketSwing', '<path d="M2 21 5 4h14l3 17M8 4l1 11M16 4l-1 11"/><ellipse cx="12" cy="15.5" rx="4.5" ry="1.8"/>'),
    equipment('slide', 'edit.object.type.slide', '<path d="M6 21V5h4M10 5v16M6 9h4M6 13h4M6 17h4M10 7c4 1 4 12 11 12"/>', { presets: [sizeOf('slide'), [0.7, 2.6], [0.7, 5.6]] }),
    equipment('play-tower', 'edit.object.type.playTower', '<path d="M5 21V9M19 21V9M3 9l9-6 9 6zM5 14h14M10 14v7M14 14v7M10 17h4"/>'),
    equipment('climbing-pyramid', 'edit.object.type.climbingPyramid', '<path d="M12 2v19M12 3 2.5 21h19zM12 3 8 21M12 3l4 18M5 16.5h14M7.6 11.5h8.8"/>', { presets: [sizeOf('climbing-pyramid'), [6, 6]] }),
    equipment('sandpit', 'edit.object.type.sandpit', '<path d="M3 13h18v6H3zM6 13c1-3 3-4 5-4s3 1.5 4 4M15 8l3-4M17 3l2.5 2"/>', { presets: [sizeOf('sandpit'), [2, 2], [5, 4]], limits: { width: [1.4, 12], length: [1.4, 12] }, bare: 0 }),
    equipment('seesaw', 'edit.object.type.seesaw', '<path d="M2 16 22 8M12 12l-3 8h6zM5 14.5V11M19 9V5.5"/>'),
    equipment('spring-rider', 'edit.object.type.springRider', '<path d="M5 11h9l2-5 4 2-1 2-2-.5-1 5H6zM9 15l5 1.5-5 1.5 5 1.5M7 21h9"/>'),
    equipment('roundabout', 'edit.object.type.roundabout', '<ellipse cx="12" cy="17" rx="9.5" ry="3"/><path d="M12 17V7M5 16V8h14v8"/>', { bare: 0 }),
    equipment('playhouse', 'edit.object.type.playhouse', '<path d="M3 11 12 4l9 7M5 10v11h14V10M10 21v-6h4v6"/>'),
    equipment('balance-beam', 'edit.object.type.balanceBeam', '<path d="M2 11h20v3H2zM5 14v6M19 14v6"/>', { presets: [sizeOf('balance-beam'), [0.3, 2], [0.3, 5]] }),
    equipment('trampoline', 'edit.object.type.trampoline', '<ellipse cx="12" cy="13" rx="9.5" ry="4.5"/><ellipse cx="12" cy="13" rx="6" ry="2.6"/>', { bare: 0 }),
  ],
};
