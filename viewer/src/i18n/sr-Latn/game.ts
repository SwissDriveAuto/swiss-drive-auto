import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Sakrij prozor sa brojem frejmova (ostaje skriven; ponovo ga uključi u podešavanjima)',
  'game.stats.close.label': 'Sakrij prozor sa brojem frejmova',
  'game.dataWait.retry': 'Pokušaj ponovo',
  'game.settingsButton.title': 'Podešavanja: tasteri, gejmped, brzina pogleda (taster zarez)',
  'game.settingsButton.label': 'Podešavanja',
  'game.menu.label': 'Meni',
  'game.help.loading': 'Učitavanje…',
  'game.help.look': 'Drži dugme miša i povlači da gledaš okolo.',
  'game.help.vr': 'VR: levi džojstik pomera, desni okreće u koracima. Levo <kbd>X</kbd> krov, <kbd>Y</kbd> sledeći sprat; desno <kbd>A</kbd> merenje od 30 s, <kbd>B</kbd> overlej.',
  'game.help.vrNoHouse': 'VR: levi džojstik pomera, desni okreće u koracima. Desno <kbd>A</kbd> merenje od 30 s, <kbd>B</kbd> overlej.',
  'game.help.pad': '<strong>Gejmped</strong> (Xbox nazivi; PlayStation: <kbd>A</kbd> = Krstić, <kbd>B</kbd> = Kružić, <kbd>X</kbd> = Kvadrat, <kbd>Y</kbd> = Trougao, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Drži <kbd>Menu</kbd> za podešavanja.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Kopiraj poziciju',
  'game.stats.copy.title': 'Kopiraj poziciju (koordinate mape, visina, smer i link koji otvara prikazivač na ovom mestu)',
  'game.stats.noPosition': 'još nema pozicije',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} crt.  {tris}k trougl.  graf. {quality}',
  'game.stats.renderVr': '{draws} crt.  {tris}k trougl. (2 oka)  graf. {quality}',
  'game.stats.fly': 'LET',
  'game.stats.drive': 'VOŽNJA',
  'game.stats.loading': 'učitavanje…',
  'game.stats.position': 'E {e} N {n}  {height} m  smer {heading}°',
  'game.stats.measuring': 'merenje {percent} %',
  'game.stats.last': 'posl.: pros. {avg}, 1% min. {low}',
  'game.stats.summary': {
    one: '{seconds} s, {count} frejm: pros. {fps} fps ({ms} ms), 1% min. {low} fps, p99 {p99} ms, maks. {max} ms',
    few: '{seconds} s, {count} frejma: pros. {fps} fps ({ms} ms), 1% min. {low} fps, p99 {p99} ms, maks. {max} ms',
    other: '{seconds} s, {count} frejmova: pros. {fps} fps ({ms} ms), 1% min. {low} fps, p99 {p99} ms, maks. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Spremno',
  'game.loadFailed': 'Učitavanje nije uspelo: {message}',
  'game.loading.published': 'Čitanje objavljene mape…',
  'game.loading.packages': 'Čitanje paketa…',
  'game.loading.tiles': 'Učitavanje pločica okruženja…',
  'game.loading.tilesCount': 'Učitavanje pločica okruženja… {done}/{total}',
  'game.loading.ground': 'Oblikovanje terena ispod kuće…',
  'game.loading.house': 'Gradnja kuće…',
  'game.loading.view': 'Priprema prikaza…',
  'game.status.loaded': 'Učitano: {info}.',
  'game.status.world': 'svet {width} × {height} km, pločica terena: {tiles}, nivoa: {levels}, prve pločice za {seconds} s',
  'game.status.house': 'spratova: {floors}, površina: {surfaces}',
  'game.status.houseRoof': 'spratova: {floors} + krov, površina: {surfaces}',
  'game.credits.terms': 'uslovi korišćenja',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Da',
  'game.confirm.no': 'Ne',

  // vehicles
  'game.vehicle.now.car': 'Sada voziš auto',
  'game.vehicle.now.bike': 'Sada voziš motor',
  'game.vehicle.chosen.car': 'Vozilo: auto',
  'game.vehicle.chosen.bike': 'Vozilo: motor',
  'game.vehicle.chosenKeys.car': 'Vozilo: auto ({keys} da uđeš)',
  'game.vehicle.chosenKeys.bike': 'Vozilo: motor ({keys} da sedneš)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Zgrade i drveće mogu da se uklone u editorima trka paketa sveta; nijedan paket sveta nije učitan.',
  'game.removed.loadFailed': 'Uklonjeni objekti nisu mogli da se učitaju: {message}',

  // teleports and races
  'game.teleport.racing': 'Nema teleportovanja tokom trke: prvo je prekini ({keys})',
  'game.teleport.howTo': 'Teleportovanje: otvori mapu ({keys}), izaberi tačku, pa klikni „Teleportuj se ovde“',
  'game.race.cannotStart': 'Ova trka ne može da se pokrene',
  'game.race.noRoad': 'Prvo uđi u auto: u blizini nema puta',
  'game.race.on': 'Trka je u toku',
  'game.race.noStart': 'Ovde nema starta trke: idi do startne zastavice (magenta, vidi se i na mapi) ili klikni „Start“ u listi „Trke“ (M)',
  'game.race.abortRace': 'Završiti trku? Da li si siguran? Vreme se neće računati.',
  'game.race.abortTest': 'Završiti probnu vožnju? Da li si siguran? Vreme se neće računati.',
  'game.race.unavailable': 'trke ovde nisu dostupne (nema korisničkog skladišta ili svet još nije učitan)',
  'game.hint.hold': '{keys} (drži)',

  // the house
  'game.level': 'Sprat {name}',
  'game.stairs.none': 'Nema stepeništa na spratu {level}',
  'game.stairs.up': 'Autopilot: stepenište {id} gore',
  'game.stairs.down': 'Autopilot: stepenište {id} dole',
  'game.stairs.arrived': 'Autopilot je stigao na x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Autopilot se zaglavio na x {x}, y {y}, z {z}',
  'game.colours.kind': 'Boje po vrsti površine',
  'game.colours.finish': 'Boje prema završnim obradama iz plana',

  // the frame-rate measurement
  'game.measure.start': 'Merenje {seconds} s… stoj mirno ili hodaj normalno.',
  'game.measure.desktop': 'Računar {summary}; poziva crtanja: {calls}, trouglova: {triangles}',
  'game.measure.vr': 'VR {summary}; poziva crtanja: {calls}, trouglova: {triangles} (oba oka)',

  // the map
  'game.map.desktopOnly': 'Mapa je dostupna samo na računaru',
  'game.map.none': 'Nema mape bez paketa sveta',
  'game.map.edge': 'Ivica mape: dalje nema podataka mape',

  // walking, flying and driving
  'game.leaveCar': 'Prvo izađi iz auta ({keys})',
  'game.fly.on': 'Letenje / prolaz kroz zidove uključeno',
  'game.fly.off': 'Letenje isključeno: hodaš',
  'game.fly.speed': 'Brzina letenja {kmh} km/h (sa tasterom za trčanje do {max} km/h)',
  'game.hint.flying': 'Letiš: {fly} da sletiš i hodaš, {first}…{last} da uđeš u kuću',
  'game.hint.flyingNoHouse': 'Letiš: {fly} da sletiš i hodaš',
  'game.hint.onFoot': 'Peške: hodaš ({fly} da letiš, {drive} da opet voziš)',
  'game.crouch.on': 'Čučiš',
  'game.crouch.off': 'Stojiš',
  'game.crouch.tooLow': 'Ovde je prenisko da se uspraviš',
  'game.train.start': '{keys}: pokreni voz i pođi njime',
  'game.train.riding': '{stop}: zaustavi ili nastavi; {leave}: siđi',
  'game.train.stops': 'Voz se zaustavlja',
  'game.train.goesOn': 'Voz nastavlja',
  'game.train.lineEnds': 'Pruga se ovde završava: pokreni voz s drugog kraja',
  'game.train.noExit': 'Siđi kad voz izađe iz tunela ili pređe most',
  'game.drive.reset': 'Auto je vraćen na put',
  'game.drive.noReset': 'U blizini nema puta na koji bi se auto postavio',
  'game.drive.needsMap': 'Za vožnju je potrebna mapa: pokreni prikazivač sa MAP_DIR',
  'game.drive.loadingRoads': 'Učitavanje puteva oko tebe…',
  'game.drive.roadsFailed': 'Putevi nisu mogli da se učitaju: {message}',
  'game.drive.noRoad': 'Nema puta u krugu od {m} m: prvo priđi bliže putu',
  'game.drive.hint.car': 'Vožnja: {list}',
  'game.drive.hint.bike': 'Motor: {list}',
  'game.drive.hint.throttle': '{keys} gas i kočnica',
  'game.drive.hint.steer': '{keys} upravljanje',
  'game.drive.hint.leanPad': 'Desni džojstik ↓ ↑ naginjanje nazad / napred (vili)',
  'game.drive.hint.lean': '{keys} naginjanje nazad / napred (vili)',
  'game.drive.hint.rearBrake': '{keys} zadnja kočnica',
  'game.drive.hint.handbrake': '{keys} ručna kočnica',
  'game.drive.hint.camera': '{keys} kamera',
  'game.drive.hint.toCar': '{keys} auto',
  'game.drive.hint.toBike': '{keys} motor',
  'game.drive.hint.reset': '{keys} nazad na put',
  'game.drive.hint.exit': '{keys} izađi',
  'game.crash.loop': 'Pad: prevrtanje unazad tokom vilija. Motor se uskoro vraća na točkove',
  'game.crash.endo': 'Pad: let preko upravljača. Motor se uskoro vraća na točkove',
  'game.crash.landing': 'Pad: loše sletanje. Motor se uskoro vraća na točkove',
  'game.crash.wall': 'Pad: udarac u zid. Motor se uskoro vraća na točkove',
  'game.crash.fast': 'Pad: prebrzo sletanje. Motor se uskoro vraća na točkove',
  'game.crash.carFast': 'Sudar: prebrzo sletanje. Koči u vazduhu da sletiš brzinom koju auto može da izdrži',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Pad: uskoro nastavljaš',
  'game.wheelie.run': 'Vili {time} s · {distance} m',
  'game.wheelie.last': 'Poslednji vili {time} s · {distance} m',
  'game.wheelie.lastBest': 'Poslednji vili {time} s · {distance} m · najbolji {best} m',
  'game.wheelie.howTo': 'Za vili se nagni nazad i daj gas',
  'game.wheelie.balance': 'tačka ravnoteže: posle nje se motor prevrće unazad',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'V8 sportski auto (ugrađen)',
  'game.sound.builtin.bike': 'Motokros jednocilindraš (ugrađen)',
  'game.sound.recorded': '{name} (snimljen)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Podaci mape za ovo mesto nisu mogli da se učitaju (prekinuta veza?). Vozilo čeka; učitavanje se samo ponavlja.',
  'game.dataWait.loading': 'Učitavanje podataka mape za ovo mesto… vozilo čeka.',

  // the gamepad
  'game.pad.fallbackName': 'gejmped',
  'game.pad.active': 'Gejmped je aktivan ({name})',
  'game.pad.activeHelp': 'Gejmped je aktivan ({name}): levi džojstik pomera, desni gleda; {help} prikazuje raspored; drži {settings} za podešavanja',
  'game.pad.activeNoHelp': 'Gejmped je aktivan ({name}): levi džojstik pomera, desni gleda; drži {settings} za podešavanja',
  'game.pad.lost': 'Gejmped je isključen: tastatura i miš rade kao i ranije',

  // display switches
  'game.toggle.on': '{label}: uključeno',
  'game.toggle.off': '{label}: isključeno',
  'game.toggle.stats': 'Prozor sa brojem frejmova',
  'game.toggle.coords': 'Koordinate',
  'game.toggle.address': 'Red sa lokacijom',
  'game.toggle.addressNoLayer': 'Red sa lokacijom (ovaj paket nema sloj adresa: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Red sa lokacijom (u ovoj igri nema adresa: samo nazivi drumskih tunela)',
  'game.toggle.trees': 'Sudari sa drvećem',
  'game.toggle.treesNotShown': 'Sudari sa drvećem (drveće se crta samo u izgledu igre, Y)',

  // the world's looks
  'game.roads.on': 'Putevi i staze: uključeno',
  'game.roads.off': 'Putevi i staze: isključeno, samo snimci iz vazduha',
  'game.roads.none': 'Ovaj paket mape nema puteve',
  'game.buildings.noColours': 'Ovaj paket mape nema boje zgrada (ponovo ga izgradi sa npm run map:world)',
  'game.buildings.facadesRoofs': 'Zgrade: fasade samo na krovovima (za prozore ponovo izgradi sloj zgrada sa npm run map:world)',
  'game.buildings.facades': 'Zgrade: fasade (prozori, materijali zidova, crep)',
  'game.buildings.coloured': 'Zgrade u boji: krovovi iz snimaka iz vazduha, malterisani zidovi',
  'game.buildings.plain': 'Zgrade jednostavne: jedna boja zidova i jedna boja krova',
  'game.ground.game': 'Tlo: teksture igre i drveće',
  'game.ground.low': 'Tlo: snimci iz vazduha, niska rezolucija (oko 2 m po pikselu)',
  'game.ground.high': 'Tlo: snimci iz vazduha, visoka rezolucija (najfinija preuzeta)',
  'game.ground.noLandCover': '{note} (ovaj paket nema pokrivač zemljišta za izgled igre: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (ovaj paket ima jedan skup snimaka; ponovo ga izgradi za nisku i visoku rezoluciju)',
  'game.ground.noImagery': '{note} (u ovoj igri nema snimaka iz vazduha)',
  'game.ground.needsWorld': 'Za izgled igre na tlu potreban je paket sveta (npm run map:world)',
  'game.ground.noWorld': 'Nijedan paket sveta nije učitan',
  'game.quality.lowest': 'najniža',
  'game.quality.low': 'niska',
  'game.quality.medium': 'srednja',
  'game.quality.high': 'visoka',
  'game.quality.note.lowest': 'Grafika najniža: jednostavan izgled, najkraći domet pogleda, najmanje drveća',
  'game.quality.note.low': 'Grafika niska: jednostavan izgled, bez senki (kao u VR)',
  'game.quality.note.medium': 'Grafika srednja: senke od sunca, nebo i izmaglica',
  'game.quality.note.high': 'Grafika visoka: oštrije i duže senke od sunca',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Blokovi mape',
  'game.blocks.text': 'Birač blokova određuje koje blokove mape od 16 km ovaj računar preuzima, gradi i poslužuje. Otvara se u novoj kartici; posle promene ponovo učitaj igru.',
  'game.blocks.open': 'Otvori birač blokova',
};
