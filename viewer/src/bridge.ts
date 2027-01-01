/** Shared deck geometry in the world frame. The normal includes the mitre at a bend. */
export interface EdgePoint {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
}
export interface Rail {
  a: EdgePoint;
  b: EdgePoint;
}
export interface Deck {
  /** Left and right at the start, right and left at the end. */
  slabs: [EdgePoint, EdgePoint, EdgePoint, EdgePoint][];
  rails: Rail[];
}
/** The bridges of the roads of one road tile; their rails stop a vehicle. */
export type Bridge = Deck;
/** A piece of a path's bridge; its railings hold a vehicle in their own way (path-rails.ts). */
export interface PathDeck extends Deck {
  /** Of the path, without its shoulders, m. */
  width: number;
  /** The corners where another bridge goes on, also one of the next tile: no end there. */
  on: EdgePoint[];
  /** Those where it goes on straight, and the railing with it. */
  railsOn: EdgePoint[];
}

export const RAIL_HEIGHT = 0.94;

export function between(a: EdgePoint, b: EdgePoint, t: number): EdgePoint {
  if (t === 0) return a;
  if (t === 1) return b;
  return {
    x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
    nx: a.nx + (b.nx - a.nx) * t, nz: a.nz + (b.nz - a.nz) * t,
  };
}

/** Clip both the mesh and the contact line where a road or junction meets this edge.
 * Keep long exposed runs as single segments, including on old sparse centrelines. */
export function exposed(a: EdgePoint, b: EdgePoint, blocked: (p: EdgePoint) => boolean): Rail[] {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.ceil(length / 0.45);
  const runs: Rail[] = [];
  let start = 0;
  for (let i = 0; i <= n; i++) {
    if (i < n && !blocked(between(a, b, (i + 0.5) / n))) continue;
    if (i > start) runs.push({ a: between(a, b, start / n), b: between(a, b, i / n) });
    start = i + 1;
  }
  return runs;
}

/** The parts of a slab whose middle nothing covers. */
export function uncovered([a, b, c, d]: Deck['slabs'][number], covered: (x: number, y: number, z: number) => boolean): Deck['slabs'] {
  const middle = { a: between(a, b, 0.5), b: between(d, c, 0.5) };
  const n = Math.max(1, Math.ceil(Math.hypot(middle.b.x - middle.a.x, middle.b.z - middle.a.z) / 0.25));
  const parts: Deck['slabs'] = [];
  let start = 0;
  for (let i = 0; i <= n; i++) {
    if (i < n) {
      const p = between(middle.a, middle.b, (i + 0.5) / n);
      if (!covered(p.x, p.y, p.z)) continue;
    }
    if (i > start) parts.push([between(a, d, start / n), between(b, c, start / n), between(b, c, i / n), between(a, d, i / n)]);
    start = i + 1;
  }
  return parts;
}

/**
 * Takes the folds out of the decks of the segments of one line: `parts` has the slabs of each, `along` their directions.
 * In a short, sharp bend the inside edge would run backwards. Its corners come together there, and the slabs are triangles.
 * The corners at the two ends of the line stay: the next tile has them too.
 */
export function unfold(parts: Deck['slabs'][], along: readonly (readonly [number, number])[]): void {
  for (const [from, to] of [[0, 3], [1, 2]] as const) {
    parts.forEach((slabs, k) => {
      const [dx, dz] = along[k]!;
      const at = (p: EdgePoint) => p.x * dx + p.z * dz;
      const last = slabs.at(-1)!;
      let [a, b] = [slabs[0]![from], last[to]];
      if (at(b) <= at(a)) {
        a = b = k === 0 ? a : k === parts.length - 1 ? b : between(a, b, 0.5);
        slabs[0]![from] = last[to] = a;
        const [before, after] = [parts[k - 1]?.at(-1), parts[k + 1]?.[0]];
        if (before) before[to] = a;
        if (after) after[from] = a;
      }
      for (const slab of slabs) for (const i of [from, to]) slab[i] = at(slab[i]) <= at(a) ? a : at(slab[i]) >= at(b) ? b : slab[i];
    });
  }
}

/** What moves a body circle out of a rail or a wall, in plan. */
export interface Push {
  x: number;
  z: number;
}

/** A boost can start after the vehicle chose this frame's subdivisions. Sweep
 * the body circle, which has moved by (dx, dz) to (x, z), at intervals shorter than its radius even in that first frame. */
export function sweptPush(pushAt: (x: number, z: number) => Push | undefined, x: number, z: number, radius: number, dx: number, dz: number): Push | undefined {
  if (!(radius > 0)) return undefined;
  const step = radius * 0.8;
  if (dx * dx + dz * dz <= step * step) return pushAt(x, z);
  const samples = Math.ceil(Math.hypot(dx, dz) / step);
  for (let j = samples - 1; j >= 0; j--) {
    const rx = (dx * j) / samples;
    const rz = (dz * j) / samples;
    const push = pushAt(x - rx, z - rz);
    if (!push) continue;
    // Keep the remaining travel along the rail, cancel only motion into it.
    const dot = rx * push.x + rz * push.z;
    if (dot >= 0) return push;
    const scale = 1 - dot / (push.x * push.x + push.z * push.z);
    return { x: push.x * scale, z: push.z * scale };
  }
  return undefined;
}

/** Finite line against the vehicle's body circles on every physics substep.
 * Only lateral correction, even on a bank. The height is measured at the wheels. */
export function railPush({ a, b }: Rail, x: number, y: number, z: number, radius: number) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq < 1e-12) return;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
  const height = y - (a.y + t * (b.y - a.y));
  if (height < -0.65 || height > RAIL_HEIGHT) return;
  const px = x - a.x - dx * t;
  const pz = z - a.z - dz * t;
  const d = Math.hypot(px, pz);
  if (d >= radius || d < 1e-9) return;
  return { x: px * (radius / d - 1), z: pz * (radius / d - 1) };
}
