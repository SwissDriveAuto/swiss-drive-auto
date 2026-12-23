/** How far around a package its roads are read: by the build, and by the survey cut that measures their widths. */
import { CONNECTOR_REACH } from './road-connectors.ts';
import { OPEN_REACH, OWN_REACH, STRUCTURE_REACH } from './road-heights.ts';
import { OFF_TERRAIN_REACH } from './road-off-terrain.ts';
import { OVERLAP_REACH } from './road-overlaps.ts';
import { SHIFT_REACH } from './road-shift.ts';

/** Lines within this distance of a road tile go into its shard, m (the terrain fit reaches ext + 1.5 · 8 m). */
export const SHARD_MARGIN = 40;
/**
 * The network reaches this far beyond the area of a package, so the profiles
 * near its edge see the roads and the structures beyond, m. The larger of two
 * reaches, not their sum: a road that is followed over its full length from
 * the edge of a tile, and whose height at the far end hangs on a structure as
 * far again, would need both. That is taken to be too rare to read every block
 * so much further; measured over 32 blocks, neighbours agree within 1 cm.
 */
export const NETWORK_MARGIN = Math.max(60 + STRUCTURE_REACH + OFF_TERRAIN_REACH, SHARD_MARGIN + OVERLAP_REACH);
/** And by so much more with roads of the OpenStreetMap import (within what `networkHeightsRect` adds, world/jobs.ts), m. */
export const OPEN_MARGIN = OPEN_REACH - OWN_REACH;
/** Beyond the network, the lines that say where a connector or a moved carriageway in it lies, m. */
export const NETWORK_BEYOND = Math.max(CONNECTOR_REACH, SHIFT_REACH);
/** The furthest that the lines of a package are read around its area, m. */
export const ROADS_MARGIN = NETWORK_MARGIN + CONNECTOR_REACH + NETWORK_BEYOND;
