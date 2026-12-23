import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Ocultar el recuadro de fotogramas por segundo (sigue oculto; vuelve a activarlo en los ajustes)',
  'game.stats.close.label': 'Ocultar el recuadro de fotogramas por segundo',
  'game.dataWait.retry': 'Reintentar',
  'game.settingsButton.title': 'Ajustes: teclas, mando, velocidad de la vista (tecla coma)',
  'game.settingsButton.label': 'Ajustes',
  'game.menu.label': 'Menú',
  'game.help.loading': 'Cargando…',
  'game.help.look': 'Mantén pulsado un botón del ratón y arrastra para mirar alrededor.',
  'game.help.vr': 'VR: el stick izquierdo mueve, el derecho gira por pasos. Izquierdo <kbd>X</kbd> tejado, <kbd>Y</kbd> planta siguiente; derecho <kbd>A</kbd> medición de 30 s, <kbd>B</kbd> superposición.',
  'game.help.vrNoHouse': 'VR: el stick izquierdo mueve, el derecho gira por pasos. Derecho <kbd>A</kbd> medición de 30 s, <kbd>B</kbd> superposición.',
  'game.help.pad': '<strong>Mando</strong> (nombres de Xbox; PlayStation: <kbd>A</kbd> = Equis, <kbd>B</kbd> = Círculo, <kbd>X</kbd> = Cuadrado, <kbd>Y</kbd> = Triángulo, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Mantén pulsado <kbd>Menu</kbd> para los ajustes.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Copiar posición',
  'game.stats.copy.title': 'Copiar la posición (coordenadas del mapa, altura, rumbo y un enlace que abre el visor aquí)',
  'game.stats.noPosition': 'aún sin posición',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} draws  {tris}k tris  gfx {quality}',
  'game.stats.renderVr': '{draws} draws  {tris}k tris (2 ojos)  gfx {quality}',
  'game.stats.fly': 'VUELO',
  'game.stats.drive': 'CONDUC.',
  'game.stats.loading': 'cargando…',
  'game.stats.position': 'E {e} N {n}  {height} m  rumbo {heading}°',
  'game.stats.measuring': 'midiendo {percent} %',
  'game.stats.last': 'última: {avg} media, {low} 1% mín.',
  'game.stats.summary': {
    one: '{seconds} s, {count} fotograma: media {fps} fps ({ms} ms), 1% mín. {low} fps, p99 {p99} ms, máx. {max} ms',
    other: '{seconds} s, {count} fotogramas: media {fps} fps ({ms} ms), 1% mín. {low} fps, p99 {p99} ms, máx. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Listo',
  'game.loadFailed': 'No se pudo cargar: {message}',
  'game.loading.published': 'Leyendo el mapa publicado…',
  'game.loading.packages': 'Leyendo los paquetes…',
  'game.loading.tiles': 'Cargando las teselas del entorno…',
  'game.loading.tilesCount': 'Cargando las teselas del entorno… {done}/{total}',
  'game.loading.ground': 'Modelando el terreno bajo la casa…',
  'game.loading.house': 'Construyendo la casa…',
  'game.loading.view': 'Preparando la vista…',
  'game.status.loaded': 'Cargado: {info}.',
  'game.status.world': 'mundo de {width} × {height} km, {tiles} teselas de terreno en {levels} niveles, primeras teselas en {seconds} s',
  'game.status.house': '{floors} planta(s), {surfaces} superficies',
  'game.status.houseRoof': '{floors} planta(s) + tejado, {surfaces} superficies',
  'game.credits.terms': 'condiciones de uso',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Sí',
  'game.confirm.no': 'No',

  // vehicles
  'game.vehicle.now.car': 'Ahora vas en coche',
  'game.vehicle.now.bike': 'Ahora vas en la moto',
  'game.vehicle.chosen.car': 'Vehículo: coche',
  'game.vehicle.chosen.bike': 'Vehículo: moto',
  'game.vehicle.chosenKeys.car': 'Vehículo: coche ({keys} para subir)',
  'game.vehicle.chosenKeys.bike': 'Vehículo: moto ({keys} para subir)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Los edificios y los árboles se pueden quitar en los editores de carreras de un paquete de mundo; no hay ninguno cargado.',
  'game.removed.loadFailed': 'No se pudieron cargar los objetos quitados: {message}',

  // teleports and races
  'game.teleport.racing': 'No puedes teletransportarte durante una carrera: abandónala primero ({keys})',
  'game.teleport.howTo': 'Teletransporte: abre el mapa ({keys}), elige un punto y luego Teletransportarse aquí',
  'game.race.cannotStart': 'Esta carrera no se puede iniciar',
  'game.race.noRoad': 'Sube primero al coche: no hay ninguna carretera cerca',
  'game.race.on': 'Hay una carrera en curso',
  'game.race.noStart': 'Aquí no hay salida de carrera: ve a una bandera de salida (magenta, también en el mapa) o pulsa Iniciar en la lista Carreras (M)',
  'game.race.abortRace': '¿Terminar la carrera? ¿Seguro? El tiempo no cuenta.',
  'game.race.abortTest': '¿Terminar la prueba? ¿Seguro? El tiempo no cuenta.',
  'game.race.unavailable': 'las carreras no están disponibles aquí (no hay almacén de usuario o el mundo aún no se ha cargado)',
  'game.hint.hold': '{keys} (mantener)',

  // the house
  'game.level': 'Planta {name}',
  'game.stairs.none': 'No hay escalera en la planta {level}',
  'game.stairs.up': 'Piloto automático: escalera {id} arriba',
  'game.stairs.down': 'Piloto automático: escalera {id} abajo',
  'game.stairs.arrived': 'Piloto automático llegado a x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Piloto automático atascado en x {x}, y {y}, z {z}',
  'game.colours.kind': 'Colores por tipo de superficie',
  'game.colours.finish': 'Colores según los acabados del plano',

  // the frame-rate measurement
  'game.measure.start': 'Midiendo {seconds} s… quédate quieto o camina con normalidad.',
  'game.measure.desktop': 'Escritorio {summary}; {calls} draw calls, {triangles} triángulos',
  'game.measure.vr': 'VR {summary}; {calls} draw calls, {triangles} triángulos (ambos ojos)',

  // the map
  'game.map.desktopOnly': 'El mapa solo está disponible en el ordenador',
  'game.map.none': 'No hay mapa sin un paquete de mundo',
  'game.map.edge': 'Borde del mapa: más allá no hay datos de mapa',

  // walking, flying and driving
  'game.leaveCar': 'Baja primero del coche ({keys})',
  'game.fly.on': 'Vuelo / no-clip activado',
  'game.fly.off': 'Vuelo desactivado: a pie',
  'game.fly.speed': 'Velocidad de vuelo {kmh} km/h (con la tecla de correr hasta {max} km/h)',
  'game.hint.flying': 'Volando: {fly} para aterrizar y caminar, {first}…{last} para entrar en la casa',
  'game.hint.flyingNoHouse': 'Volando: {fly} para aterrizar y caminar',
  'game.hint.onFoot': 'A pie: caminando ({fly} para volar, {drive} para volver a conducir)',
  'game.crouch.on': 'Agachado',
  'game.crouch.off': 'De pie',
  'game.crouch.tooLow': 'Demasiado bajo para ponerse de pie aquí',
  'game.train.start': '{keys}: poner en marcha el tren y viajar con él',
  'game.train.riding': '{stop}: parar o seguir; {leave}: bajar',
  'game.train.stops': 'El tren se detiene',
  'game.train.goesOn': 'El tren sigue',
  'game.train.lineEnds': 'La línea termina aquí: pon en marcha el tren en el otro extremo',
  'game.train.noExit': 'Baja cuando el tren haya salido del túnel o del puente',
  'game.drive.reset': 'Coche devuelto a la carretera',
  'game.drive.noReset': 'No hay ninguna carretera cerca donde poner el coche',
  'game.drive.needsMap': 'Para conducir hace falta un mapa: inicia el visor con MAP_DIR',
  'game.drive.loadingRoads': 'Cargando las carreteras a tu alrededor…',
  'game.drive.roadsFailed': 'No se pudieron cargar las carreteras: {message}',
  'game.drive.noRoad': 'No hay ninguna carretera a menos de {m} m: acércate primero a una',
  'game.drive.hint.car': 'Conduciendo: {list}',
  'game.drive.hint.bike': 'Moto: {list}',
  'game.drive.hint.throttle': '{keys} acelerador y freno',
  'game.drive.hint.steer': '{keys} dirección',
  'game.drive.hint.leanPad': 'Stick derecho ↓ ↑ inclina hacia atrás / adelante (caballito)',
  'game.drive.hint.lean': '{keys} inclinarse hacia atrás / adelante (caballito)',
  'game.drive.hint.rearBrake': '{keys} freno trasero',
  'game.drive.hint.handbrake': '{keys} freno de mano',
  'game.drive.hint.camera': '{keys} cámara',
  'game.drive.hint.toCar': '{keys} coche',
  'game.drive.hint.toBike': '{keys} moto',
  'game.drive.hint.reset': '{keys} volver a la carretera',
  'game.drive.hint.exit': '{keys} bajar',
  'game.crash.loop': 'Caída: volcado hacia atrás en el caballito. La moto se levanta en un momento',
  'game.crash.endo': 'Caída: por encima del manillar. La moto se levanta en un momento',
  'game.crash.landing': 'Caída: mal aterrizaje. La moto se levanta en un momento',
  'game.crash.wall': 'Caída: contra un muro. La moto se levanta en un momento',
  'game.crash.fast': 'Caída: aterrizaje demasiado rápido. La moto se levanta en un momento',
  'game.crash.carFast': 'Accidente: aterrizaje demasiado rápido. Frena en el aire para aterrizar a una velocidad que el coche aguante',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Caída: de pie otra vez en un momento',
  'game.wheelie.run': 'Caballito {time} s · {distance} m',
  'game.wheelie.last': 'Último caballito {time} s · {distance} m',
  'game.wheelie.lastBest': 'Último caballito {time} s · {distance} m · récord {best} m',
  'game.wheelie.howTo': 'Inclínate hacia atrás y acelera para hacer el caballito',
  'game.wheelie.balance': 'punto de equilibrio: si lo pasas, la moto vuelca',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Deportivo V8 (integrado)',
  'game.sound.builtin.bike': 'Monocilíndrica de motocross (integrado)',
  'game.sound.recorded': '{name} (grabado)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'No se pudieron cargar los datos del mapa aquí (¿conexión perdida?). El vehículo espera; la carga se reintenta sola.',
  'game.dataWait.loading': 'Cargando los datos del mapa aquí… el vehículo espera.',

  // the gamepad
  'game.pad.fallbackName': 'mando',
  'game.pad.active': 'Mando activo ({name})',
  'game.pad.activeHelp': 'Mando activo ({name}): el stick izquierdo mueve, el derecho mira; {help} muestra la disposición; mantén {settings} para los ajustes',
  'game.pad.activeNoHelp': 'Mando activo ({name}): el stick izquierdo mueve, el derecho mira; mantén {settings} para los ajustes',
  'game.pad.lost': 'Mando desconectado: teclado y ratón como antes',

  // display switches
  'game.toggle.on': '{label}: activado',
  'game.toggle.off': '{label}: desactivado',
  'game.toggle.stats': 'Recuadro de fotogramas por segundo',
  'game.toggle.coords': 'Coordenadas',
  'game.toggle.address': 'Línea de ubicación',
  'game.toggle.addressNoLayer': 'Línea de ubicación (este paquete no tiene capa de direcciones: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Línea de ubicación (no hay direcciones en este juego: solo nombres de túneles de carretera)',
  'game.toggle.trees': 'Colisiones con árboles',
  'game.toggle.treesNotShown': 'Colisiones con árboles (los árboles solo se dibujan en el aspecto de juego, Y)',

  // the world's looks
  'game.roads.on': 'Carreteras y caminos visibles',
  'game.roads.off': 'Carreteras y caminos ocultos: solo imágenes aéreas',
  'game.roads.none': 'Este paquete de mapa no tiene carreteras',
  'game.buildings.noColours': 'Este paquete de mapa no tiene colores de edificios (reconstrúyelo con npm run map:world)',
  'game.buildings.facadesRoofs': 'Edificios: fachadas solo en los tejados (reconstruye la capa de edificios con npm run map:world para las ventanas)',
  'game.buildings.facades': 'Edificios: fachadas (ventanas, materiales de pared, tejas)',
  'game.buildings.coloured': 'Edificios en color: tejados según las imágenes aéreas, paredes enlucidas',
  'game.buildings.plain': 'Edificios sencillos: un color de pared y uno de tejado',
  'game.ground.game': 'Suelo: texturas de juego y árboles',
  'game.ground.low': 'Suelo: imágenes aéreas, baja resolución (unos 2 m por píxel)',
  'game.ground.high': 'Suelo: imágenes aéreas, alta resolución (la más fina descargada)',
  'game.ground.noLandCover': '{note} (este paquete no tiene cobertura del suelo para el aspecto de juego: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (este paquete tiene un solo conjunto de imágenes; reconstrúyelo para baja y alta)',
  'game.ground.noImagery': '{note} (no hay imágenes aéreas en este juego)',
  'game.ground.needsWorld': 'El aspecto de juego del suelo necesita un paquete de mundo (npm run map:world)',
  'game.ground.noWorld': 'No hay ningún paquete de mundo cargado',
  'game.quality.lowest': 'mínima',
  'game.quality.low': 'baja',
  'game.quality.medium': 'media',
  'game.quality.high': 'alta',
  'game.quality.note.lowest': 'Gráficos mínimos: aspecto sencillo, vista más corta, menos árboles',
  'game.quality.note.low': 'Gráficos bajos: aspecto sencillo, sin sombras (como en VR)',
  'game.quality.note.medium': 'Gráficos medios: sombras del sol, cielo y neblina',
  'game.quality.note.high': 'Gráficos altos: sombras del sol más nítidas y largas',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Bloques del mapa',
  'game.blocks.text': 'El selector de bloques elige qué bloques de 16 km del mapa descarga, construye y sirve este ordenador. Se abre en una pestaña nueva; recarga el juego después de un cambio.',
  'game.blocks.open': 'Abrir el selector de bloques',
};
