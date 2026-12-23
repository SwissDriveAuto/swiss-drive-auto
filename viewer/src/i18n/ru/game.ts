import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Скрыть окно частоты кадров (оно останется скрытым; снова включить можно в настройках)',
  'game.stats.close.label': 'Скрыть окно частоты кадров',
  'game.dataWait.retry': 'Повторить',
  'game.settingsButton.title': 'Настройки: клавиши, геймпад, скорость обзора (клавиша «запятая»)',
  'game.settingsButton.label': 'Настройки',
  'game.help.loading': 'Загрузка…',
  'game.help.look': 'Чтобы осмотреться, удерживай кнопку мыши и веди мышью.',
  'game.help.vr': 'VR: левый стик — движение, правый — поворот рывками. Слева <kbd>X</kbd> — крыша, <kbd>Y</kbd> — следующий этаж; справа <kbd>A</kbd> — замер на 30 s, <kbd>B</kbd> — оверлей.',
  'game.help.vrNoHouse': 'VR: левый стик — движение, правый — поворот рывками. Справа <kbd>A</kbd> — замер на 30 s, <kbd>B</kbd> — оверлей.',
  'game.help.pad': '<strong>Геймпад</strong> (названия Xbox; PlayStation: <kbd>A</kbd> = Крест, <kbd>B</kbd> = Круг, <kbd>X</kbd> = Квадрат, <kbd>Y</kbd> = Треугольник, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Удерживай <kbd>Menu</kbd>, чтобы открыть настройки.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Копировать позицию',
  'game.stats.copy.title': 'Скопировать позицию (координаты карты, высота, курс и ссылка, которая открывает просмотрщик в этом месте)',
  'game.stats.noPosition': 'позиции пока нет',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} отрис.  {tris}k треуг.  граф. {quality}',
  'game.stats.renderVr': '{draws} отрис.  {tris}k треуг. (2 глаза)  граф. {quality}',
  'game.stats.fly': 'ПОЛЁТ',
  'game.stats.drive': 'ЕЗДА',
  'game.stats.loading': 'загрузка…',
  'game.stats.position': 'E {e} N {n}  {height} m  курс {heading}°',
  'game.stats.measuring': 'замер {percent} %',
  'game.stats.last': 'посл.: ср. {avg}, 1% мин. {low}',
  'game.stats.summary': {
    one: '{seconds} s, {count} кадр: ср. {fps} fps ({ms} ms), 1% мин. {low} fps, p99 {p99} ms, макс. {max} ms',
    few: '{seconds} s, {count} кадра: ср. {fps} fps ({ms} ms), 1% мин. {low} fps, p99 {p99} ms, макс. {max} ms',
    many: '{seconds} s, {count} кадров: ср. {fps} fps ({ms} ms), 1% мин. {low} fps, p99 {p99} ms, макс. {max} ms',
    other: '{seconds} s, {count} кадра: ср. {fps} fps ({ms} ms), 1% мин. {low} fps, p99 {p99} ms, макс. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Готово',
  'game.loadFailed': 'Не удалось загрузить: {message}',
  'game.loading.published': 'Чтение опубликованной карты…',
  'game.loading.packages': 'Чтение пакетов…',
  'game.loading.tiles': 'Загрузка тайлов окружения…',
  'game.loading.tilesCount': 'Загрузка тайлов окружения… {done}/{total}',
  'game.loading.ground': 'Формирование рельефа под домом…',
  'game.loading.house': 'Строительство дома…',
  'game.loading.view': 'Подготовка вида…',
  'game.status.loaded': 'Загружено: {info}.',
  'game.status.world': 'мир {width} × {height} km, тайлов рельефа: {tiles}, уровней: {levels}, первые тайлы за {seconds} s',
  'game.status.house': 'этажей: {floors}, поверхностей: {surfaces}',
  'game.status.houseRoof': 'этажей: {floors} + крыша, поверхностей: {surfaces}',
  'game.credits.terms': 'условия использования',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Да',
  'game.confirm.no': 'Нет',

  // vehicles
  'game.vehicle.now.car': 'Теперь ты на машине',
  'game.vehicle.now.bike': 'Теперь ты на мотоцикле',
  'game.vehicle.chosen.car': 'Транспорт: машина',
  'game.vehicle.chosen.bike': 'Транспорт: мотоцикл',
  'game.vehicle.chosenKeys.car': 'Транспорт: машина ({keys} — сесть)',
  'game.vehicle.chosenKeys.bike': 'Транспорт: мотоцикл ({keys} — сесть)',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Здания и деревья можно убрать в редакторах гонок пакета мира; ни один пакет мира не загружен.',
  'game.removed.loadFailed': 'Не удалось загрузить убранные объекты: {message}',

  // teleports and races
  'game.teleport.racing': 'Во время гонки телепортироваться нельзя: сначала прерви её ({keys})',
  'game.teleport.howTo': 'Телепорт: открой карту ({keys}), выбери точку и нажми «Телепортироваться сюда»',
  'game.race.cannotStart': 'Эту гонку нельзя начать',
  'game.race.noRoad': 'Сначала сядь в машину: рядом нет дороги',
  'game.race.on': 'Идёт гонка',
  'game.race.noStart': 'Здесь нет старта гонки: подойди к стартовому флагу (пурпурный, он есть и на карте) или нажми «Старт» в списке «Гонки» (M)',
  'game.race.abortRace': 'Завершить гонку? Ты уверен? Время не будет засчитано.',
  'game.race.abortTest': 'Завершить тестовый заезд? Ты уверен? Время не будет засчитано.',
  'game.race.unavailable': 'гонки здесь недоступны (нет хранилища пользователя или мир ещё не загружен)',
  'game.hint.hold': '{keys} (удерживать)',

  // the house
  'game.level': 'Этаж {name}',
  'game.stairs.none': 'На этаже {level} нет лестницы',
  'game.stairs.up': 'Автопилот: лестница {id} вверх',
  'game.stairs.down': 'Автопилот: лестница {id} вниз',
  'game.stairs.arrived': 'Автопилот прибыл в точку x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Автопилот застрял в точке x {x}, y {y}, z {z}',
  'game.colours.kind': 'Цвета по типу поверхности',
  'game.colours.finish': 'Цвета по отделке из плана',

  // the frame-rate measurement
  'game.measure.start': 'Замер {seconds} s… стой на месте или иди как обычно.',
  'game.measure.desktop': 'ПК {summary}; вызовов отрисовки: {calls}, треугольников: {triangles}',
  'game.measure.vr': 'VR {summary}; вызовов отрисовки: {calls}, треугольников: {triangles} (оба глаза)',

  // the map
  'game.map.desktopOnly': 'Карта доступна только на компьютере',
  'game.map.none': 'Без пакета мира карты нет',
  'game.map.edge': 'Край карты: дальше данных карты нет',

  // walking, flying and driving
  'game.leaveCar': 'Сначала выйди из машины ({keys})',
  'game.fly.on': 'Полёт / сквозь стены: вкл.',
  'game.fly.off': 'Полёт выкл.: идёшь пешком',
  'game.fly.speed': 'Скорость полёта {kmh} km/h (с клавишей бега до {max} km/h)',
  'game.hint.flying': 'Полёт: {fly} — приземлиться и идти пешком, {first}…{last} — войти в дом',
  'game.hint.flyingNoHouse': 'Полёт: {fly} — приземлиться и идти пешком',
  'game.hint.onFoot': 'Пешком ({fly} — летать, {drive} — снова за руль)',
  'game.crouch.on': 'Присед',
  'game.crouch.off': 'Стоя',
  'game.crouch.tooLow': 'Здесь слишком низко, чтобы встать',
  'game.train.start': '{keys}: запустить поезд и поехать на нём',
  'game.train.riding': '{stop}: остановить или ехать дальше; {leave}: выйти',
  'game.train.stops': 'Поезд останавливается',
  'game.train.goesOn': 'Поезд едет дальше',
  'game.train.lineEnds': 'Здесь путь кончается: запусти поезд с другого конца',
  'game.train.noExit': 'Выходи, когда поезд выедет из туннеля или с моста',
  'game.drive.reset': 'Машина возвращена на дорогу',
  'game.drive.noReset': 'Рядом нет дороги, куда можно поставить машину',
  'game.drive.needsMap': 'Для вождения нужна карта: запусти просмотрщик с MAP_DIR',
  'game.drive.loadingRoads': 'Загрузка дорог вокруг тебя…',
  'game.drive.roadsFailed': 'Не удалось загрузить дороги: {message}',
  'game.drive.noRoad': 'В радиусе {m} m нет дороги: сначала подойди ближе к дороге',
  'game.drive.hint.car': 'Вождение: {list}',
  'game.drive.hint.bike': 'Мотоцикл: {list}',
  'game.drive.hint.throttle': '{keys} — газ и тормоз',
  'game.drive.hint.steer': '{keys} — руль',
  'game.drive.hint.leanPad': 'Правый стик ↓ ↑ — наклон назад / вперёд (вилли)',
  'game.drive.hint.lean': '{keys} — наклон назад / вперёд (вилли)',
  'game.drive.hint.rearBrake': '{keys} — задний тормоз',
  'game.drive.hint.handbrake': '{keys} — ручной тормоз',
  'game.drive.hint.camera': '{keys} — камера',
  'game.drive.hint.toCar': '{keys} — машина',
  'game.drive.hint.toBike': '{keys} — мотоцикл',
  'game.drive.hint.reset': '{keys} — обратно на дорогу',
  'game.drive.hint.exit': '{keys} — выйти',
  'game.crash.loop': 'Авария: переворот назад на вилли. Мотоцикл сейчас снова поставят на колёса',
  'game.crash.endo': 'Авария: полёт через руль. Мотоцикл сейчас снова поставят на колёса',
  'game.crash.landing': 'Авария: неудачное приземление. Мотоцикл сейчас снова поставят на колёса',
  'game.crash.wall': 'Авария: удар о стену. Мотоцикл сейчас снова поставят на колёса',
  'game.crash.fast': 'Авария: слишком быстрое приземление. Мотоцикл сейчас снова поставят на колёса',
  'game.crash.carFast': 'Авария: слишком быстрое приземление. Тормози в воздухе, чтобы приземлиться на скорости, которую машина выдержит',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Авария: сейчас продолжишь',
  'game.wheelie.run': 'Вилли {time} s · {distance} m',
  'game.wheelie.last': 'Последнее вилли {time} s · {distance} m',
  'game.wheelie.lastBest': 'Последнее вилли {time} s · {distance} m · рекорд {best} m',
  'game.wheelie.howTo': 'Для вилли наклонись назад и дай газ',
  'game.wheelie.balance': 'точка баланса: дальше мотоцикл опрокинется назад',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'Спорткар V8 (встроенный)',
  'game.sound.builtin.bike': 'Кроссовый одноцилиндровый (встроенный)',
  'game.sound.recorded': '{name} (запись)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Не удалось загрузить данные карты в этом месте (пропало соединение?). Транспорт ждёт; загрузка повторится автоматически.',
  'game.dataWait.loading': 'Загрузка данных карты в этом месте… транспорт ждёт.',

  // the gamepad
  'game.pad.fallbackName': 'геймпад',
  'game.pad.active': 'Геймпад активен ({name})',
  'game.pad.activeHelp': 'Геймпад активен ({name}): левый стик — движение, правый — обзор; {help} показывает раскладку; удерживай {settings}, чтобы открыть настройки',
  'game.pad.activeNoHelp': 'Геймпад активен ({name}): левый стик — движение, правый — обзор; удерживай {settings}, чтобы открыть настройки',
  'game.pad.lost': 'Геймпад отключён: клавиатура и мышь работают как прежде',

  // display switches
  'game.toggle.on': '{label}: вкл.',
  'game.toggle.off': '{label}: выкл.',
  'game.toggle.stats': 'Окно частоты кадров',
  'game.toggle.coords': 'Координаты',
  'game.toggle.address': 'Строка местоположения',
  'game.toggle.addressNoLayer': 'Строка местоположения (в этом пакете нет слоя адресов: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Строка местоположения (в этой игре нет адресов: только названия автомобильных тоннелей)',
  'game.toggle.trees': 'Столкновения с деревьями',
  'game.toggle.treesNotShown': 'Столкновения с деревьями (деревья отображаются только в игровом виде, Y)',

  // the world's looks
  'game.roads.on': 'Дороги и тропы: вкл.',
  'game.roads.off': 'Дороги и тропы: выкл., только аэрофотоснимки',
  'game.roads.none': 'В этом пакете карты нет дорог',
  'game.buildings.noColours': 'В этом пакете карты нет цветов зданий (пересобери его командой npm run map:world)',
  'game.buildings.facadesRoofs': 'Здания: фасады только на крышах (для окон пересобери слой зданий командой npm run map:world)',
  'game.buildings.facades': 'Здания: фасады (окна, материалы стен, черепица)',
  'game.buildings.coloured': 'Здания цветные: крыши по аэрофотоснимкам, оштукатуренные стены',
  'game.buildings.plain': 'Здания простые: один цвет стен и один цвет крыши',
  'game.ground.game': 'Земля: игровые текстуры и деревья',
  'game.ground.low': 'Земля: аэрофотоснимки, низкое разрешение (около 2 m на пиксель)',
  'game.ground.high': 'Земля: аэрофотоснимки, высокое разрешение (самое детальное из загруженных)',
  'game.ground.noLandCover': '{note} (в этом пакете нет растительного покрова для игрового вида: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (в этом пакете один набор снимков; пересобери его для низкого и высокого разрешения)',
  'game.ground.noImagery': '{note} (в этой игре нет аэрофотоснимков)',
  'game.ground.needsWorld': 'Для игрового вида земли нужен пакет мира (npm run map:world)',
  'game.ground.noWorld': 'Пакет мира не загружен',
  'game.quality.lowest': 'минимум',
  'game.quality.low': 'низкая',
  'game.quality.medium': 'средняя',
  'game.quality.high': 'высокая',
  'game.quality.note.lowest': 'Графика минимальная: простой вид, наименьшая дальность обзора, меньше всего деревьев',
  'game.quality.note.low': 'Графика низкая: простой вид, без теней (как в VR)',
  'game.quality.note.medium': 'Графика средняя: тени от солнца, небо и дымка',
  'game.quality.note.high': 'Графика высокая: более чёткие и длинные тени от солнца',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Блоки карты',
  'game.blocks.text': 'В окне выбора блоков отмечается, какие блоки карты по 16 km этот компьютер скачивает, собирает и раздаёт. Оно открывается в новой вкладке; после изменений перезагрузи игру.',
  'game.blocks.open': 'Открыть выбор блоков',
};
