/**
 * `validate`: JSON Schema check plus geometry checks on plan.json and
 * manifest.json. Errors make the plan unusable for `build`; warnings are
 * worth a look but do not block.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { EPS, pointInPolygon, signedArea } from './geometry.ts';
import { clearRange, levelMap, openingClearance, wallEnds, nextLevel, sortedLevels, stairRise, wallFrame } from './model.ts';
import { isConvex } from './roof.ts';
import { tidyPlan } from './tidy.ts';
import type { Manifest, Plan, Vec2 } from './types.ts';

const require = createRequire(import.meta.url);
// ajv ships CommonJS; the 2020-12 build lives in a sub-path.
const Ajv2020 = require('ajv/dist/2020') as typeof import('ajv/dist/2020.js').default;

export interface Issue {
  level: 'error' | 'warning';
  path: string;
  message: string;
}

export interface Report {
  errors: Issue[];
  warnings: Issue[];
}

const TOL = 0.005;

function loadSchema(name: string): object {
  return JSON.parse(readFileSync(new URL(`./schema/${name}`, import.meta.url), 'utf8')) as object;
}

let validators: { plan: (d: unknown) => boolean; manifest: (d: unknown) => boolean; ajv: InstanceType<typeof Ajv2020> } | undefined;

function getValidators() {
  if (!validators) {
    const ajv = new Ajv2020({ allErrors: true, strict: true, strictTuples: false });
    validators = { plan: ajv.compile(loadSchema('plan.schema.json')), manifest: ajv.compile(loadSchema('manifest.schema.json')), ajv };
  }
  return validators;
}

function schemaIssues(kind: 'plan' | 'manifest', data: unknown): Issue[] {
  const v = getValidators();
  const fn = v[kind] as ((d: unknown) => boolean) & { errors?: { instancePath: string; message?: string }[] | null };
  if (fn(data)) return [];
  return (fn.errors ?? []).map((e) => ({ level: 'error' as const, path: `${kind}${e.instancePath}`, message: `schema: ${e.message ?? 'invalid'}` }));
}

/** Geometry and reference checks. Assumes the plan passed the schema. */
export function checkPlan(source: Plan): Issue[] {
  const plan = tidyPlan(source);
  const issues: Issue[] = [];
  const err = (path: string, message: string) => issues.push({ level: 'error', path, message });
  const warn = (path: string, message: string) => issues.push({ level: 'warning', path, message });

  // unique ids across the whole plan
  const seen = new Map<string, string>();
  const ids: [string, string][] = [
    ...plan.levels.map((l, i): [string, string] => [l.id, `levels[${i}]`]),
    ...plan.walls.map((w, i): [string, string] => [w.id, `walls[${i}]`]),
    ...plan.openings.map((o, i): [string, string] => [o.id, `openings[${i}]`]),
    ...(plan.rooms ?? []).map((r, i): [string, string] => [r.id, `rooms[${i}]`]),
    ...plan.slabs.flatMap((s, i): [string, string][] => [[s.id, `slabs[${i}]`], ...(s.holes ?? []).map((h, j): [string, string] => [h.id, `slabs[${i}].holes[${j}]`])]),
    ...(plan.stairs ?? []).flatMap((s, i): [string, string][] => [[s.id, `stairs[${i}]`], ...s.parts.map((p, j): [string, string] => [p.id, `stairs[${i}].parts[${j}]`])]),
    ...(plan.roof ? [[plan.roof.id, 'roof'] as [string, string], ...plan.roof.parts.map((p, j): [string, string] => [p.id, `roof.parts[${j}]`])] : []),
  ];
  for (const [id, path] of ids) {
    const prev = seen.get(id);
    if (prev) err(path, `duplicate id "${id}" (also at ${prev})`);
    else seen.set(id, path);
  }

  const levels = levelMap(plan);
  const walls = new Map(plan.walls.map((w) => [w.id, w]));
  const refLevel = (path: string, id: string) => {
    if (!levels.has(id)) err(path, `unknown level "${id}"`);
  };

  // levels
  const sorted = sortedLevels(plan);
  for (const [i, l] of sorted.entries()) {
    const next = sorted[i + 1];
    const path = `levels[${plan.levels.indexOf(l)}]`;
    if (next && Math.abs(next.elevation - l.elevation) < EPS) err(path, `levels "${l.id}" and "${next.id}" have the same elevation`);
    if (next && l.ceilingHeight + next.slabThickness > next.elevation - l.elevation + TOL)
      warn(path, `ceiling height ${l.ceilingHeight} + slab ${next.slabThickness} of "${next.id}" exceed the floor-to-floor height ${(next.elevation - l.elevation).toFixed(3)}`);
  }

  // walls
  for (const [i, w] of plan.walls.entries()) {
    const path = `walls[${i}]`;
    refLevel(`${path}.level`, w.level);
    if (wallFrame(w).length < 0.001) err(path, `wall "${w.id}" has zero length`);
  }

  for (const [i, w] of plan.walls.entries()) {
    const twin = plan.walls.slice(0, i).find((v) => {
      const same = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
      return v.level === w.level && ((same(v.start, w.start) && same(v.end, w.end)) || (same(v.start, w.end) && same(v.end, w.start)));
    });
    if (twin) warn(`walls[${i}]`, `walls "${twin.id}" and "${w.id}" stand between the same two points; this leaves holes at their corners, remove one`);
  }

  // openings
  const byWall = new Map<string, { a: number; b: number; id: string }[]>();
  for (const [i, o] of plan.openings.entries()) {
    const path = `openings[${i}]`;
    const wall = walls.get(o.wall);
    if (!wall) {
      err(`${path}.wall`, `unknown wall "${o.wall}"`);
      continue;
    }
    const level = levels.get(wall.level);
    const f = wallFrame(wall);
    const len = f.length;
    const a = o.offset - o.width / 2;
    const b = o.offset + o.width / 2;
    if (len > EPS) {
      const [from, to] = clearRange(plan, wall);
      if (a < from - TOL || b > to + TOL) warn(path, `opening "${o.id}" (${a.toFixed(3)}..${b.toFixed(3)}) reaches into a corner of wall "${wall.id}" (free from ${from.toFixed(3)} to ${to.toFixed(3)})`);
      const joint = plan.walls.find(
        (w) =>
          w !== wall &&
          w.level === wall.level &&
          wallFrame(w).length > EPS &&
          wallEnds(plan, w).some((e, k) => {
            if (e.behindLeft !== wall || e.behindRight !== wall) return false;
            const p = k === 0 ? w.start : w.end;
            const u = (p[0] - f.start[0]) * f.dir[0] + (p[1] - f.start[1]) * f.dir[1];
            return u > w.thickness / 2 && u < len - w.thickness / 2 && a < u + w.thickness / 2 - TOL && b > u - w.thickness / 2 + TOL;
          }),
      );
      if (joint) warn(path, `opening "${o.id}" lies where wall "${joint.id}" runs into wall "${wall.id}"`);
    }
    if (a < -TOL || b > len + TOL) err(path, `opening "${o.id}" (${a.toFixed(3)}..${b.toFixed(3)}) runs past the ends of wall "${wall.id}" (length ${len.toFixed(3)})`);
    if (level && len > EPS) {
      const top = openingClearance(plan, wall, level, Math.max(0, a), Math.min(len, b));
      if (o.sill + o.height > top + TOL) err(path, `opening "${o.id}" top ${(o.sill + o.height).toFixed(3)} is above the top of wall "${wall.id}" (${top.toFixed(3)} over the opening)`);
    }
    const list = byWall.get(wall.id) ?? [];
    for (const other of list) if (a < other.b - TOL && b > other.a + TOL) warn(path, `opening "${o.id}" overlaps opening "${other.id}" on wall "${wall.id}"`);
    list.push({ a, b, id: o.id });
    byWall.set(wall.id, list);
  }

  // rooms
  for (const [i, r] of (plan.rooms ?? []).entries()) {
    refLevel(`rooms[${i}].level`, r.level);
    if (Math.abs(signedArea(r.outline)) < EPS) err(`rooms[${i}]`, `room "${r.id}" has zero area`);
  }

  // slabs
  for (const [i, s] of plan.slabs.entries()) {
    const path = `slabs[${i}]`;
    refLevel(`${path}.level`, s.level);
    if (Math.abs(signedArea(s.outline)) < EPS) err(path, `slab "${s.id}" has zero area`);
    for (const [j, h] of (s.holes ?? []).entries()) {
      if (!h.outline.every((p) => pointInPolygon(p, s.outline))) err(`${path}.holes[${j}]`, `hole "${h.id}" is not inside the outline of slab "${s.id}"`);
      if (Math.abs(signedArea(h.outline)) < EPS) err(`${path}.holes[${j}]`, `hole "${h.id}" has zero area`);
    }
  }
  for (const l of plan.levels) if (!plan.slabs.some((s) => s.level === l.id)) warn(`levels[${plan.levels.indexOf(l)}]`, `level "${l.id}" has no floor slab`);

  // stairs
  for (const [i, s] of (plan.stairs ?? []).entries()) {
    const path = `stairs[${i}]`;
    refLevel(`${path}.fromLevel`, s.fromLevel);
    refLevel(`${path}.toLevel`, s.toLevel);
    const from = levels.get(s.fromLevel);
    const to = levels.get(s.toLevel);
    if (from && to) {
      const diff = to.elevation - from.elevation;
      const rise = stairRise(s);
      if (diff <= 0) err(path, `stair "${s.id}" goes from "${from.id}" to "${to.id}", which is not higher`);
      else if (Math.abs(rise - diff) > 0.01) err(path, `stair "${s.id}" rises ${rise.toFixed(3)} m but the levels differ by ${diff.toFixed(3)} m`);
      if (to && nextLevel(plan, from)?.id !== to.id) warn(path, `stair "${s.id}" skips a level`);
    }
    for (const [j, p] of s.parts.entries()) {
      if (p.type === 'flight' && Math.hypot(p.to[0] - p.from[0], p.to[1] - p.from[1]) < 0.01) err(`${path}.parts[${j}]`, `flight "${p.id}" has zero length`);
      if (p.type === 'landing' && Math.abs(signedArea(p.outline)) < EPS) err(`${path}.parts[${j}]`, `landing "${p.id}" has zero area`);
    }
  }

  // roof
  if (plan.roof) {
    refLevel('roof.level', plan.roof.level);
    for (const [j, p] of plan.roof.parts.entries()) {
      const path = `roof.parts[${j}]`;
      const eaves = p.type === 'lean-to' ? p.lowHeight : p.eaveHeight;
      if (eaves < 0) warn(path, `roof part "${p.id}" starts ${(-eaves).toFixed(2)} m below the floor of level "${plan.roof.level}"; heights count from that floor`);
      if (p.type === 'sloped') {
        if (!isConvex(p.outline)) err(path, `roof part "${p.id}" needs an outline without inner corners; make an L-shaped roof from two parts that overlap`);
        if (p.gables?.some((g) => g >= p.outline.length)) err(path, `roof part "${p.id}" names a gable edge it does not have (edges 0 to ${p.outline.length - 1})`);
        else if (p.outline.every((_, i) => p.gables?.includes(i))) err(path, `roof part "${p.id}" needs at least one edge that is not a gable`);
        if (p.ridgeHeight < p.eaveHeight) err(path, `roof part "${p.id}" has its ridge below its eaves`);
        continue;
      }
      if (p.max[0] - p.min[0] < 0.01 || p.max[1] - p.min[1] < 0.01) err(path, `roof part "${p.id}" needs max > min on both axes`);
      if (p.type === 'gable' && p.ridgeHeight < p.eaveHeight) err(path, `gable "${p.id}" has its ridge below its eaves`);
      if (p.type === 'lean-to' && p.highHeight < p.lowHeight) err(path, `lean-to "${p.id}" has highHeight below lowHeight`);
    }
  }
  return issues;
}

export function checkManifest(manifest: Manifest, plan?: Plan): Issue[] {
  const issues: Issue[] = [];
  const offset = manifest.anchor.height_offset ?? 0;
  if (Math.abs(offset) > 3) issues.push({ level: 'warning', path: 'manifest.anchor.height_offset', message: `${offset} m is a large nudge; is height_ln02 or the plan's level elevation wrong instead?` });
  if (plan) {
    const ids = new Set(plan.levels.map((l) => l.id));
    for (const [i, f] of manifest.floors.entries()) if (!ids.has(f.level)) issues.push({ level: 'error', path: `manifest.floors[${i}]`, message: `unknown level "${f.level}"` });
  }
  return issues;
}

export function validatePlan(plan: unknown, manifest?: unknown): Report {
  const issues = schemaIssues('plan', plan);
  if (manifest !== undefined) issues.push(...schemaIssues('manifest', manifest));
  if (issues.length === 0) {
    issues.push(...checkPlan(plan as Plan));
    if (manifest !== undefined) issues.push(...checkManifest(manifest as Manifest, plan as Plan));
  }
  return { errors: issues.filter((i) => i.level === 'error'), warnings: issues.filter((i) => i.level === 'warning') };
}

export function formatReport(r: Report): string[] {
  return [...r.errors.map((i) => `error   ${i.path}: ${i.message}`), ...r.warnings.map((i) => `warning ${i.path}: ${i.message}`)];
}
