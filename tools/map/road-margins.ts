/** How far around a package its roads are read: by the build, and by the survey cut that measures their widths. */
import { CONNECTOR_REACH } from './road-connectors.ts';
import { OPEN_REACH, OWN_REACH, STRUCTURE_REACH } from './road-heights.ts';
import { OFF_TERRAIN_REACH } from './road-off-terrain.ts';
import { SHIFT_REACH } from './road-shift.ts';

/** The network reaches this far beyond the area of a package, so the profiles near its edge see the roads and the structures beyond, m. */
export const NETWORK_MARGIN = 60 + STRUCTURE_REACH + OFF_TERRAIN_REACH;
/** And by so much more with roads of the OpenStreetMap import (within what `networkHeightsRect` adds, world/jobs.ts), m. */
export const OPEN_MARGIN = OPEN_REACH - OWN_REACH;
/** Beyond the network, the lines that say where a connector or a moved carriageway in it lies, m. */
export const NETWORK_BEYOND = Math.max(CONNECTOR_REACH, SHIFT_REACH);
/** The furthest that the lines of a package are read around its area, m. */
export const ROADS_MARGIN = NETWORK_MARGIN + CONNECTOR_REACH + NETWORK_BEYOND;
