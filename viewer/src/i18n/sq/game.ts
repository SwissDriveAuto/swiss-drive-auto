import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Fshih kutinë e kuadrove për sekondë (mbetet e fshehur; e aktivizon sërish te cilësimet)',
  'game.stats.close.label': 'Fshih kutinë e kuadrove për sekondë',
  'game.dataWait.retry': 'Provo sërish',
  'game.settingsButton.title': 'Cilësimet: tastet, leva e lojës, shpejtësia e shikimit (tasti presje)',
  'game.settingsButton.label': 'Cilësimet',
  'game.menu.label': 'Menyja',
  'game.help.loading': 'Po ngarkohet…',
  'game.help.look': 'Mbaj shtypur një buton të miut dhe tërhiq për të parë përreth.',
  'game.help.vr': 'VR: leva e majtë të lëviz, leva e djathtë rrotullon me hapa. Majtas <kbd>X</kbd> çatia, <kbd>Y</kbd> kati tjetër; djathtas <kbd>A</kbd> matje 30 s, <kbd>B</kbd> mbishtresa.',
  'game.help.vrNoHouse': 'VR: leva e majtë të lëviz, leva e djathtë rrotullon me hapa. Djathtas <kbd>A</kbd> matje 30 s, <kbd>B</kbd> mbishtresa.',
  'game.help.pad': '<strong>Leva e lojës</strong> (emrat e Xbox; PlayStation: <kbd>A</kbd> = Kryq, <kbd>B</kbd> = Rreth, <kbd>X</kbd> = Katror, <kbd>Y</kbd> = Trekëndësh, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Mbaj shtypur <kbd>Menu</kbd> për cilësimet.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Kopjo pozicionin',
  'game.stats.copy.title': 'Kopjo pozicionin (koordinatat e hartës, lartësia, drejtimi dhe një lidhje që hap shikuesin këtu)',
  'game.stats.noPosition': 'ende pa pozicion',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} vizatime  {tris}k trek.  gfx {quality}',
  'game.stats.renderVr': '{draws} vizatime  {tris}k trek. (2 sy)  gfx {quality}',
  'game.stats.fly': 'FLUTURIM',
  'game.stats.drive': 'NGASJE',
  'game.stats.loading': 'po ngarkohet…',
  'game.stats.position': 'E {e} N {n}  {height} m  drejtimi {heading}°',
  'game.stats.measuring': 'matje {percent} %',
  'game.stats.last': 'e fundit: {avg} mesat., {low} 1% min.',
  'game.stats.summary': {
    one: '{seconds} s, {count} kuadër: mesatarja {fps} fps ({ms} ms), 1% më të ulëtat {low} fps, p99 {p99} ms, maks. {max} ms',
    other: '{seconds} s, {count} kuadro: mesatarja {fps} fps ({ms} ms), 1% më të ulëtat {low} fps, p99 {p99} ms, maks. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Gati',
  'game.loadFailed': 'Nuk u ngarkua: {message}',
  'game.loading.published': 'Po lexohet harta e publikuar…',
  'game.loading.packages': 'Po lexohen paketat…',
  'game.loading.tiles': 'Po ngarkohen pllakat e mjedisit…',
  'game.loading.tilesCount': 'Po ngarkohen pllakat e mjedisit… {done}/{total}',
  'game.loading.ground': 'Po formohet terreni nën shtëpi…',
  'game.loading.house': 'Po ndërtohet shtëpia…',
  'game.loading.view': 'Po përgatitet pamja…',
  'game.status.loaded': 'U ngarkua: {info}.',
  'game.status.world': 'bota {width} × {height} km, {tiles} pllaka terreni në {levels} nivele, pllakat e para në {seconds} s',
  'game.status.house': '{floors} kat(e), {surfaces} sipërfaqe',
  'game.status.houseRoof': '{floors} kat(e) + çati, {surfaces} sipërfaqe',
  'game.credits.terms': 'kushtet e përdorimit',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Po',
  'game.confirm.no': 'Jo',

  // vehicles
  'game.vehicle.now.car': 'Tani je në makinë',
  'game.vehicle.now.bike': 'Tani je në motor',
  'game.vehicle.chosen.car': 'Mjeti: makinë',
  'game.vehicle.chosen.bike': 'Mjeti: motor',
  'game.vehicle.chosenKeys.car': 'Mjeti: makinë ({keys} për të hipur)',
  'game.vehicle.chosenKeys.bike': 'Mjeti: motor ({keys} për të hipur)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Ndërtesat dhe pemët mund të hiqen te projektuesit e garave të një pakete bote; asnjë nuk është ngarkuar.',
  'game.removed.loadFailed': 'Objektet e hequra nuk u ngarkuan: {message}',

  // teleports and races
  'game.teleport.racing': 'Pa teleportim gjatë një gare: ndërprite më parë garën ({keys})',
  'game.teleport.howTo': 'Teleportimi: hap hartën ({keys}), zgjidh një pikë, pastaj Teleportohu këtu',
  'game.race.cannotStart': 'Kjo garë nuk mund të nisë',
  'game.race.noRoad': 'Hyr më parë në makinë: nuk ka rrugë afër',
  'game.race.on': 'Një garë është në zhvillim',
  'game.race.noStart': 'Këtu nuk ka nisje gare: shko te një flamur nisjeje (ngjyrë magenta, edhe në hartë) ose shtyp Nis në listën Garat (M)',
  'game.race.abortRace': 'Ta përfundosh garën? Je i sigurt? Koha nuk llogaritet.',
  'game.race.abortTest': 'Ta përfundosh provën? Je i sigurt? Koha nuk llogaritet.',
  'game.race.unavailable': 'garat nuk janë të disponueshme këtu (nuk ka hapësirë ruajtjeje për përdoruesin, ose bota nuk është ngarkuar ende)',
  'game.hint.hold': '{keys} (mbaj shtypur)',

  // the house
  'game.level': 'Kati {name}',
  'game.stairs.none': 'Nuk ka shkallë në katin {level}',
  'game.stairs.up': 'Autopilot: shkalla {id} lart',
  'game.stairs.down': 'Autopilot: shkalla {id} poshtë',
  'game.stairs.arrived': 'Autopiloti mbërriti në x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Autopiloti ngeci në x {x}, y {y}, z {z}',
  'game.colours.kind': 'Ngjyrat sipas llojit të sipërfaqes',
  'game.colours.finish': 'Ngjyrat nga rifiniturat e planit',

  // the frame-rate measurement
  'game.measure.start': 'Po maten {seconds} s… qëndro i palëvizur ose ec normalisht.',
  'game.measure.desktop': 'Desktop {summary}; {calls} thirrje vizatimi, {triangles} trekëndësha',
  'game.measure.vr': 'VR {summary}; {calls} thirrje vizatimi, {triangles} trekëndësha (të dy sytë)',

  // the map
  'game.map.desktopOnly': 'Harta është vetëm në desktop',
  'game.map.none': 'Pa paketë bote nuk ka hartë',
  'game.map.edge': 'Skaji i hartës: përtej nuk ka të dhëna harte',

  // walking, flying and driving
  'game.leaveCar': 'Dil më parë nga makina ({keys})',
  'game.fly.on': 'Fluturimi / no-clip aktiv',
  'game.fly.off': 'Fluturimi joaktiv: në këmbë',
  'game.fly.speed': 'Shpejtësia e fluturimit {kmh} km/h (me tastin e vrapimit deri në {max} km/h)',
  'game.hint.flying': 'Fluturim: {fly} për t’u ulur dhe për të ecur, {first}…{last} për të hyrë në shtëpi',
  'game.hint.flyingNoHouse': 'Fluturim: {fly} për t’u ulur dhe për të ecur',
  'game.hint.onFoot': 'Në këmbë: po ecën ({fly} për të fluturuar, {drive} për të ngarë sërish)',
  'game.crouch.on': 'I përkulur',
  'game.crouch.off': 'Në këmbë',
  'game.crouch.tooLow': 'Shumë ulët për t’u ngritur në këmbë këtu',
  'game.train.start': '{keys}: nis trenin dhe udhëto me të',
  'game.train.riding': '{stop}: ndalo ose vazhdo; {leave}: zbrit',
  'game.train.stops': 'Treni ndalon',
  'game.train.goesOn': 'Treni vazhdon',
  'game.train.lineEnds': 'Linja mbaron këtu: nise trenin nga skaji tjetër',
  'game.train.noExit': 'Zbrit kur treni të ketë dalë nga tuneli ose nga ura',
  'game.drive.reset': 'Makina u kthye në rrugë',
  'game.drive.noReset': 'Nuk ka rrugë afër për të vendosur makinën',
  'game.drive.needsMap': 'Ngasja kërkon një hartë: nis shikuesin me MAP_DIR',
  'game.drive.loadingRoads': 'Po ngarkohen rrugët përreth teje…',
  'game.drive.roadsFailed': 'Rrugët nuk u ngarkuan: {message}',
  'game.drive.noRoad': 'Nuk ka rrugë brenda {m} m: afrohu më parë te një rrugë',
  'game.drive.hint.car': 'Ngasje: {list}',
  'game.drive.hint.bike': 'Motor: {list}',
  'game.drive.hint.throttle': '{keys} gaz dhe frena',
  'game.drive.hint.steer': '{keys} drejtimi',
  'game.drive.hint.leanPad': 'Leva e djathtë ↓ ↑ anim prapa / përpara (wheelie)',
  'game.drive.hint.lean': '{keys} anim prapa / përpara (wheelie)',
  'game.drive.hint.rearBrake': '{keys} frena e pasme',
  'game.drive.hint.handbrake': '{keys} frena e dorës',
  'game.drive.hint.camera': '{keys} kamera',
  'game.drive.hint.toCar': '{keys} makinë',
  'game.drive.hint.toBike': '{keys} motor',
  'game.drive.hint.reset': '{keys} kthehu në rrugë',
  'game.drive.hint.exit': '{keys} dil',
  'game.crash.loop': 'Përplasje: u përmbys nga wheelie. Motori ngrihet sërish pas pak',
  'game.crash.endo': 'Përplasje: fluturove mbi timon. Motori ngrihet sërish pas pak',
  'game.crash.landing': 'Përplasje: ulje e keqe. Motori ngrihet sërish pas pak',
  'game.crash.wall': 'Përplasje: u përplase në mur. Motori ngrihet sërish pas pak',
  'game.crash.fast': 'Përplasje: ulje shumë e shpejtë. Motori ngrihet sërish pas pak',
  'game.crash.carFast': 'Përplasje: ulje shumë e shpejtë. Frenoji në ajër që të ulesh me një shpejtësi që makina e duron',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'U përplase: rikthehesh pas pak',
  'game.wheelie.run': 'Wheelie {time} s · {distance} m',
  'game.wheelie.last': 'Wheelie i fundit {time} s · {distance} m',
  'game.wheelie.lastBest': 'Wheelie i fundit {time} s · {distance} m · më i miri {best} m',
  'game.wheelie.howTo': 'Anoju prapa dhe jep gaz për wheelie',
  'game.wheelie.balance': 'pika e ekuilibrit: përtej saj motori përmbyset',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Makinë sportive V8 (e integruar)',
  'game.sound.builtin.bike': 'Motokros njëcilindërsh (i integruar)',
  'game.sound.recorded': '{name} (i regjistruar)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Të dhënat e hartës këtu nuk u ngarkuan (u ndërpre lidhja?). Mjeti pret; ngarkimi provohet sërish vetë.',
  'game.dataWait.loading': 'Po ngarkohen të dhënat e hartës këtu… mjeti pret.',

  // the gamepad
  'game.pad.fallbackName': 'levë loje',
  'game.pad.active': 'Leva e lojës aktive ({name})',
  'game.pad.activeHelp': 'Leva e lojës aktive ({name}): leva e majtë të lëviz, leva e djathtë shikon; {help} tregon paraqitjen e butonave; mbaj shtypur {settings} për cilësimet',
  'game.pad.activeNoHelp': 'Leva e lojës aktive ({name}): leva e majtë të lëviz, leva e djathtë shikon; mbaj shtypur {settings} për cilësimet',
  'game.pad.lost': 'Leva e lojës u shkëput: tastiera dhe miu si më parë',

  // display switches
  'game.toggle.on': '{label}: aktiv',
  'game.toggle.off': '{label}: joaktiv',
  'game.toggle.stats': 'Kutia e kuadrove për sekondë',
  'game.toggle.coords': 'Koordinatat',
  'game.toggle.address': 'Rreshti i vendndodhjes',
  'game.toggle.addressNoLayer': 'Rreshti i vendndodhjes (kjo paketë nuk ka shtresë adresash: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Rreshti i vendndodhjes (pa adresa në këtë lojë: vetëm emrat e tuneleve rrugore)',
  'game.toggle.trees': 'Përplasjet me pemët',
  'game.toggle.treesNotShown': 'Përplasjet me pemët (pemët vizatohen vetëm në pamjen e lojës, Y)',

  // the world's looks
  'game.roads.on': 'Rrugët dhe shtigjet aktive',
  'game.roads.off': 'Rrugët dhe shtigjet joaktive: vetëm imazhe ajrore',
  'game.roads.none': 'Kjo paketë harte nuk ka rrugë',
  'game.buildings.noColours': 'Kjo paketë harte nuk ka ngjyra ndërtesash (rindërtoje me npm run map:world)',
  'game.buildings.facadesRoofs': 'Ndërtesat: fasada vetëm mbi çati (rindërto shtresën e ndërtesave me npm run map:world për dritaret)',
  'game.buildings.facades': 'Ndërtesat: fasada (dritare, materiale muri, tjegulla)',
  'game.buildings.coloured': 'Ndërtesat me ngjyra: çatitë nga imazhet ajrore, mure të suvatuara',
  'game.buildings.plain': 'Ndërtesat të thjeshta: një ngjyrë për muret dhe një për çatinë',
  'game.ground.game': 'Terreni: tekstura loje dhe pemë',
  'game.ground.low': 'Terreni: imazhe ajrore, cilësi e ulët (rreth 2 m për piksel)',
  'game.ground.high': 'Terreni: imazhe ajrore, cilësi e lartë (më e imta e shkarkuar)',
  'game.ground.noLandCover': '{note} (kjo paketë nuk ka mbulesë toke për pamjen e lojës: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (kjo paketë ka vetëm një grup imazhesh; rindërtoje për cilësi të ulët dhe të lartë)',
  'game.ground.noImagery': '{note} (pa imazhe ajrore në këtë lojë)',
  'game.ground.needsWorld': 'Pamja e lojës për terrenin kërkon një paketë bote (npm run map:world)',
  'game.ground.noWorld': 'Asnjë paketë bote e ngarkuar',
  'game.quality.lowest': 'më e ulëta',
  'game.quality.low': 'e ulët',
  'game.quality.medium': 'mesatare',
  'game.quality.high': 'e lartë',
  'game.quality.note.lowest': 'Grafika më e ulëta: pamja e thjeshtë, shikimi më i shkurtër, më pak pemë',
  'game.quality.note.low': 'Grafika e ulët: pamja e thjeshtë, pa hije (si në VR)',
  'game.quality.note.medium': 'Grafika mesatare: hije dielli, qiell dhe mjegullnajë',
  'game.quality.note.high': 'Grafika e lartë: hije dielli më të mprehta dhe më të gjata',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Blloqet e hartës',
  'game.blocks.text': 'Zgjedhësi i blloqeve vendos cilat blloqe 16 km të hartës shkarkohen, ndërtohen dhe shërbehen nga ky kompjuter. Hapet në një skedë të re; ringarko lojën pas një ndryshimi.',
  'game.blocks.open': 'Hap zgjedhësin e blloqeve',
};
