/**
 * The courts of the map: basketball, small football and handball, tennis, volleyball, beach volleyball and rinks, alone or
 * several on one floor (pure). The lines have the sizes of the rules; where a place is smaller, the lines get smaller with
 * it and the baskets, goals and nets stay as they are. Frame of the place: +x is its right, z along its longer side.
 *
 * Sources of the sizes: FIBA Official Basketball Rules, article 2, and for one basket the FIBA 3x3 rules (15 × 11 m, the
 * basket on the longer side); IHF Rules of the Game, rule 1 (handball: 40 × 20 m, goals of 3 × 2 m, the 6 m and the 9 m
 * line), whose court and goals football on a small court uses too (FIFA Futsal Laws 1); ITF Rules of Tennis, rule 1 and
 * 2; FIVB Official Volleyball and Beach Volleyball Rules, 1 and 2; IIHF Official Rule Book, rules 1 and 2 (rinks up to
 * 60 × 30 m with round corners of 7 to 8.5 m, boards of 1.07 m, goals of 1.83 × 1.22 m on a line 4 m from the end), of
 * which the rinks for skater and inline hockey, from 40 × 20 m on, are smaller ones.
 */
import { BoxGeometry, CylinderGeometry, TorusGeometry, type BufferGeometry } from 'three';
import { FIXED_COURTS, LARGEST_RINK, type Court, type FixedCourt } from '../../tools/map/world/courts.ts';
import type { PitchSurface } from '../../tools/map/world/objects-format.ts';
import { panelsOf } from './fence-panels.ts';
import type { Foot, GroundArea, ObjectParts, Rgb, SharedMaterial, StandingPart } from './object-catalog.ts';
import type { Size } from './object-doc.ts';
import { shape, tube } from './object-shapes.ts';
import { FOOT, goal, netPiece, PAINT, pen, sportsGround } from './object-sports.ts';
import { coloured } from './street-furniture.ts';

/** The lines of a court are 5 cm wide; a little more, so they do not break up. */
const LINE = 0.07;
const [YELLOW, BLUE, LIGHT_BLUE]: readonly Rgb[] = [[0.66, 0.47, 0.04], [0.02, 0.07, 0.36], [0.2, 0.42, 0.66]];
const STEEL: Rgb = [0.2, 0.205, 0.21];
const WHITE: Rgb = [0.72, 0.73, 0.74];

/** One court in its own frame: the lines, and what stands on it. */
interface Laid {
  lines: GroundArea[];
  stands: { parts: readonly Shape[]; at: Foot }[];
}
interface Shape {
  geometry: BufferGeometry;
  material: SharedMaterial;
}

/** A court at (x, z) of the place, `across`: turned by 90°. */
function put(court: Laid, x: number, z: number, across: boolean): Laid {
  const at = (px: number, pz: number): readonly [number, number] => (across ? [x - pz, z + px] : [x + px, z + pz]);
  return {
    lines: court.lines.map((a) => ({ ...a, ring: a.ring.map(([px, pz]) => at(px, pz)) })),
    stands: court.stands.map(({ parts, at: f }) => {
      const [fx, fz] = at(f.x, f.z);
      return { parts, at: { x: fx, z: fz, turn: f.turn + (across ? 90 : 0) } };
    }),
  };
}

/** The middles of `n` things of width `w` side by side on `room`, at least `gap` apart where they fit. */
function sideBySide(n: number, w: number, room: number, gap: number): number[] {
  const free = room - n * w;
  const every = w + (n > 1 ? Math.max(free / n, Math.min(gap, free / (n - 1))) : 0);
  return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * every);
}

// ------------------------------------------------------------------ basketball

/** From the end line to the middle of the ring and to the line for the free throws, the radii of the arcs, and the key, m. */
const BASKET = { ring: 1.575, high: 3.05, free: 5.8, circle: 1.8, three: 6.75, corner: 0.9, key: 4.9 } as const;
/** A place shorter than this has one basket. */
const FULL_LENGTH = 17.5;
/** Two courts lie across a place that is at least so wide and so long: along it their baskets would stand in the middle of it. */
const TWO_ACROSS = { width: 18, length: 30 } as const;

/** A basket; the player looks to −z, its foot is on the end line and its post behind it. */
const basket = (): Shape[] => [
  {
    material: 'solid',
    geometry: shape('basket', () => [
      tube(0.07, 0.07, 3.2 + FOOT, -FOOT, 8, STEEL).translate(0, 0, 1),
      coloured(new BoxGeometry(0.08, 0.1, 2.2).translate(0, 3.15, -0.1), STEEL),
      coloured(new BoxGeometry(1.8, 1.05, 0.04).translate(0, 3.425, -1.2), WHITE),
      coloured(new TorusGeometry(0.225, 0.02, 4, 10).rotateX(Math.PI / 2).translate(0, BASKET.high, -BASKET.ring), [0.6, 0.12, 0.01]),
    ]),
  },
];

/** The lines of one basket: its end line lies at z = 0 and the court before it, `deep` m to −z. */
function keyLines(w: number, deep: number, { line, frame, arc }: ReturnType<typeof pen>): GroundArea[] {
  const out: GroundArea[] = [];
  const half = BASKET.key / 2;
  if (w > BASKET.key + 1 && deep > BASKET.free + BASKET.circle) out.push(...frame(-half, -BASKET.free, half, 0), ...arc(0, -BASKET.free, BASKET.circle, Math.PI, 2 * Math.PI));
  // (straight in the corners; the whole arc has to fit)
  const x = Math.min(6.6, w / 2 - BASKET.corner);
  if (x > half + 1 && deep > BASKET.ring + BASKET.three) {
    const up = Math.sqrt(BASKET.three ** 2 - x ** 2);
    const angle = Math.atan2(up, x);
    out.push(line(-x, -BASKET.ring - up, -x + LINE, 0), line(x - LINE, -BASKET.ring - up, x, 0), ...arc(0, -BASKET.ring, BASKET.three, Math.PI + angle, 2 * Math.PI - angle));
  }
  return out;
}

/** A court with a basket at each end, or with one at the end of +z. */
function basketballCourt([w, l]: Size, baskets: 0 | 1 | 2, colour: Rgb): Laid {
  const p = pen(LINE, colour);
  const [x, z] = [w / 2, l / 2];
  const own = (turned: boolean): Laid => {
    const lines = keyLines(w, baskets === 1 ? l : z, p);
    return { lines: lines.map((a) => ({ ...a, ring: a.ring.map(([px, pz]) => (turned ? [-px, -pz - z] : [px, pz + z]) as [number, number]) })), stands: baskets ? [{ parts: basket(), at: { x: 0, z: turned ? -z : z, turn: turned ? 180 : 0 } }] : [] };
  };
  const ends = baskets === 1 ? [own(false)] : [own(false), own(true)];
  return {
    lines: [...p.frame(-x, -z, x, z), ...(baskets === 1 ? [] : [p.line(-x + LINE, -LINE / 2, x - LINE, LINE / 2), ...p.arc(0, 0, Math.min(BASKET.circle, x / 2), 0, 2 * Math.PI)]), ...ends.flatMap((e) => e.lines)],
    stands: ends.flatMap((e) => e.stands),
  };
}

/** The courts for basketball on a place. `hoops`: how many baskets are mapped. */
function basketball([w, l]: Size, hoops: number | undefined, colour: Rgb): Laid[] {
  if (w < 3 || l < 3) return [];
  if (hoops === 1 || (hoops === undefined && l < FULL_LENGTH)) {
    // on the longer side, as in 3x3, unless the place is long
    const across = l < 1.45 * w;
    const [wide, deep] = across ? [Math.min(15, l), Math.min(11, w)] : [Math.min(15, w), Math.min(14, l)];
    // (at the edge of the place, where its post is off the court)
    return [put(basketballCourt([wide, deep], 1, colour), across ? -(w - deep) / 2 : 0, across ? 0 : (l - deep) / 2, across)];
  }
  const each = hoops === 0 ? 0 : 2;
  if (w >= TWO_ACROSS.width && l >= TWO_ACROSS.length) {
    const wide = Math.min(15, (l - 2) / 2);
    return sideBySide(hoops === 2 ? 1 : 2, wide, l, 2).map((at) => put(basketballCourt([wide, Math.min(28, w)], each, colour), 0, at, true));
  }
  return [basketballCourt([Math.min(15, w), Math.min(28, l)], each, colour)];
}

// ------------------------------------------------------------------ football and handball

/** The smallest place for two goals, and the largest court, m. */
const FIELD = { least: [8, 14], football: [25, 42], handball: [20, 40] } as const;
const GOAL = { width: 3, height: 2, deep: 0.9 } as const;

/** The court for football or handball, or for both: they share the lines and the goals. */
function field([w, l]: Size, football: boolean, handball: boolean, colour: Rgb): Laid[] {
  if (w < FIELD.least[0] || l < FIELD.least[1]) return [];
  const [most, longest] = handball ? FIELD.handball : FIELD.football;
  const [x, z] = [Math.min(most, w) / 2, Math.min(longest, l) / 2];
  const f = Math.min(1, x / 10, z / 20);
  const { line, frame, arc } = pen(LINE, colour);
  const lines = [...frame(-x, -z, x, z), line(-x + LINE, -LINE / 2, x - LINE, LINE / 2), ...(football ? arc(0, 0, 3 * f, 0, 2 * Math.PI) : [])];
  const post = GOAL.width / 2;
  const goalAt = goal(GOAL.width, GOAL.height, GOAL.deep);
  const stands: Laid['stands'] = [];
  for (const end of [-1, 1] as const) {
    // a quarter of a circle round each post, and a straight line between them
    const round = (r: number): GroundArea[] => [
      ...arc(-post, end * z, r, end > 0 ? Math.PI : Math.PI / 2, end > 0 ? 1.5 * Math.PI : Math.PI),
      ...arc(post, end * z, r, end > 0 ? 1.5 * Math.PI : 0, end > 0 ? 2 * Math.PI : Math.PI / 2),
    ];
    const near = end * (z - 6 * f);
    lines.push(...round(6 * f), line(-post, near - (end < 0 ? LINE : 0), post, near + (end > 0 ? LINE : 0)));
    if (handball && f === 1) {
      // (dashed, and cut at the side lines)
      lines.push(...round(9).filter((a, i) => i % 2 === 0 && a.ring.every(([px]) => Math.abs(px) < x)), line(-post, end * (z - 9) - LINE / 2, post, end * (z - 9) + LINE / 2), line(-0.5, end * (z - 7) - LINE / 2, 0.5, end * (z - 7) + LINE / 2));
    }
    stands.push({ parts: [{ geometry: goalAt.frame, material: 'solid' }, { geometry: goalAt.net, material: 'net' }], at: { x: 0, z: end * z, turn: end > 0 ? 0 : 180 } });
  }
  return [{ lines, stands }];
}

// ------------------------------------------------------------------ the courts with a net

/** A net across the court between two posts `reach` m from its middle; `low` to `high`, and `middle` high in its middle. */
const netAcross = (name: string, reach: number, low: number, high: number, middle: number, band: Rgb): Shape[] => {
  const key = `${name} ${reach}`;
  const quarter = (a: number, b: number, ya: number, yb: number): BufferGeometry => netPiece([[a, low, 0], [a, ya, 0], [b, yb, 0], [b, low, 0]], [[a, low], [a, ya], [b, yb], [b, low]]);
  const tape = (a: number, b: number, ya: number, yb: number): BufferGeometry => coloured(new BoxGeometry(Math.hypot(b - a, yb - ya), 0.07, 0.03).rotateZ(Math.atan2(yb - ya, b - a)).translate((a + b) / 2, (ya + yb) / 2 - 0.035, 0), band);
  return [
    { material: 'solid', geometry: shape(`${key} posts`, () => [...[-1, 1].map((s) => tube(0.045, 0.045, high + 0.03 + FOOT, -FOOT, 8, STEEL).translate(s * reach, 0, 0)), tape(-reach, 0, high, middle), tape(0, reach, middle, high)]) },
    { material: 'net', geometry: shape(`${key} net`, () => [quarter(-reach, 0, high, middle), quarter(0, reach, middle, high)]) },
  ];
};
/** The lines of tennis, m from the middle: of the singles, and of the service. */
const [SINGLES, SERVICE] = [4.115, 6.4];

/** A court of fixed size, `width` m wide, with its net; smaller by `f`, where the place has no room. The nets come in steps, so that few shapes are needed. */
function netCourt(kind: FixedCourt, width: number, f: number, colour: Rgb): Laid {
  const { length } = FIXED_COURTS[kind];
  const { line, frame } = pen(LINE, colour);
  const [x, z, net] = [(width / 2) * f, (length / 2) * f, Math.ceil(f * 4) / 4];
  const lines = frame(-x, -z, x, z);
  if (kind === 'tennis') {
    const [s, v] = [SINGLES * f, SERVICE * f];
    if (width > 2 * SINGLES) lines.push(...[-1, 1].map((side) => line(side * s - LINE / 2, -z + LINE, side * s + LINE / 2, z - LINE)));
    lines.push(...[-1, 1].flatMap((side) => [line(-s + LINE / 2, side * v - LINE / 2, s - LINE / 2, side * v + LINE / 2), line(-LINE / 2, side > 0 ? z - LINE - 0.15 : -z + LINE, LINE / 2, side > 0 ? z - LINE : -z + LINE + 0.15)]), line(-LINE / 2, -v + LINE / 2, LINE / 2, v - LINE / 2));
    return { lines, stands: [{ parts: netAcross('tennis', 6.4 * net, 0, 1.07, 0.914, WHITE), at: { x: 0, z: 0, turn: 0 } }] };
  }
  if (kind === 'volleyball') lines.push(...[-3 * f, 0, 3 * f].map((at) => line(-x + LINE, at - LINE / 2, x - LINE, at + LINE / 2)));
  return { lines, stands: [{ parts: netAcross(kind, (width / 2 + 1) * net, 1.43, 2.43, 2.43, WHITE), at: { x: 0, z: 0, turn: 0 } }] };
}

/** Less than this much of its size is no court any more. */
const LEAST = 0.45;
/** As many courts as have room side by side, along the place or across it; one that is smaller where none has. */
function netCourts([w, l]: Size, kind: FixedCourt, colour: Rgb): Laid[] {
  const { length, gap } = FIXED_COURTS[kind];
  // (a tennis court can be one for singles only)
  const width = kind === 'tennis' && w > 0.97 * 2 * SINGLES && w < 0.9 * FIXED_COURTS.tennis.width ? 2 * SINGLES : FIXED_COURTS[kind].width;
  // (one that lacks a few centimetres has room)
  const count = (along: number, beside: number): number => (along >= 0.97 * length ? Math.floor((beside + gap + 0.03 * width) / (width + gap)) : 0);
  const [n, across] = count(l, w) >= count(w, l) ? [count(l, w), false] : [count(w, l), true];
  const f = n ? 1 : Math.min(1, l / length, w / width);
  if (f < LEAST) return [];
  const court = netCourt(kind, width, f, colour);
  return sideBySide(Math.max(1, n), width * f, across ? l : w, gap).map((at) => (across ? put(court, 0, at, true) : put(court, at, 0, false)));
}

// ------------------------------------------------------------------ hockey

const RINK = { boards: 1.1, foot: 0.7, corner: 0.27, roundest: 8.5, line: 4, circle: 4.5, panel: 2, least: [9, 16] } as const;
const [RED, BOARD, KICK]: readonly Rgb[] = [[0.42, 0.03, 0.03], [0.62, 0.63, 0.62], [0.62, 0.45, 0.03]];

/** A piece of the boards along x, whose inner side is at z = 0: white, with a yellow foot and a dark rail on top. */
const board = (): Shape => ({
  material: 'solid',
  geometry: shape('boards', () => {
    const long = RINK.panel + 0.06;
    const slab = (from: number, to: number, thick: number, rgb: Rgb): BufferGeometry => coloured(new BoxGeometry(long, to - from, thick).translate(0, (from + to) / 2, 0), rgb);
    return [slab(-RINK.foot, 0.02, 0.08, KICK!), slab(0.02, 0.22, 0.1, KICK!), slab(0.22, RINK.boards - 0.05, 0.08, BOARD!), slab(RINK.boards - 0.05, RINK.boards, 0.12, STEEL)];
  }),
});

/** The edge of a rink with its round corners, closed. */
function rinkEdge([w, l]: Size): (readonly [number, number])[] {
  const r = Math.min(RINK.roundest, w * RINK.corner);
  const n = 6;
  const ring = [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sz], k) =>
    Array.from({ length: n + 1 }, (_, i): readonly [number, number] => {
      const t = ((k + i / n) * Math.PI) / 2;
      return [sx! * (w / 2 - r) + r * Math.cos(t), sz! * (l / 2 - r) + r * Math.sin(t)];
    }),
  );
  return [...ring, ring[0]!];
}

/** A rink: boards all round, a goal at each end, the middle line (red on ice, white on a hard floor) and the circles. */
function hockey(room: Size, ice: boolean): Laid[] {
  const size: Size = [Math.min(room[0], LARGEST_RINK.width), Math.min(room[1], LARGEST_RINK.length)];
  const [w, l] = size;
  if (w < RINK.least[0] || l < RINK.least[1]) return [];
  const f = Math.min(1, l / 60, w / 30);
  const { line, arc, spot } = pen(LINE, PAINT);
  const middle = ice ? pen(0.3, RED!).line(-w / 2 + 0.05, -0.15, w / 2 - 0.05, 0.15) : line(-w / 2 + 0.05, -LINE / 2, w / 2 - 0.05, LINE / 2);
  const goalLine = l / 2 - RINK.line * f;
  // (the goal lines end at the round corners)
  const r = Math.min(RINK.roundest, w * RINK.corner);
  const half = w / 2 - r + Math.sqrt(Math.max(0, r ** 2 - (r - RINK.line * f) ** 2));
  const round = RINK.circle * f;
  const lines = [middle, ...arc(0, 0, round, 0, 2 * Math.PI)];
  for (const end of [-1, 1] as const) {
    lines.push(line(-half, end * goalLine - LINE / 2, half, end * goalLine + LINE / 2));
    for (const side of [-1, 1] as const) lines.push(...arc(side * w * 0.235, end * (goalLine - 6 * f), round, 0, 2 * Math.PI), spot(side * w * 0.235, end * (goalLine - 6 * f)));
  }
  const net = goal(1.83, 1.22, 1);
  const edge = rinkEdge(size).flat();
  return [{ lines, stands: [
    ...panelsOf(edge, RINK.panel).map((at) => ({ parts: [board()], at })),
    ...([-1, 1] as const).map((end) => ({ parts: [{ geometry: net.frame, material: 'solid' as const }, { geometry: net.net, material: 'net' as const }], at: { x: 0, z: end * goalLine, turn: end > 0 ? 0 : 180 } })),
  ] }];
}

// ------------------------------------------------------------------ all of them

/** A place with its courts: `size` between its lines, and its floor `border` m larger on each side, if its surface is known. */
export function courtParts(size: Size, courts: readonly Court[], { surface, border = 0, hoops }: { surface?: PitchSurface | undefined; border?: number | undefined; hoops?: number | undefined }): ObjectParts {
  const has = (c: Court): boolean => courts.includes(c);
  const [football, handball] = [has('football'), has('handball')];
  // several sports on one floor: each has its colour
  const colour = (c: Rgb): Rgb => (courts.length > 1 && !(courts.length === 2 && football && handball) ? c : PAINT);
  const laid = [
    ...(football || handball ? field(size, football, handball, colour(YELLOW!)) : []),
    ...(has('volleyball') ? netCourts(size, 'volleyball', colour(LIGHT_BLUE!)) : []),
    ...(has('beachvolleyball') ? netCourts(size, 'beachvolleyball', BLUE!) : []),
    ...(has('tennis') ? netCourts(size, 'tennis', PAINT) : []),
    ...(has('basketball') ? basketball(size, hoops, PAINT) : []),
    ...(has('hockey') ? hockey(size, surface === 'ice') : []),
  ];
  const standing = new Map<BufferGeometry, StandingPart & { feet: Foot[] }>();
  for (const { parts, at } of laid.flatMap((c) => c.stands))
    for (const { geometry, material } of parts) {
      const known = standing.get(geometry);
      if (known) known.feet.push(at);
      else standing.set(geometry, { geometry, material, feet: [at] });
    }
  const [x, z] = [size[0] / 2 + border, size[1] / 2 + border];
  // (the ground of a rink ends at its boards, when they stand at its edge)
  const round = has('hockey') && laid.length && size[0] <= LARGEST_RINK.width && size[1] <= LARGEST_RINK.length;
  const floor = round ? rinkEdge(size).slice(0, -1) : ([[-x, -z], [x, -z], [x, z], [-x, z]] as const);
  return { ground: [...(surface ? [sportsGround(floor, surface)] : []), ...laid.flatMap((c) => c.lines)], ...(standing.size ? { standing: [...standing.values()] } : {}) };
}
