#!/usr/bin/env node
/**
 * house — command-line tools for the private house package (plan.json,
 * manifest.json, build/). See docs/house-schema.md.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildHouse } from './build.ts';
import { bytesText } from '../object/report.ts';
import { packageChecksums } from './checksums.ts';
import { buildFurniture, FURNITURE_GENERATOR, someOf } from './furniture.ts';
import { readGlbInfo, writeGlb } from './gltf.ts';
import { importSh3d, readInputs, type ImportResult } from './import-sh3d.ts';
import { readHouseSite } from './site.ts';
import { INTERIOR_FILES, type Manifest, type Plan } from './types.ts';
import { formatReport, validatePlan } from './validate.ts';

const [INTERIOR, FURNITURE_FILE] = INTERIOR_FILES;

const USAGE = `Usage: house <command> [options]

Commands:
  import-sh3d <file...> --out <dir> (--site <site.json> | --anchor <E,N>) [options]
      Sweet Home 3D file(s) (.sh3d or Home.xml) -> <dir>/plan.json + <dir>/manifest.json,
      and its furniture -> <dir>/furniture.glb.
      One multi-level file, or several single-floor files from the lowest floor up.
      --site <path>           Read the LV95 anchor and EGID from a site file (house.lv95_e/n, house.egid).
      --anchor <E,N>          LV95 anchor instead of --site.
      --egid <n>              Federal building ID (optional).
      --height-ln02 <m>       LN02 height of the house origin (optional).
      --floor-height <m>      Floor-to-floor height for single-floor files. Default 2.8.
      --slab <m>              Slab thickness for single-floor files. Default 0.25.
      --ceiling-height <m>    Ceiling height for single-floor files. Default floor height - slab.
      --north-deg <deg>       North direction, clockwise from plan up. Default: the files' compass.
      --name <text>           Name stored in the manifest.
      --force                 Overwrite an existing plan.json.
      --furniture-only        Only write furniture.glb; the package keeps its plan.json and manifest.json
                              (needs no --site or --anchor).

  validate <dir|plan.json>
      Schema and geometry checks. Exit code 1 on errors.

  build <dir|plan.json> [--out <dir>]
      plan.json -> build/floor_<n>.glb per level and build/roof.glb; updates manifest.json
      (also its checksums, when it has them).

  checksums <dir>
      Writes the size and SHA-256 of the built package's files into manifest.json, for a
      package that a viewer loads from somewhere else. Run it again after changing a file.

  -h, --help                  Show this help.`;

export interface RunOptions {
  argv: string[];
  log?: (line: string) => void;
}

function planPaths(target: string): { dir: string; plan: string; manifest: string } {
  const isDir = existsSync(target) && statSync(target).isDirectory();
  const dir = isDir ? target : path.dirname(target);
  return { dir, plan: isDir ? path.join(dir, 'plan.json') : target, manifest: path.join(dir, 'manifest.json') };
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file: string, data: unknown) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

function parseNumber(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${flag} needs a number, got "${value}"`);
  return n;
}

function cmdImport(args: string[], log: (l: string) => void): number {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      site: { type: 'string' },
      anchor: { type: 'string' },
      egid: { type: 'string' },
      'height-ln02': { type: 'string' },
      'floor-height': { type: 'string', default: '2.8' },
      slab: { type: 'string', default: '0.25' },
      'ceiling-height': { type: 'string' },
      'north-deg': { type: 'string' },
      name: { type: 'string' },
      force: { type: 'boolean', default: false },
      'furniture-only': { type: 'boolean', default: false },
    },
  });
  if (positionals.length === 0) throw new Error('import-sh3d needs at least one input file');
  if (!values.out) throw new Error('import-sh3d needs --out <dir>');
  let anchor: { lv95_e: number; lv95_n: number };
  let egid = parseNumber(values.egid, '--egid') ?? null;
  if (values.site) {
    const site = readHouseSite(values.site);
    anchor = { lv95_e: site.lv95_e, lv95_n: site.lv95_n };
    egid = egid ?? site.egid ?? null;
  } else if (values.anchor) {
    const [e, n] = values.anchor.split(',').map((v) => Number(v.trim()));
    if (!Number.isFinite(e) || !Number.isFinite(n)) throw new Error('--anchor needs "E,N" in LV95 metres');
    anchor = { lv95_e: e!, lv95_n: n! };
  } else if (values['furniture-only']) {
    anchor = { lv95_e: 0, lv95_n: 0 }; // not written
  } else {
    throw new Error('import-sh3d needs --site <site.json> or --anchor <E,N>');
  }
  const out = values.out;
  const planFile = path.join(out, 'plan.json');
  if (values['furniture-only']) {
    if (!existsSync(planFile)) throw new Error(`${planFile} is missing; import the house first, without --furniture-only`);
  } else if (existsSync(planFile) && !values.force) throw new Error(`${planFile} exists; plan.json is the canonical source. Pass --force to overwrite it, or --furniture-only to import only the furniture.`);

  const result = importSh3d(readInputs(positionals), {
    floorHeight: parseNumber(values['floor-height'], '--floor-height')!,
    slabThickness: parseNumber(values.slab, '--slab')!,
    ceilingHeight: parseNumber(values['ceiling-height'], '--ceiling-height'),
    northDeg: parseNumber(values['north-deg'], '--north-deg'),
    anchor: { ...anchor, height_ln02: parseNumber(values['height-ln02'], '--height-ln02') ?? null },
    egid,
    name: values.name,
  });
  if (values['furniture-only']) {
    const plan = readJson(planFile) as Plan;
    // on the floors of the package, which a person may have moved
    const furniture = result.furniture.map((f) => ({ ...f, level: plan.levels.find((l) => l.id === f.level.id) ?? f.level }));
    writeFurniture(out, { ...result, plan, furniture }, log);
    const { manifest } = planPaths(out);
    const old = existsSync(manifest) ? (readJson(manifest) as Manifest) : undefined;
    if (old?.files) writeJson(manifest, { ...old, files: packageChecksums(out, old) });
    return 0;
  }
  mkdirSync(out, { recursive: true });
  writeJson(planFile, result.plan);
  writeJson(path.join(out, 'manifest.json'), result.manifest);
  for (const w of result.warnings) log(`warning ${w}`);
  const p = result.plan;
  log(`Imported ${p.levels.length} level(s), ${p.walls.length} walls, ${p.openings.length} openings, ${p.rooms?.length ?? 0} rooms -> ${out}`);
  writeFurniture(out, result, log);
  return 0;
}

/** Whether this tool made the file, so it may replace or remove it. */
function isOurs(file: string): boolean {
  try {
    return readGlbInfo(readFileSync(file)).json.asset.generator === FURNITURE_GENERATOR;
  } catch {
    return false;
  }
}

/** Writes the furniture of the drawing, or removes that of an earlier import when there is none any more. */
function writeFurniture(dir: string, { furniture, leftOut, plan }: ImportResult, log: (l: string) => void): void {
  const file = path.join(dir, FURNITURE_FILE);
  const made = buildFurniture(furniture, plan);
  for (const n of made.notes) log(`warning ${n}`);
  const reasons = new Map<string, string[]>();
  for (const { name, reason } of [...leftOut, ...made.leftOut]) reasons.set(reason, [...(reasons.get(reason) ?? []), name]);
  if (existsSync(file) && !isOurs(file)) {
    log(`warning ${FURNITURE_FILE} was not made by this tool, so it stays as it is. Rename it to ${INTERIOR} to use it as your own furniture, and import again`);
    return;
  }
  if (made.glb) {
    writeFileSync(file, made.glb);
    log(`Furniture: ${made.pieces} piece(s) of ${made.models} model(s), ${made.triangles} triangles, ${bytesText(made.glb.byteLength)} -> ${FURNITURE_FILE}`);
    if (existsSync(path.join(dir, INTERIOR))) log(`note    ${INTERIOR} is there too. The map shows only that one, and it was not changed. Remove or rename it to see ${FURNITURE_FILE}`);
  } else if (existsSync(file)) {
    rmSync(file);
    log(`Furniture: none; removed the ${FURNITURE_FILE} of an earlier import`);
  }
  for (const [reason, names] of reasons) log(`Left out ${names.length} piece(s): ${someOf(names)}: ${reason}`);
}

function cmdValidate(args: string[], log: (l: string) => void): number {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  if (positionals.length !== 1) throw new Error('validate needs one <dir|plan.json>');
  const paths = planPaths(positionals[0]!);
  const report = validatePlan(readJson(paths.plan), existsSync(paths.manifest) ? readJson(paths.manifest) : undefined);
  for (const line of formatReport(report)) log(line);
  log(`${report.errors.length} error(s), ${report.warnings.length} warning(s)`);
  return report.errors.length ? 1 : 0;
}

const fmt = (v: readonly number[]) => `[${v.map((x) => x.toFixed(2)).join(', ')}]`;

/** Whether a furniture file has doors that open; one that cannot be read has none. */
function hasDoors(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    return (readGlbInfo(readFileSync(file)).json.nodes ?? []).some((n) => n.extras?.door);
  } catch {
    return false;
  }
}

function cmdBuild(args: string[], log: (l: string) => void): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { out: { type: 'string' } } });
  if (positionals.length !== 1) throw new Error('build needs one <dir|plan.json>');
  const paths = planPaths(positionals[0]!);
  const plan = readJson(paths.plan);
  const manifest = existsSync(paths.manifest) ? readJson(paths.manifest) : undefined;
  const report = validatePlan(plan, manifest);
  for (const line of formatReport(report)) log(line);
  if (report.errors.length) {
    log('Not building: fix the errors first.');
    return 1;
  }
  let source = plan as Plan;
  const furniture = path.join(paths.dir, INTERIOR);
  if (source.fillOpenings === undefined && hasDoors(furniture)) {
    source = { ...source, fillOpenings: false };
    log('note    interior.glb has doors of its own, so all door and window openings stay empty, as before. Set "fillOpenings": true in plan.json to fill them, or false to hide this note.');
  }
  const outDir = values.out ?? path.join(paths.dir, 'build');
  mkdirSync(outDir, { recursive: true });
  const house = buildHouse(source);
  const rel = (f: string) => path.relative(paths.dir, f).split(path.sep).join('/');
  const written: { file: string; glb: Uint8Array }[] = [];
  const floors: Manifest['floors'] = [];
  for (const l of house.levels) {
    const file = path.join(outDir, `floor_${l.index}.glb`);
    written.push({ file, glb: writeGlb([l.root]) });
    floors.push({ level: l.level.id, ...(l.level.name ? { name: l.level.name } : {}), glb: rel(file) });
  }
  let roof: Manifest['roof'] = null;
  if (house.roof) {
    const file = path.join(outDir, 'roof.glb');
    written.push({ file, glb: writeGlb([house.roof]) });
    roof = { glb: rel(file) };
  }
  for (const w of written) {
    writeFileSync(w.file, w.glb);
    const info = readGlbInfo(w.glb);
    log(`${rel(w.file)}: ${info.triangles} triangles, bbox min ${fmt(info.min)} max ${fmt(info.max)}`);
  }
  if (manifest) {
    const updated: Manifest = { ...(manifest as Manifest), floors, roof };
    writeJson(paths.manifest, updated.files ? { ...updated, files: packageChecksums(paths.dir, updated) } : updated);
    log(`Updated ${rel(paths.manifest)}`);
  }
  return 0;
}

function cmdChecksums(args: string[], log: (l: string) => void): number {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  if (positionals.length !== 1) throw new Error('checksums needs one <dir>');
  const file = planPaths(positionals[0]!).manifest;
  const manifest = readJson(file) as Manifest;
  const files = packageChecksums(path.dirname(file), manifest);
  writeJson(file, { ...manifest, files });
  log(`Wrote the checksums of ${Object.keys(files).length} files to ${path.basename(file)}`);
  return 0;
}

/** Runs the CLI; returns the process exit code. */
export function run(opts: RunOptions): number {
  const log = opts.log ?? ((l: string) => console.log(l));
  const [command, ...rest] = opts.argv;
  if (!command || command === '-h' || command === '--help' || rest.includes('-h') || rest.includes('--help')) {
    log(USAGE);
    return command ? 0 : 1;
  }
  try {
    switch (command) {
      case 'import-sh3d':
        return cmdImport(rest, log);
      case 'validate':
        return cmdValidate(rest, log);
      case 'build':
        return cmdBuild(rest, log);
      case 'checksums':
        return cmdChecksums(rest, log);
      default:
        log(`Unknown command "${command}".\n\n${USAGE}`);
        return 1;
    }
  } catch (e) {
    log(`Error: ${(e as Error).message}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = run({ argv: process.argv.slice(2) });
