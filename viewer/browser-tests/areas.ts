/**
 * Which browser tests a change needs (`npm run test:browser:changed`, viewer/README.md, "Only the tests of a change").
 * This is the only place that says which test file and which source file belong to which areas. A source file counts for
 * the areas of every file that imports it, too. When in doubt, all tests run: a file that is not in the table, one that
 * joins everything, the map format, a dependency.
 */
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type Area = 'start' | 'walk' | 'drive' | 'races' | 'map' | 'settings' | 'panels' | 'hud' | 'phone' | 'objects' | 'roads' | 'ground' | 'buildings' | 'house' | 'look';

/** A test file, by its name. */
export type TestFile = `${string}.spec.ts`;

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
  'jump-hill.spec.ts': ['drive'],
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
  'open-picture.spec.ts': ['look', 'panels'],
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
  'roofs.spec.ts': ['drive', 'buildings'],
  'roundabout.spec.ts': ['roads', 'drive'],
  'settings.spec.ts': ['settings'],
  'speed-tables.spec.ts': ['roads', 'drive'],
  'split-race.spec.ts': ['races'],
  'split-screen.spec.ts': ['drive', 'look', 'panels'],
  'start.spec.ts': ['start', 'house'],
  'touch.spec.ts': ['phone', 'drive'],
  'trains.spec.ts': ['drive', 'walk'],
  'try-object.spec.ts': ['objects'],
  'vehicles.spec.ts': ['drive', 'settings'],
  'vines.spec.ts': ['ground'],
  'workshop.spec.ts': ['objects', 'settings'],
  'zebra-crossings.spec.ts': ['roads'],
};

/**
 * The areas of the source files, and single test files where an area would be too wide. A name can hold `*`. The files of `viewer/src/` stand without their folder. Leave a
 * file out when you are not sure: then it runs all tests.
 */
export const SOURCES: readonly (readonly [files: string, ...needs: (Area | TestFile)[]])[] = [
  // driving
  ['bike*.ts kart-model.ts car.ts car-specs.ts roofs.ts roof-spot.ts rider.ts headlights.ts step-motion.ts take-off.ts vehicle*.ts drive.ts', 'drive', 'races'],
  // (the top speeds stand in the settings, too)
  ['car-specs.ts', 'settings.spec.ts'],
  // (also getting out for a jump, the map or an editor, and the notes about a missing map; the trains)
  ['game-vehicles.ts', 'drive', 'races.spec.ts', 'race-edit.spec.ts', 'map.spec.ts', 'boxes.spec.ts', 'start.spec.ts', 'jump.spec.ts'],
  ['drive-hud.ts guide.ts', 'drive', 'races', 'hud'],
  ['engine-sound.ts', 'drive', 'races', 'settings.spec.ts'],
  ['bike-hud.ts', 'drive', 'boxes.spec.ts', 'races.spec.ts', 'panels.spec.ts'],
  ['web-colours.ts colour-choice.ts', 'settings', 'drive'],
  ['last-place.ts', 'start', 'drive'],
  ['game-last-place.ts', 'last-place.spec.ts', 'start.spec.ts', 'house-place.spec.ts', 'pause.spec.ts'],
  // (the second person at the same screen)
  ['jump-hill*.ts game-hills.ts', 'jump-hill.spec.ts', 'keys.spec.ts', 'split-screen.spec.ts'],
  ['split-*.ts game-split.ts', 'split-screen.spec.ts', 'split-race.spec.ts', 'panels.spec.ts', 'pause.spec.ts'],
  // (a vehicle at a place of its own, and one that is half see-through)
  ['place-world.ts start-grid.ts see-through.ts', 'split-screen.spec.ts', 'split-race.spec.ts'],
  ['ramp-ride.ts', 'races'],
  ['wall-slide.ts', 'drive', 'races'],
  // (no browser test has a garage under the ground: these say that all is as before without one; the rest is in their unit tests)
  ['garage.ts garages.ts garage-mesh.ts gone-walls.ts', 'drive', 'walk'],
  // on foot
  // (also the levels of the house, and what stops a walk)
  ['game-walk.ts', 'walk', 'start.spec.ts', 'house-place.spec.ts', 'phone.spec.ts', 'race-3d.spec.ts', 'last-place.spec.ts'],
  // (every key, and the first note; `keys` presses each key of the help)
  ['game-controls.ts', 'walk', 'hud', 'phone.spec.ts', 'touch.spec.ts', 'panels.spec.ts', 'settings.spec.ts', 'map.spec.ts', 'start.spec.ts', 'house-place.spec.ts', 'drive.spec.ts', 'race-drive.spec.ts', 'race-3d.spec.ts', 'races.spec.ts', 'players.spec.ts'],
  // (the position of the player goes to the map, the races and the last place)
  ['game-displays.ts', 'boxes.spec.ts', 'map.spec.ts', 'last-place.spec.ts', 'race-drive.spec.ts', 'move.spec.ts', 'look.spec.ts', 'pause.spec.ts'],
  ['walker.ts', 'walk', 'start'],
  // races
  ['race-*.ts own-race-places.ts municipality-at.ts municipalities-data.ts country-at.ts races.ts ghost.ts ramp.ts beacon.ts start-marker.ts players.ts players-dialog.ts', 'races'],
  // (also what a race changes on the map, where it starts, and what an open editor keeps closed)
  ['game-races.ts', 'races', 'jump.spec.ts', 'phone.spec.ts', 'last-place.spec.ts', 'car-parks.spec.ts', 'pitches.spec.ts', 'roundabout.spec.ts', 'speed-tables.spec.ts', 'touch.spec.ts', 'map-menu.spec.ts', 'road-styles.spec.ts', 'objects.spec.ts', 'try-object.spec.ts', 'extra-objects.spec.ts'],
  ['game-race-dialogs.ts', 'races', 'panels.spec.ts'],
  // (the menu for editing the map)
  ['race-map.ts', 'objects.spec.ts', 'phone.spec.ts'],
  ['design-pick.ts gate-level.ts', 'races', 'objects', 'roads'],
  ['removal-tool.ts', 'races', 'objects.spec.ts', 'map-menu.spec.ts', 'panels.spec.ts', 'road-styles.spec.ts', 'zebra-crossings.spec.ts', 'house-place.spec.ts'],
  ['removals.ts', 'races', 'ground', 'objects.spec.ts'],
  // the map
  ['map-screen.ts map-menu.ts map-tiles.ts map-overview.ts navigation.ts place-label.ts places.ts route.ts border-line.ts', 'map', 'panels.spec.ts', 'phone.spec.ts', 'touch.spec.ts', 'races.spec.ts', 'race-edit.spec.ts', 'race-drive.spec.ts', 'objects.spec.ts', 'house-place.spec.ts', 'road-styles.spec.ts', 'zebra-crossings.spec.ts'],
  ['minimap.ts minimap-roads.ts', 'map.spec.ts', 'boxes.spec.ts', 'look.spec.ts', 'race-drive.spec.ts', 'races.spec.ts', 'objects.spec.ts'],
  ['teleport*.ts arrive-beside.ts drawn-wait.ts finished-view.ts jump-wait.ts', 'jump.spec.ts', 'map.spec.ts', 'landmarks.spec.ts', 'last-place.spec.ts', 'start.spec.ts', 'race-drive.spec.ts', 'races.spec.ts', 'house-place.spec.ts', 'objects.spec.ts'],
  ['game-map.ts', 'map', 'panels.spec.ts', 'phone.spec.ts', 'touch.spec.ts', 'start.spec.ts', 'races.spec.ts', 'race-edit.spec.ts', 'race-drive.spec.ts', 'objects.spec.ts', 'house-place.spec.ts', 'road-styles.spec.ts', 'zebra-crossings.spec.ts'],
  ['game-paste.ts', 'map.spec.ts'],
  ['game-teleport.ts', 'jump.spec.ts', 'map.spec.ts', 'landmarks.spec.ts', 'last-place.spec.ts', 'start.spec.ts', 'race-drive.spec.ts', 'races.spec.ts', 'house-place.spec.ts', 'objects.spec.ts'],
  ['game-data-wait.ts', 'jump.spec.ts', 'map.spec.ts', 'drive.spec.ts', 'race-drive.spec.ts', 'objects.spec.ts'],
  ['block-names*.ts saved-maps*.ts data-wait.ts blocks-page.ts', 'map', 'settings', 'panels'],
  // (also the button at a landmark, and the sources of the objects)
  ['credits*.ts game-credits.ts credits.css engine-credits.ts works-credits.ts /CREDITS.md', 'credits.spec.ts', 'landmarks.spec.ts', 'map-menu.spec.ts', 'panels.spec.ts', 'phone.spec.ts', 'workshop.spec.ts', 'extra-objects.spec.ts'],
  // settings, panels and phones
  // (what each setting does at once, and the keys of the settings)
  ['game-settings.ts', 'settings.spec.ts', 'vehicles.spec.ts', 'keys.spec.ts', 'look.spec.ts', 'boxes.spec.ts', 'panels.spec.ts', 'phone.spec.ts', 'touch.spec.ts', 'drive.spec.ts', 'roundabout.spec.ts', 'speed-tables.spec.ts', 'vines.spec.ts', 'race-drive.spec.ts', 'last-place.spec.ts', 'pause.spec.ts'],
  ['benchmark-*.ts game-benchmark.ts', 'settings.spec.ts', 'panels.spec.ts'],
  ['settings-page.ts', 'settings', 'panels'],
  ['auto-resolution.ts', 'settings', 'look'],
  ['location.ts hud.ts location-hud.ts compass.ts controls-help.ts', 'hud', 'panels', 'phone', 'look'],
  ['game-menu.ts confirm-dialog.ts', 'panels', 'hud', 'phone', 'map', 'settings', 'races'],
  ['box-choice.ts', 'panels', 'races'],
  ['touch-*.ts', 'phone', 'panels', 'hud', 'map'],
  // objects and landmarks
  ['object-!(page).ts fence-panels.ts', 'objects'],
  ['object-page.ts', 'object-page.spec.ts'],
  // (also the pitches, parks and airports of the map, and what the races and the map see of them)
  ['game-objects.ts', 'objects', 'airports.spec.ts', 'speed-tables.spec.ts', 'car-parks.spec.ts', 'race-edit.spec.ts', 'map-menu.spec.ts'],
  ['game-placer.ts', 'objects', 'house'],
  // (what stands still, and the boxes that it hides)
  ['game-pause.ts', 'drive', 'walk', 'races', 'look', 'panels', 'phone'],
  // (also the slot of a host, tested with the example host)
  ['game-picture.ts game-recipe.ts pause-picture.ts picture-recipe.ts png-text.ts', 'look', 'panels', 'phone', 'objects'],
  ['game-open-picture.ts open-picture-box.ts picture-scene.ts picture-view.ts', 'open-picture.spec.ts'],
  ['user-data.ts', 'races', 'objects.spec.ts', 'house-place.spec.ts', 'try-object.spec.ts', 'last-place.spec.ts', 'road-styles.spec.ts', 'zebra-crossings.spec.ts', 'map-menu.spec.ts'],
  ['landmark*.ts buildings-under.ts model-bake.ts model-folder.ts', 'landmarks.spec.ts', 'jump.spec.ts', 'map.spec.ts', 'look.spec.ts', 'airports.spec.ts', 'extra-objects.spec.ts', 'try-object.spec.ts', 'workshop.spec.ts', 'credits.spec.ts'],
  ['extra-object*.ts own-object-file.ts', 'extra-objects.spec.ts', 'try-object.spec.ts', 'workshop.spec.ts', 'landmarks.spec.ts', 'credits.spec.ts', 'map-menu.spec.ts'],
  ['try-object.ts', 'try-object.spec.ts', 'workshop.spec.ts', 'extra-objects.spec.ts', 'panels.spec.ts', 'phone.spec.ts'],
  ['workshop-objects.ts workshop-page.ts /viewer/workshop-server.ts', 'workshop.spec.ts', 'try-object.spec.ts', 'extra-objects.spec.ts', 'settings.spec.ts'],
  ['/viewer/object.html /examples/custom-host/* /examples/objects/*', 'objects', 'map'],
  // (a jump and the start screen wait for these)
  ['landmark-layer.ts', 'start.spec.ts', 'last-place.spec.ts', 'race-drive.spec.ts', 'parks.spec.ts'],
  ['object-scene.ts', 'jump.spec.ts', 'start.spec.ts', 'look.spec.ts', 'airports.spec.ts', 'speed-tables.spec.ts', 'car-parks.spec.ts'],
  // roads and what stands beside them
  ['road-!(editor).ts roadnet.ts paving.ts roundabouts.ts speed-tables.ts bridge*.ts tunnel*.ts walls.ts barrier-material.ts wall-material.ts', 'roads', 'drive', 'races'],
  ['road-editor.ts', 'road-styles.spec.ts', 'zebra-crossings.spec.ts', 'map-menu.spec.ts', 'panels.spec.ts', 'phone.spec.ts', 'races.spec.ts', 'race-edit.spec.ts', 'objects.spec.ts', 'house-place.spec.ts'],
  ['street-!(life|lights).ts obstacles.ts', 'roads', 'objects', 'races'],
  ['street-life.ts parked-cars.ts', 'roads', 'objects.spec.ts', 'race-drive.spec.ts', 'races.spec.ts', 'vehicles.spec.ts', 'pause.spec.ts'],
  ['street-lights.ts lamp-light.ts', 'look.spec.ts', 'objects.spec.ts', 'airports.spec.ts', 'settings.spec.ts', 'car-parks.spec.ts'],
  // (what is drawn on and over the streets of towns, and at the foot of the houses)
  ['sidewalks.ts', 'roads', 'look'],
  ['overhead-lines.ts', 'roads', 'look', 'trains.spec.ts'],
  ['foot-shade.ts', 'roads', 'buildings', 'look'],
  // the ground and what grows or stands on it
  ['tree-*.ts leafy-trees.ts bare-trees.ts trees.ts', 'ground', 'races', 'roads'],
  ['grass*.ts vine*.ts sky-*.ts snow-cover.ts snowfall.ts light-looks.ts sun-shadow.ts shadow-edge.ts film-tone.ts water-*.ts', 'ground', 'look'],
  ['lighting.ts', 'ground', 'look', 'buildings', 'workshop.spec.ts', 'try-object.spec.ts'],
  // (the photographs of streets, lawns, walls, roofs, leaves and skies)
  ['photo-*.ts /viewer/public/textures/*', 'ground', 'roads', 'buildings', 'look'],
  // (the pitches, parks and airports of the map are drawn as placed objects are)
  ['mapped-*.ts airport-*.ts', 'airports.spec.ts', 'parks.spec.ts', 'pitches.spec.ts', 'car-parks.spec.ts', 'speed-tables.spec.ts', 'look.spec.ts', 'objects.spec.ts'],
  // (a vehicle asks them for walls)
  ['airport-fences.ts', 'vehicles.spec.ts', 'last-place.spec.ts', 'races.spec.ts'],
  ['rail-*.ts train*.ts', 'trains.spec.ts', 'vines.spec.ts', 'look.spec.ts', 'drive.spec.ts', 'map.spec.ts', 'start.spec.ts'],
  // (the looks of the buildings and of the ground, and which one is next)
  ['scenery.ts', 'look', 'ground', 'buildings', 'settings', 'keys.spec.ts', 'touch.spec.ts', 'start.spec.ts'],
  // buildings
  ['facade-*.ts town-lights.ts shader-tables.ts depth-first.ts', 'buildings', 'look'],
  // (also the houses that a removed tree or a placed house stands beside)
  ['building-plans.ts', 'buildings', 'race-3d.spec.ts', 'house-place.spec.ts'],
  // the house
  // (also the snow kept out of it, the height of a flyer over it, and the first view)
  ['game-house.ts', 'house', 'start', 'walk', 'objects', 'map', 'look'],
  ['house-place.ts house-package.ts interior.ts rooms.ts placement.ts footprint.ts /examples/sample-house/*', 'house', 'walk', 'objects.spec.ts', 'landmarks.spec.ts', 'credits.spec.ts', 'jump.spec.ts'],
  ['house-placer.ts', 'house-place.spec.ts', 'try-object.spec.ts', 'workshop.spec.ts'],
  // (the shaders that are made while the loading screen is up, and those of the vehicles after it)
  ['early-shaders.ts', 'start', 'drive', 'look'],
  // the whole map: all but the panels and the settings
  // (what is loaded, in which order, and what waits for it; the first note; the start without a map)
  ['game-load.ts', 'start.spec.ts', 'house.spec.ts', 'house-place.spec.ts', 'last-place.spec.ts', 'boxes.spec.ts', 'phone.spec.ts', 'credits.spec.ts', 'jump.spec.ts', 'map.spec.ts', 'objects.spec.ts', 'extra-objects.spec.ts', 'landmarks.spec.ts', 'workshop.spec.ts', 'road-styles.spec.ts', 'race-drive.spec.ts', 'look.spec.ts', 'vines.spec.ts', 'pitches.spec.ts', 'parks.spec.ts', 'airports.spec.ts'],
  ['world-package.ts tiles.ts terrain-cut.ts ground-material.ts materials.ts glb.ts', 'start', 'walk', 'drive', 'races', 'map', 'objects', 'roads', 'ground', 'buildings', 'house', 'look'],
  // what plugins and hosts can do
  ['plugins.ts', 'extra-objects.spec.ts', 'races.spec.ts', 'race-edit.spec.ts', 'race-drive.spec.ts', 'players.spec.ts', 'panels.spec.ts', 'map-menu.spec.ts', 'settings.spec.ts', 'workshop.spec.ts'],
  // the look of the map and of the panels over it (`style.css` has all the rest, and runs all tests)
  ['map.css', 'map', 'panels', 'hud', 'races.spec.ts', 'race-edit.spec.ts', 'race-drive.spec.ts', 'players.spec.ts', 'touch.spec.ts', 'objects.spec.ts', 'house-place.spec.ts', 'road-styles.spec.ts', 'zebra-crossings.spec.ts'],
  // small helpers: those who import them bring the areas
  ['hash.ts procedural.ts still.ts', 'look'],
  ['page-writes.ts', 'hud'],
  ['ui-buttons.ts number-field.ts input-hold.ts', 'panels', 'hud', 'touch.spec.ts'],
  ['read-limited.ts sha256.ts', 'objects'],
  // (the letters of a race's name)
  ['country-at.ts country-borders.ts', 'race-edit.spec.ts'],
  ['in-switzerland.ts swiss-border.ts world-edge.ts', 'map', 'walk', 'look', 'speed-tables.spec.ts', 'zebra-crossings.spec.ts'],
  // texts: `panels` reads every panel in every language, `phone` measures them on a phone, and
  // `boxes` and `map-menu` measure the boxes and the buttons of the map in the longest languages.
  // The other tests ask for a text by its key; areas.test.ts finds the test files that have one word for word.
  ['/viewer/src/i18n/*/settings.ts', 'panels.spec.ts', 'phone.spec.ts', 'settings.spec.ts'],
  ['/viewer/src/i18n/*/bindings.ts', 'panels.spec.ts', 'boxes.spec.ts', 'map-menu.spec.ts', 'phone.spec.ts', 'settings.spec.ts', 'keys.spec.ts', 'drive.spec.ts', 'house-place.spec.ts', 'last-place.spec.ts', 'map.spec.ts', 'move.spec.ts', 'parks.spec.ts', 'touch.spec.ts', 'pause.spec.ts'],
  ['/viewer/src/i18n/*/credits.ts', 'panels.spec.ts', 'map-menu.spec.ts', 'credits.spec.ts'],
  ['/viewer/src/i18n/*/edit.ts', 'panels.spec.ts', 'phone.spec.ts', 'objects.spec.ts', 'race-3d.spec.ts', 'road-styles.spec.ts'],
  ['/viewer/src/i18n/*/map.ts', 'panels.spec.ts', 'boxes.spec.ts', 'map-menu.spec.ts', 'phone.spec.ts', 'map.spec.ts', 'credits.spec.ts'],
  ['/viewer/src/i18n/*/races.ts', 'panels.spec.ts', 'map-menu.spec.ts', 'phone.spec.ts', 'races.spec.ts', 'race-edit.spec.ts', 'race-drive.spec.ts', 'race-3d.spec.ts'],
  ['/viewer/src/i18n/*/game.ts', 'panels.spec.ts', 'boxes.spec.ts', 'map-menu.spec.ts', 'phone.spec.ts', 'start.spec.ts', 'touch.spec.ts'],
  ['/viewer/src/i18n/*/world.ts', 'panels.spec.ts', 'boxes.spec.ts', 'map-menu.spec.ts', 'phone.spec.ts'],
  // the pictures of a test
  ['/viewer/browser-tests/facade-walls.ts', 'buildings'],
  // invented gamepads
  ['/viewer/browser-tests/fake-pads.ts', 'trains.spec.ts', 'split-screen.spec.ts', 'split-race.spec.ts'],
].map(([files, ...needs]) => [files!, ...(needs as (Area | TestFile)[])] as const);

/** They join everything, or read what others save: what they import does not count for every area because of them. A change of one runs all tests, unless it is in the table. */
export const JOINING: readonly string[] = ['viewer/src/game.ts', 'viewer/src/game-*.ts', 'viewer/src/settings.ts', 'viewer/src/world-package.ts', 'viewer/src/engine.ts', 'viewer/src/main.ts', 'viewer/src/published-world.ts', 'viewer/src/user-data.ts', 'viewer/src/user-store.ts', 'viewer/user-storage.ts', 'viewer/package-server.ts', 'viewer/vite.config.ts'];

/**
 * Imports that take only these small helpers of a large file: they do not bring the areas of the importer to that file.
 * A test (areas.test.ts) says when one of them takes more.
 */
export const HELPERS: readonly (readonly [importer: string, imported: string, names: string])[] = [
  ['viewer/src/removal-tool.ts', 'viewer/src/race-map.ts', 'button, el'],
  ['viewer/src/house-placer.ts', 'viewer/src/race-map.ts', 'button, el, numberField'],
  ['viewer/src/parked-cars.ts', 'viewer/src/car.ts', 'curve'],
];

/** Only `npm run check` tests these. (Of `tools/`, `neededBy` also leaves out what neither the game nor its tests import.) The municipalities and `knownFields` are for servers: the game does not import them. */
export const NO_BROWSER = ['**/*.md', 'viewer/public/models/garages/**', 'viewer/browser-tests/areas.ts', 'viewer/browser-tests/changed.ts', '**/*.test.ts', 'docs/**', 'viewer/src/test-dom.ts', 'viewer/src/test-helpers.ts', 'viewer/src/test-source.ts', 'viewer/src/known-fields.ts', 'viewer/src/municipality-at.ts', 'viewer/src/municipalities-data.ts', 'viewer/src/testdata/**', '.github/**', '.gitignore'];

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
  for (const found of globSync('{viewer,tools,examples}/**/*.ts', { cwd: root, exclude: (f) => /(^|\/)(node_modules|dist|test-results)$/.test(String(f)) })) {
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
  /** Test files that a row names, that changed, or that import a changed file themselves. */
  tests: ReadonlySet<string>;
  /** Why all tests must run, if they must. */
  all?: string;
  /** The files that need a row in the table, when that is why. */
  missing?: readonly string[];
  /** Why no test must run, if none must. */
  none?: string;
}

const like = (file: string, patterns: readonly string[]): boolean => patterns.some((p) => path.posix.matchesGlob(file, p));
export const isTestFile = (need: Area | TestFile): need is TestFile => need.endsWith('.spec.ts');
const TABLE = SOURCES.map(([files, ...needs]) => ({ patterns: patternsOf(files), areas: needs.filter((n) => !isTestFile(n)) as Area[], tests: needs.filter(isTestFile) }));

const joins = (file: string): boolean => like(file, JOINING);

/** What a change of `file` needs. */
export function neededBy(file: string, importers: Importers): Needed {
  const areas = new Set<Area>();
  const tests = new Set<string>();
  const result = { areas, tests };
  const rowsOf = (f: string) => (f.endsWith('.test.ts') ? [] : TABLE.filter((row) => like(f, row.patterns)));
  if (!rowsOf(file).length && like(file, NO_BROWSER)) return { ...result, none: 'no browser test uses it' };
  if (joins(file)) {
    const rows = rowsOf(file);
    return rows.length ? { areas: new Set(rows.flatMap((row) => row.areas)), tests: new Set(rows.flatMap((row) => row.tests)) } : { ...result, all: 'it joins everything' };
  }
  const seen = new Set([file]);
  const missing: string[] = [];
  let all: string | undefined;
  const tool = file.startsWith('tools/');
  // (the set grows while it is read)
  for (const f of seen) {
    if (f !== file && joins(f)) continue;
    const by = f === file ? '' : `${f} imports it, and `;
    const isTest = f.startsWith(TEST_FOLDER) && f.endsWith('.spec.ts');
    if (isTest) tests.add(f.slice(TEST_FOLDER.length));
    else if (!f.startsWith('tools/')) {
      const rows = rowsOf(f);
      if (tool) return { ...result, all: 'the game or its test map is made with it' };
      if (!rows.length) {
        // (goes on: another importer can have no row, too)
        all ??= `${by}${by ? 'that' : 'it'} is not in the table`;
        missing.push(f);
      }
      for (const row of rows) {
        for (const a of row.areas) areas.add(a);
        for (const t of row.tests) tests.add(t);
      }
    }
    // the texts are read by their keys, not by who imports them
    if (/^viewer\/src\/i18n\/[^/]+\/(?!index\.ts)/.test(f)) continue;
    for (const i of importers.get(f) ?? []) {
      if (HELPERS.some(([by, from]) => by === i && from === f)) continue;
      if (tool && joins(i)) return { ...result, all: 'the game or its test map is made with it' };
      seen.add(i);
    }
  }
  if (tool && !tests.size) return file.endsWith('.ts') ? { ...result, none: 'neither the game nor its tests use it' } : { ...result, all: 'it is not in the table' };
  return all ? { ...result, all, missing } : result;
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
  /** The files without a row in the table, for which all tests must run. */
  missing: string[];
}

export function planOf(changed: readonly string[], importers: Importers): Plan {
  const tests = new Set<string>();
  const why: string[] = [];
  const missing = new Set<string>();
  let [all, some] = [false, false];
  for (const file of changed) {
    const need = neededBy(file, importers);
    why.push(`${file}: ${need.all ? `ALL TESTS, ${need.all}` : (need.none ?? `${[...need.areas, ...need.tests].join(', ')}`)}`);
    if (need.all) all = true;
    for (const f of need.missing ?? []) missing.add(f);
    if (need.none) continue;
    some = true;
    for (const t of [...testsOf(need.areas), ...need.tests]) tests.add(t);
  }
  return { run: all ? 'all' : some ? [...tests].sort() : 'none', why, missing: [...missing] };
}

/** For Playwright's `--grep`, which compares with the file, the title and the tags of a test: these files and the core. */
export const grepOf = (tests: readonly string[]): string => [CORE, ...tests.map((t) => `(^|\\s)${t.replaceAll('.', '\\.')}\\s`)].join('|');
