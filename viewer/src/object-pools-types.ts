/** The category "Pools" of the object catalogue (object-catalog.ts), drawn by object-pools.ts. The sizes are those of the water, for a pool that stands on the ground over its walls. */
import type { ObjectCategory, SwitchOption } from './object-catalog.ts';
import { BLUE, chosen, colourOf, GREY, WHITE, WOOD } from './object-colours.ts';
import { framePool, PRIVATE_EDGE, privatePool, PUBLIC_EDGE, publicPool } from './object-pools.ts';
import { lineDrawing } from './ui-buttons.ts';

const LADDERS: SwitchOption = { sort: 'switch', id: 'ladders', name: 'edit.object.option.ladders', standard: true };
const WALLS = colourOf(BLUE, GREY, WHITE, WOOD);
const WAVES = 'c1.2-1.2 2.4-1.2 3.6 0s2.4 1.2 3.6 0 2.4-1.2 3.6 0';

export const POOLS: ObjectCategory = {
  id: 'pools',
  name: 'edit.object.group.pools',
  types: [
    {
      id: 'public-pool',
      name: 'edit.object.type.publicPool',
      icon: lineDrawing('<rect x="4" y="2.5" width="16" height="19" rx="1"/><path d="M8 5.5v13M12 5.5v13M16 5.5v13"/>'),
      presets: [[12.5, 25], [20, 50], [8, 16]],
      limits: { width: [5, 30], length: [10, 60] },
      options: [LADDERS],
      bare: PUBLIC_EDGE,
      builder: { sort: 'code', build: (size, options) => publicPool(size, !!options.ladders) },
    },
    {
      id: 'private-pool',
      name: 'edit.object.type.privatePool',
      icon: lineDrawing(`<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M6.5 12${WAVES}M6.5 16${WAVES}M14 9V4.5a1.5 1.5 0 0 1 3 0M17 9V5"/>`),
      presets: [[4, 8], [3, 6], [5, 10]],
      limits: { width: [2, 8], length: [2, 16] },
      options: [LADDERS],
      bare: PRIVATE_EDGE,
      builder: { sort: 'code', build: (size, options) => privatePool(size, !!options.ladders) },
    },
    {
      // (a round one is as long as wide)
      id: 'frame-pool',
      name: 'edit.object.type.framePool',
      icon: lineDrawing('<ellipse cx="12" cy="8" rx="9" ry="3.5"/><path d="M3 8v8c0 2 4 3.5 9 3.5s9-1.5 9-3.5V8M8 11.2v7.9M16 11.2v7.9"/>'),
      presets: [[3.6, 3.6], [2.4, 2.4], [2, 4], [2.7, 5.5]],
      options: [WALLS, LADDERS],
      bare: 0,
      builder: { sort: 'code', build: (size, options) => framePool(size, chosen(WALLS, options), !!options.ladders) },
    },
  ],
};
