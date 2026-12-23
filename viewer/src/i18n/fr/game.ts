import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Masquer le cadre des images par seconde (il reste masqué ; réactive-le dans les réglages)',
  'game.stats.close.label': 'Masquer le cadre des images par seconde',
  'game.dataWait.retry': 'Réessayer',
  'game.settingsButton.title': 'Réglages : touches, manette, vitesse du regard (touche virgule)',
  'game.settingsButton.label': 'Réglages',
  'game.menu.label': 'Menu',
  'game.help.loading': 'Chargement…',
  'game.help.look': 'Maintiens un bouton de la souris et fais glisser pour regarder autour de toi.',
  'game.help.vr': 'VR : le stick gauche déplace, le stick droit pivote par crans. Gauche <kbd>X</kbd> toit, <kbd>Y</kbd> étage suivant ; droit <kbd>A</kbd> mesure de 30 s, <kbd>B</kbd> superposition.',
  'game.help.vrNoHouse': 'VR : le stick gauche déplace, le stick droit pivote par crans. Droit <kbd>A</kbd> mesure de 30 s, <kbd>B</kbd> superposition.',
  'game.help.pad': '<strong>Manette</strong> (noms Xbox ; PlayStation : <kbd>A</kbd> = Croix, <kbd>B</kbd> = Rond, <kbd>X</kbd> = Carré, <kbd>Y</kbd> = Triangle, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Maintiens <kbd>Menu</kbd> pour les réglages.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Copier la position',
  'game.stats.copy.title': 'Copier la position (coordonnées de la carte, altitude, cap et un lien qui ouvre la visionneuse ici)',
  'game.stats.noPosition': 'pas encore de position',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} draws  {tris}k tris  gfx {quality}',
  'game.stats.renderVr': '{draws} draws  {tris}k tris (2 yeux)  gfx {quality}',
  'game.stats.fly': 'VOL',
  'game.stats.drive': 'CONDUITE',
  'game.stats.loading': 'chargement…',
  'game.stats.position': 'E {e} N {n}  {height} m  cap {heading}°',
  'game.stats.measuring': 'mesure {percent} %',
  'game.stats.last': 'dernière : {avg} moy., {low} 1% bas',
  'game.stats.summary': {
    one: '{seconds} s, {count} image : moy. {fps} fps ({ms} ms), 1% bas {low} fps, p99 {p99} ms, max {max} ms',
    other: '{seconds} s, {count} images : moy. {fps} fps ({ms} ms), 1% bas {low} fps, p99 {p99} ms, max {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Prêt',
  'game.loadFailed': 'Chargement impossible : {message}',
  'game.loading.published': 'Lecture de la carte publiée…',
  'game.loading.packages': 'Lecture des paquets…',
  'game.loading.tiles': 'Chargement des tuiles de l’environnement…',
  'game.loading.tilesCount': 'Chargement des tuiles de l’environnement… {done}/{total}',
  'game.loading.ground': 'Modelage du terrain sous la maison…',
  'game.loading.house': 'Construction de la maison…',
  'game.loading.view': 'Préparation de la vue…',
  'game.status.loaded': 'Chargé : {info}.',
  'game.status.world': 'monde {width} × {height} km, {tiles} tuiles de terrain sur {levels} niveaux, premières tuiles en {seconds} s',
  'game.status.house': '{floors} étage(s), {surfaces} surfaces',
  'game.status.houseRoof': '{floors} étage(s) + toit, {surfaces} surfaces',
  'game.credits.terms': 'conditions d’utilisation',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Oui',
  'game.confirm.no': 'Non',

  // vehicles
  'game.vehicle.now.car': 'Tu es maintenant en voiture',
  'game.vehicle.now.bike': 'Tu es maintenant sur la moto',
  'game.vehicle.chosen.car': 'Véhicule : voiture',
  'game.vehicle.chosen.bike': 'Véhicule : moto',
  'game.vehicle.chosenKeys.car': 'Véhicule : voiture ({keys} pour monter)',
  'game.vehicle.chosenKeys.bike': 'Véhicule : moto ({keys} pour monter)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Les bâtiments et les arbres peuvent être supprimés dans les éditeurs de courses d’un paquet de monde ; aucun n’est chargé.',
  'game.removed.loadFailed': 'Impossible de charger les objets supprimés : {message}',

  // teleports and races
  'game.teleport.racing': 'Pas de téléportation pendant une course : abandonne-la d’abord ({keys})',
  'game.teleport.howTo': 'Téléportation : ouvre la carte ({keys}), choisis un point, puis Se téléporter ici',
  'game.race.cannotStart': 'Cette course ne peut pas être lancée',
  'game.race.noRoad': 'Monte d’abord en voiture : aucune route à proximité',
  'game.race.on': 'Une course est en cours',
  'game.race.noStart': 'Pas de départ de course ici : va à un drapeau de départ (magenta, aussi sur la carte), ou Lancer dans la liste Courses (M)',
  'game.race.abortRace': 'Terminer la course ? Tu es sûr ? Le temps ne sera pas compté.',
  'game.race.abortTest': 'Terminer l’essai ? Tu es sûr ? Le temps ne sera pas compté.',
  'game.race.unavailable': 'les courses ne sont pas disponibles ici (pas de stockage utilisateur, ou le monde n’est pas encore chargé)',
  'game.hint.hold': '{keys} (maintenir)',

  // the house
  'game.level': 'Étage {name}',
  'game.stairs.none': 'Pas d’escalier à l’étage {level}',
  'game.stairs.up': 'Pilote automatique : escalier {id} vers le haut',
  'game.stairs.down': 'Pilote automatique : escalier {id} vers le bas',
  'game.stairs.arrived': 'Pilote automatique arrivé à x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Pilote automatique bloqué à x {x}, y {y}, z {z}',
  'game.colours.kind': 'Couleurs par type de surface',
  'game.colours.finish': 'Couleurs selon les finitions du plan',

  // the frame-rate measurement
  'game.measure.start': 'Mesure de {seconds} s… reste immobile ou marche normalement.',
  'game.measure.desktop': 'Bureau {summary} ; {calls} draw calls, {triangles} triangles',
  'game.measure.vr': 'VR {summary} ; {calls} draw calls, {triangles} triangles (les deux yeux)',

  // the map
  'game.map.desktopOnly': 'La carte n’est disponible que sur ordinateur',
  'game.map.none': 'Pas de carte sans paquet de monde',
  'game.map.edge': 'Bord de la carte : il n’y a pas de données au-delà',

  // walking, flying and driving
  'game.leaveCar': 'Descends d’abord de la voiture ({keys})',
  'game.fly.on': 'Vol / no-clip activé',
  'game.fly.off': 'Vol désactivé : à pied',
  'game.fly.speed': 'Vitesse de vol {kmh} km/h (avec la touche de course jusqu’à {max} km/h)',
  'game.hint.flying': 'En vol : {fly} pour atterrir et marcher, {first}…{last} pour entrer dans la maison',
  'game.hint.flyingNoHouse': 'En vol : {fly} pour atterrir et marcher',
  'game.hint.onFoot': 'À pied : tu marches ({fly} pour voler, {drive} pour conduire à nouveau)',
  'game.crouch.on': 'Accroupi',
  'game.crouch.off': 'Debout',
  'game.crouch.tooLow': 'Trop bas pour se tenir debout ici',
  'game.train.start': '{keys} : démarrer le train et partir avec lui',
  'game.train.riding': '{stop} : arrêter ou repartir ; {leave} : descendre',
  'game.train.stops': 'Le train s’arrête',
  'game.train.goesOn': 'Le train repart',
  'game.train.lineEnds': 'La ligne se termine ici : démarre le train à l’autre extrémité',
  'game.train.noExit': 'Descends quand le train est sorti du tunnel ou du pont',
  'game.drive.reset': 'Voiture remise sur la route',
  'game.drive.noReset': 'Aucune route à proximité pour y remettre la voiture',
  'game.drive.needsMap': 'Conduire nécessite une carte : lance la visionneuse avec MAP_DIR',
  'game.drive.loadingRoads': 'Chargement des routes autour de toi…',
  'game.drive.roadsFailed': 'Impossible de charger les routes : {message}',
  'game.drive.noRoad': 'Aucune route à moins de {m} m : rapproche-toi d’abord d’une route',
  'game.drive.hint.car': 'Conduite : {list}',
  'game.drive.hint.bike': 'Moto : {list}',
  'game.drive.hint.throttle': '{keys} accélérateur et frein',
  'game.drive.hint.steer': '{keys} direction',
  'game.drive.hint.leanPad': 'Stick droit ↓ ↑ penche en arrière / en avant (wheelie)',
  'game.drive.hint.lean': '{keys} pencher en arrière / en avant (wheelie)',
  'game.drive.hint.rearBrake': '{keys} frein arrière',
  'game.drive.hint.handbrake': '{keys} frein à main',
  'game.drive.hint.camera': '{keys} caméra',
  'game.drive.hint.toCar': '{keys} voiture',
  'game.drive.hint.toBike': '{keys} moto',
  'game.drive.hint.reset': '{keys} retour sur la route',
  'game.drive.hint.exit': '{keys} descendre',
  'game.crash.loop': 'Chute : renversé en arrière pendant le wheelie. La moto est relevée dans un instant',
  'game.crash.endo': 'Chute : passé par-dessus le guidon. La moto est relevée dans un instant',
  'game.crash.landing': 'Chute : mauvaise réception. La moto est relevée dans un instant',
  'game.crash.wall': 'Chute : contre un mur. La moto est relevée dans un instant',
  'game.crash.fast': 'Chute : réception trop rapide. La moto est relevée dans un instant',
  'game.crash.carFast': 'Accident : réception trop rapide. Freine en l’air pour atterrir à une vitesse que la voiture peut encaisser',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Chute : de nouveau debout dans un instant',
  'game.wheelie.run': 'Wheelie {time} s · {distance} m',
  'game.wheelie.last': 'Dernier wheelie {time} s · {distance} m',
  'game.wheelie.lastBest': 'Dernier wheelie {time} s · {distance} m · record {best} m',
  'game.wheelie.howTo': 'Penche-toi en arrière en accélérant pour faire un wheelie',
  'game.wheelie.balance': 'point d’équilibre : au-delà, la moto se renverse',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Voiture de sport V8 (intégré)',
  'game.sound.builtin.bike': 'Monocylindre de motocross (intégré)',
  'game.sound.recorded': '{name} (enregistré)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Les données de la carte n’ont pas pu être chargées ici (connexion perdue ?). Le véhicule attend ; le chargement réessaie tout seul.',
  'game.dataWait.loading': 'Chargement des données de la carte ici… le véhicule attend.',

  // the gamepad
  'game.pad.fallbackName': 'manette',
  'game.pad.active': 'Manette active ({name})',
  'game.pad.activeHelp': 'Manette active ({name}) : le stick gauche déplace, le droit oriente le regard ; {help} affiche la disposition ; maintiens {settings} pour les réglages',
  'game.pad.activeNoHelp': 'Manette active ({name}) : le stick gauche déplace, le droit oriente le regard ; maintiens {settings} pour les réglages',
  'game.pad.lost': 'Manette déconnectée : clavier et souris comme avant',

  // display switches
  'game.toggle.on': '{label} : activé',
  'game.toggle.off': '{label} : désactivé',
  'game.toggle.stats': 'Cadre des images par seconde',
  'game.toggle.coords': 'Coordonnées',
  'game.toggle.address': 'Ligne du lieu',
  'game.toggle.addressNoLayer': 'Ligne du lieu (ce paquet n’a pas de couche d’adresses : npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Ligne du lieu (pas d’adresses dans ce jeu : noms des tunnels routiers uniquement)',
  'game.toggle.trees': 'Collisions avec les arbres',
  'game.toggle.treesNotShown': 'Collisions avec les arbres (les arbres ne sont dessinés que dans l’aspect jeu, Y)',

  // the world's looks
  'game.roads.on': 'Routes et chemins affichés',
  'game.roads.off': 'Routes et chemins masqués : images aériennes seules',
  'game.roads.none': 'Ce paquet de carte n’a pas de routes',
  'game.buildings.noColours': 'Ce paquet de carte n’a pas de couleurs de bâtiments (reconstruis-le avec npm run map:world)',
  'game.buildings.facadesRoofs': 'Bâtiments : façades sur les toits uniquement (reconstruis la couche des bâtiments avec npm run map:world pour les fenêtres)',
  'game.buildings.facades': 'Bâtiments : façades (fenêtres, matériaux des murs, tuiles)',
  'game.buildings.coloured': 'Bâtiments colorés : toits d’après les images aériennes, murs crépis',
  'game.buildings.plain': 'Bâtiments simples : une couleur de mur et une couleur de toit',
  'game.ground.game': 'Sol : textures de jeu et arbres',
  'game.ground.low': 'Sol : images aériennes, basse résolution (environ 2 m par pixel)',
  'game.ground.high': 'Sol : images aériennes, haute résolution (la plus fine téléchargée)',
  'game.ground.noLandCover': '{note} (ce paquet n’a pas de couverture du sol pour l’aspect jeu : npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (ce paquet a un seul jeu d’images ; reconstruis-le pour basse et haute)',
  'game.ground.noImagery': '{note} (pas d’images aériennes dans ce jeu)',
  'game.ground.needsWorld': 'L’aspect jeu du sol nécessite un paquet de monde (npm run map:world)',
  'game.ground.noWorld': 'Aucun paquet de monde chargé',
  'game.quality.lowest': 'minimale',
  'game.quality.low': 'basse',
  'game.quality.medium': 'moyenne',
  'game.quality.high': 'haute',
  'game.quality.note.lowest': 'Graphismes au minimum : aspect simple, vue la plus courte, le moins d’arbres',
  'game.quality.note.low': 'Graphismes bas : aspect simple, sans ombres (comme en VR)',
  'game.quality.note.medium': 'Graphismes moyens : ombres du soleil, ciel et brume',
  'game.quality.note.high': 'Graphismes élevés : ombres du soleil plus nettes et plus longues',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Blocs de la carte',
  'game.blocks.text': 'Le sélecteur de blocs choisit quels blocs de 16 km de la carte sont téléchargés, construits et servis par cet ordinateur. Il s’ouvre dans un nouvel onglet ; recharge le jeu après une modification.',
  'game.blocks.open': 'Ouvrir le sélecteur de blocs',
};
