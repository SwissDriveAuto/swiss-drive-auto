import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Slėpti kadrų dažnio langelį (jis liks paslėptas; vėl įjungti galėsi nustatymuose)',
  'game.stats.close.label': 'Slėpti kadrų dažnio langelį',
  'game.dataWait.retry': 'Bandyti dar kartą',
  'game.settingsButton.title': 'Nustatymai: klavišai, žaidimų pultas, apsidairymo greitis (kablelio klavišas)',
  'game.settingsButton.label': 'Nustatymai',
  'game.help.loading': 'Įkeliama…',
  'game.help.look': 'Laikyk nuspaudęs pelės mygtuką ir tempk, kad apsidairytum.',
  'game.help.vr': 'VR: kairė svirtelė – judėjimas, dešinė – posūkis šuoliais. Kairėje <kbd>X</kbd> – stogas, <kbd>Y</kbd> – kitas aukštas; dešinėje <kbd>A</kbd> – 30 s matavimas, <kbd>B</kbd> – perdanga.',
  'game.help.vrNoHouse': 'VR: kairė svirtelė – judėjimas, dešinė – posūkis šuoliais. Dešinėje <kbd>A</kbd> – 30 s matavimas, <kbd>B</kbd> – perdanga.',
  'game.help.pad': '<strong>Žaidimų pultas</strong> (Xbox pavadinimai; PlayStation: <kbd>A</kbd> = Kryžiukas, <kbd>B</kbd> = Apskritimas, <kbd>X</kbd> = Kvadratas, <kbd>Y</kbd> = Trikampis, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Laikyk <kbd>Menu</kbd>, kad atvertum nustatymus.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Kopijuoti padėtį',
  'game.stats.copy.title': 'Kopijuoti padėtį (žemėlapio koordinatės, aukštis, kryptis ir nuoroda, atverianti peržiūros programą šioje vietoje)',
  'game.stats.noPosition': 'padėties dar nėra',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} piešim.  {tris}k trik.  graf. {quality}',
  'game.stats.renderVr': '{draws} piešim.  {tris}k trik. (2 akys)  graf. {quality}',
  'game.stats.fly': 'SKRYDIS',
  'game.stats.drive': 'VAIRAVIMAS',
  'game.stats.loading': 'įkeliama…',
  'game.stats.position': 'E {e} N {n}  {height} m  kryptis {heading}°',
  'game.stats.measuring': 'matuojama {percent} %',
  'game.stats.last': 'pask.: vid. {avg}, 1% žem. {low}',
  'game.stats.summary': {
    one: '{seconds} s, {count} kadras: vid. {fps} fps ({ms} ms), 1% žem. {low} fps, p99 {p99} ms, maks. {max} ms',
    few: '{seconds} s, {count} kadrai: vid. {fps} fps ({ms} ms), 1% žem. {low} fps, p99 {p99} ms, maks. {max} ms',
    many: '{seconds} s, {count} kadro: vid. {fps} fps ({ms} ms), 1% žem. {low} fps, p99 {p99} ms, maks. {max} ms',
    other: '{seconds} s, {count} kadrų: vid. {fps} fps ({ms} ms), 1% žem. {low} fps, p99 {p99} ms, maks. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Paruošta',
  'game.loadFailed': 'Nepavyko įkelti: {message}',
  'game.loading.published': 'Skaitomas paskelbtas žemėlapis…',
  'game.loading.packages': 'Skaitomi paketai…',
  'game.loading.tiles': 'Įkeliamos aplinkos plytelės…',
  'game.loading.tilesCount': 'Įkeliamos aplinkos plytelės… {done}/{total}',
  'game.loading.ground': 'Formuojamas reljefas po namu…',
  'game.loading.house': 'Statomas namas…',
  'game.loading.view': 'Ruošiamas vaizdas…',
  'game.status.loaded': 'Įkelta: {info}.',
  'game.status.world': 'pasaulis {width} × {height} km, reljefo plytelių: {tiles}, lygių: {levels}, pirmosios plytelės per {seconds} s',
  'game.status.house': 'aukštų: {floors}, paviršių: {surfaces}',
  'game.status.houseRoof': 'aukštų: {floors} + stogas, paviršių: {surfaces}',
  'game.credits.terms': 'naudojimo sąlygos',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Taip',
  'game.confirm.no': 'Ne',

  // vehicles
  'game.vehicle.now.car': 'Dabar vairuoji automobilį',
  'game.vehicle.now.bike': 'Dabar važiuoji motociklu',
  'game.vehicle.chosen.car': 'Transporto priemonė: automobilis',
  'game.vehicle.chosen.bike': 'Transporto priemonė: motociklas',
  'game.vehicle.chosenKeys.car': 'Transporto priemonė: automobilis ({keys} – įsėsti)',
  'game.vehicle.chosenKeys.bike': 'Transporto priemonė: motociklas ({keys} – užsėsti)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Pastatus ir medžius galima pašalinti pasaulio paketo lenktynių kūrimo įrankiuose; nė vienas pasaulio paketas neįkeltas.',
  'game.removed.loadFailed': 'Nepavyko įkelti pašalintų objektų: {message}',

  // teleports and races
  'game.teleport.racing': 'Lenktynių metu teleportuotis negalima: pirma jas nutrauk ({keys})',
  'game.teleport.howTo': 'Teleportas: atverk žemėlapį ({keys}), pasirink tašką, tada spausk „Teleportuotis čia“',
  'game.race.cannotStart': 'Šių lenktynių pradėti negalima',
  'game.race.noRoad': 'Pirma įsėsk į automobilį: netoliese nėra kelio',
  'game.race.on': 'Vyksta lenktynės',
  'game.race.noStart': 'Čia nėra lenktynių starto: nueik prie starto vėliavos (purpurinė, matoma ir žemėlapyje) arba spausk „Startuoti“ sąraše „Lenktynės“ (M)',
  'game.race.abortRace': 'Baigti lenktynes? Ar tikrai? Laikas nebus užskaitytas.',
  'game.race.abortTest': 'Baigti bandomąjį važiavimą? Ar tikrai? Laikas nebus užskaitytas.',
  'game.race.unavailable': 'lenktynės čia nepasiekiamos (nėra naudotojo saugyklos arba pasaulis dar neįkeltas)',
  'game.hint.hold': '{keys} (laikyk)',

  // the house
  'game.level': 'Aukštas {name}',
  'game.stairs.none': 'Aukšte {level} nėra laiptų',
  'game.stairs.up': 'Autopilotas: laiptai {id} aukštyn',
  'game.stairs.down': 'Autopilotas: laiptai {id} žemyn',
  'game.stairs.arrived': 'Autopilotas atvyko į x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Autopilotas įstrigo ties x {x}, y {y}, z {z}',
  'game.colours.kind': 'Spalvos pagal paviršiaus tipą',
  'game.colours.finish': 'Spalvos pagal plano apdailą',

  // the frame-rate measurement
  'game.measure.start': 'Matuojama {seconds} s… stovėk ramiai arba eik įprastai.',
  'game.measure.desktop': 'Kompiuteris {summary}; piešimo iškvietimų: {calls}, trikampių: {triangles}',
  'game.measure.vr': 'VR {summary}; piešimo iškvietimų: {calls}, trikampių: {triangles} (abi akys)',

  // the map
  'game.map.desktopOnly': 'Žemėlapis pasiekiamas tik kompiuteryje',
  'game.map.none': 'Be pasaulio paketo žemėlapio nėra',
  'game.map.edge': 'Žemėlapio kraštas: toliau žemėlapio duomenų nėra',

  // walking, flying and driving
  'game.leaveCar': 'Pirma išlipk iš automobilio ({keys})',
  'game.fly.on': 'Skrydis / pro sienas: įjungta',
  'game.fly.off': 'Skrydis išjungtas: eini pėsčiomis',
  'game.fly.speed': 'Skrydžio greitis {kmh} km/h (su bėgimo klavišu iki {max} km/h)',
  'game.hint.flying': 'Skrendi: {fly} – nusileisti ir eiti, {first}…{last} – įeiti į namą',
  'game.hint.flyingNoHouse': 'Skrendi: {fly} – nusileisti ir eiti',
  'game.hint.onFoot': 'Pėsčiomis: eini ({fly} – skristi, {drive} – vėl vairuoti)',
  'game.crouch.on': 'Tupi',
  'game.crouch.off': 'Stovi',
  'game.crouch.tooLow': 'Čia per žema atsistoti',
  'game.train.start': '{keys}: paleisti traukinį ir važiuoti kartu',
  'game.train.riding': '{stop}: sustabdyti arba važiuoti toliau; {leave}: išlipti',
  'game.train.stops': 'Traukinys stoja',
  'game.train.goesOn': 'Traukinys važiuoja toliau',
  'game.train.lineEnds': 'Linija čia baigiasi: paleisk traukinį prie kito galo',
  'game.train.noExit': 'Išlipk, kai traukinys išvažiuos iš tunelio arba nuo tilto',
  'game.drive.reset': 'Automobilis grąžintas ant kelio',
  'game.drive.noReset': 'Netoliese nėra kelio, ant kurio būtų galima pastatyti automobilį',
  'game.drive.needsMap': 'Vairavimui reikia žemėlapio: paleisk peržiūros programą su MAP_DIR',
  'game.drive.loadingRoads': 'Įkeliami keliai aplink tave…',
  'game.drive.roadsFailed': 'Nepavyko įkelti kelių: {message}',
  'game.drive.noRoad': '{m} m spinduliu nėra kelio: pirma prieik arčiau kelio',
  'game.drive.hint.car': 'Vairavimas: {list}',
  'game.drive.hint.bike': 'Motociklas: {list}',
  'game.drive.hint.throttle': '{keys} – dujos ir stabdis',
  'game.drive.hint.steer': '{keys} – vairas',
  'game.drive.hint.leanPad': 'Dešinė svirtelė ↓ ↑ – pasvirti atgal / pirmyn (ant galinio rato)',
  'game.drive.hint.lean': '{keys} – pasvirti atgal / pirmyn (ant galinio rato)',
  'game.drive.hint.rearBrake': '{keys} – galinis stabdis',
  'game.drive.hint.handbrake': '{keys} – rankinis stabdis',
  'game.drive.hint.camera': '{keys} – kamera',
  'game.drive.hint.toCar': '{keys} – automobilis',
  'game.drive.hint.toBike': '{keys} – motociklas',
  'game.drive.hint.reset': '{keys} – atgal ant kelio',
  'game.drive.hint.exit': '{keys} – išlipti',
  'game.crash.loop': 'Avarija: apvirsta atgal važiuojant ant galinio rato. Motociklas tuoj vėl bus pastatytas',
  'game.crash.endo': 'Avarija: per vairą. Motociklas tuoj vėl bus pastatytas',
  'game.crash.landing': 'Avarija: blogas nusileidimas. Motociklas tuoj vėl bus pastatytas',
  'game.crash.wall': 'Avarija: atsitrenkta į sieną. Motociklas tuoj vėl bus pastatytas',
  'game.crash.fast': 'Avarija: per greitas nusileidimas. Motociklas tuoj vėl bus pastatytas',
  'game.crash.carFast': 'Avarija: per greitas nusileidimas. Stabdyk ore, kad nusileistum tokiu greičiu, kokį automobilis atlaiko',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Avarija: tuoj vėl važiuosi',
  'game.wheelie.run': 'Ant galinio rato {time} s · {distance} m',
  'game.wheelie.last': 'Paskutinis ant galinio rato: {time} s · {distance} m',
  'game.wheelie.lastBest': 'Paskutinis ant galinio rato: {time} s · {distance} m · rekordas {best} m',
  'game.wheelie.howTo': 'Pasvirk atgal ir duok dujų, kad važiuotum ant galinio rato',
  'game.wheelie.balance': 'pusiausvyros taškas: jį peržengus motociklas apvirsta atgal',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'V8 sportinis automobilis (integruotas)',
  'game.sound.builtin.bike': 'Vieno cilindro motokroso motociklas (integruotas)',
  'game.sound.recorded': '{name} (įrašytas)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Nepavyko įkelti šios vietos žemėlapio duomenų (nutrūko ryšys?). Transporto priemonė laukia; įkelti bus bandoma automatiškai iš naujo.',
  'game.dataWait.loading': 'Įkeliami šios vietos žemėlapio duomenys… transporto priemonė laukia.',

  // the gamepad
  'game.pad.fallbackName': 'žaidimų pultas',
  'game.pad.active': 'Žaidimų pultas aktyvus ({name})',
  'game.pad.activeHelp': 'Žaidimų pultas aktyvus ({name}): kairė svirtelė – judėjimas, dešinė – apsidairymas; {help} rodo išdėstymą; laikyk {settings}, kad atvertum nustatymus',
  'game.pad.activeNoHelp': 'Žaidimų pultas aktyvus ({name}): kairė svirtelė – judėjimas, dešinė – apsidairymas; laikyk {settings}, kad atvertum nustatymus',
  'game.pad.lost': 'Žaidimų pultas atjungtas: klaviatūra ir pelė veikia kaip anksčiau',

  // display switches
  'game.toggle.on': '{label}: įjungta',
  'game.toggle.off': '{label}: išjungta',
  'game.toggle.stats': 'Kadrų dažnio langelis',
  'game.toggle.coords': 'Koordinatės',
  'game.toggle.address': 'Vietos eilutė',
  'game.toggle.addressNoLayer': 'Vietos eilutė (šiame pakete nėra adresų sluoksnio: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Vietos eilutė (šiame žaidime nėra adresų: tik kelių tunelių pavadinimai)',
  'game.toggle.trees': 'Susidūrimai su medžiais',
  'game.toggle.treesNotShown': 'Susidūrimai su medžiais (medžiai piešiami tik žaidimo vaizde, Y)',

  // the world's looks
  'game.roads.on': 'Keliai ir takai: įjungta',
  'game.roads.off': 'Keliai ir takai: išjungta, tik aerofotonuotraukos',
  'game.roads.none': 'Šiame žemėlapio pakete nėra kelių',
  'game.buildings.noColours': 'Šiame žemėlapio pakete nėra pastatų spalvų (perkurk jį su npm run map:world)',
  'game.buildings.facadesRoofs': 'Pastatai: fasadai tik ant stogų (kad būtų langai, perkurk pastatų sluoksnį su npm run map:world)',
  'game.buildings.facades': 'Pastatai: fasadai (langai, sienų medžiagos, stogo čerpės)',
  'game.buildings.coloured': 'Pastatai spalvoti: stogai iš aerofotonuotraukų, tinkuotos sienos',
  'game.buildings.plain': 'Pastatai paprasti: viena sienų ir viena stogo spalva',
  'game.ground.game': 'Žemė: žaidimo tekstūros ir medžiai',
  'game.ground.low': 'Žemė: aerofotonuotraukos, žema raiška (apie 2 m pikseliui)',
  'game.ground.high': 'Žemė: aerofotonuotraukos, aukšta raiška (smulkiausia atsisiųsta)',
  'game.ground.noLandCover': '{note} (šiame pakete nėra žemės dangos žaidimo vaizdui: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (šiame pakete yra vienas nuotraukų rinkinys; perkurk jį žemai ir aukštai raiškai)',
  'game.ground.noImagery': '{note} (šiame žaidime nėra aerofotonuotraukų)',
  'game.ground.needsWorld': 'Žaidimo žemės vaizdui reikia pasaulio paketo (npm run map:world)',
  'game.ground.noWorld': 'Pasaulio paketas neįkeltas',
  'game.quality.lowest': 'žemiausia',
  'game.quality.low': 'žema',
  'game.quality.medium': 'vidutinė',
  'game.quality.high': 'aukšta',
  'game.quality.note.lowest': 'Grafika žemiausia: paprastas vaizdas, trumpiausias matomumas, mažiausiai medžių',
  'game.quality.note.low': 'Grafika žema: paprastas vaizdas, be šešėlių (kaip VR)',
  'game.quality.note.medium': 'Grafika vidutinė: saulės šešėliai, dangus ir migla',
  'game.quality.note.high': 'Grafika aukšta: ryškesni ir ilgesni saulės šešėliai',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Žemėlapio blokai',
  'game.blocks.text': 'Blokų parinkiklyje nustatoma, kuriuos 16 km žemėlapio blokus šis kompiuteris atsisiunčia, sukuria ir pateikia. Jis atsidaro naujoje kortelėje; po pakeitimo iš naujo įkelk žaidimą.',
  'game.blocks.open': 'Atverti blokų parinkiklį',
};
