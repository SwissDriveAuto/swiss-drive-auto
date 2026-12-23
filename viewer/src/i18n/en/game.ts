/** English texts of the `game` namespace (see viewer/src/i18n/README.md). */
export const game = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Hide the frame-rate box (it stays hidden; turn it back on in the settings)',
  'game.stats.close.label': 'Hide the frame-rate box',
  'game.dataWait.retry': 'Retry',
  'game.settingsButton.title': 'Settings: keys, gamepad, look speed (comma key)',
  'game.settingsButton.label': 'Settings',
  'game.help.loading': 'Loading…',
  'game.help.look': 'Hold a mouse button and drag to look around.',
  'game.help.vr': 'VR: left stick moves, right stick snap-turns. Left <kbd>X</kbd> roof, <kbd>Y</kbd> next level; right <kbd>A</kbd> 30 s measurement, <kbd>B</kbd> overlay.',
  'game.help.vrNoHouse': 'VR: left stick moves, right stick snap-turns. Right <kbd>A</kbd> 30 s measurement, <kbd>B</kbd> overlay.',
  'game.help.pad': '<strong>Gamepad</strong> (Xbox names; PlayStation: <kbd>A</kbd> = Cross, <kbd>B</kbd> = Circle, <kbd>X</kbd> = Square, <kbd>Y</kbd> = Triangle, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Hold <kbd>Menu</kbd> for the settings.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Copy position',
  'game.stats.copy.title': 'Copy the position (map coordinates, height, heading and a link that opens the viewer here)',
  'game.stats.noPosition': 'no position yet',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} draws  {tris}k tris  gfx {quality}',
  'game.stats.renderVr': '{draws} draws  {tris}k tris (2 eyes)  gfx {quality}',
  'game.stats.fly': 'FLY',
  'game.stats.drive': 'DRIVE',
  'game.stats.loading': 'loading…',
  'game.stats.position': 'E {e} N {n}  {height} m  heading {heading}°',
  'game.stats.measuring': 'measuring {percent} %',
  'game.stats.last': 'last: {avg} avg, {low} 1% low',
  'game.stats.summary': {
    one: '{seconds} s, {count} frame: avg {fps} fps ({ms} ms), 1% low {low} fps, p99 {p99} ms, max {max} ms',
    other: '{seconds} s, {count} frames: avg {fps} fps ({ms} ms), 1% low {low} fps, p99 {p99} ms, max {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Ready',
  'game.loadFailed': 'Could not load: {message}',
  'game.loading.published': 'Reading the published map…',
  'game.loading.packages': 'Reading the packages…',
  'game.loading.tiles': 'Loading the environment tiles…',
  'game.loading.tilesCount': 'Loading the environment tiles… {done}/{total}',
  'game.loading.ground': 'Shaping the ground under the house…',
  'game.loading.house': 'Building the house…',
  'game.loading.view': 'Preparing the view…',
  'game.status.loaded': 'Loaded: {info}.',
  'game.status.world': 'world {width} × {height} km, {tiles} terrain tiles in {levels} levels, first tiles in {seconds} s',
  'game.status.house': '{floors} floor(s), {surfaces} surfaces',
  'game.status.houseRoof': '{floors} floor(s) + roof, {surfaces} surfaces',
  'game.credits.terms': 'terms of use',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Yes',
  'game.confirm.no': 'No',

  // vehicles
  'game.vehicle.now.car': 'Now on the car',
  'game.vehicle.now.bike': 'Now on the motorbike',
  'game.vehicle.chosen.car': 'Vehicle: car',
  'game.vehicle.chosen.bike': 'Vehicle: motorbike',
  'game.vehicle.chosenKeys.car': 'Vehicle: car ({keys} gets on)',
  'game.vehicle.chosenKeys.bike': 'Vehicle: motorbike ({keys} gets on)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Buildings and trees can be removed in the race designers of a world package; none is loaded.',
  'game.removed.loadFailed': 'Removed objects could not be loaded: {message}',

  // teleports and races
  'game.teleport.racing': 'No teleport during a race: abort it first ({keys})',
  'game.teleport.howTo': 'Teleport: open the map ({keys}), choose a point, then Teleport here',
  'game.race.cannotStart': 'This race cannot be started',
  'game.race.noRoad': 'Get into the car first: no road near',
  'game.race.on': 'A race is on',
  'game.race.noStart': 'No race start here: go to a start flag (magenta, also on the map), or Start in the Races list (M)',
  'game.race.abortRace': 'End the race? Are you sure? The time is not counted.',
  'game.race.abortTest': 'End the test drive? Are you sure? The time is not counted.',
  'game.race.unavailable': 'races are not available here (no user store, or the world is not loaded yet)',
  'game.hint.hold': '{keys} (hold)',

  // the house
  'game.level': 'Level {name}',
  'game.stairs.none': 'No stair on level {level}',
  'game.stairs.up': 'Autopilot: stair {id} up',
  'game.stairs.down': 'Autopilot: stair {id} down',
  'game.stairs.arrived': 'Autopilot arrived at x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Autopilot stuck at x {x}, y {y}, z {z}',
  'game.colours.kind': 'Colours by surface kind',
  'game.colours.finish': 'Colours from the plan finishes',

  // the frame-rate measurement
  'game.measure.start': 'Measuring {seconds} s… keep still or walk normally.',
  'game.measure.desktop': 'Desktop {summary}; {calls} draw calls, {triangles} triangles',
  'game.measure.vr': 'VR {summary}; {calls} draw calls, {triangles} triangles (both eyes)',

  // the map
  'game.map.desktopOnly': 'The map is on the desktop only',
  'game.map.none': 'No map without a world package',
  'game.map.edge': 'Edge of the map: there is no map data beyond',

  // walking, flying and driving
  'game.leaveCar': 'Leave the car first ({keys})',
  'game.fly.on': 'Fly / no-clip on',
  'game.fly.off': 'Fly off: walking',
  'game.fly.speed': 'Flying speed {kmh} km/h (with the run key up to {max} km/h)',
  'game.hint.flying': 'Flying: {fly} to land and walk, {first}…{last} to enter the house',
  'game.hint.flyingNoHouse': 'Flying: {fly} to land and walk',
  'game.hint.onFoot': 'On foot: walking ({fly} to fly, {drive} to drive again)',
  'game.crouch.on': 'Crouching',
  'game.crouch.off': 'Standing',
  'game.crouch.tooLow': 'Too low to stand here',
  'game.drive.reset': 'Car put back on the road',
  'game.drive.noReset': 'No road near to put the car on',
  'game.drive.needsMap': 'Driving needs a map: start the viewer with MAP_DIR',
  'game.drive.loadingRoads': 'Loading the roads around you…',
  'game.drive.roadsFailed': 'Could not load the roads: {message}',
  'game.drive.noRoad': 'No road within {m} m: get closer to a road first',
  'game.drive.hint.car': 'Driving: {list}',
  'game.drive.hint.bike': 'Motorbike: {list}',
  'game.drive.hint.throttle': '{keys} throttle and brake',
  'game.drive.hint.steer': '{keys} steers',
  'game.drive.hint.leanPad': 'Right stick ↓ ↑ leans back / forward (wheelie)',
  'game.drive.hint.lean': '{keys} lean back / forward (wheelie)',
  'game.drive.hint.rearBrake': '{keys} rear brake',
  'game.drive.hint.handbrake': '{keys} handbrake',
  'game.drive.hint.camera': '{keys} camera',
  'game.drive.hint.toCar': '{keys} car',
  'game.drive.hint.toBike': '{keys} motorbike',
  'game.drive.hint.reset': '{keys} back on the road',
  'game.drive.hint.exit': '{keys} get out',
  'game.crash.loop': 'Crash: looped out of the wheelie. The bike is put back up in a moment',
  'game.crash.endo': 'Crash: over the bars. The bike is put back up in a moment',
  'game.crash.landing': 'Crash: bad landing. The bike is put back up in a moment',
  'game.crash.wall': 'Crash: into a wall. The bike is put back up in a moment',
  'game.crash.fast': 'Crash: landed too fast. The bike is put back up in a moment',
  'game.crash.carFast': 'Crash: landed too fast. Brake in the air to land at a speed the car can hold',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Crashed: back up in a moment',
  'game.wheelie.run': 'Wheelie {time} s · {distance} m',
  'game.wheelie.last': 'Last wheelie {time} s · {distance} m',
  'game.wheelie.lastBest': 'Last wheelie {time} s · {distance} m · best {best} m',
  'game.wheelie.howTo': 'Lean back with throttle to wheelie',
  'game.wheelie.balance': 'balance point: past it the bike loops out',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'V8 sports car (built in)',
  'game.sound.builtin.bike': 'Motocross single (built in)',
  'game.sound.recorded': '{name} (recorded)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'The map data here could not be loaded (connection lost?). The vehicle waits; loading is tried again by itself.',
  'game.dataWait.loading': 'Loading the map data here… the vehicle waits.',

  // the gamepad
  'game.pad.fallbackName': 'gamepad',
  'game.pad.active': 'Gamepad active ({name})',
  'game.pad.activeHelp': 'Gamepad active ({name}): left stick moves, right stick looks; {help} shows the layout; hold {settings} for the settings',
  'game.pad.activeNoHelp': 'Gamepad active ({name}): left stick moves, right stick looks; hold {settings} for the settings',
  'game.pad.lost': 'Gamepad disconnected: keyboard and mouse as before',

  // display switches
  'game.toggle.on': '{label} on',
  'game.toggle.off': '{label} off',
  'game.toggle.stats': 'Frame-rate box',
  'game.toggle.coords': 'Coordinates',
  'game.toggle.address': 'Location line',
  'game.toggle.addressNoLayer': 'Location line (this package has no address layer: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Location line (no addresses in this game: road tunnel names only)',
  'game.toggle.trees': 'Tree collisions',
  'game.toggle.treesNotShown': 'Tree collisions (trees are drawn in the game look only, Y)',

  // the world's looks
  'game.roads.on': 'Roads and paths on',
  'game.roads.off': 'Roads and paths off: plain aerial imagery',
  'game.roads.none': 'This map package has no roads',
  'game.buildings.noColours': 'This map package has no building colours (rebuild it with npm run map:world)',
  'game.buildings.facadesRoofs': 'Buildings: facades on the roofs only (rebuild the buildings layer with npm run map:world for windows)',
  'game.buildings.facades': 'Buildings: facades (windows, wall materials, roof tiles)',
  'game.buildings.coloured': 'Buildings coloured: roofs from the aerial imagery, plaster walls',
  'game.buildings.plain': 'Buildings plain: one wall and one roof colour',
  'game.ground.game': 'Ground: game textures and trees',
  'game.ground.low': 'Ground: aerial imagery, low (about 2 m per pixel)',
  'game.ground.high': 'Ground: aerial imagery, high (the finest downloaded)',
  'game.ground.noLandCover': '{note} (this package has no land cover for the game look: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (this package has one imagery set; rebuild it for low and high)',
  'game.ground.noImagery': '{note} (no aerial imagery in this game)',
  'game.ground.needsWorld': 'The game look of the ground needs a world package (npm run map:world)',
  'game.ground.noWorld': 'No world package loaded',
  'game.quality.lowest': 'lowest',
  'game.quality.low': 'low',
  'game.quality.medium': 'medium',
  'game.quality.high': 'high',
  'game.quality.note.lowest': 'Graphics lowest: the plain look, shortest view, fewest trees',
  'game.quality.note.low': 'Graphics low: the plain look, no shadows (as in VR)',
  'game.quality.note.medium': 'Graphics medium: sun shadows, sky and haze',
  'game.quality.note.high': 'Graphics high: sharper, longer sun shadows',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Map blocks',
  'game.blocks.text': 'The block picker chooses which 16 km blocks of the map are downloaded, built and served by this computer. It opens in a new tab; reload the game after a change.',
  'game.blocks.open': 'Open the block picker',
} as const;
