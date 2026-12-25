/** The category "Trees and gardens" of the object catalogue (object-catalog.ts); the shapes are in object-garden.ts. A hedge is among the fences (object-outdoor.ts). */
import type { ObjectCategory, PlotType, SwitchOption } from './object-catalog.ts';
import { chosen, colourOf, DARK_GREEN, GREEN, GREY, PURPLE, RED, WHITE, YELLOW } from './object-colours.ts';
import type { Size } from './object-doc.ts';
import { BLOOMS, flowerBed, rock, shrub } from './object-garden.ts';
import type { Species } from './trees.ts';
import { lineDrawing } from './ui-buttons.ts';

const BLOSSOMS = colourOf({ ...RED, rgb: BLOOMS[0]! }, { ...YELLOW, rgb: BLOOMS[1]! }, { ...WHITE, rgb: BLOOMS[2]! }, { ...PURPLE, rgb: BLOOMS[3]! });
const LEAVES = colourOf(GREEN, DARK_GREEN, { ...RED, rgb: [0.062, 0.02, 0.022] });
const STONE = colourOf({ ...GREY, rgb: [0.21, 0.205, 0.195] }, { ...WHITE, rgb: [0.42, 0.405, 0.365] });
const ROUND: SwitchOption = { sort: 'switch', id: 'round', name: 'edit.object.option.round', standard: false };
/** As wide as long. */
const across = (...widths: [number, ...number[]]): PlotType['presets'] => widths.map((w): Size => [w, w]) as unknown as PlotType['presets'];

/** A tree with its usual distance to the next one in a row, m. */
const tree = (id: string, name: PlotType['name'], species: Species, icon: string, widths: [number, ...number[]], every: number): PlotType => ({
  id, name, tree: species, icon: lineDrawing(icon), presets: across(...widths), options: [], offRoad: true,
  builder: { sort: 'code', build: () => ({}) },
  row: { every: { standard: every, range: [2, 100] }, turn: 0 },
});

export const GARDEN: ObjectCategory = {
  id: 'garden',
  name: 'edit.object.group.garden',
  types: [
    tree('tree', 'edit.object.type.tree', 'broadleaf', '<path d="M12 21v-8M12 16l3-3M9 21h6"/><path d="M12 14c-5 0-7-2-7-5s3-6 7-6 7 3 7 6-2 5-7 5z"/>', [9, 6, 12], 10),
    tree('conifer', 'edit.object.type.conifer', 'conifer', '<path d="M12 21v-4M12 3 8 9h2l-4 5h2l-3 3h14l-3-3h2l-4-5h2z"/>', [6, 4, 8], 6),
    tree('fruit-tree', 'edit.object.type.fruitTree', 'broadleaf', '<path d="M12 21v-7M9 21h6"/><circle cx="12" cy="9" r="6"/><path d="M10 7v.01M14 8v.01M11 11v.01M14.500 11.500v.01"/>', [4.5, 3.5, 6], 6),
    {
      id: 'shrub',
      name: 'edit.object.type.shrub',
      icon: lineDrawing('<path d="M4 20a4.5 4.5 0 0 1 .5-8A5 5 0 0 1 12 6.5a5 5 0 0 1 7.5 5.5 4.5 4.5 0 0 1 .5 8zM9 13v.01M13.5 11v.01M15.5 15.5v.01M11 16.5v.01"/>'),
      presets: across(1.4, 0.8, 2.2),
      options: [LEAVES],
      near: 250,
      offRoad: true,
      builder: { sort: 'code', build: ([w], options) => ({ standing: [{ geometry: shrub(w, chosen(LEAVES, options)), material: 'leaves', feet: [{ x: 0, z: 0, turn: 0 }] }] }) },
      row: { every: { standard: 1.5, range: [0.5, 100] }, turn: 0 },
    },
    {
      id: 'flower-bed',
      name: 'edit.object.type.flowerBed',
      icon: lineDrawing('<path d="M2 20h20l-2-3H4zM8 17v-5M16 17v-5M12 17V9"/><circle cx="8" cy="10" r="2"/><circle cx="16" cy="10" r="2"/><circle cx="12" cy="6.5" r="2.5"/>'),
      presets: [[2, 4], [1, 3], [3, 3], [2, 8]],
      limits: { width: [0.5, 20], length: [0.5, 40] },
      options: [BLOSSOMS, ROUND],
      bare: 0,
      near: 120,
      builder: { sort: 'code', build: (size, options) => flowerBed(size, chosen(BLOSSOMS, options), !!options.round) },
    },
    {
      id: 'rock',
      name: 'edit.object.type.rock',
      icon: lineDrawing('<path d="M3 19 5 11l5-5 7 2 4 7-1 4zM5 11l6 2 6-5M11 13l1 6"/>'),
      presets: across(1.2, 0.6, 2.4),
      options: [STONE],
      builder: { sort: 'code', build: ([w], options) => ({ standing: [{ geometry: rock(w, chosen(STONE, options)), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] }) },
      row: { every: { standard: 3, range: [0.5, 100] }, turn: 0 },
    },
  ],
};
