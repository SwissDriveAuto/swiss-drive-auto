/**
 * The category "Sports" of the object catalogue (object-catalog.ts): the football pitch and the courts, rinks, skateparks
 * and running tracks that the map has too, drawn by the same code. The sizes are between the lines (a rink, a skatepark and
 * a track: to their edge); a larger court gets several side by side where the map does the same.
 */
import { FIXED_COURTS, LARGEST_RINK, type Court } from '../../tools/map/world/courts.ts';
import type { PitchSurface } from '../../tools/map/world/objects-format.ts';
import { LANE, lanesOn, STANDARD_TRACK } from '../../tools/map/world/running-track.ts';
import type { ObjectCategory, PlotType } from './object-catalog.ts';
import { courtParts } from './object-courts.ts';
import { BLUE, chosen, colourOf, GREEN, GREY } from './object-colours.ts';
import type { Size } from './object-doc.ts';
import { skateRamps } from './object-skatepark.ts';
import { FOOTBALL_PITCH, sportsGround } from './object-sports.ts';
import { tennisTable } from './object-pools.ts';
import { onTrack, trackParts, type Track } from './object-track.ts';
import { lineDrawing } from './ui-buttons.ts';

const COURT = '<rect x="4.5" y="2.5" width="15" height="19" rx="1"/>';
/** A court with the lines and the equipment of `courts`; its floor goes on `border` m beyond the lines. */
const court = (id: string, name: PlotType['name'], icon: string, courts: readonly Court[], surface: PitchSurface, border: number, presets: PlotType['presets'], limits: NonNullable<PlotType['limits']>): PlotType => ({
  id, name, icon: lineDrawing(icon), presets, limits, options: [], bare: border,
  builder: { sort: 'code', build: (size) => courtParts(size, courts, { surface, border }) },
});
/** The size of a court that is the same everywhere, and of a place for two of them side by side. */
const fixed = ({ length, width, gap }: (typeof FIXED_COURTS)[keyof typeof FIXED_COURTS]): [Size, Size] => [[Number(width.toFixed(1)), Number(length.toFixed(1))], [Math.ceil(2 * width + gap), Number(length.toFixed(1))]];

const [NARROWEST, WIDE] = [30, 80];
/** 6 lanes on a track of standard size, 4 on a smaller one. */
const roundTrack = (size: Size): Track => ({ size, lanes: size[0] >= WIDE ? 6 : 4, round: true });
const standardWidth = 2 * (STANDARD_TRACK.radius + 6 * LANE);

const TABLE_COLOURS = colourOf(GREEN, BLUE, GREY);

/** The ramps of a placed skatepark: a number that gives different ones. */
const SEED = 7;

export const SPORTS: ObjectCategory = {
  id: 'sports',
  name: 'edit.object.group.sports',
  types: [
    FOOTBALL_PITCH,
    court('multi-court', 'edit.object.type.multiCourt', `${COURT}<path d="M4.5 12h15M9.5 2.5V5h5V2.5M9.5 21.5V19h5v2.5M7 2.5a5 5 0 0 0 10 0M7 21.5a5 5 0 0 1 10 0"/>`, ['football', 'basketball'], 'tartan', 1.5, [[20, 40], [15, 28]], { width: [8, 30], length: [14, 50] }),
    court('basketball-court', 'edit.object.type.basketballCourt', `${COURT}<path d="M4.5 12h15M10 2.5V7h4V2.5M10 21.5V17h4v4.5M6.5 2.5a5.5 6.5 0 0 0 11 0M6.5 21.5a5.5 6.5 0 0 1 11 0"/>`, ['basketball'], 'asphalt', 1.5, [[15, 28], [15, 14]], { width: [5, 30], length: [5, 50] }),
    court('handball-court', 'edit.object.type.handballCourt', `${COURT}<path d="M4.5 12h15M7 2.5a5 5 0 0 0 10 0M7 21.5a5 5 0 0 1 10 0"/>`, ['handball'], 'tartan', 1.5, [[20, 40]], { width: [8, 30], length: [14, 50] }),
    court('tennis-court', 'edit.object.type.tennisCourt', `${COURT}<path d="M3 12h18M7 2.5v19M17 2.5v19M7 7.5h10M7 16.5h10M12 7.5v9"/>`, ['tennis'], 'clay', FIXED_COURTS.tennis.free, fixed(FIXED_COURTS.tennis), { width: [5, 80], length: [11, 50] }),
    court('volleyball-court', 'edit.object.type.volleyballCourt', `${COURT}<path d="M3 12h18M4.5 9h15M4.5 15h15"/>`, ['volleyball'], 'tartan', FIXED_COURTS.volleyball.free, fixed(FIXED_COURTS.volleyball), { width: [5, 60], length: [9, 40] }),
    court('beach-volleyball-court', 'edit.object.type.beachVolleyballCourt', `${COURT}<path d="M3 12h18M8 6v.01M13 7.5v.01M16 5v.01M8.5 17v.01M12.5 18.5v.01M16 16v.01"/>`, ['beachvolleyball'], 'sand', FIXED_COURTS.beachvolleyball.free, fixed(FIXED_COURTS.beachvolleyball), { width: [4, 60], length: [8, 40] }),
    court('hockey-rink', 'edit.object.type.hockeyRink', '<rect x="4.5" y="2.5" width="15" height="19" rx="5"/><path d="M4.5 12h15"/><circle cx="12" cy="12" r="2.4"/><path d="M10.5 5.5h3M10.5 18.5h3"/>', ['hockey'], 'asphalt', 0, [[20, 40], [30, 60]], { width: [9, LARGEST_RINK.width], length: [16, LARGEST_RINK.length] }),
    {
      id: 'skatepark',
      name: 'edit.object.type.skatepark',
      icon: lineDrawing('<path d="M2.5 8c2.5 0 3 9 9.5 9s7-9 9.5-9M8.5 6.5l7 2"/><circle cx="10" cy="9.3" r="1"/><circle cx="13.6" cy="10.3" r="1"/>'),
      presets: [[18, 32], [10, 20]],
      limits: { width: [6, 60], length: [12, 80] },
      options: [],
      bare: 0,
      builder: {
        sort: 'code',
        build: ([w, l]) => {
          const ring = [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]] as const;
          return { ground: [sportsGround(ring, 'concrete')], standing: skateRamps(ring, SEED) };
        },
      },
    },
    {
      id: 'running-track',
      name: 'edit.object.type.runningTrack',
      icon: lineDrawing('<rect x="4" y="2" width="16" height="20" rx="8"/><rect x="6.5" y="4.5" width="11" height="15" rx="5.5"/><rect x="9" y="7" width="6" height="10" rx="3"/>'),
      presets: [[Number(standardWidth.toFixed(1)), Number((STANDARD_TRACK.straight + standardWidth).toFixed(1))], [50, 100]],
      limits: { width: [NARROWEST, 110], length: [50, 200] },
      options: [],
      bare: 0,
      on: (size, x, z) => onTrack(roundTrack(size), x, z),
      builder: { sort: 'code', build: (size) => trackParts(roundTrack(size), 'tartan') },
    },
    {
      id: 'sprint-track',
      name: 'edit.object.type.sprintTrack',
      icon: lineDrawing('<path d="M6 22 9 2h6l3 20zM10 22l1-20M14 22 13 2"/>'),
      presets: [[4.9, 110], [2.5, 80]],
      limits: { width: [1.2, 12.5], length: [10, 150] },
      options: [],
      bare: 0,
      builder: { sort: 'code', build: (size) => trackParts({ size, lanes: lanesOn(size[0]), round: false }, 'tartan') },
    },
    {
      id: 'tennis-table',
      name: 'edit.object.type.tennisTable',
      icon: lineDrawing('<path d="M2 9.5 6 6h12l4 3.5zM2 9.5V12h20V9.5M6 12v7M18 12v7M12 9.5V4"/>'),
      presets: [[1.5, 2.7]],
      options: [TABLE_COLOURS],
      builder: { sort: 'code', build: (_, options) => tennisTable(chosen(TABLE_COLOURS, options)) },
    },
  ],
};
