import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Bildraten-Anzeige ausblenden (sie bleibt ausgeblendet; in den Einstellungen wieder einschalten)',
  'game.stats.close.label': 'Bildraten-Anzeige ausblenden',
  'game.dataWait.retry': 'Erneut versuchen',
  'game.settingsButton.title': 'Einstellungen: Tasten, Gamepad, Blickgeschwindigkeit (Komma-Taste)',
  'game.settingsButton.label': 'Einstellungen',
  'game.menu.label': 'Menü',
  'game.help.loading': 'Wird geladen…',
  'game.help.look': 'Halte eine Maustaste gedrückt und ziehe, um dich umzusehen.',
  'game.help.vr': 'VR: Linker Stick bewegt, rechter Stick dreht in Schritten. Links <kbd>X</kbd> Dach, <kbd>Y</kbd> nächstes Stockwerk; rechts <kbd>A</kbd> 30-s-Messung, <kbd>B</kbd> Overlay.',
  'game.help.vrNoHouse': 'VR: Linker Stick bewegt, rechter Stick dreht in Schritten. Rechts <kbd>A</kbd> 30-s-Messung, <kbd>B</kbd> Overlay.',
  'game.help.pad': '<strong>Gamepad</strong> (Xbox-Bezeichnungen; PlayStation: <kbd>A</kbd> = Kreuz, <kbd>B</kbd> = Kreis, <kbd>X</kbd> = Quadrat, <kbd>Y</kbd> = Dreieck, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Halte <kbd>Menu</kbd> gedrückt für die Einstellungen.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Position kopieren',
  'game.stats.copy.title': 'Position kopieren (Kartenkoordinaten, Höhe, Richtung und ein Link, der den Viewer hier öffnet)',
  'game.stats.noPosition': 'noch keine Position',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} Draws  {tris}k Tris  Grafik {quality}',
  'game.stats.renderVr': '{draws} Draws  {tris}k Tris (2 Augen)  Grafik {quality}',
  'game.stats.fly': 'FLUG',
  'game.stats.drive': 'FAHRT',
  'game.stats.loading': 'lädt…',
  'game.stats.position': 'E {e} N {n}  {height} m  Richtung {heading}°',
  'game.stats.measuring': 'Messung {percent} %',
  'game.stats.last': 'zuletzt: Ø {avg}, 1%-Tief {low}',
  'game.stats.summary': {
    one: '{seconds} s, {count} Bild: Ø {fps} fps ({ms} ms), 1%-Tief {low} fps, p99 {p99} ms, max. {max} ms',
    other: '{seconds} s, {count} Bilder: Ø {fps} fps ({ms} ms), 1%-Tief {low} fps, p99 {p99} ms, max. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Bereit',
  'game.loadFailed': 'Laden fehlgeschlagen: {message}',
  'game.loading.published': 'Veröffentlichte Karte wird gelesen…',
  'game.loading.packages': 'Pakete werden gelesen…',
  'game.loading.tiles': 'Umgebungskacheln werden geladen…',
  'game.loading.tilesCount': 'Umgebungskacheln werden geladen… {done}/{total}',
  'game.loading.ground': 'Boden unter dem Haus wird geformt…',
  'game.loading.house': 'Haus wird gebaut…',
  'game.loading.view': 'Ansicht wird vorbereitet…',
  'game.status.loaded': 'Geladen: {info}.',
  'game.status.world': 'Welt {width} × {height} km, {tiles} Geländekacheln in {levels} Stufen, erste Kacheln nach {seconds} s',
  'game.status.house': '{floors} Stockwerk(e), {surfaces} Flächen',
  'game.status.houseRoof': '{floors} Stockwerk(e) + Dach, {surfaces} Flächen',
  'game.credits.terms': 'Nutzungsbedingungen',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Ja',
  'game.confirm.no': 'Nein',

  // vehicles
  'game.vehicle.now.car': 'Du fährst jetzt das Auto',
  'game.vehicle.now.bike': 'Du fährst jetzt das Motorrad',
  'game.vehicle.chosen.car': 'Fahrzeug: Auto',
  'game.vehicle.chosen.bike': 'Fahrzeug: Motorrad',
  'game.vehicle.chosenKeys.car': 'Fahrzeug: Auto ({keys} zum Einsteigen)',
  'game.vehicle.chosenKeys.bike': 'Fahrzeug: Motorrad ({keys} zum Aufsteigen)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Gebäude und Bäume lassen sich in den Renn-Editoren eines Weltpakets entfernen; es ist keines geladen.',
  'game.removed.loadFailed': 'Entfernte Objekte konnten nicht geladen werden: {message}',

  // teleports and races
  'game.teleport.racing': 'Kein Teleportieren während eines Rennens: brich es zuerst ab ({keys})',
  'game.teleport.howTo': 'Teleportieren: Öffne die Karte ({keys}), wähle einen Punkt, dann «Hierhin teleportieren»',
  'game.race.cannotStart': 'Dieses Rennen kann nicht gestartet werden',
  'game.race.noRoad': 'Steig zuerst ins Auto: keine Strasse in der Nähe',
  'game.race.on': 'Ein Rennen läuft',
  'game.race.noStart': 'Hier ist kein Rennstart: Fahre zu einer Startflagge (magenta, auch auf der Karte) oder wähle «Starten» in der Liste «Rennen» (M)',
  'game.race.abortRace': 'Rennen beenden? Bist du sicher? Die Zeit wird nicht gewertet.',
  'game.race.abortTest': 'Testfahrt beenden? Bist du sicher? Die Zeit wird nicht gewertet.',
  'game.race.unavailable': 'Rennen sind hier nicht verfügbar (kein Benutzerspeicher, oder die Welt ist noch nicht geladen)',
  'game.hint.hold': '{keys} (halten)',

  // the house
  'game.level': 'Stockwerk {name}',
  'game.stairs.none': 'Keine Treppe auf Stockwerk {level}',
  'game.stairs.up': 'Autopilot: Treppe {id} hinauf',
  'game.stairs.down': 'Autopilot: Treppe {id} hinunter',
  'game.stairs.arrived': 'Autopilot angekommen bei x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Autopilot steckt fest bei x {x}, y {y}, z {z}',
  'game.colours.kind': 'Farben nach Flächenart',
  'game.colours.finish': 'Farben aus den Oberflächen des Plans',

  // the frame-rate measurement
  'game.measure.start': 'Messung über {seconds} s… Bleib stehen oder geh normal.',
  'game.measure.desktop': 'Desktop {summary}; {calls} Draw-Calls, {triangles} Dreiecke',
  'game.measure.vr': 'VR {summary}; {calls} Draw-Calls, {triangles} Dreiecke (beide Augen)',

  // the map
  'game.map.desktopOnly': 'Die Karte gibt es nur am Desktop',
  'game.map.none': 'Ohne Weltpaket keine Karte',
  'game.map.edge': 'Rand der Karte: Dahinter gibt es keine Kartendaten',

  // walking, flying and driving
  'game.leaveCar': 'Steig zuerst aus dem Auto aus ({keys})',
  'game.fly.on': 'Fliegen / No-Clip ein',
  'game.fly.off': 'Fliegen aus: Du gehst',
  'game.fly.speed': 'Fluggeschwindigkeit {kmh} km/h (mit der Sprinttaste bis {max} km/h)',
  'game.hint.flying': 'Fliegen: {fly} zum Landen und Gehen, {first}…{last} zum Betreten des Hauses',
  'game.hint.flyingNoHouse': 'Fliegen: {fly} zum Landen und Gehen',
  'game.hint.onFoot': 'Zu Fuss: Du gehst ({fly} zum Fliegen, {drive} zum Weiterfahren)',
  'game.crouch.on': 'Geduckt',
  'game.crouch.off': 'Aufrecht',
  'game.crouch.tooLow': 'Zu niedrig zum Aufstehen',
  'game.train.start': '{keys}: Zug starten und mitfahren',
  'game.train.riding': '{stop}: anhalten oder weiterfahren; {leave}: aussteigen',
  'game.train.stops': 'Der Zug hält an',
  'game.train.goesOn': 'Der Zug fährt weiter',
  'game.train.lineEnds': 'Hier endet die Strecke: Starte den Zug am anderen Ende',
  'game.train.noExit': 'Steig aus, wenn der Zug aus dem Tunnel oder von der Brücke ist',
  'game.drive.reset': 'Auto zurück auf die Strasse gesetzt',
  'game.drive.noReset': 'Keine Strasse in der Nähe, auf die das Auto gesetzt werden kann',
  'game.drive.needsMap': 'Zum Fahren braucht es eine Karte: Starte den Viewer mit MAP_DIR',
  'game.drive.loadingRoads': 'Strassen in deiner Umgebung werden geladen…',
  'game.drive.roadsFailed': 'Strassen konnten nicht geladen werden: {message}',
  'game.drive.noRoad': 'Keine Strasse im Umkreis von {m} m: Geh zuerst näher an eine Strasse',
  'game.drive.hint.car': 'Fahren: {list}',
  'game.drive.hint.bike': 'Motorrad: {list}',
  'game.drive.hint.throttle': '{keys} Gas und Bremse',
  'game.drive.hint.steer': '{keys} lenken',
  'game.drive.hint.leanPad': 'Rechter Stick ↓ ↑ nach hinten / vorne lehnen (Wheelie)',
  'game.drive.hint.lean': '{keys} nach hinten / vorne lehnen (Wheelie)',
  'game.drive.hint.rearBrake': '{keys} Hinterradbremse',
  'game.drive.hint.handbrake': '{keys} Handbremse',
  'game.drive.hint.camera': '{keys} Kamera',
  'game.drive.hint.toCar': '{keys} Auto',
  'game.drive.hint.toBike': '{keys} Motorrad',
  'game.drive.hint.reset': '{keys} zurück auf die Strasse',
  'game.drive.hint.exit': '{keys} aussteigen',
  'game.crash.loop': 'Sturz: beim Wheelie überschlagen. Das Motorrad wird gleich wieder aufgestellt',
  'game.crash.endo': 'Sturz: über den Lenker. Das Motorrad wird gleich wieder aufgestellt',
  'game.crash.landing': 'Sturz: missglückte Landung. Das Motorrad wird gleich wieder aufgestellt',
  'game.crash.wall': 'Sturz: gegen eine Wand. Das Motorrad wird gleich wieder aufgestellt',
  'game.crash.fast': 'Sturz: zu schnell gelandet. Das Motorrad wird gleich wieder aufgestellt',
  'game.crash.carFast': 'Unfall: zu schnell gelandet. Bremse in der Luft, um mit einem Tempo zu landen, das das Auto aushält',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Gestürzt: gleich geht es weiter',
  'game.wheelie.run': 'Wheelie {time} s · {distance} m',
  'game.wheelie.last': 'Letzter Wheelie {time} s · {distance} m',
  'game.wheelie.lastBest': 'Letzter Wheelie {time} s · {distance} m · Bestwert {best} m',
  'game.wheelie.howTo': 'Mit Gas nach hinten lehnen für einen Wheelie',
  'game.wheelie.balance': 'Kipppunkt: Darüber hinaus überschlägt sich das Motorrad',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'V8-Sportwagen (eingebaut)',
  'game.sound.builtin.bike': 'Motocross-Einzylinder (eingebaut)',
  'game.sound.recorded': '{name} (aufgenommen)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Die Kartendaten hier konnten nicht geladen werden (Verbindung verloren?). Das Fahrzeug wartet; das Laden wird automatisch wiederholt.',
  'game.dataWait.loading': 'Kartendaten hier werden geladen… Das Fahrzeug wartet.',

  // the gamepad
  'game.pad.fallbackName': 'Gamepad',
  'game.pad.active': 'Gamepad aktiv ({name})',
  'game.pad.activeHelp': 'Gamepad aktiv ({name}): Linker Stick bewegt, rechter Stick schaut; {help} zeigt die Belegung; halte {settings} gedrückt für die Einstellungen',
  'game.pad.activeNoHelp': 'Gamepad aktiv ({name}): Linker Stick bewegt, rechter Stick schaut; halte {settings} gedrückt für die Einstellungen',
  'game.pad.lost': 'Gamepad getrennt: Tastatur und Maus wie zuvor',

  // display switches
  'game.toggle.on': '{label}: ein',
  'game.toggle.off': '{label}: aus',
  'game.toggle.stats': 'Bildraten-Anzeige',
  'game.toggle.coords': 'Koordinaten',
  'game.toggle.address': 'Ortszeile',
  'game.toggle.addressNoLayer': 'Ortszeile (dieses Paket hat keine Adressebene: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Ortszeile (keine Adressen in diesem Spiel: nur Namen von Strassentunneln)',
  'game.toggle.trees': 'Baumkollisionen',
  'game.toggle.treesNotShown': 'Baumkollisionen (Bäume werden nur in der Spieloptik gezeichnet, Y)',

  // the world's looks
  'game.roads.on': 'Strassen und Wege ein',
  'game.roads.off': 'Strassen und Wege aus: reines Luftbild',
  'game.roads.none': 'Dieses Kartenpaket hat keine Strassen',
  'game.buildings.noColours': 'Dieses Kartenpaket hat keine Gebäudefarben (erstelle es mit npm run map:world neu)',
  'game.buildings.facadesRoofs': 'Gebäude: Fassaden nur auf den Dächern (für Fenster die Gebäudeebene mit npm run map:world neu erstellen)',
  'game.buildings.facades': 'Gebäude: Fassaden (Fenster, Wandmaterialien, Dachziegel)',
  'game.buildings.coloured': 'Gebäude farbig: Dächer aus dem Luftbild, verputzte Wände',
  'game.buildings.plain': 'Gebäude schlicht: eine Wand- und eine Dachfarbe',
  'game.ground.game': 'Boden: Spieltexturen und Bäume',
  'game.ground.low': 'Boden: Luftbild, niedrig (etwa 2 m pro Pixel)',
  'game.ground.high': 'Boden: Luftbild, hoch (die feinste heruntergeladene Auflösung)',
  'game.ground.noLandCover': '{note} (dieses Paket hat keine Bodenbedeckung für die Spieloptik: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (dieses Paket hat nur einen Luftbildsatz; erstelle es für niedrig und hoch neu)',
  'game.ground.noImagery': '{note} (keine Luftbilder in diesem Spiel)',
  'game.ground.needsWorld': 'Die Spieloptik des Bodens braucht ein Weltpaket (npm run map:world)',
  'game.ground.noWorld': 'Kein Weltpaket geladen',
  'game.quality.lowest': 'minimal',
  'game.quality.low': 'niedrig',
  'game.quality.medium': 'mittel',
  'game.quality.high': 'hoch',
  'game.quality.note.lowest': 'Grafikqualität minimal: schlichte Optik, kürzeste Sichtweite, wenigste Bäume',
  'game.quality.note.low': 'Grafikqualität niedrig: schlichte Optik, keine Schatten (wie in VR)',
  'game.quality.note.medium': 'Grafikqualität mittel: Sonnenschatten, Himmel und Dunst',
  'game.quality.note.high': 'Grafikqualität hoch: schärfere, längere Sonnenschatten',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Kartenblöcke',
  'game.blocks.text': 'In der Blockauswahl legst du fest, welche 16-km-Blöcke der Karte dieser Computer herunterlädt, erstellt und bereitstellt. Sie öffnet sich in einem neuen Tab; lade das Spiel nach einer Änderung neu.',
  'game.blocks.open': 'Blockauswahl öffnen',
};
