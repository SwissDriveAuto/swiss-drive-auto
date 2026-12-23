import type { Messages } from '../../i18n.ts';
import type { game as en } from '../en/game.ts';

export const game: Messages<typeof en> = {
  // the screen furniture (game-markup.ts)
  'game.stats.close.title': 'Kare hızı kutusunu gizle (gizli kalır; ayarlardan yeniden açabilirsin)',
  'game.stats.close.label': 'Kare hızı kutusunu gizle',
  'game.dataWait.retry': 'Tekrar dene',
  'game.settingsButton.title': 'Ayarlar: tuşlar, oyun kumandası, bakış hızı (virgül tuşu)',
  'game.settingsButton.label': 'Ayarlar',
  'game.menu.label': 'Menü',
  'game.help.loading': 'Yükleniyor…',
  'game.help.look': 'Etrafa bakmak için bir fare tuşunu basılı tut ve sürükle.',
  'game.help.vr': 'VR: sol çubuk hareket ettirir, sağ çubuk adım adım döndürür. Sol <kbd>X</kbd> çatı, <kbd>Y</kbd> sonraki kat; sağ <kbd>A</kbd> 30 s ölçüm, <kbd>B</kbd> katman.',
  'game.help.vrNoHouse': 'VR: sol çubuk hareket ettirir, sağ çubuk adım adım döndürür. Sağ <kbd>A</kbd> 30 s ölçüm, <kbd>B</kbd> katman.',
  'game.help.pad': '<strong>Oyun kumandası</strong> (Xbox adları; PlayStation: <kbd>A</kbd> = Çarpı, <kbd>B</kbd> = Daire, <kbd>X</kbd> = Kare, <kbd>Y</kbd> = Üçgen, <kbd>View</kbd> = Share / Create, <kbd>Menu</kbd> = Options). Ayarlar için <kbd>Menu</kbd> düğmesini basılı tut.',

  // the frame-rate box (hud.ts, game.ts)
  'game.stats.copy': 'Konumu kopyala',
  'game.stats.copy.title': 'Konumu kopyala (harita koordinatları, yükseklik, yön ve görüntüleyiciyi burada açan bir bağlantı)',
  'game.stats.noPosition': 'henüz konum yok',
  'game.stats.frame': '{fps} fps  {ms} ms  (cpu {cpu} ms)',
  'game.stats.render': '{draws} çizim  {tris}k üçgen  gfx {quality}',
  'game.stats.renderVr': '{draws} çizim  {tris}k üçgen (2 göz)  gfx {quality}',
  'game.stats.fly': 'UÇUŞ',
  'game.stats.drive': 'SÜRÜŞ',
  'game.stats.loading': 'yükleniyor…',
  'game.stats.position': 'E {e} N {n}  {height} m  yön {heading}°',
  'game.stats.measuring': 'ölçülüyor: %{percent}',
  'game.stats.last': 'son: ort. {avg}, %1 düşük {low}',
  'game.stats.summary': {
    one: '{seconds} s, {count} kare: ort. {fps} fps ({ms} ms), %1 düşük {low} fps, p99 {p99} ms, maks. {max} ms',
    other: '{seconds} s, {count} kare: ort. {fps} fps ({ms} ms), %1 düşük {low} fps, p99 {p99} ms, maks. {max} ms',
  },

  // the start screen and loading (splash.ts, main.ts, game.ts)
  'game.splash.ready': 'Hazır',
  'game.loadFailed': 'Yüklenemedi: {message}',
  'game.loading.published': 'Yayımlanan harita okunuyor…',
  'game.loading.packages': 'Paketler okunuyor…',
  'game.loading.tiles': 'Çevre karoları yükleniyor…',
  'game.loading.tilesCount': 'Çevre karoları yükleniyor… {done}/{total}',
  'game.loading.ground': 'Evin altındaki zemin şekillendiriliyor…',
  'game.loading.house': 'Ev inşa ediliyor…',
  'game.loading.view': 'Görünüm hazırlanıyor…',
  'game.status.loaded': 'Yüklendi: {info}.',
  'game.status.world': 'dünya {width} × {height} km, arazi karosu: {tiles}, seviye: {levels}, ilk karolar: {seconds} s',
  'game.status.house': '{floors} kat, {surfaces} yüzey',
  'game.status.houseRoof': '{floors} kat + çatı, {surfaces} yüzey',
  'game.credits.terms': 'kullanım koşulları',

  // the yes / no dialog (confirm-dialog.ts)
  'game.confirm.yes': 'Evet',
  'game.confirm.no': 'Hayır',

  // vehicles
  'game.vehicle.now.car': 'Şimdi arabadasın',
  'game.vehicle.now.bike': 'Şimdi motosiklettesin',
  'game.vehicle.chosen.car': 'Araç: araba',
  'game.vehicle.chosen.bike': 'Araç: motosiklet',
  'game.vehicle.chosenKeys.car': 'Araç: araba (binmek için {keys})',
  'game.vehicle.chosenKeys.bike': 'Araç: motosiklet (binmek için {keys})',

  // the settings page's tab of removed objects without a world package
  'game.removed.none': 'Binalar ve ağaçlar bir dünya paketinin yarış tasarımcılarında kaldırılabilir; yüklü dünya paketi yok.',
  'game.removed.loadFailed': 'Kaldırılan nesneler yüklenemedi: {message}',

  // teleports and races
  'game.teleport.racing': 'Yarış sırasında ışınlanma yok: önce yarışı iptal et ({keys})',
  'game.teleport.howTo': 'Işınlanma: haritayı aç ({keys}), bir nokta seç, ardından Buraya ışınlan',
  'game.race.cannotStart': 'Bu yarış başlatılamıyor',
  'game.race.noRoad': 'Önce arabaya bin: yakında yol yok',
  'game.race.on': 'Bir yarış sürüyor',
  'game.race.noStart': 'Burada yarış başlangıcı yok: bir başlangıç bayrağına git (eflatun, haritada da görünür) ya da Yarışlar listesinde Başlat düğmesine bas (M)',
  'game.race.abortRace': 'Yarış bitirilsin mi? Emin misin? Süre sayılmayacak.',
  'game.race.abortTest': 'Test sürüşü bitirilsin mi? Emin misin? Süre sayılmayacak.',
  'game.race.unavailable': 'yarışlar burada kullanılamıyor (kullanıcı deposu yok ya da dünya henüz yüklenmedi)',
  'game.hint.hold': '{keys} (basılı tut)',

  // the house
  'game.level': 'Kat {name}',
  'game.stairs.none': 'Kat {level}: merdiven yok',
  'game.stairs.up': 'Otopilot: merdiven {id} yukarı',
  'game.stairs.down': 'Otopilot: merdiven {id} aşağı',
  'game.stairs.arrived': 'Otopilot vardı: x {x}, y {y}, z {z}',
  'game.stairs.stuck': 'Otopilot takıldı: x {x}, y {y}, z {z}',
  'game.colours.kind': 'Yüzey türüne göre renkler',
  'game.colours.finish': 'Plandaki kaplamalara göre renkler',

  // the frame-rate measurement
  'game.measure.start': 'Ölçüm: {seconds} s… kıpırdama ya da normal yürü.',
  'game.measure.desktop': 'Masaüstü {summary}; {calls} çizim çağrısı, {triangles} üçgen',
  'game.measure.vr': 'VR {summary}; {calls} çizim çağrısı, {triangles} üçgen (iki göz)',

  // the map
  'game.map.desktopOnly': 'Harita yalnızca masaüstünde kullanılabilir',
  'game.map.none': 'Dünya paketi olmadan harita yok',
  'game.map.edge': 'Haritanın kenarı: ötesinde harita verisi yok',

  // walking, flying and driving
  'game.leaveCar': 'Önce arabadan in ({keys})',
  'game.fly.on': 'Uçuş / no-clip açık',
  'game.fly.off': 'Uçuş kapalı: yürüyorsun',
  'game.fly.speed': 'Uçuş hızı {kmh} km/h (koşma tuşuyla en fazla {max} km/h)',
  'game.hint.flying': 'Uçuyorsun: inip yürümek için {fly}, eve girmek için {first}…{last}',
  'game.hint.flyingNoHouse': 'Uçuyorsun: inip yürümek için {fly}',
  'game.hint.onFoot': 'Yaya: yürüyorsun (uçmak için {fly}, yeniden sürmek için {drive})',
  'game.crouch.on': 'Çömeliyorsun',
  'game.crouch.off': 'Ayaktasın',
  'game.crouch.tooLow': 'Burada ayağa kalkmak için yer çok alçak',
  'game.train.start': '{keys}: treni hareket ettir ve onunla git',
  'game.train.riding': '{stop}: dur veya devam et; {leave}: in',
  'game.train.stops': 'Tren duruyor',
  'game.train.goesOn': 'Tren devam ediyor',
  'game.train.lineEnds': 'Hat burada bitiyor: treni diğer ucundan hareket ettir',
  'game.train.noExit': 'Tren tünelden veya köprüden çıkınca in',
  'game.drive.reset': 'Araba yola geri kondu',
  'game.drive.noReset': 'Arabayı koymak için yakında yol yok',
  'game.drive.needsMap': 'Sürüş için harita gerekir: görüntüleyiciyi MAP_DIR ile başlat',
  'game.drive.loadingRoads': 'Çevrendeki yollar yükleniyor…',
  'game.drive.roadsFailed': 'Yollar yüklenemedi: {message}',
  'game.drive.noRoad': '{m} m içinde yol yok: önce bir yola yaklaş',
  'game.drive.hint.car': 'Sürüş: {list}',
  'game.drive.hint.bike': 'Motosiklet: {list}',
  'game.drive.hint.throttle': '{keys} gaz ve fren',
  'game.drive.hint.steer': '{keys} direksiyon',
  'game.drive.hint.leanPad': 'Sağ çubuk ↓ ↑ geriye / öne yaslanma (wheelie)',
  'game.drive.hint.lean': '{keys} geriye / öne yaslanma (wheelie)',
  'game.drive.hint.rearBrake': '{keys} arka fren',
  'game.drive.hint.handbrake': '{keys} el freni',
  'game.drive.hint.camera': '{keys} kamera',
  'game.drive.hint.toCar': '{keys} araba',
  'game.drive.hint.toBike': '{keys} motosiklet',
  'game.drive.hint.reset': '{keys} yola geri dön',
  'game.drive.hint.exit': '{keys} in',
  'game.crash.loop': 'Kaza: wheelie sırasında geriye takla attın. Motosiklet birazdan yeniden kaldırılacak',
  'game.crash.endo': 'Kaza: gidonun üzerinden uçtun. Motosiklet birazdan yeniden kaldırılacak',
  'game.crash.landing': 'Kaza: kötü iniş. Motosiklet birazdan yeniden kaldırılacak',
  'game.crash.wall': 'Kaza: duvara çarptın. Motosiklet birazdan yeniden kaldırılacak',
  'game.crash.fast': 'Kaza: çok hızlı iniş. Motosiklet birazdan yeniden kaldırılacak',
  'game.crash.carFast': 'Kaza: çok hızlı iniş. Arabanın kaldırabileceği bir hızda inmek için havada fren yap',

  // the wheelie meter (bike-hud.ts)
  'game.wheelie.crashed': 'Kaza: birazdan devam',
  'game.wheelie.run': 'Wheelie {time} s · {distance} m',
  'game.wheelie.last': 'Son wheelie {time} s · {distance} m',
  'game.wheelie.lastBest': 'Son wheelie {time} s · {distance} m · en iyi {best} m',
  'game.wheelie.howTo': 'Wheelie için gaz verip geriye yaslan',
  'game.wheelie.balance': 'denge noktası: geçersen motosiklet geriye takla atar',

  // engine sounds (engine-sound.ts)
  'game.sound.builtin.car': 'V8 spor araba (yerleşik)',
  'game.sound.builtin.bike': 'Tek silindirli motokros (yerleşik)',
  'game.sound.recorded': '{name} (kaydedilmiş)',

  // waiting for map data under the vehicle
  'game.dataWait.failed': 'Buradaki harita verisi yüklenemedi (bağlantı mı koptu?). Araç bekliyor; yükleme kendiliğinden yeniden denenecek.',
  'game.dataWait.loading': 'Buradaki harita verisi yükleniyor… araç bekliyor.',

  // the gamepad
  'game.pad.fallbackName': 'oyun kumandası',
  'game.pad.active': 'Oyun kumandası etkin ({name})',
  'game.pad.activeHelp': 'Oyun kumandası etkin ({name}): sol çubuk hareket ettirir, sağ çubuk bakar; düzeni görmek için {help}; ayarlar için basılı tut: {settings}',
  'game.pad.activeNoHelp': 'Oyun kumandası etkin ({name}): sol çubuk hareket ettirir, sağ çubuk bakar; ayarlar için basılı tut: {settings}',
  'game.pad.lost': 'Oyun kumandasının bağlantısı kesildi: klavye ve fare eskisi gibi çalışıyor',

  // display switches
  'game.toggle.on': '{label}: açık',
  'game.toggle.off': '{label}: kapalı',
  'game.toggle.stats': 'Kare hızı kutusu',
  'game.toggle.coords': 'Koordinatlar',
  'game.toggle.address': 'Konum satırı',
  'game.toggle.addressNoLayer': 'Konum satırı (bu pakette adres katmanı yok: npm run map:world -- --layers address)',
  'game.toggle.addressOff': 'Konum satırı (bu oyunda adres yok: yalnızca karayolu tüneli adları)',
  'game.toggle.trees': 'Ağaç çarpışmaları',
  'game.toggle.treesNotShown': 'Ağaç çarpışmaları (ağaçlar yalnızca oyun görünümünde çizilir, Y)',

  // the world's looks
  'game.roads.on': 'Yollar ve patikalar açık',
  'game.roads.off': 'Yollar ve patikalar kapalı: yalnızca hava fotoğrafları',
  'game.roads.none': 'Bu harita paketinde yol yok',
  'game.buildings.noColours': 'Bu harita paketinde bina renkleri yok (npm run map:world ile yeniden oluştur)',
  'game.buildings.facadesRoofs': 'Binalar: cepheler yalnızca çatılarda (pencereler için bina katmanını npm run map:world ile yeniden oluştur)',
  'game.buildings.facades': 'Binalar: cepheler (pencereler, duvar malzemeleri, kiremitler)',
  'game.buildings.coloured': 'Binalar renkli: çatılar hava fotoğraflarından, sıvalı duvarlar',
  'game.buildings.plain': 'Binalar sade: tek duvar ve tek çatı rengi',
  'game.ground.game': 'Zemin: oyun dokuları ve ağaçlar',
  'game.ground.low': 'Zemin: hava fotoğrafları, düşük (piksel başına yaklaşık 2 m)',
  'game.ground.high': 'Zemin: hava fotoğrafları, yüksek (indirilenlerin en incesi)',
  'game.ground.noLandCover': '{note} (bu pakette oyun görünümü için arazi örtüsü yok: npm run map:world -- --layers ground)',
  'game.ground.oneImagery': '{note} (bu pakette tek bir görüntü seti var; düşük ve yüksek için yeniden oluştur)',
  'game.ground.noImagery': '{note} (bu oyunda hava fotoğrafı yok)',
  'game.ground.needsWorld': 'Zeminin oyun görünümü için bir dünya paketi gerekir (npm run map:world)',
  'game.ground.noWorld': 'Yüklü dünya paketi yok',
  'game.quality.lowest': 'en düşük',
  'game.quality.low': 'düşük',
  'game.quality.medium': 'orta',
  'game.quality.high': 'yüksek',
  'game.quality.note.lowest': 'Grafik en düşük: sade görünüm, en kısa görüş mesafesi, en az ağaç',
  'game.quality.note.low': 'Grafik düşük: sade görünüm, gölge yok (VR’deki gibi)',
  'game.quality.note.medium': 'Grafik orta: güneş gölgeleri, gökyüzü ve pus',
  'game.quality.note.high': 'Grafik yüksek: daha keskin, daha uzun güneş gölgeleri',

  // the local app's block picker page (local-plugins.ts)
  'game.blocks.title': 'Harita blokları',
  'game.blocks.text': 'Blok seçici, haritanın hangi 16 km’lik bloklarının bu bilgisayarda indirilip oluşturulacağını ve sunulacağını seçer. Yeni bir sekmede açılır; bir değişiklikten sonra oyunu yeniden yükle.',
  'game.blocks.open': 'Blok seçiciyi aç',
};
