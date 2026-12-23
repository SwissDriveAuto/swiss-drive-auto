import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Ocultar a caixa da taxa de fotogramas (fica oculta; volta a ativá-la nas definições)',
  'game.stats.close.label': 'Ocultar a caixa da taxa de fotogramas',
  'game.dataWait.retry': 'Tentar de novo',
  'game.settingsButton.title': 'Definições: teclas, comando, velocidade da câmara (tecla vírgula)',
  'game.settingsButton.label': 'Definições',
  'game.menu.label': 'Menu',
  'game.help.loading': 'A carregar…',
  'game.help.look': 'Mantém premido um botão do rato e arrasta para olhar à volta.',
  'game.help.vr': 'VR: o stick esquerdo move, o stick direito roda por passos. À esquerda <kbd>X</kbd> telhado, <kbd>Y</kbd> piso seguinte; à direita <kbd>A</kbd> medição de 30 s, <kbd>B</kbd> sobreposição.',
  'game.help.vrNoHouse': 'VR: o stick esquerdo move, o stick direito roda por passos. À direita <kbd>A</kbd> medição de 30 s, <kbd>B</kbd> sobreposição.',
  'game.help.pad': '<strong>Comando</strong> (nomes Xbox; PlayStation: <kbd>A</kbd> = Cruz, <kbd>B</kbd> = Círculo, <kbd>X</kbd> = Quadrado, <kbd>Y</kbd> = Triângulo, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Mantém premido <kbd>Menu</kbd> para abrir as definições.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Copiar posição',
  'game.stats.copy.title': 'Copiar a posição (coordenadas do mapa, altitude, rumo e uma ligação que abre o visualizador aqui)',
  'game.stats.noPosition': 'ainda sem posição',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} draws  {tris}k triâng.  gráf. {quality}',
  'game.stats.renderVr': '{draws} draws  {tris}k triâng. (2 olhos)  gráf. {quality}',
  'game.stats.fly': 'VOO',
  'game.stats.drive': 'CONDUÇÃO',
  'game.stats.loading': 'a carregar…',
  'game.stats.position': 'E {e} N {n}  {height} m  rumo {heading}°',
  'game.stats.measuring': 'a medir {percent} %',
  'game.stats.last': 'último: méd. {avg}, 1% mín. {low}',
  'game.stats.summary': {
    one: '{seconds} s, {count} fotograma: média {fps} fps ({ms} ms), 1% mín. {low} fps, p99 {p99} ms, máx. {max} ms',
    other: '{seconds} s, {count} fotogramas: média {fps} fps ({ms} ms), 1% mín. {low} fps, p99 {p99} ms, máx. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Pronto',
  'game.loadFailed': 'Não foi possível carregar: {message}',
  'game.loading.published': 'A ler o mapa publicado…',
  'game.loading.packages': 'A ler os pacotes…',
  'game.loading.tiles': 'A carregar os mosaicos do ambiente…',
  'game.loading.tilesCount': 'A carregar os mosaicos do ambiente… {done}/{total}',
  'game.loading.ground': 'A moldar o terreno sob a casa…',
  'game.loading.house': 'A construir a casa…',
  'game.loading.view': 'A preparar a vista…',
  'game.status.loaded': 'Carregado: {info}.',
  'game.status.world': 'mundo {width} × {height} km, {tiles} mosaicos de terreno em {levels} níveis, primeiros mosaicos em {seconds} s',
  'game.status.house': '{floors} piso(s), {surfaces} superfícies',
  'game.status.houseRoof': '{floors} piso(s) + telhado, {surfaces} superfícies',
  'game.credits.terms': 'termos de utilização',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Sim',
  'game.confirm.no': 'Não',

  // vehicles
  'game.vehicle.now.car': 'Agora conduzes o carro',
  'game.vehicle.now.bike': 'Agora conduzes a mota',
  'game.vehicle.chosen.car': 'Veículo: carro',
  'game.vehicle.chosen.bike': 'Veículo: mota',
  'game.vehicle.chosenKeys.car': 'Veículo: carro ({keys} para entrar)',
  'game.vehicle.chosenKeys.bike': 'Veículo: mota ({keys} para montar)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Os edifícios e as árvores podem ser removidos nos editores de corridas de um pacote de mundo; não há nenhum carregado.',
  'game.removed.loadFailed': 'Não foi possível carregar os objetos removidos: {message}',

  // teleports and races
  'game.teleport.racing': 'Não podes teletransportar-te durante uma corrida: cancela-a primeiro ({keys})',
  'game.teleport.howTo': 'Teletransporte: abre o mapa ({keys}), escolhe um ponto e depois «Teletransportar para aqui»',
  'game.race.cannotStart': 'Esta corrida não pode ser iniciada',
  'game.race.noRoad': 'Entra primeiro no carro: não há nenhuma estrada perto',
  'game.race.on': 'Está a decorrer uma corrida',
  'game.race.noStart': 'Não há partida de corrida aqui: vai até uma bandeira de partida (magenta, também no mapa) ou usa «Iniciar» na lista «Corridas» (M)',
  'game.race.abortRace': 'Terminar a corrida? Tens a certeza? O tempo não conta.',
  'game.race.abortTest': 'Terminar o teste? Tens a certeza? O tempo não conta.',
  'game.race.unavailable': 'as corridas não estão disponíveis aqui (sem armazenamento do utilizador, ou o mundo ainda não foi carregado)',
  'game.hint.hold': '{keys} (manter premido)',

  // the house
  'game.level': 'Piso {name}',
  'game.stairs.none': 'Não há escada no piso {level}',
  'game.stairs.up': 'Piloto automático: escada {id} para cima',
  'game.stairs.down': 'Piloto automático: escada {id} para baixo',
  'game.stairs.arrived': 'Piloto automático chegou a x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Piloto automático preso em x {x}, y {y}, z {z}',
  'game.colours.kind': 'Cores por tipo de superfície',
  'game.colours.finish': 'Cores dos acabamentos da planta',

  // the frame-rate measurement
  'game.measure.start': 'A medir durante {seconds} s… fica parado ou caminha normalmente.',
  'game.measure.desktop': 'Computador {summary}; {calls} chamadas de desenho, {triangles} triângulos',
  'game.measure.vr': 'VR {summary}; {calls} chamadas de desenho, {triangles} triângulos (ambos os olhos)',

  // the map
  'game.map.desktopOnly': 'O mapa só está disponível no computador',
  'game.map.none': 'Não há mapa sem um pacote de mundo',
  'game.map.edge': 'Limite do mapa: não há dados de mapa para lá deste ponto',

  // walking, flying and driving
  'game.leaveCar': 'Sai primeiro do carro ({keys})',
  'game.fly.on': 'Voar / no-clip ligado',
  'game.fly.off': 'Voar desligado: a caminhar',
  'game.fly.speed': 'Velocidade de voo {kmh} km/h (com a tecla de correr até {max} km/h)',
  'game.hint.flying': 'A voar: {fly} para aterrar e caminhar, {first}…{last} para entrar na casa',
  'game.hint.flyingNoHouse': 'A voar: {fly} para aterrar e caminhar',
  'game.hint.onFoot': 'A pé: a caminhar ({fly} para voar, {drive} para voltar a conduzir)',
  'game.crouch.on': 'Agachado',
  'game.crouch.off': 'De pé',
  'game.crouch.tooLow': 'Demasiado baixo para ficar de pé aqui',
  'game.train.start': '{keys}: pôr o comboio a andar e ir com ele',
  'game.train.riding': '{stop}: parar ou continuar; {leave}: sair',
  'game.train.stops': 'O comboio para',
  'game.train.goesOn': 'O comboio continua',
  'game.train.lineEnds': 'A linha acaba aqui: põe o comboio a andar na outra ponta',
  'game.train.noExit': 'Sai quando o comboio estiver fora do túnel ou da ponte',
  'game.drive.reset': 'Carro reposto na estrada',
  'game.drive.noReset': 'Não há nenhuma estrada perto onde repor o carro',
  'game.drive.needsMap': 'Para conduzir é preciso um mapa: inicia o visualizador com MAP_DIR',
  'game.drive.loadingRoads': 'A carregar as estradas à tua volta…',
  'game.drive.roadsFailed': 'Não foi possível carregar as estradas: {message}',
  'game.drive.noRoad': 'Nenhuma estrada num raio de {m} m: aproxima-te primeiro de uma estrada',
  'game.drive.hint.car': 'A conduzir: {list}',
  'game.drive.hint.bike': 'Mota: {list}',
  'game.drive.hint.throttle': '{keys} acelerador e travão',
  'game.drive.hint.steer': '{keys} direção',
  'game.drive.hint.leanPad': 'Stick direito ↓ ↑ inclinar para trás / para a frente (cavalinho)',
  'game.drive.hint.lean': '{keys} inclinar para trás / para a frente (cavalinho)',
  'game.drive.hint.rearBrake': '{keys} travão traseiro',
  'game.drive.hint.handbrake': '{keys} travão de mão',
  'game.drive.hint.camera': '{keys} câmara',
  'game.drive.hint.toCar': '{keys} carro',
  'game.drive.hint.toBike': '{keys} mota',
  'game.drive.hint.reset': '{keys} voltar à estrada',
  'game.drive.hint.exit': '{keys} sair',
  'game.crash.loop': 'Queda: a mota capotou para trás no cavalinho. Vai ser levantada daqui a pouco',
  'game.crash.endo': 'Queda: por cima do guiador. A mota vai ser levantada daqui a pouco',
  'game.crash.landing': 'Queda: má aterragem. A mota vai ser levantada daqui a pouco',
  'game.crash.wall': 'Queda: contra uma parede. A mota vai ser levantada daqui a pouco',
  'game.crash.fast': 'Queda: aterragem demasiado rápida. A mota vai ser levantada daqui a pouco',
  'game.crash.carFast': 'Acidente: aterragem demasiado rápida. Trava no ar para aterrar a uma velocidade que o carro aguente',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Caíste: voltas daqui a pouco',
  'game.wheelie.run': 'Cavalinho {time} s · {distance} m',
  'game.wheelie.last': 'Último cavalinho {time} s · {distance} m',
  'game.wheelie.lastBest': 'Último cavalinho {time} s · {distance} m · melhor {best} m',
  'game.wheelie.howTo': 'Inclina-te para trás e acelera para fazer um cavalinho',
  'game.wheelie.balance': 'ponto de equilíbrio: para lá dele a mota capota',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Desportivo V8 (integrado)',
  'game.sound.builtin.bike': 'Mota de motocross monocilíndrica (integrada)',
  'game.sound.recorded': '{name} (gravado)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Não foi possível carregar os dados do mapa aqui (ligação perdida?). O veículo espera; o carregamento volta a ser tentado automaticamente.',
  'game.dataWait.loading': 'A carregar os dados do mapa aqui… o veículo espera.',

  // the gamepad
  'game.pad.fallbackName': 'comando',
  'game.pad.active': 'Comando ativo ({name})',
  'game.pad.activeHelp': 'Comando ativo ({name}): o stick esquerdo move, o stick direito olha; {help} mostra o esquema; mantém premido {settings} para abrir as definições',
  'game.pad.activeNoHelp': 'Comando ativo ({name}): o stick esquerdo move, o stick direito olha; mantém premido {settings} para abrir as definições',
  'game.pad.lost': 'Comando desligado: teclado e rato como antes',

  // display switches
  'game.toggle.on': '{label}: ligado',
  'game.toggle.off': '{label}: desligado',
  'game.toggle.stats': 'Caixa da taxa de fotogramas',
  'game.toggle.coords': 'Coordenadas',
  'game.toggle.address': 'Linha de localização',
  'game.toggle.addressNoLayer': 'Linha de localização (este pacote não tem camada de moradas: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Linha de localização (sem moradas neste jogo: só nomes de túneis rodoviários)',
  'game.toggle.trees': 'Colisões com árvores',
  'game.toggle.treesNotShown': 'Colisões com árvores (as árvores só são desenhadas no aspeto de jogo, Y)',

  // the world's looks
  'game.roads.on': 'Estradas e caminhos visíveis',
  'game.roads.off': 'Estradas e caminhos ocultos: só imagens aéreas',
  'game.roads.none': 'Este pacote de mapa não tem estradas',
  'game.buildings.noColours': 'Este pacote de mapa não tem cores de edifícios (reconstrói-o com npm run map:world)',
  'game.buildings.facadesRoofs': 'Edifícios: fachadas só nos telhados (para ter janelas, reconstrói a camada de edifícios com npm run map:world)',
  'game.buildings.facades': 'Edifícios: fachadas (janelas, materiais das paredes, telhas)',
  'game.buildings.coloured': 'Edifícios coloridos: telhados das imagens aéreas, paredes rebocadas',
  'game.buildings.plain': 'Edifícios simples: uma cor para as paredes e outra para os telhados',
  'game.ground.game': 'Terreno: texturas de jogo e árvores',
  'game.ground.low': 'Terreno: imagens aéreas, resolução baixa (cerca de 2 m por píxel)',
  'game.ground.high': 'Terreno: imagens aéreas, resolução alta (a mais fina descarregada)',
  'game.ground.noLandCover': '{note} (este pacote não tem cobertura do solo para o aspeto de jogo: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (este pacote tem só um conjunto de imagens; reconstrói-o para ter resolução baixa e alta)',
  'game.ground.noImagery': '{note} (sem imagens aéreas neste jogo)',
  'game.ground.needsWorld': 'O aspeto de jogo do terreno precisa de um pacote de mundo (npm run map:world)',
  'game.ground.noWorld': 'Nenhum pacote de mundo carregado',
  'game.quality.lowest': 'mínima',
  'game.quality.low': 'baixa',
  'game.quality.medium': 'média',
  'game.quality.high': 'alta',
  'game.quality.note.lowest': 'Qualidade gráfica mínima: aspeto simples, vista mais curta, menos árvores',
  'game.quality.note.low': 'Qualidade gráfica baixa: aspeto simples, sem sombras (como em VR)',
  'game.quality.note.medium': 'Qualidade gráfica média: sombras do sol, céu e neblina',
  'game.quality.note.high': 'Qualidade gráfica alta: sombras do sol mais nítidas e mais longas',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Blocos do mapa',
  'game.blocks.text': 'O seletor de blocos escolhe que blocos de 16 km do mapa são descarregados, construídos e servidos por este computador. Abre num novo separador; recarrega o jogo depois de uma alteração.',
  'game.blocks.open': 'Abrir o seletor de blocos',
};
