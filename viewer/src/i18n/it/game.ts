import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Nascondi il riquadro del frame rate (resta nascosto; lo riattivi nelle impostazioni)',
  'game.stats.close.label': 'Nascondi il riquadro del frame rate',
  'game.dataWait.retry': 'Riprova',
  'game.settingsButton.title': 'Impostazioni: tasti, gamepad, velocità dello sguardo (tasto virgola)',
  'game.settingsButton.label': 'Impostazioni',
  'game.menu.label': 'Menu',
  'game.help.loading': 'Caricamento…',
  'game.help.look': 'Tieni premuto un tasto del mouse e trascina per guardarti intorno.',
  'game.help.vr': 'VR: lo stick sinistro muove, quello destro ruota a scatti. Sinistro <kbd>X</kbd> tetto, <kbd>Y</kbd> piano successivo; destro <kbd>A</kbd> misurazione di 30 s, <kbd>B</kbd> sovrimpressione.',
  'game.help.vrNoHouse': 'VR: lo stick sinistro muove, quello destro ruota a scatti. Destro <kbd>A</kbd> misurazione di 30 s, <kbd>B</kbd> sovrimpressione.',
  'game.help.pad': '<strong>Gamepad</strong> (nomi Xbox; PlayStation: <kbd>A</kbd> = Croce, <kbd>B</kbd> = Cerchio, <kbd>X</kbd> = Quadrato, <kbd>Y</kbd> = Triangolo, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Tieni premuto <kbd>Menu</kbd> per le impostazioni.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Copia posizione',
  'game.stats.copy.title': 'Copia la posizione (coordinate della mappa, altitudine, direzione e un link che apre il visualizzatore qui)',
  'game.stats.noPosition': 'ancora nessuna posizione',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} draw  {tris}k tri  gfx {quality}',
  'game.stats.renderVr': '{draws} draw  {tris}k tri (2 occhi)  gfx {quality}',
  'game.stats.fly': 'VOLO',
  'game.stats.drive': 'GUIDA',
  'game.stats.loading': 'caricamento…',
  'game.stats.position': 'E {e} N {n}  {height} m  dir. {heading}°',
  'game.stats.measuring': 'misura {percent} %',
  'game.stats.last': 'ultima: {avg} media, {low} 1% min',
  'game.stats.summary': {
    one: '{seconds} s, {count} frame: media {fps} fps ({ms} ms), 1% min {low} fps, p99 {p99} ms, max {max} ms',
    other: '{seconds} s, {count} frame: media {fps} fps ({ms} ms), 1% min {low} fps, p99 {p99} ms, max {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Pronto',
  'game.loadFailed': 'Impossibile caricare: {message}',
  'game.loading.published': 'Lettura della mappa pubblicata…',
  'game.loading.packages': 'Lettura dei pacchetti…',
  'game.loading.tiles': 'Caricamento delle tessere dell’ambiente…',
  'game.loading.tilesCount': 'Caricamento delle tessere dell’ambiente… {done}/{total}',
  'game.loading.ground': 'Modellazione del terreno sotto la casa…',
  'game.loading.house': 'Costruzione della casa…',
  'game.loading.view': 'Preparazione della vista…',
  'game.status.loaded': 'Caricato: {info}.',
  'game.status.world': 'mondo {width} × {height} km, {tiles} tessere di terreno in {levels} livelli, prime tessere in {seconds} s',
  'game.status.house': '{floors} piano/i, {surfaces} superfici',
  'game.status.houseRoof': '{floors} piano/i + tetto, {surfaces} superfici',
  'game.credits.terms': 'condizioni d’uso',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Sì',
  'game.confirm.no': 'No',

  // vehicles
  'game.vehicle.now.car': 'Ora sei in auto',
  'game.vehicle.now.bike': 'Ora sei sulla moto',
  'game.vehicle.chosen.car': 'Veicolo: auto',
  'game.vehicle.chosen.bike': 'Veicolo: moto',
  'game.vehicle.chosenKeys.car': 'Veicolo: auto ({keys} per salire)',
  'game.vehicle.chosenKeys.bike': 'Veicolo: moto ({keys} per salire)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Edifici e alberi si possono rimuovere negli editor di gare di un pacchetto mondo; non ne è caricato nessuno.',
  'game.removed.loadFailed': 'Impossibile caricare gli oggetti rimossi: {message}',

  // teleports and races
  'game.teleport.racing': 'Niente teletrasporto durante una gara: prima interrompila ({keys})',
  'game.teleport.howTo': 'Teletrasporto: apri la mappa ({keys}), scegli un punto, poi Teletrasportati qui',
  'game.race.cannotStart': 'Questa gara non può essere avviata',
  'game.race.noRoad': 'Prima sali in auto: nessuna strada vicina',
  'game.race.on': 'C’è una gara in corso',
  'game.race.noStart': 'Nessuna partenza di gara qui: vai a una bandiera di partenza (magenta, anche sulla mappa), oppure Avvia nella lista Gare (M)',
  'game.race.abortRace': 'Terminare la gara? Sei sicuro? Il tempo non viene conteggiato.',
  'game.race.abortTest': 'Terminare la prova? Sei sicuro? Il tempo non viene conteggiato.',
  'game.race.unavailable': 'le gare non sono disponibili qui (nessun archivio utente, o il mondo non è ancora caricato)',
  'game.hint.hold': '{keys} (tieni premuto)',

  // the house
  'game.level': 'Piano {name}',
  'game.stairs.none': 'Nessuna scala al piano {level}',
  'game.stairs.up': 'Pilota automatico: scala {id} su',
  'game.stairs.down': 'Pilota automatico: scala {id} giù',
  'game.stairs.arrived': 'Pilota automatico arrivato a x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Pilota automatico bloccato a x {x}, y {y}, z {z}',
  'game.colours.kind': 'Colori per tipo di superficie',
  'game.colours.finish': 'Colori dalle finiture del progetto',

  // the frame-rate measurement
  'game.measure.start': 'Misurazione di {seconds} s… resta fermo o cammina normalmente.',
  'game.measure.desktop': 'Desktop {summary}; {calls} draw call, {triangles} triangoli',
  'game.measure.vr': 'VR {summary}; {calls} draw call, {triangles} triangoli (entrambi gli occhi)',

  // the map
  'game.map.desktopOnly': 'La mappa è disponibile solo su desktop',
  'game.map.none': 'Nessuna mappa senza un pacchetto mondo',
  'game.map.edge': 'Bordo della mappa: oltre non ci sono dati',

  // walking, flying and driving
  'game.leaveCar': 'Prima scendi dall’auto ({keys})',
  'game.fly.on': 'Volo / no-clip attivo',
  'game.fly.off': 'Volo disattivato: a piedi',
  'game.fly.speed': 'Velocità di volo {kmh} km/h (con il tasto corsa fino a {max} km/h)',
  'game.hint.flying': 'In volo: {fly} per atterrare e camminare, {first}…{last} per entrare in casa',
  'game.hint.flyingNoHouse': 'In volo: {fly} per atterrare e camminare',
  'game.hint.onFoot': 'A piedi: cammini ({fly} per volare, {drive} per guidare di nuovo)',
  'game.crouch.on': 'Accovacciato',
  'game.crouch.off': 'In piedi',
  'game.crouch.tooLow': 'Troppo basso per stare in piedi qui',
  'game.train.start': '{keys}: avvia il treno e viaggia con lui',
  'game.train.riding': '{stop}: ferma o riparti; {leave}: scendi',
  'game.train.stops': 'Il treno si ferma',
  'game.train.goesOn': 'Il treno riparte',
  'game.train.lineEnds': 'La linea finisce qui: avvia il treno dall’altra estremità',
  'game.train.noExit': 'Scendi quando il treno è fuori dalla galleria o dal ponte',
  'game.drive.reset': 'Auto rimessa sulla strada',
  'game.drive.noReset': 'Nessuna strada vicina su cui rimettere l’auto',
  'game.drive.needsMap': 'Per guidare serve una mappa: avvia il visualizzatore con MAP_DIR',
  'game.drive.loadingRoads': 'Caricamento delle strade intorno a te…',
  'game.drive.roadsFailed': 'Impossibile caricare le strade: {message}',
  'game.drive.noRoad': 'Nessuna strada entro {m} m: prima avvicinati a una strada',
  'game.drive.hint.car': 'Guida: {list}',
  'game.drive.hint.bike': 'Moto: {list}',
  'game.drive.hint.throttle': '{keys} acceleratore e freno',
  'game.drive.hint.steer': '{keys} sterza',
  'game.drive.hint.leanPad': 'Stick destro ↓ ↑ sposta il peso indietro / avanti (impennata)',
  'game.drive.hint.lean': '{keys} peso indietro / avanti (impennata)',
  'game.drive.hint.rearBrake': '{keys} freno posteriore',
  'game.drive.hint.handbrake': '{keys} freno a mano',
  'game.drive.hint.camera': '{keys} telecamera',
  'game.drive.hint.toCar': '{keys} auto',
  'game.drive.hint.toBike': '{keys} moto',
  'game.drive.hint.reset': '{keys} di nuovo in strada',
  'game.drive.hint.exit': '{keys} scendi',
  'game.crash.loop': 'Caduta: ribaltato all’indietro nell’impennata. La moto viene rimessa in piedi tra un attimo',
  'game.crash.endo': 'Caduta: sbalzato oltre il manubrio. La moto viene rimessa in piedi tra un attimo',
  'game.crash.landing': 'Caduta: atterraggio sbagliato. La moto viene rimessa in piedi tra un attimo',
  'game.crash.wall': 'Caduta: contro un muro. La moto viene rimessa in piedi tra un attimo',
  'game.crash.fast': 'Caduta: atterraggio troppo veloce. La moto viene rimessa in piedi tra un attimo',
  'game.crash.carFast': 'Incidente: atterraggio troppo veloce. Frena in aria per atterrare a una velocità che l’auto può reggere',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Caduto: di nuovo in piedi tra un attimo',
  'game.wheelie.run': 'Impennata {time} s · {distance} m',
  'game.wheelie.last': 'Ultima impennata {time} s · {distance} m',
  'game.wheelie.lastBest': 'Ultima impennata {time} s · {distance} m · record {best} m',
  'game.wheelie.howTo': 'Sposta il peso indietro e accelera per impennare',
  'game.wheelie.balance': 'punto di equilibrio: oltre, la moto si ribalta',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Sportiva V8 (integrato)',
  'game.sound.builtin.bike': 'Monocilindrico da motocross (integrato)',
  'game.sound.recorded': '{name} (registrato)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Impossibile caricare i dati della mappa qui (connessione persa?). Il veicolo attende; il caricamento riprova da solo.',
  'game.dataWait.loading': 'Caricamento dei dati della mappa qui… il veicolo attende.',

  // the gamepad
  'game.pad.fallbackName': 'gamepad',
  'game.pad.active': 'Gamepad attivo ({name})',
  'game.pad.activeHelp': 'Gamepad attivo ({name}): lo stick sinistro muove, il destro guarda; {help} mostra la disposizione; tieni premuto {settings} per le impostazioni',
  'game.pad.activeNoHelp': 'Gamepad attivo ({name}): lo stick sinistro muove, il destro guarda; tieni premuto {settings} per le impostazioni',
  'game.pad.lost': 'Gamepad scollegato: tastiera e mouse come prima',

  // display switches
  'game.toggle.on': '{label}: sì',
  'game.toggle.off': '{label}: no',
  'game.toggle.stats': 'Riquadro del frame rate',
  'game.toggle.coords': 'Coordinate',
  'game.toggle.address': 'Riga della località',
  'game.toggle.addressNoLayer': 'Riga della località (questo pacchetto non ha il livello indirizzi: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Riga della località (nessun indirizzo in questo gioco: solo nomi delle gallerie stradali)',
  'game.toggle.trees': 'Collisioni con gli alberi',
  'game.toggle.treesNotShown': 'Collisioni con gli alberi (gli alberi si vedono solo nell’aspetto gioco, Y)',

  // the world's looks
  'game.roads.on': 'Strade e sentieri visibili',
  'game.roads.off': 'Strade e sentieri nascosti: solo immagini aeree',
  'game.roads.none': 'Questo pacchetto mappa non ha strade',
  'game.buildings.noColours': 'Questo pacchetto mappa non ha i colori degli edifici (ricostruiscilo con npm run map:world)',
  'game.buildings.facadesRoofs': 'Edifici: facciate solo sui tetti (ricostruisci il livello edifici con npm run map:world per le finestre)',
  'game.buildings.facades': 'Edifici: facciate (finestre, materiali delle pareti, tegole)',
  'game.buildings.coloured': 'Edifici colorati: tetti dalle immagini aeree, pareti intonacate',
  'game.buildings.plain': 'Edifici semplici: un colore per le pareti e uno per il tetto',
  'game.ground.game': 'Terreno: texture di gioco e alberi',
  'game.ground.low': 'Terreno: immagini aeree, bassa risoluzione (circa 2 m per pixel)',
  'game.ground.high': 'Terreno: immagini aeree, alta risoluzione (la più fine scaricata)',
  'game.ground.noLandCover': '{note} (questo pacchetto non ha la copertura del suolo per l’aspetto gioco: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (questo pacchetto ha un solo set di immagini; ricostruiscilo per bassa e alta)',
  'game.ground.noImagery': '{note} (nessuna immagine aerea in questo gioco)',
  'game.ground.needsWorld': 'L’aspetto gioco del terreno richiede un pacchetto mondo (npm run map:world)',
  'game.ground.noWorld': 'Nessun pacchetto mondo caricato',
  'game.quality.lowest': 'minima',
  'game.quality.low': 'bassa',
  'game.quality.medium': 'media',
  'game.quality.high': 'alta',
  'game.quality.note.lowest': 'Grafica minima: aspetto semplice, visuale più corta, meno alberi',
  'game.quality.note.low': 'Grafica bassa: aspetto semplice, niente ombre (come in VR)',
  'game.quality.note.medium': 'Grafica media: ombre del sole, cielo e foschia',
  'game.quality.note.high': 'Grafica alta: ombre del sole più nitide e più lunghe',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Blocchi della mappa',
  'game.blocks.text': 'Il selettore di blocchi sceglie quali blocchi di 16 km della mappa vengono scaricati, costruiti e serviti da questo computer. Si apre in una nuova scheda; ricarica il gioco dopo una modifica.',
  'game.blocks.open': 'Apri il selettore di blocchi',
};
