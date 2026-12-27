/** The colours that the player can choose for the things of the object catalogue that are made in code. */
import type { Colour, ColourOption, ObjectOptions, Rgb } from './object-catalog.ts';
import { BENCH_WOOD } from './street-furniture.ts';

export const WOOD: Colour = { id: 'wood', name: 'edit.object.colour.wood', rgb: BENCH_WOOD };
export const DARK_WOOD: Colour = { id: 'dark-wood', name: 'edit.object.colour.darkWood', rgb: [0.075, 0.042, 0.024] };
export const WHITE: Colour = { id: 'white', name: 'edit.object.colour.white', rgb: [0.68, 0.68, 0.65] };
export const GREY: Colour = { id: 'grey', name: 'edit.object.colour.grey', rgb: [0.17, 0.175, 0.18] };
export const ANTHRACITE: Colour = { id: 'anthracite', name: 'edit.object.colour.anthracite', rgb: [0.03, 0.032, 0.036] };
export const GREEN: Colour = { id: 'green', name: 'edit.object.colour.green', rgb: [0.05, 0.105, 0.026] };
export const DARK_GREEN: Colour = { id: 'dark-green', name: 'edit.object.colour.darkGreen', rgb: [0.022, 0.055, 0.02] };
export const RED: Colour = { id: 'red', name: 'edit.object.colour.red', rgb: [0.35, 0.03, 0.025] };
export const BLUE: Colour = { id: 'blue', name: 'edit.object.colour.blue', rgb: [0.02, 0.09, 0.32] };
export const YELLOW: Colour = { id: 'yellow', name: 'edit.object.colour.yellow', rgb: [0.52, 0.3, 0.02] };

export const PURPLE: Colour = { id: 'purple', name: 'edit.object.colour.purple', rgb: [0.2, 0.05, 0.36] };

/** The option "Colour"; the first is the standard one. */
export const colourOf = (first: Colour, ...more: Colour[]): ColourOption => ({ sort: 'colour', id: 'colour', name: 'edit.object.option.colour', standard: first.id, colours: [first, ...more] });
export const chosen = (option: ColourOption, options: ObjectOptions): Rgb => option.colours.find((c) => c.id === options[option.id])!.rgb;
