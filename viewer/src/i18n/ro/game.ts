import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Ascunde caseta cadrelor pe secundă (rămâne ascunsă; o reactivezi din setări)',
  'game.stats.close.label': 'Ascunde caseta cadrelor pe secundă',
  'game.dataWait.retry': 'Reîncearcă',
  'game.settingsButton.title': 'Setări: taste, gamepad, viteza privirii (tasta virgulă)',
  'game.settingsButton.label': 'Setări',
  'game.menu.label': 'Meniu',
  'game.help.loading': 'Se încarcă…',
  'game.help.look': 'Ține apăsat un buton al mouse-ului și trage pentru a privi în jur.',
  'game.help.vr': 'VR: stickul stâng te deplasează, stickul drept rotește în trepte. Stânga <kbd>X</kbd> acoperiș, <kbd>Y</kbd> etajul următor; dreapta <kbd>A</kbd> măsurare de 30 s, <kbd>B</kbd> strat suprapus.',
  'game.help.vrNoHouse': 'VR: stickul stâng te deplasează, stickul drept rotește în trepte. Dreapta <kbd>A</kbd> măsurare de 30 s, <kbd>B</kbd> strat suprapus.',
  'game.help.pad': '<strong>Gamepad</strong> (nume Xbox; PlayStation: <kbd>A</kbd> = Cruce, <kbd>B</kbd> = Cerc, <kbd>X</kbd> = Pătrat, <kbd>Y</kbd> = Triunghi, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Ține apăsat <kbd>Menu</kbd> pentru setări.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Copiază poziția',
  'game.stats.copy.title': 'Copiază poziția (coordonatele hărții, altitudine, direcție și un link care deschide vizualizatorul aici)',
  'game.stats.noPosition': 'încă nicio poziție',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} apeluri  {tris}k tri  gfx {quality}',
  'game.stats.renderVr': '{draws} apeluri  {tris}k tri (2 ochi)  gfx {quality}',
  'game.stats.fly': 'ZBOR',
  'game.stats.drive': 'CONDUS',
  'game.stats.loading': 'se încarcă…',
  'game.stats.position': 'E {e} N {n}  {height} m  direcție {heading}°',
  'game.stats.measuring': 'măsurare {percent} %',
  'game.stats.last': 'ultima: {avg} medie, {low} min. 1%',
  'game.stats.summary': {
    one: '{seconds} s, {count} cadru: medie {fps} fps ({ms} ms), minim 1% {low} fps, p99 {p99} ms, max {max} ms',
    few: '{seconds} s, {count} cadre: medie {fps} fps ({ms} ms), minim 1% {low} fps, p99 {p99} ms, max {max} ms',
    other: '{seconds} s, {count} de cadre: medie {fps} fps ({ms} ms), minim 1% {low} fps, p99 {p99} ms, max {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Gata',
  'game.loadFailed': 'Nu s-a putut încărca: {message}',
  'game.loading.published': 'Se citește harta publicată…',
  'game.loading.packages': 'Se citesc pachetele…',
  'game.loading.tiles': 'Se încarcă dalele împrejurimilor…',
  'game.loading.tilesCount': 'Se încarcă dalele împrejurimilor… {done}/{total}',
  'game.loading.ground': 'Se modelează terenul de sub casă…',
  'game.loading.house': 'Se construiește casa…',
  'game.loading.view': 'Se pregătește vederea…',
  'game.status.loaded': 'Încărcat: {info}.',
  'game.status.world': 'lume {width} × {height} km, {tiles} dale de teren pe {levels} niveluri, primele dale în {seconds} s',
  'game.status.house': '{floors} etaj(e), {surfaces} suprafețe',
  'game.status.houseRoof': '{floors} etaj(e) + acoperiș, {surfaces} suprafețe',
  'game.credits.terms': 'condiții de utilizare',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Da',
  'game.confirm.no': 'Nu',

  // vehicles
  'game.vehicle.now.car': 'Acum conduci mașina',
  'game.vehicle.now.bike': 'Acum conduci motocicleta',
  'game.vehicle.chosen.car': 'Vehicul: mașină',
  'game.vehicle.chosen.bike': 'Vehicul: motocicletă',
  'game.vehicle.chosenKeys.car': 'Vehicul: mașină ({keys} pentru a urca)',
  'game.vehicle.chosenKeys.bike': 'Vehicul: motocicletă ({keys} pentru a urca)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Clădirile și copacii pot fi eliminați în editoarele de curse ale unui pachet de lume; niciunul nu este încărcat.',
  'game.removed.loadFailed': 'Obiectele eliminate nu au putut fi încărcate: {message}',

  // teleports and races
  'game.teleport.racing': 'Fără teleportare în timpul unei curse: abandonează mai întâi cursa ({keys})',
  'game.teleport.howTo': 'Teleportare: deschide harta ({keys}), alege un punct, apoi Teleportează-te aici',
  'game.race.cannotStart': 'Această cursă nu poate fi pornită',
  'game.race.noRoad': 'Urcă mai întâi în mașină: niciun drum în apropiere',
  'game.race.on': 'O cursă este în desfășurare',
  'game.race.noStart': 'Niciun start de cursă aici: mergi la un steag de start (magenta, vizibil și pe hartă) sau apasă Start în lista Curse (M)',
  'game.race.abortRace': 'Închei cursa? Ești sigur? Timpul nu se ia în calcul.',
  'game.race.abortTest': 'Închei testul? Ești sigur? Timpul nu se ia în calcul.',
  'game.race.unavailable': 'cursele nu sunt disponibile aici (nu există spațiu de stocare pentru utilizator sau lumea nu s-a încărcat încă)',
  'game.hint.hold': '{keys} (ține apăsat)',

  // the house
  'game.level': 'Etajul {name}',
  'game.stairs.none': 'Nicio scară la etajul {level}',
  'game.stairs.up': 'Pilot automat: scara {id} în sus',
  'game.stairs.down': 'Pilot automat: scara {id} în jos',
  'game.stairs.arrived': 'Pilotul automat a ajuns la x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Pilotul automat s-a blocat la x {x}, y {y}, z {z}',
  'game.colours.kind': 'Culori după tipul suprafeței',
  'game.colours.finish': 'Culori din finisajele planului',

  // the frame-rate measurement
  'game.measure.start': 'Se măsoară {seconds} s… stai nemișcat sau mergi normal.',
  'game.measure.desktop': 'Desktop {summary}; {calls} apeluri de desenare, {triangles} triunghiuri',
  'game.measure.vr': 'VR {summary}; {calls} apeluri de desenare, {triangles} triunghiuri (ambii ochi)',

  // the map
  'game.map.desktopOnly': 'Harta este disponibilă doar pe desktop',
  'game.map.none': 'Nicio hartă fără un pachet de lume',
  'game.map.edge': 'Marginea hărții: dincolo nu există date de hartă',

  // walking, flying and driving
  'game.leaveCar': 'Coboară mai întâi din mașină ({keys})',
  'game.fly.on': 'Zbor / no-clip activat',
  'game.fly.off': 'Zbor dezactivat: mers pe jos',
  'game.fly.speed': 'Viteză de zbor {kmh} km/h (cu tasta de alergare până la {max} km/h)',
  'game.hint.flying': 'Zbor: {fly} pentru a ateriza și a merge pe jos, {first}…{last} pentru a intra în casă',
  'game.hint.flyingNoHouse': 'Zbor: {fly} pentru a ateriza și a merge pe jos',
  'game.hint.onFoot': 'Pe jos: mergi ({fly} pentru zbor, {drive} pentru a conduce din nou)',
  'game.crouch.on': 'Ghemuit',
  'game.crouch.off': 'În picioare',
  'game.crouch.tooLow': 'Prea jos pentru a sta în picioare aici',
  'game.train.start': '{keys}: pornește trenul și mergi cu el',
  'game.train.riding': '{stop}: oprește sau continuă; {leave}: coboară',
  'game.train.stops': 'Trenul se oprește',
  'game.train.goesOn': 'Trenul merge mai departe',
  'game.train.lineEnds': 'Linia se termină aici: pornește trenul de la celălalt capăt',
  'game.train.noExit': 'Coboară când trenul a ieșit din tunel sau de pe pod',
  'game.drive.reset': 'Mașina a fost repusă pe drum',
  'game.drive.noReset': 'Niciun drum în apropiere pe care să fie pusă mașina',
  'game.drive.needsMap': 'Condusul necesită o hartă: pornește vizualizatorul cu MAP_DIR',
  'game.drive.loadingRoads': 'Se încarcă drumurile din jurul tău…',
  'game.drive.roadsFailed': 'Drumurile nu au putut fi încărcate: {message}',
  'game.drive.noRoad': 'Niciun drum pe o rază de {m} m: apropie-te mai întâi de un drum',
  'game.drive.hint.car': 'Condus: {list}',
  'game.drive.hint.bike': 'Motocicletă: {list}',
  'game.drive.hint.throttle': '{keys} accelerație și frână',
  'game.drive.hint.steer': '{keys} direcție',
  'game.drive.hint.leanPad': 'Stickul drept ↓ ↑ înclinare înapoi / înainte (wheelie)',
  'game.drive.hint.lean': '{keys} înclinare înapoi / înainte (wheelie)',
  'game.drive.hint.rearBrake': '{keys} frâna spate',
  'game.drive.hint.handbrake': '{keys} frână de mână',
  'game.drive.hint.camera': '{keys} cameră',
  'game.drive.hint.toCar': '{keys} mașină',
  'game.drive.hint.toBike': '{keys} motocicletă',
  'game.drive.hint.reset': '{keys} înapoi pe drum',
  'game.drive.hint.exit': '{keys} coboară',
  'game.crash.loop': 'Accident: te-ai răsturnat pe spate din wheelie. Motocicleta va fi ridicată imediat',
  'game.crash.endo': 'Accident: ai zburat peste ghidon. Motocicleta va fi ridicată imediat',
  'game.crash.landing': 'Accident: aterizare proastă. Motocicleta va fi ridicată imediat',
  'game.crash.wall': 'Accident: ai intrat într-un zid. Motocicleta va fi ridicată imediat',
  'game.crash.fast': 'Accident: aterizare prea rapidă. Motocicleta va fi ridicată imediat',
  'game.crash.carFast': 'Accident: aterizare prea rapidă. Frânează în aer ca să aterizezi cu o viteză pe care mașina o suportă',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Accident: revii imediat',
  'game.wheelie.run': 'Wheelie {time} s · {distance} m',
  'game.wheelie.last': 'Ultimul wheelie {time} s · {distance} m',
  'game.wheelie.lastBest': 'Ultimul wheelie {time} s · {distance} m · record {best} m',
  'game.wheelie.howTo': 'Înclină-te înapoi și accelerează pentru wheelie',
  'game.wheelie.balance': 'punct de echilibru: dincolo de el motocicleta se răstoarnă',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Mașină sport V8 (inclus)',
  'game.sound.builtin.bike': 'Motocros monocilindru (inclus)',
  'game.sound.recorded': '{name} (înregistrat)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Datele hărții de aici nu au putut fi încărcate (conexiune pierdută?). Vehiculul așteaptă; încărcarea se reia automat.',
  'game.dataWait.loading': 'Se încarcă datele hărții de aici… vehiculul așteaptă.',

  // the gamepad
  'game.pad.fallbackName': 'gamepad',
  'game.pad.active': 'Gamepad activ ({name})',
  'game.pad.activeHelp': 'Gamepad activ ({name}): stickul stâng te deplasează, stickul drept privește; {help} arată schema butoanelor; ține apăsat {settings} pentru setări',
  'game.pad.activeNoHelp': 'Gamepad activ ({name}): stickul stâng te deplasează, stickul drept privește; ține apăsat {settings} pentru setări',
  'game.pad.lost': 'Gamepad deconectat: tastatura și mouse-ul funcționează ca înainte',

  // display switches
  'game.toggle.on': '{label}: activat',
  'game.toggle.off': '{label}: dezactivat',
  'game.toggle.stats': 'Caseta cadrelor pe secundă',
  'game.toggle.coords': 'Coordonate',
  'game.toggle.address': 'Linia de locație',
  'game.toggle.addressNoLayer': 'Linia de locație (acest pachet nu are strat de adrese: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Linia de locație (fără adrese în acest joc: doar numele tunelurilor rutiere)',
  'game.toggle.trees': 'Coliziuni cu copacii',
  'game.toggle.treesNotShown': 'Coliziuni cu copacii (copacii sunt desenați doar în aspectul de joc, Y)',

  // the world's looks
  'game.roads.on': 'Drumuri și poteci activate',
  'game.roads.off': 'Drumuri și poteci dezactivate: doar imagini aeriene',
  'game.roads.none': 'Acest pachet de hartă nu are drumuri',
  'game.buildings.noColours': 'Acest pachet de hartă nu are culori pentru clădiri (reconstruiește-l cu npm run map:world)',
  'game.buildings.facadesRoofs': 'Clădiri: fațade doar pe acoperișuri (reconstruiește stratul de clădiri cu npm run map:world pentru ferestre)',
  'game.buildings.facades': 'Clădiri: fațade (ferestre, materiale de perete, țigle)',
  'game.buildings.coloured': 'Clădiri colorate: acoperișuri din imaginile aeriene, pereți tencuiți',
  'game.buildings.plain': 'Clădiri simple: o culoare pentru pereți și una pentru acoperiș',
  'game.ground.game': 'Teren: texturi de joc și copaci',
  'game.ground.low': 'Teren: imagini aeriene, rezoluție scăzută (circa 2 m pe pixel)',
  'game.ground.high': 'Teren: imagini aeriene, rezoluție înaltă (cea mai fină descărcată)',
  'game.ground.noLandCover': '{note} (acest pachet nu are acoperirea terenului pentru aspectul de joc: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (acest pachet are un singur set de imagini; reconstruiește-l pentru rezoluție scăzută și înaltă)',
  'game.ground.noImagery': '{note} (fără imagini aeriene în acest joc)',
  'game.ground.needsWorld': 'Aspectul de joc al terenului necesită un pachet de lume (npm run map:world)',
  'game.ground.noWorld': 'Niciun pachet de lume încărcat',
  'game.quality.lowest': 'minimă',
  'game.quality.low': 'scăzută',
  'game.quality.medium': 'medie',
  'game.quality.high': 'înaltă',
  'game.quality.note.lowest': 'Grafică minimă: aspect simplu, cea mai scurtă distanță de vizibilitate, cei mai puțini copaci',
  'game.quality.note.low': 'Grafică scăzută: aspect simplu, fără umbre (ca în VR)',
  'game.quality.note.medium': 'Grafică medie: umbre de la soare, cer și ceață',
  'game.quality.note.high': 'Grafică înaltă: umbre de la soare mai clare și mai lungi',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Blocuri de hartă',
  'game.blocks.text': 'Selectorul de blocuri alege ce blocuri de 16 km ale hărții sunt descărcate, construite și servite de acest computer. Se deschide într-o filă nouă; reîncarcă jocul după o modificare.',
  'game.blocks.open': 'Deschide selectorul de blocuri',
};
