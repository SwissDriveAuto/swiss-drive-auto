/**
 * The layer `rails` of a world package: the railway tracks as long paths that a train can follow, with their tunnels,
 * bridges, switches and stations, one file per package (tools/map/README.md, "Rail paths"). Browser-safe.
 */
import { formatId } from '../../lib/format-id.ts';

export const RAILS_FORMAT = formatId('rails');
export const RAILS_VERSION = 1;
export const RAILS_FILE = 'rails/rails.json';

/** What carries the track: a tunnel, a bridge, or a street: one that it runs in, or one that crosses it on the level. Elsewhere it lies on the ground. */
export type RailSpanKind = 'tunnel' | 'bridge' | 'street';

/** The track comes down to a street over this length, m. */
export const STREET_RAMP = 4;

/** One track from end to end. Distances along it (`s`) are horizontal, m, from the first point, along the points of the file. */
export interface RailPath {
  /** `[x, y, z, …]` in whole centimetres: x and z from the corner of the file, y the height. The ground at the track, not the top of the rail. */
  points: number[];
  /** `main`: a track of the line or of a station. `siding`: a track to a works or a yard. */
  kind: 'main' | 'siding';
  /** Absent: 1435 mm. */
  narrow?: true;
  /** `[from, to, kind]`, in order. A street up to `STREET_RAMP` beyond an end counts too: `from` can be below 0, `to` above the length. */
  spans: [from: number, to: number, kind: RailSpanKind][];
  /** Where another track joins or leaves, also at an end of the path. */
  switches: number[];
}

/** A track at a station. */
export interface RailStop {
  /** Index in `paths`. */
  path: number;
  /** The place of the station on it, or the end nearest to it when it lies in the next block and a part of its platform here. */
  at: number;
  /** The part of the track beside a platform, when the data has one there. */
  platform?: [from: number, to: number];
}

export interface RailStation {
  name: string;
  /** The number of the station in the timetable data. */
  number?: number;
  stops: RailStop[];
}

/** A track that goes on in the next block ends on the border in both, at the same point: the viewer joins them there. */
export interface RailsFile {
  format: typeof RAILS_FORMAT;
  version: typeof RAILS_VERSION;
  /** The corner the points are counted from, world frame, m. */
  x0: number;
  z0: number;
  paths: RailPath[];
  stations: RailStation[];
}

/** The manifest's `rails` key. */
export interface RailsManifest {
  files: string[];
  paths: number;
  /** Metres of track, and of it in tunnels. */
  length: number;
  tunnel: number;
  stations: number;
  /** In a package that also holds open data: the paths are of surveyed tracks only, so the layer is not under the ODbL. */
  surveyed?: true;
}
