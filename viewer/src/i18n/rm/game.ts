import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Zuppar l\'indicatur dals maletgs per secunda (el resta zuppà; reactivescha el en ils parameters)',
  'game.stats.close.label': 'Zuppar l\'indicatur dals maletgs per secunda',
  'game.dataWait.retry': 'Empruvar anc ina giada',
  'game.settingsButton.title': 'Parameters: tastas, gamepad, sveltezza da guardar (tasta coma)',
  'game.settingsButton.label': 'Parameters',
  'game.menu.label': 'Menu',
  'game.help.loading': 'Vegn chargià…',
  'game.help.look': 'Tegna smatgà in buttun da la mieur e stira per guardar enturn.',
  'game.help.vr': 'VR: il stick sanester mova, il stick dretg volva a pass. A sanester <kbd>X</kbd> tetg, <kbd>Y</kbd> proxim plaun; a dretga <kbd>A</kbd> mesiraziun da 30 s, <kbd>B</kbd> superposiziun.',
  'game.help.vrNoHouse': 'VR: il stick sanester mova, il stick dretg volva a pass. A dretga <kbd>A</kbd> mesiraziun da 30 s, <kbd>B</kbd> superposiziun.',
  'game.help.pad': '<strong>Gamepad</strong> (nums Xbox; PlayStation: <kbd>A</kbd> = Crusch, <kbd>B</kbd> = Rudè, <kbd>X</kbd> = Quadrat, <kbd>Y</kbd> = Triangul, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Tegna smatgà <kbd>Menu</kbd> per ils parameters.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Copiar la posiziun',
  'game.stats.copy.title': 'Copiar la posiziun (coordinatas da la charta, autezza, direcziun ed ina colliaziun che avra il viewer qua)',
  'game.stats.noPosition': 'anc nagina posiziun',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} draws  {tris}k triangels  grafica {quality}',
  'game.stats.renderVr': '{draws} draws  {tris}k triangels (2 egls)  grafica {quality}',
  'game.stats.fly': 'SGULAR',
  'game.stats.drive': 'MANISCHAR',
  'game.stats.loading': 'chargiar…',
  'game.stats.position': 'E {e} N {n}  {height} m  direcziun {heading}°',
  'game.stats.measuring': 'mesiraziun {percent} %',
  'game.stats.last': 'ultim: media {avg}, 1% bass {low}',
  'game.stats.summary': {
    one: '{seconds} s, {count} maletg: media {fps} fps ({ms} ms), 1% bass {low} fps, p99 {p99} ms, max {max} ms',
    other: '{seconds} s, {count} maletgs: media {fps} fps ({ms} ms), 1% bass {low} fps, p99 {p99} ms, max {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Pront',
  'game.loadFailed': 'Impussibel da chargiar: {message}',
  'game.loading.published': 'Leger la charta publitgada…',
  'game.loading.packages': 'Leger ils pachets…',
  'game.loading.tiles': 'Chargiar ils quadrels da l\'ambient…',
  'game.loading.tilesCount': 'Chargiar ils quadrels da l\'ambient… {done}/{total}',
  'game.loading.ground': 'Furmar il terren sut la chasa…',
  'game.loading.house': 'Construir la chasa…',
  'game.loading.view': 'Preparar la vista…',
  'game.status.loaded': 'Chargià: {info}.',
  'game.status.world': 'mund {width} × {height} km, {tiles} quadrels da terren en {levels} nivels, emprims quadrels suenter {seconds} s',
  'game.status.house': '{floors} plaun(s), {surfaces} surfatschas',
  'game.status.houseRoof': '{floors} plaun(s) + tetg, {surfaces} surfatschas',
  'game.credits.terms': 'cundiziuns d\'utilisaziun',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Gea',
  'game.confirm.no': 'Na',

  // vehicles
  'game.vehicle.now.car': 'Ussa manischeschas l\'auto',
  'game.vehicle.now.bike': 'Ussa manischeschas la moto',
  'game.vehicle.chosen.car': 'Vehichel: auto',
  'game.vehicle.chosen.bike': 'Vehichel: moto',
  'game.vehicle.chosenKeys.car': 'Vehichel: auto ({keys} per entrar)',
  'game.vehicle.chosenKeys.bike': 'Vehichel: moto ({keys} per muntar)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Edifizis e plantas pon vegnir allontanads en ils editurs da cursas d\'in pachet dal mund; nagin n\'è chargià.',
  'game.removed.loadFailed': 'Ils objects allontanads n\'han betg pudì vegnir chargiads: {message}',

  // teleports and races
  'game.teleport.racing': 'Nagin teleport durant ina cursa: interrumpa l\'emprim la cursa ({keys})',
  'game.teleport.howTo': 'Teleportar: avra la charta ({keys}), tscherna in punct e lura «Teleportar qua»',
  'game.race.cannotStart': 'Questa cursa na po betg vegnir startada',
  'game.race.noRoad': 'Entra l\'emprim en l\'auto: nagina via en la vischinanza',
  'game.race.on': 'Ina cursa è en curs',
  'game.race.noStart': 'Nagina partenza da cursa qua: va tar ina bandiera da partenza (magenta, er sin la charta) u tscherna «Partir» en la glista «Cursas» (M)',
  'game.race.abortRace': 'Terminar la cursa? Es ti segir? Il temp na vegn betg quintà.',
  'game.race.abortTest': 'Terminar la prova? Es ti segir? Il temp na vegn betg quintà.',
  'game.race.unavailable': 'cursas n\'èn betg disponiblas qua (nagina memoria d\'utilisader, u il mund n\'è anc betg chargià)',
  'game.hint.hold': '{keys} (tegnair smatgà)',

  // the house
  'game.level': 'Plaun {name}',
  'game.stairs.none': 'Nagina stgala sin il plaun {level}',
  'game.stairs.up': 'Autopilot: stgala {id} ensi',
  'game.stairs.down': 'Autopilot: stgala {id} engiu',
  'game.stairs.arrived': 'Autopilot arrivà a x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Autopilot blocà a x {x}, y {y}, z {z}',
  'game.colours.kind': 'Colurs tenor il tip da surfatscha',
  'game.colours.finish': 'Colurs tenor ils materials dal plan',

  // the frame-rate measurement
  'game.measure.start': 'Mesiraziun da {seconds} s… resta quiet u va normalmain a pe.',
  'game.measure.desktop': 'Desktop {summary}; {calls} draw calls, {triangles} triangels',
  'game.measure.vr': 'VR {summary}; {calls} draw calls, {triangles} triangels (omadus egls)',

  // the map
  'game.map.desktopOnly': 'La charta è disponibla mo sin il desktop',
  'game.map.none': 'Nagina charta senza pachet dal mund',
  'game.map.edge': 'Ur da la charta: pli lunsch na dat i naginas datas da charta',

  // walking, flying and driving
  'game.leaveCar': 'Sorta l\'emprim da l\'auto ({keys})',
  'game.fly.on': 'Sgular / no-clip activà',
  'game.fly.off': 'Sgular deactivà: ti vas a pe',
  'game.fly.speed': 'Sveltezza da sgular {kmh} km/h (cun la tasta da currer fin {max} km/h)',
  'game.hint.flying': 'Sgular: {fly} per atterrar ed ir a pe, {first}…{last} per entrar en la chasa',
  'game.hint.flyingNoHouse': 'Sgular: {fly} per atterrar ed ir a pe',
  'game.hint.onFoot': 'A pe: ti vas ({fly} per sgular, {drive} per puspè manischar)',
  'game.crouch.on': 'Plegà',
  'game.crouch.off': 'En pe',
  'game.crouch.tooLow': 'Memia bass per star en pe qua',
  'game.train.start': '{keys}: metter en moviment il tren ed ir cun el',
  'game.train.riding': '{stop}: fermar u cuntinuar; {leave}: sortir',
  'game.train.stops': 'Il tren sa ferma',
  'game.train.goesOn': 'Il tren cuntinuescha',
  'game.train.lineEnds': 'La lingia finescha qua: metta en moviment il tren a l\'autra finiziun',
  'game.train.noExit': 'Sorta cur ch\'il tren è or dal tunnel u giu da la punt',
  'game.drive.reset': 'Auto puspè mess sin la via',
  'game.drive.noReset': 'Nagina via en la vischinanza per metter l\'auto',
  'game.drive.needsMap': 'Per manischar dovras ti ina charta: avia il viewer cun MAP_DIR',
  'game.drive.loadingRoads': 'Chargiar las vias enturn tai…',
  'game.drive.roadsFailed': 'Impussibel da chargiar las vias: {message}',
  'game.drive.noRoad': 'Nagina via entaifer {m} m: va l\'emprim pli datiers d\'ina via',
  'game.drive.hint.car': 'Manischar: {list}',
  'game.drive.hint.bike': 'Moto: {list}',
  'game.drive.hint.throttle': '{keys} gas e frain',
  'game.drive.hint.steer': '{keys} volver',
  'game.drive.hint.leanPad': 'Stick dretg ↓ ↑ s\'inclinar enavos / enavant (wheelie)',
  'game.drive.hint.lean': '{keys} s\'inclinar enavos / enavant (wheelie)',
  'game.drive.hint.rearBrake': '{keys} frain davos',
  'game.drive.hint.handbrake': '{keys} frain a maun',
  'game.drive.hint.camera': '{keys} camera',
  'game.drive.hint.toCar': '{keys} auto',
  'game.drive.hint.toBike': '{keys} moto',
  'game.drive.hint.reset': '{keys} puspè sin la via',
  'game.drive.hint.exit': '{keys} sortir',
  'game.crash.loop': 'Accident: la moto è sa volvida enavos durant il wheelie. Ella vegn drizzada si en in mument',
  'game.crash.endo': 'Accident: sur il manubri. La moto vegn drizzada si en in mument',
  'game.crash.landing': 'Accident: atterrada mala. La moto vegn drizzada si en in mument',
  'game.crash.wall': 'Accident: cunter in mir. La moto vegn drizzada si en in mument',
  'game.crash.fast': 'Accident: atterrada memia svelta. La moto vegn drizzada si en in mument',
  'game.crash.carFast': 'Accident: atterrada memia svelta. Frenescha en l’aria per atterrar cun ina sveltezza che l’auto supporta',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Crudà: en in mument vai vinavant',
  'game.wheelie.run': 'Wheelie {time} s · {distance} m',
  'game.wheelie.last': 'Ultim wheelie {time} s · {distance} m',
  'game.wheelie.lastBest': 'Ultim wheelie {time} s · {distance} m · meglier {best} m',
  'game.wheelie.howTo': 'S\'inclinar enavos cun gas per far in wheelie',
  'game.wheelie.balance': 'punct d\'equiliber: pli lunsch sa volva la moto enavos',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Auto da sport V8 (integrà)',
  'game.sound.builtin.bike': 'Motocross cun in cilinder (integrà)',
  'game.sound.recorded': '{name} (registrà)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Las datas da la charta qua n\'han betg pudì vegnir chargiadas (colliaziun interrutta?). Il vehichel spetga; il chargiar vegn empruvà danovamain automaticamain.',
  'game.dataWait.loading': 'Chargiar las datas da la charta qua… il vehichel spetga.',

  // the gamepad
  'game.pad.fallbackName': 'gamepad',
  'game.pad.active': 'Gamepad activ ({name})',
  'game.pad.activeHelp': 'Gamepad activ ({name}): il stick sanester mova, il stick dretg guarda; {help} mussa la disposiziun; tegna smatgà {settings} per ils parameters',
  'game.pad.activeNoHelp': 'Gamepad activ ({name}): il stick sanester mova, il stick dretg guarda; tegna smatgà {settings} per ils parameters',
  'game.pad.lost': 'Gamepad deconnectà: tastatura e mieur sco avant',

  // display switches
  'game.toggle.on': '{label}: activà',
  'game.toggle.off': '{label}: deactivà',
  'game.toggle.stats': 'Indicatur dals maletgs per secunda',
  'game.toggle.coords': 'Coordinatas',
  'game.toggle.address': 'Lingia da lieu',
  'game.toggle.addressNoLayer': 'Lingia da lieu (quest pachet n\'ha nagin nivel d\'adressas: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Lingia da lieu (naginas adressas en quest gieu: mo nums da tunnels da via)',
  'game.toggle.trees': 'Collisiuns cun plantas',
  'game.toggle.treesNotShown': 'Collisiuns cun plantas (las plantas vegnan dissegnadas mo cun l\'aspect da gieu, Y)',

  // the world's looks
  'game.roads.on': 'Vias e sendas activadas',
  'game.roads.off': 'Vias e sendas deactivadas: mo fotografias aerias',
  'game.roads.none': 'Quest pachet da charta n\'ha naginas vias',
  'game.buildings.noColours': 'Quest pachet da charta n\'ha naginas colurs d\'edifizis (construescha el da nov cun npm run map:world)',
  'game.buildings.facadesRoofs': 'Edifizis: fassadas mo sin ils tetgs (per fanestras construescha da nov il nivel dals edifizis cun npm run map:world)',
  'game.buildings.facades': 'Edifizis: fassadas (fanestras, materials da paraids, plattas da tetg)',
  'game.buildings.coloured': 'Edifizis colurads: tetgs da las fotografias aerias, paraids cun malta',
  'game.buildings.plain': 'Edifizis simpels: ina colur per las paraids ed ina per ils tetgs',
  'game.ground.game': 'Terren: texturas da gieu e plantas',
  'game.ground.low': 'Terren: fotografias aerias, bassa resoluziun (circa 2 m per pixel)',
  'game.ground.high': 'Terren: fotografias aerias, auta resoluziun (la pli fina telechargiada)',
  'game.ground.noLandCover': '{note} (quest pachet n\'ha nagina cuvrida dal terren per l\'aspect da gieu: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (quest pachet ha mo ina seria da fotografias aerias; construescha el da nov per bassa ed auta resoluziun)',
  'game.ground.noImagery': '{note} (naginas fotografias aerias en quest gieu)',
  'game.ground.needsWorld': 'L\'aspect da gieu dal terren dovra in pachet dal mund (npm run map:world)',
  'game.ground.noWorld': 'Nagin pachet dal mund chargià',
  'game.quality.lowest': 'minimala',
  'game.quality.low': 'bassa',
  'game.quality.medium': 'mesauna',
  'game.quality.high': 'auta',
  'game.quality.note.lowest': 'Qualitad grafica minimala: aspect simpel, vista la pli curta, il pli pauc plantas',
  'game.quality.note.low': 'Qualitad grafica bassa: aspect simpel, naginas umbrivas (sco en VR)',
  'game.quality.note.medium': 'Qualitad grafica mesauna: umbrivas dal sulegl, tschiel e brentina',
  'game.quality.note.high': 'Qualitad grafica auta: umbrivas dal sulegl pli precisas e pli lungas',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Blocs da la charta',
  'game.blocks.text': 'Cun il selectur da blocs tschernas ti tge blocs da 16 km da la charta che quest computer telechargia, construescha e furnescha. El s\'avra en in nov tab; chargia da nov il gieu suenter ina midada.',
  'game.blocks.open': 'Avrir il selectur da blocs',
};
