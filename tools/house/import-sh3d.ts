/**
 * `import-sh3d`: Sweet Home 3D file(s) → plan.json + manifest.json. One way.
 *
 * Accepts one multi-level file (its `level` elements become levels) or several
 * single-floor files (file i becomes level i, stacked with a given
 * floor-to-floor height). Doors and windows are attached to the nearest
 * parallel wall on their level whose centre line runs past them.
 */
import { basename } from 'node:path';
import { bbox2, distToSegment, pointInPolygon, round } from './geometry.ts';
import { clearRange, wallFrame, type WallFrame } from './model.ts';
import { openHomeFile, type HomeFiles } from './home-file.ts';
import { nameOf, parseHomeXml, sh3dColor, type Sh3dDoorOrWindow, type Sh3dFurniture, type Sh3dHome, type Sh3dPiece, type Sh3dWall } from './sh3d.ts';
import type { Level, Manifest, Opening, Plan, Roof, Room, Slab, SlopedRoof, Stair, Vec2, Wall } from './types.ts';

/** Sweet Home 3D's built-in default wall height (8 ft), cm. Walls with it carry no real measurement. */
export const SH3D_DEFAULT_WALL_HEIGHT = 243.84;

export interface ImportOptions {
  /** Floor-to-floor height for single-floor files, metres. */
  floorHeight: number;
  /** Slab thickness for single-floor files, metres. */
  slabThickness: number;
  /** Ceiling height for single-floor files, metres. Default floorHeight − slabThickness. */
  ceilingHeight?: number;
  anchor: { lv95_e: number; lv95_n: number; height_ln02?: number | null };
  egid?: number | null;
  name?: string;
  /** Overrides the compass of the files, degrees clockwise from plan up. */
  northDeg?: number;
}

export interface ImportInput {
  /** Label used in messages and `source` fields, e.g. the file name. */
  label: string;
  xml: string;
  /** The models and images of the drawing; without them there is no furniture. */
  files?: HomeFiles;
}

/** A piece of furniture on its floor, for furniture.ts. */
export interface PlacedPiece {
  piece: Sh3dFurniture;
  level: Level;
  files?: HomeFiles;
}

export interface ImportResult {
  plan: Plan;
  manifest: Manifest;
  warnings: string[];
  furniture: PlacedPiece[];
  /** Furniture that is not taken over: its name, and why. */
  leftOut: { name: string; reason: string }[];
}

const cm = (v: number): number => round(v / 100);
const pt = (x: number, y: number): Vec2 => [cm(x), cm(y)];
/** Words of windows and doors in names and catalogue ids; a word of a window wins (French window, porte-fenêtre). */
const WINDOW_RE = /window|fenster|fen[êe]tre|finestr|ventan/i;
const DOOR_RE = /(?<!in|out)door|t[üÜ]r|tuer|(?<![a-zà-ÿ])(porte|porta|porton|portone|puerta)s?(?![a-zà-ÿ])/i;
/** Usual height of a step, metres: gives the number of steps of an imported staircase. */
const RISER = 0.175;
/** Furniture that is a roof: its name says so, and it is at least this wide and deep (cm). */
/** … unless it only stands on a roof or in it. */
const NOT_ROOF_RE = /window|terrace|furniture|garden|light|lamp|rack|fenster|terrasse|m[öo]bel|garten|fen[êe]tre|meuble|finestr|terrazz|mobil|ventan|terraza|mueble/i;
const ROOF_RE = /(^|[^a-z])(roof|toit|toiture|tetto|tejado)([^a-z]|$)|dach([^a-z]|$)/i;
const MIN_ROOF = 200;
/** Its box does not tell the thickness, metres. */
const ROOF_THICKNESS = 0.2;
/** How far (metres) an opening's centre may lie outside the faces of the wall it is attached to. */
const NEAR_WALL = 0.3;

export function readInputs(files: readonly string[]): ImportInput[] {
  return files.map((f) => {
    const { xml, ...files } = openHomeFile(f);
    return { label: basename(f), xml, files };
  });
}

interface SourceLevel {
  level: Level;
  home: Sh3dHome;
  files?: HomeFiles;
  label: string;
  /** Sweet Home level id this level comes from, or undefined for a whole single-floor file. */
  sh3dLevel?: string;
  /** Heights (cm) that mean "no explicit wall height". */
  defaultHeights: number[];
}

export function importSh3d(inputs: readonly ImportInput[], opts: ImportOptions): ImportResult {
  if (inputs.length === 0) throw new Error('no input files');
  const warnings: string[] = [];
  const homes = inputs.map((i) => ({ label: i.label, home: parseHomeXml(i.xml), files: i.files }));

  // ---- levels
  const sources: SourceLevel[] = [];
  const multi = homes.filter((h) => h.home.levels.length > 0);
  if (multi.length > 0 && homes.length > 1) throw new Error('give either one multi-level file or several single-floor files, not a mix');
  if (multi.length === 1) {
    const { home, label, files } = multi[0]!;
    const sorted = [...home.levels].sort((a, b) => a.elevation - b.elevation || a.elevationIndex - b.elevationIndex);
    sorted.forEach((l, i) =>
      sources.push({
        level: { id: `L${i}`, name: l.name ?? `Level ${i}`, elevation: cm(l.elevation), ceilingHeight: cm(l.height), slabThickness: cm(l.floorThickness) },
        home,
        files,
        label,
        sh3dLevel: l.id,
        defaultHeights: [SH3D_DEFAULT_WALL_HEIGHT, l.height, ...(home.wallHeight ? [home.wallHeight] : [])],
      }),
    );
  } else {
    const ceiling = opts.ceilingHeight ?? opts.floorHeight - opts.slabThickness;
    homes.forEach(({ home, label, files }, i) =>
      sources.push({
        level: {
          id: `L${i}`,
          name: `Level ${i}`,
          elevation: round(i * opts.floorHeight),
          ceilingHeight: round(ceiling),
          slabThickness: round(opts.slabThickness),
          notes: `Imported from ${label}; elevation, ceiling height and slab thickness are import defaults.`,
          assumed: ['elevation', 'ceilingHeight', 'slabThickness'],
        },
        home,
        files,
        label,
        defaultHeights: [SH3D_DEFAULT_WALL_HEIGHT, ...(home.wallHeight ? [home.wallHeight] : [])],
      }),
    );
  }
  const belongs = (src: SourceLevel, elementLevel: string | undefined) => src.sh3dLevel === undefined || (elementLevel ?? sources[0]!.sh3dLevel) === src.sh3dLevel;

  // ---- walls
  const walls: Wall[] = [];
  const wallsByLevel = new Map<string, Wall[]>();
  for (const src of sources) {
    const list: Wall[] = [];
    let n = 0;
    for (const w of src.home.walls.filter((w) => belongs(src, w.level))) {
      const start = pt(w.xStart, w.yStart);
      const end = pt(w.xEnd, w.yEnd);
      if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.001) {
        warnings.push(`${src.label}: skipped zero-length wall${w.id ? ` ${w.id}` : ''} at (${start.join(', ')})`);
        continue;
      }
      if (w.arcExtent) warnings.push(`${src.label}: wall ${w.id ?? ''} is curved; imported as straight`);
      const wall: Wall = { id: `${src.level.id}-w${++n}`, level: src.level.id, start, end, thickness: cm(w.thickness) };
      const height = wallHeight(w, src, warnings);
      if (height !== undefined) wall.height = height;
      const left = sh3dColor(w.leftSideColor);
      const right = sh3dColor(w.rightSideColor);
      if (left) wall.left = { color: left };
      if (right) wall.right = { color: right };
      if (w.id) wall.source = `${src.label}#${w.id}`;
      list.push(wall);
    }
    walls.push(...list);
    wallsByLevel.set(src.level.id, list);
  }

  // ---- openings
  const openings: Opening[] = [];
  for (const src of sources) {
    const candidates = wallsByLevel.get(src.level.id) ?? [];
    let n = 0;
    for (const d of src.home.doorsOrWindows.filter((d) => belongs(src, d.level))) {
      const label = `${src.label}: ${d.name ?? 'door/window'} ${d.id ?? ''}`.trim();
      const c = pt(d.x, d.y);
      const across: Vec2 = [Math.cos(d.angle), Math.sin(d.angle)];
      let best: { wall: Wall; score: number } | undefined;
      for (const wall of candidates) {
        const f = wallFrame(wall);
        const parallel = Math.abs(f.dir[0] * across[0] + f.dir[1] * across[1]) > Math.cos((20 * Math.PI) / 180);
        const { dist, t } = distToSegment(c, wall.start, wall.end);
        // the centre must lie along the wall, not past its ends, and close to it
        if (t <= 0 || t >= 1 || dist > wall.thickness / 2 + NEAR_WALL) continue;
        const score = dist + (parallel ? 0 : 2);
        if (!best || score < best.score) best = { wall, score };
      }
      if (!best) {
        warnings.push(`${label}: no wall on its level close to and along it (in a gap between walls?); skipped`);
        continue;
      }
      const f = wallFrame(best.wall);
      const width = cm(d.width);
      let offset = (c[0] - f.start[0]) * f.dir[0] + (c[1] - f.start[1]) * f.dir[1];
      // free of the corners when it fits there, else inside the wall
      const [from, to] = [clearRange({ walls }, best.wall), [0, f.length] as const].find(([a, b]) => width <= b - a) ?? [0, f.length];
      const clamped = Math.min(Math.max(offset, from + width / 2), to - width / 2);
      if (width <= f.length && Math.abs(clamped - offset) > 0.0005) {
        warnings.push(`${label}: moved ${Math.abs(clamped - offset).toFixed(3)} m along wall ${best.wall.id} to fit inside it`);
        offset = clamped;
      }
      const words = `${d.catalogId ?? ''} ${d.name ?? ''}`;
      const type = !WINDOW_RE.test(words) && DOOR_RE.test(words) ? 'door' : 'window';
      const opening: Opening = {
        id: `${src.level.id}-o${++n}`,
        wall: best.wall.id,
        type,
        offset: round(offset),
        width,
        height: cm(d.height),
        sill: cm(d.elevation),
        ...leavesOf(d, type, f),
      };
      const color = sh3dColor(d.color);
      if (color) opening.finish = { color };
      if (d.id) opening.source = `${src.label}#${d.id}`;
      openings.push(opening);
    }
  }

  // ---- rooms
  const rooms: Room[] = [];
  for (const src of sources) {
    let n = 0;
    for (const r of src.home.rooms.filter((r) => belongs(src, r.level))) {
      if (r.points.length < 3) continue;
      const room: Room = { id: `${src.level.id}-r${++n}`, level: src.level.id, outline: r.points.map(([x, y]) => pt(x, y)) };
      if (r.name) room.name = r.name;
      if (r.id) room.source = `${src.label}#${r.id}`;
      rooms.push(room);
    }
  }

  // ---- slabs: the bounding rectangle of each level's walls
  const slabs: Slab[] = [];
  const allCorners: Vec2[] = [];
  for (const src of sources) {
    const corners = (wallsByLevel.get(src.level.id) ?? []).flatMap(wallCorners);
    if (corners.length === 0) continue;
    allCorners.push(...corners);
    const { min, max } = bbox2(corners);
    slabs.push({
      id: `${src.level.id}-slab`,
      level: src.level.id,
      outline: [
        [round(min[0]), round(min[1])],
        [round(max[0]), round(min[1])],
        [round(max[0]), round(max[1])],
        [round(min[0]), round(max[1])],
      ],
      holes: [],
      notes: 'Bounding rectangle of the walls of this level.',
    });
  }

  // ---- stairs: straight staircases, each with its hole in the floor above
  const stairs: Stair[] = [];
  for (const [i, src] of sources.entries()) {
    const upper = sources[i + 1]?.level;
    for (const p of src.home.pieces.filter((p) => belongs(src, p.level) && p.staircaseCutOutShape)) {
      const label = `${src.label}: staircase ${p.name ?? ''} ${p.id ?? ''}`.trim();
      if (!upper) {
        warnings.push(`${label}: no level above it; skipped`);
        continue;
      }
      if (/[acqst]/i.test(p.staircaseCutOutShape!)) {
        warnings.push(`${label}: only straight staircases can be imported; add this one to plan.json as flights and landings`);
        continue;
      }
      const storey = upper.elevation - src.level.elevation;
      if (p.width <= 0 || p.depth <= 0 || Math.abs(p.elevation) > 30 || p.height / 100 < storey * 0.75 || p.height / 100 > storey * 1.3) {
        warnings.push(`${label}: it does not go from this floor to the next (${cm(p.height)} m high from ${cm(p.elevation)} m, the storey is ${round(storey, 2)} m); skipped. Add stairs of several pieces to plan.json as flights and landings`);
        continue;
      }
      const id = `${src.level.id}-stair${stairs.filter((s) => s.fromLevel === src.level.id).length + 1}`;
      const at = pieceSpace(p);
      const half = p.depth / 200;
      const risers = Math.max(1, Math.round(storey / RISER));
      stairs.push({
        id,
        fromLevel: src.level.id,
        toLevel: upper.id,
        riserHeight: round(storey / risers, 6),
        width: cm(p.width),
        // one goes up from the front of the piece to its back
        parts: [{ type: 'flight', id: `${id}-flight`, from: at(0, half), to: at(0, -half), risers }],
        notes: `Imported from ${src.label}; the number of steps is a guess from the height. Swap "from" and "to" when it climbs the other way.`,
        assumed: ['riserHeight'],
      });
      const color = sh3dColor(p.color);
      if (color) stairs.at(-1)!.finish = { color };
      const slab = slabs.find((s) => s.level === upper.id);
      const outline = pieceOutline(p);
      if (slab && outline.every((c) => pointInPolygon(c, slab.outline))) slab.holes!.push({ id: `${id}-hole`, outline });
      else warnings.push(`${label}: it does not lie inside the floor above; no hole was cut there`);
    }
  }

  // ---- roof: furniture named as a roof covers the highest level with walls
  const topLevel = sources.map((s) => s.level).findLast((l) => wallsByLevel.get(l.id)?.length);
  const roofPieces = sources.flatMap((src) =>
    src.home.pieces.filter((p) => belongs(src, p.level) && isRoof(p)).flatMap((p) => {
      const y = src.level.elevation + cm(p.elevation);
      const label = `${src.label}: ${p.name ?? 'roof'} ${p.id ?? ''}`.trim();
      if (!topLevel || (src.level.elevation < topLevel.elevation && y < topLevel.elevation)) {
        warnings.push(`${label}: a roof below the highest level (a porch?); skipped, add it to plan.json`);
        return [];
      }
      warnings.push(`${label}: taken as a ${roofShapeOf(p).shape} roof from its box; check its heights`);
      return [{ p, y, label: src.label }];
    }),
  );
  let roof: Roof | undefined;
  if (roofPieces.length && topLevel) {
    const color = roofPieces.map((r) => sh3dColor(r.p.color)).find((c) => c);
    roof = {
      id: 'roof',
      level: topLevel.id,
      thickness: ROOF_THICKNESS,
      ...(color ? { finish: { color } } : {}),
      parts: roofPieces.map(({ p, y, label }, i): SlopedRoof => {
        const low = round(y - topLevel.elevation);
        const high = round(low + p.height / 100 - ROOF_THICKNESS);
        const { shape, gables } = roofShapeOf(p);
        return {
          type: 'sloped',
          id: `roof-${i + 1}`,
          outline: pieceOutline(p),
          ...(gables.length ? { gables } : {}),
          eaveHeight: shape === 'flat' ? high : Math.min(low, high),
          ridgeHeight: high,
          notes: `Imported from the box of ${label}${p.id ? `#${p.id}` : ''} as a ${shape} roof.`,
          assumed: true,
        };
      }),
      assumed: ['thickness'],
    };
    // the walls under it close the gables
    for (const w of wallsByLevel.get(topLevel.id)!) w.height ??= 'roof';
  }

  // ---- furniture: every other piece; the stairs and roofs are parts of the house, or a warning above names them
  const furniture: PlacedPiece[] = [];
  const leftOut = homes.flatMap((h) => h.home.unreadable);
  for (const { home } of homes) {
    for (const piece of [...home.pieces, ...home.lightsAndShelves]) {
      const src = sources.find((s) => s.home === home && belongs(s, piece.level));
      if (piece.staircaseCutOutShape || (home.pieces.includes(piece) && isRoof(piece))) continue;
      const reason = !src
        ? 'its floor is not in the file'
        : piece.hidden
          ? 'it is hidden in the drawing'
          : home.levels.find((l) => l.id === src.sh3dLevel)?.viewable === false
            ? 'its floor is switched off in the drawing'
            : piece.doorOrWindow
              ? 'it is a door or a window from an old version; open the drawing in a newer Sweet Home 3D and save it again'
              : undefined;
      if (reason) leftOut.push({ name: nameOf(piece), reason });
      else furniture.push({ piece, level: src!.level, files: src!.files });
    }
  }

  // ---- north / rotation
  let north = opts.northDeg;
  if (north === undefined) {
    // A compass left at its default (0) says nothing; prefer files where it was turned.
    const set = homes.map((h) => h.home.northDirection).filter((v): v is number => v !== undefined);
    const turned = set.filter((v) => Math.abs(v) > 1e-6);
    const distinct = [...new Set(turned.map((v) => round(v, 4)))];
    if (distinct.length > 1) warnings.push(`files disagree on the north direction (${distinct.join(', ')} rad); using the first`);
    if (turned.length && turned.length < set.length) warnings.push(`using the north direction ${round(turned[0]!, 4)} rad of the files that set one for all levels`);
    if (!set.length) warnings.push('no compass in the files; assuming north is plan up (rotation 0)');
    north = turned.length ? (turned[0]! * 180) / Math.PI : 0;
  }

  const plan: Plan = {
    schemaVersion: 1,
    units: 'm',
    notes: `Imported from ${inputs.map((i) => i.label).join(', ')} by import-sh3d.`,
    levels: sources.map((s) => s.level),
    walls,
    openings,
    ...(rooms.length ? { rooms } : {}),
    slabs,
    ...(stairs.length ? { stairs } : {}),
    ...(roof ? { roof } : {}),
  };
  const fp = allCorners.length ? bbox2(allCorners) : { min: [0, 0] as Vec2, max: [0, 0] as Vec2 };
  const manifest: Manifest = {
    schemaVersion: 1,
    ...(opts.name ? { name: opts.name } : {}),
    building: { egid: opts.egid ?? null },
    anchor: {
      lv95_e: opts.anchor.lv95_e,
      lv95_n: opts.anchor.lv95_n,
      height_ln02: opts.anchor.height_ln02 ?? null,
      local: [round((fp.min[0] + fp.max[0]) / 2), round((fp.min[1] + fp.max[1]) / 2)],
    },
    rotation_deg: round(north, 4),
    plan: 'plan.json',
    floors: sources.map((s, i) => ({ level: s.level.id, ...(s.level.name ? { name: s.level.name } : {}), glb: `build/floor_${i}.glb` })),
    roof: roof ? { glb: 'build/roof.glb' } : null,
  };
  return { plan, manifest, warnings, furniture, leftOut };
}

/**
 * Leaves of a door or window, and for a door with one leaf its hinge and side.
 * A sash angle is counter-clockwise as drawn, from the piece's own x axis: at
 * `startAngle` the leaf is closed, at `endAngle` open.
 */
function leavesOf(d: Sh3dDoorOrWindow, type: Opening['type'], f: WallFrame): Pick<Opening, 'leaves' | 'hinge' | 'opensTo'> {
  const label = `${d.catalogId ?? ''} ${d.name ?? ''}`;
  if (type === 'door' && /door ?frame/i.test(label)) return { leaves: 0 };
  if (d.sashes.length === 0) return /double/i.test(label) ? { leaves: 2 } : {};
  const leaves = Math.min(d.sashes.length, type === 'door' ? 2 : 4);
  const s = d.sashes[0]!;
  // direction of the open leaf in the plan (y down)
  const x = Math.cos(s.endAngle) * (d.mirrored ? -1 : 1);
  const y = -Math.sin(s.endAngle);
  const cos = Math.cos(d.angle);
  const sin = Math.sin(d.angle);
  const open: Vec2 = [x * cos - y * sin, x * sin + y * cos];
  const toLeft = open[0] * f.left[0] + open[1] * f.left[1];
  // a sash that slides, or whose open position is not drawn, has no side
  const swings = Math.abs(toLeft) > 0.3;
  const hingeX = (s.xAxis - 0.5) * (d.mirrored ? -1 : 1);
  const alongWall = hingeX * (cos * f.dir[0] + sin * f.dir[1]);
  return { leaves, ...(leaves === 1 && swings ? { hinge: alongWall < 0 ? 'start' : 'end' } : {}), ...(swings ? { opensTo: toLeft > 0 ? 'left' : 'right' } : {}) };
}

/** Maps a piece's own x (to its right) and y (to its front), metres from its centre, to the plan. */
function pieceSpace(p: Sh3dPiece): (x: number, y: number) => Vec2 {
  const [cos, sin] = [Math.cos(p.angle), Math.sin(p.angle)];
  return (x, y) => [round(p.x / 100 + x * cos - y * sin), round(p.y / 100 + x * sin + y * cos)];
}

/** The corners of a piece in the plan: back left, back right, front right, front left. */
function pieceOutline(p: Sh3dPiece): Vec2[] {
  const at = pieceSpace(p);
  const [w, d] = [p.width / 200, p.depth / 200];
  return [at(-w, -d), at(w, -d), at(w, d), at(-w, d)];
}

/** Whether a piece of furniture is a roof, by its name and size. */
function isRoof(p: Sh3dPiece): boolean {
  const words = `${p.catalogId ?? ''} ${p.name ?? ''}`;
  return ROOF_RE.test(words) && !NOT_ROOF_RE.test(words) && Math.min(p.width, p.depth) >= MIN_ROOF;
}

/** The shape of a roof piece from its name, and the edges of its outline (see pieceOutline) that stay upright. */
function roofShapeOf(p: Sh3dPiece): { shape: 'hipped' | 'flat' | 'lean-to' | 'gable'; gables: number[] } {
  const label = `${p.catalogId ?? ''} ${p.name ?? ''}`;
  if (/hip|walm|croupe|padiglione|cuatro aguas|pyramid/i.test(label)) return { shape: 'hipped', gables: [] };
  if (/flat|flach|\bplat|\bpian[oa]|plan[oa]\b/i.test(label)) return { shape: 'flat', gables: [] };
  // low at the front of the piece
  if (/lean|shed|pult|appentis|falda|un agua/i.test(label)) return { shape: 'lean-to', gables: [0, 1, 3] };
  // the ridge runs along the longer side
  return { shape: 'gable', gables: p.width >= p.depth ? [1, 3] : [0, 2] };
}

function wallHeight(w: Sh3dWall, src: SourceLevel, warnings: string[]): number | undefined {
  let h = w.height;
  if (w.heightAtEnd !== undefined && h !== undefined && Math.abs(w.heightAtEnd - h) > 0.01) {
    warnings.push(`${src.label}: wall ${w.id ?? ''} is sloped (${h} → ${w.heightAtEnd} cm); using the higher end`);
    h = Math.max(h, w.heightAtEnd);
  }
  if (h === undefined || src.defaultHeights.some((d) => Math.abs(d - h) < 0.01)) return undefined;
  return cm(h);
}

function wallCorners(w: Wall): Vec2[] {
  const f = wallFrame(w);
  const o: Vec2 = [(f.left[0] * w.thickness) / 2, (f.left[1] * w.thickness) / 2];
  return [w.start, w.end].flatMap((p): Vec2[] => [
    [p[0] + o[0], p[1] + o[1]],
    [p[0] - o[0], p[1] - o[1]],
  ]);
}
