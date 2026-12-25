/**
 * Which browser tests a change needs (`npm run test:browser:changed`, viewer/README.md, "Only the tests of a change").
 * This is the only place that says which test file and which source file belong to which areas. A source file counts for
 * the areas of every file that imports it, too. When in doubt, all tests run: a file that is not in the table, one that
 * joins everything, the map format, a dependency.
 */
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type Area = 'start' | 'walk' | 'drive' | 'races' | 'map' | 'settings' | 'panels' | 'hud' | 'phone' | 'objects' | 'roads' | 'ground' | 'buildings' | 'house' | 'look';

/** The areas of each test file. */
export const TESTS: Readonly<Record<string, readonly Area[]>> = {
  'airports.spec.ts': ['ground', 'buildings'],
  'boxes.spec.ts': ['hud'],
  'car-parks.spec.ts': ['roads', 'ground'],
  'credits.spec.ts': ['map', 'settings'],
  'drive.spec.ts': ['drive', 'roads'],
  'extra-objects.spec.ts': ['objects', 'map'],
  'facades.spec.ts': ['buildings'],
  'house-place.spec.ts': ['house', 'objects'],
  'house.spec.ts': ['house', 'walk'],
  'jump.spec.ts': ['map', 'ground', 'roads'],
  'keys.spec.ts': ['walk', 'drive'],
  'landmarks.spec.ts': ['objects', 'buildings'],
  'last-place.spec.ts': ['start', 'drive'],
  'look.spec.ts': ['look', 'ground', 'buildings', 'roads'],
  'map-menu.spec.ts': ['map', 'settings', 'phone'],
  'map.spec.ts': ['map', 'roads'],
  'move.spec.ts': ['walk'],
  'object-page.spec.ts': ['objects', 'drive'],
  'objects.spec.ts': ['objects'],
  'panels.spec.ts': ['panels'],
  'parks.spec.ts': ['objects', 'ground'],
  'pause.spec.ts': ['drive', 'walk', 'races', 'look'],
  'pause-picture.spec.ts': ['look', 'panels', 'phone'],
  'phone.spec.ts': ['phone', 'panels', 'settings', 'start', 'objects'],
  'pitches.spec.ts': ['objects', 'ground'],
  'players.spec.ts': ['races'],
  'race-3d.spec.ts': ['races'],
  'race-drive.spec.ts': ['races', 'drive'],
  'race-edit.spec.ts': ['races'],
  'races.spec.ts': ['races'],
  // (has tests only with DRIVE_RECORD)
  'recorded-drive.spec.ts': ['drive', 'races'],
  'road-styles.spec.ts': ['roads'],
  'roundabout.spec.ts': ['roads', 'drive'],
  'settings.spec.ts': ['settings'],
  'speed-tables.spec.ts': ['roads', 'drive'],
  'start.spec.ts': ['start', 'house'],
  'touch.spec.ts': ['phone', 'drive'],
  'try-object.spec.ts': ['objects'],
  'vehicles.spec.ts': ['drive', 'settings'],
  'vines.spec.ts': ['ground'],
  'workshop.spec.ts': ['objects', 'settings'],
  'zebra-crossings.spec.ts': ['roads'],
};

/**
 * The areas of the source files. A name can hold `*`. The files of `viewer/src/` stand without their folder. Leave a
 * file out when you are not sure: then it runs all tests.
 */
export const SOURCES: readonly (readonly [files: string, ...areas: Area[]])[] = [
  // driving
  ['bike*.ts kart-model.ts car.ts car-specs.ts rider.ts headlights.ts step-motion.ts take-off.ts vehicle*.ts drive.ts', 'drive', 'races'],
  // (also the trains, and getting out for a jump, the map or an editor)
  ['game-vehicles.ts', 'drive', 'races', 'roads', 'ground', 'walk', 'start', 'map', 'objects', 'house', 'phone', 'hud', 'settings'],
  ['drive-hud.ts engine-sound.ts guide.ts', 'drive', 'races', 'hud'],
  ['web-colours.ts colour-choice.ts', 'settings', 'drive'],
  ['last-place.ts', 'start', 'drive'],
  ['game-last-place.ts', 'start', 'drive', 'walk', 'house'],
  // on foot
  // (also the levels of the house, and what stops a walk)
  ['game-walk.ts', 'walk', 'start', 'house', 'objects', 'map', 'phone', 'settings'],
  // (every key, and the first note)
  ['game-controls.ts', 'walk', 'drive', 'races', 'map', 'settings', 'panels', 'hud', 'phone', 'objects', 'house', 'start', 'look', 'buildings', 'roads', 'ground'],
  // (the position of the player goes to the map, the races and the last place)
  ['game-displays.ts', 'hud', 'walk', 'start', 'map', 'races', 'look', 'phone', 'panels'],
  ['walker.ts', 'walk', 'start'],
  // races
  ['race-*.ts races.ts ghost.ts ramp.ts beacon.ts start-marker.ts players.ts players-dialog.ts', 'races'],
  // (also the physics of a vehicle, removed things on the map and in the settings, the start panel on a phone)
  ['game-races.ts', 'races', 'drive', 'map', 'roads', 'ground', 'objects', 'phone', 'settings'],
  ['game-race-dialogs.ts', 'races', 'panels'],
  ['design-pick.ts gate-level.ts', 'races', 'objects', 'roads'],
  ['removal-tool.ts removals.ts', 'races', 'ground', 'objects'],
  // the map
  ['map-screen.ts map-menu.ts map-tiles.ts map-overview.ts minimap.ts navigation.ts place-label.ts places.ts route.ts border-line.ts', 'map', 'races', 'roads', 'objects', 'panels', 'hud'],
  ['teleport*.ts finished-view.ts jump-wait.ts', 'map', 'start', 'races', 'house', 'objects'],
  ['game-map.ts', 'map', 'races', 'roads', 'objects', 'house', 'panels', 'hud', 'settings', 'phone'],
  ['game-teleport.ts', 'map', 'start', 'walk', 'drive', 'races', 'house', 'objects'],
  ['game-data-wait.ts', 'map', 'drive', 'races', 'panels'],
  ['block-names*.ts saved-maps*.ts data-wait.ts blocks-page.ts', 'map', 'settings', 'panels'],
  ['credits*.ts game-credits.ts credits.css engine-credits.ts works-credits.ts /CREDITS.md', 'map', 'settings', 'panels', 'hud', 'objects'],
  // settings, panels and phones
  // (what each setting does at once, and the keys of the settings)
  ['game-settings.ts', 'settings', 'look', 'ground', 'buildings', 'start', 'walk', 'drive', 'races', 'map', 'panels', 'hud', 'phone'],
  ['benchmark-*.ts game-benchmark.ts', 'settings', 'panels'],
  ['settings-page.ts', 'settings', 'panels'],
  ['location.ts hud.ts location-hud.ts compass.ts bike-hud.ts controls-help.ts', 'hud', 'panels', 'phone', 'look'],
  ['game-menu.ts confirm-dialog.ts', 'panels', 'hud', 'phone', 'map', 'settings', 'races'],
  ['touch-*.ts', 'phone', 'panels', 'hud', 'map'],
  // objects and landmarks
  ['object-*.ts fence-panels.ts', 'objects'],
  // (also the pitches and airports of the map, and what the grass, the races and the map see of them)
  ['game-objects.ts', 'objects', 'ground', 'map', 'races', 'roads', 'house'],
  ['game-placer.ts', 'objects', 'house'],
  // (what stands still, and the boxes that it hides)
  ['game-pause.ts', 'drive', 'walk', 'races', 'look', 'panels', 'phone'],
  // (also the slot of a host, tested with the example host)
  ['game-picture.ts pause-picture.ts', 'look', 'panels', 'phone', 'objects'],
  ['user-data.ts', 'objects', 'races', 'roads'],
  ['landmark*.ts model-bake.ts model-folder.ts extra-object*.ts own-object-file.ts try-object.ts workshop-objects.ts workshop-page.ts /viewer/workshop-server.ts', 'objects', 'buildings'],
  ['/viewer/object.html /examples/custom-host/* /examples/objects/*', 'objects', 'map'],
  // (a jump and the start screen wait for these)
  ['landmark-layer.ts object-scene.ts', 'map', 'start'],
  // roads and what stands beside them
  ['road-*.ts roadnet.ts paving.ts roundabouts.ts speed-tables.ts bridge*.ts tunnel*.ts walls.ts barrier-material.ts wall-material.ts', 'roads', 'drive', 'races'],
  ['street-*.ts lamp-light.ts obstacles.ts', 'roads', 'objects', 'races'],
  // the ground and what grows or stands on it
  ['tree-impostors.ts bare-trees.ts trees.ts', 'ground', 'races', 'roads'],
  ['grass.ts vine*.ts sky-mirror.ts snow-cover.ts snowfall.ts light-looks.ts sun-shadow.ts', 'ground', 'look'],
  ['lighting.ts', 'ground', 'look', 'buildings'],
  ['mapped-*.ts airport-*.ts rail-*.ts train*.ts', 'ground', 'objects', 'buildings'],
  // buildings
  ['facade-*.ts town-lights.ts building-plans.ts', 'buildings', 'look'],
  // the house
  // (also the snow kept out of it, the height of a flyer over it, and the first view)
  ['game-house.ts', 'house', 'start', 'walk', 'objects', 'map', 'look'],
  ['house-place.ts house-placer.ts house-package.ts interior.ts rooms.ts placement.ts footprint.ts /examples/sample-house/*', 'house', 'start', 'walk', 'objects'],
  // the whole map: all but the panels and the settings
  // (also the first note, the help and a phone at the start)
  ['game-load.ts', 'start', 'walk', 'drive', 'races', 'map', 'objects', 'roads', 'ground', 'buildings', 'house', 'look', 'hud', 'phone'],
  ['world-package.ts tiles.ts terrain-cut.ts ground-material.ts materials.ts glb.ts', 'start', 'walk', 'drive', 'races', 'map', 'objects', 'roads', 'ground', 'buildings', 'house', 'look'],
  // small helpers: those who import them bring the areas
  ['hash.ts procedural.ts', 'look'],
  ['ui-buttons.ts number-field.ts input-hold.ts', 'panels', 'hud', 'phone'],
  ['read-limited.ts sha256.ts', 'objects'],
  ['in-switzerland.ts swiss-border.ts world-edge.ts', 'map', 'walk', 'look'],
  // texts: `panels` reads every panel in every language
  ['/viewer/src/i18n/*/settings.ts', 'panels', 'settings', 'phone', 'drive'],
  ['/viewer/src/i18n/*/bindings.ts', 'panels', 'hud', 'settings', 'phone', 'drive', 'walk', 'map', 'house', 'objects'],
  ['/viewer/src/i18n/*/credits.ts', 'panels', 'map', 'settings'],
  ['/viewer/src/i18n/*/edit.ts', 'panels', 'objects', 'roads', 'house', 'races'],
  ['/viewer/src/i18n/*/map.ts', 'panels', 'hud', 'map', 'races', 'objects', 'roads', 'phone'],
  ['/viewer/src/i18n/*/races.ts', 'panels', 'races', 'phone', 'map'],
  ['/viewer/src/i18n/*/game.ts', 'panels', 'hud', 'phone', 'start', 'walk', 'drive', 'races', 'map', 'settings', 'house', 'objects'],
  ['/viewer/src/i18n/*/world.ts', 'panels', 'hud', 'phone', 'start', 'map', 'settings', 'objects', 'races'],
  // the pictures of a test
  ['/viewer/browser-tests/facade-walls.ts', 'buildings'],
].map(([files, ...areas]) => [files!, ...(areas as Area[])] as const);

/** They join everything, or read what others save: what they import does not count for every area because of them. A change of one runs all tests, unless it is in the table. */
export const JOINING: readonly string[] = ['viewer/src/game.ts', 'viewer/src/world-package.ts', 'viewer/src/engine.ts', 'viewer/src/main.ts', 'viewer/src/published-world.ts', 'viewer/src/user-data.ts', 'viewer/src/user-store.ts', 'viewer/user-storage.ts', 'viewer/package-server.ts', 'viewer/vite.config.ts'];

/** Only `npm run check` tests these. (Of `tools/`, `neededBy` also leaves out what neither the game nor its tests import.) */
export const NO_BROWSER = ['**/*.md', '**/*.test.ts', 'docs/**', 'viewer/src/test-dom.ts', 'viewer/src/test-helpers.ts', 'viewer/src/test-source.ts', 'viewer/src/testdata/**', '.github/**', '.gitignore'];

const TEST_FOLDER = 'viewer/browser-tests/';
/** The tests that always run carry this tag. */
export const CORE = '@core';

/** The files of a row of the table, as patterns from the root of the repository. */
export const patternsOf = (row: string): string[] => row.split(' ').map((f) => (f.startsWith('/') ? f.slice(1).replace(/\/\*$/, '/**') : `viewer/src/${f}`));

/** Who imports a file, by its path from the root. Types alone do not count: they are gone in the browser. */
export type Importers = ReadonlyMap<string, ReadonlySet<string>>;

const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:([^'";]*?)\sfrom\s*)?['"](\.[^'"]+)['"]|(?:\bimport|\bnew URL)\(\s*['"](\.[^'"]+)['"]/g;
const onlyTypes = (names: string): boolean => /^\{[^}]*\}$/.test(names.trim()) && names.replace(/[{}]/g, '').split(',').every((n) => !n.trim() || n.trim().startsWith('type '));

export function readImporters(root: string): Importers {
  const out = new Map<string, Set<string>>();
  for (const found of globSync('{viewer,tools,examples}/**/*.ts', { cwd: root, exclude: (f) => /(^|\/)(node_modules|dist|results)$/.test(String(f)) })) {
    const file = found.replaceAll(path.sep, '/');
    if (file.endsWith('.test.ts')) continue;
    for (const [, names, from, call] of readFileSync(path.join(root, file), 'utf8').matchAll(IMPORT)) {
      if (names && onlyTypes(names)) continue;
      const target = path.posix.join(path.posix.dirname(file), (from ?? call)!.replace(/\?.*$/, ''));
      out.set(target, (out.get(target) ?? new Set()).add(file));
    }
  }
  return out;
}

export interface Needed {
  areas: ReadonlySet<Area>;
  /** Test files that changed or that import a changed file themselves. */
  tests: ReadonlySet<string>;
  /** Why all tests must run, if they must. */
  all?: string;
  /** Why no test must run, if none must. */
  none?: string;
}

const like = (file: string, patterns: readonly string[]): boolean => patterns.some((p) => path.posix.matchesGlob(file, p));
const TABLE = SOURCES.map(([files, ...areas]) => ({ patterns: patternsOf(files), areas }));

/** What a change of `file` needs. */
export function neededBy(file: string, importers: Importers): Needed {
  const areas = new Set<Area>();
  const tests = new Set<string>();
  const result = { areas, tests };
  const rowsOf = (f: string) => (f.endsWith('.test.ts') ? [] : TABLE.filter((row) => like(f, row.patterns)));
  if (!rowsOf(file).length && like(file, NO_BROWSER)) return { ...result, none: 'no browser test uses it' };
  if (JOINING.includes(file)) {
    const rows = rowsOf(file);
    return rows.length ? { areas: new Set(rows.flatMap((row) => row.areas)), tests } : { ...result, all: 'it joins everything' };
  }
  const seen = new Set([file]);
  const tool = file.startsWith('tools/');
  // (the set grows while it is read)
  for (const f of seen) {
    if (f !== file && JOINING.includes(f)) continue;
    const by = f === file ? '' : `${f} imports it, and `;
    const isTest = f.startsWith(TEST_FOLDER) && f.endsWith('.spec.ts');
    if (isTest) tests.add(f.slice(TEST_FOLDER.length));
    else if (!f.startsWith('tools/')) {
      const rows = rowsOf(f);
      if (tool) return { ...result, all: 'the game or its test map is made with it' };
      if (!rows.length) return { ...result, all: `${by}${by ? 'that' : 'it'} is not in the table` };
      for (const row of rows) for (const a of row.areas) areas.add(a);
    }
    // the texts are read by their keys, not by who imports them
    if (/^viewer\/src\/i18n\/[^/]+\/(?!index\.ts)/.test(f)) continue;
    for (const i of importers.get(f) ?? []) {
      if (tool && JOINING.includes(i)) return { ...result, all: 'the game or its test map is made with it' };
      seen.add(i);
    }
  }
  if (tool && !tests.size) return file.endsWith('.ts') ? { ...result, none: 'neither the game nor its tests use it' } : { ...result, all: 'it is not in the table' };
  return result;
}

export const AREAS: ReadonlySet<string> = new Set(Object.values(TESTS).flat());

/** The test files with one of these areas. */
export const testsOf = (areas: Iterable<Area>): string[] => {
  const wanted = new Set(areas);
  return Object.entries(TESTS).flatMap(([test, its]) => (its.some((a) => wanted.has(a)) ? [test] : []));
};

export interface Plan {
  /** Every test, no test, or the tests of these files and the core. */
  run: 'all' | 'none' | readonly string[];
  /** One line for each changed file: what it needs, and why. */
  why: string[];
}

export function planOf(changed: readonly string[], importers: Importers): Plan {
  const tests = new Set<string>();
  const why: string[] = [];
  let [all, some] = [false, false];
  for (const file of changed) {
    const need = neededBy(file, importers);
    why.push(`${file}: ${need.all ? `ALL TESTS, ${need.all}` : (need.none ?? `${[...need.areas, ...need.tests].join(', ')}`)}`);
    if (need.all) all = true;
    if (need.none) continue;
    some = true;
    for (const t of [...testsOf(need.areas), ...need.tests]) tests.add(t);
  }
  return { run: all ? 'all' : some ? [...tests].sort() : 'none', why };
}

/** For Playwright's `--grep`, which compares with the file, the title and the tags of a test: these files and the core. */
export const grepOf = (tests: readonly string[]): string => [CORE, ...tests.map((t) => `(^|\\s)${t.replaceAll('.', '\\.')}\\s`)].join('|');
