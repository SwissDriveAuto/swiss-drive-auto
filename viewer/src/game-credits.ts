/**
 * The credits in the game: the short line over a world without a map, the page "Credits" of the menu with the sources
 * of the map and the works by others, and the way from there to a landmark. The texts and the page itself are made in
 * credits.ts, credits-page.ts and engine-credits.ts.
 */
import { creditLine, mapCredits, type MapCredits } from './credits.ts';
import { creditsPage } from './credits-page.ts';
import { worksCredits } from './engine-credits.ts';
import { objectCredits, type ExtraObject } from './extra-objects.ts';
import type { GameOptions } from './game.ts';
import { t } from './locale.ts';
import type { PluginPage } from './plugins.ts';
import type { SettingsPage } from './settings-page.ts';
import type { Arrival } from './teleport.ts';
import type { GoToWork, WorkCredit } from './works-credits.ts';
import type { WorldStreamer } from './world-package.ts';

/** What the credits need of the game. The functions are asked when it is needed: most of it is there only after the load. */
export interface GameCreditsHost {
  options: Pick<GameOptions, 'credits' | 'creditsSections' | 'creditsTop' | 'source'>;
  features: Parameters<typeof mapCredits>[2];
  /** Holds the short line on the screen. */
  line: HTMLElement;
  settingsPage: Pick<SettingsPage, 'openPage' | 'close'>;
  world(): WorldStreamer | undefined;
  /** The objects of the host that are drawn now. */
  extraObjects(): ExtraObject[];
  canTeleport(): boolean;
  hasMap(x: number, z: number): boolean;
  racing(): boolean;
  teleportTo(x: number, z: number, label: string, arrival: Arrival): void;
}

export interface GameCredits {
  /** The page "Credits" of the menu, which the short line on the map opens too. */
  readonly page: PluginPage;
  /** The sources of the world now. */
  readonly sources: MapCredits;
  open(): void;
  /** The sources of every block in the world now: their short line on screen, and all of them on the page "Credits". Again when the world grows. */
  show(w: WorldStreamer): MapCredits;
  /** The page closed: the link that opened it with the keyboard gets the focus back. */
  returnFocus(): void;
}

export function makeGameCredits({ options, features, line, settingsPage, ...host }: GameCreditsHost): GameCredits {
  /** The works by others on the page "Credits": the host's, and before them the engine's once they are read. */
  const works: WorkCredit[] = [...(options.credits ?? [])];
  void worksCredits()
    .then((own) => {
      works.unshift(...own);
      if (page.content.isConnected) render();
    })
    .catch((err: unknown) => console.warn('the credits of works by others could not be loaded', err));
  let sources: MapCredits = {};
  const page: PluginPage = { id: 'credits', title: t('credits.title'), content: document.createElement('div'), onShow: render };
  /** The link that opened the page with the keyboard: it gets the focus back. */
  let from: HTMLElement | undefined;
  function render(): void {
    page.content.replaceChildren(creditsPage({ sources, works: [...works, ...objectCredits(host.extraObjects()).map((w) => ({ ...w, kind: 'object' as const }))], goTo: goToWork, sections: options.creditsSections ?? [], ...(options.creditsTop ? { top: options.creditsTop } : {}) }));
  }
  /** The way from the page "Credits" to a landmark or an object of the host. One whose area is not in the map yet says so. */
  function goToWork({ object, title }: WorkCredit): ReturnType<GoToWork> {
    const at = object === undefined ? undefined : host.world()?.landmarks?.placeOf(object);
    if (!host.canTeleport() || !at) return undefined;
    if (!host.hasMap(at.x, at.z)) return { title: t('map.button.teleport.noArea', { place: title }) };
    const name = t('map.button.teleport.title', { place: title });
    return {
      title: host.racing() ? `${name}\n${t('map.button.teleport.endsRace')}` : name,
      go() {
        settingsPage.close();
        const seen = host.world()?.landmarks?.seenObject(object!);
        host.teleportTo(at.x, at.z, title, { aim: 'object', ...(seen ? { object: seen } : {}) });
      },
    };
  }
  function open(): void {
    const active = document.activeElement;
    from = active instanceof HTMLElement && active.closest('.credit-line') && active.matches(':focus-visible') ? active : undefined;
    settingsPage.openPage(page);
  }
  return {
    page,
    get sources() {
      return sources;
    },
    open,
    show(w) {
      sources = mapCredits(w.manifest, options.source?.credits, features);
      line.replaceChildren(creditLine({ sources, credits: open }));
      if (page.content.isConnected) render();
      // with a map the credits are on the map (M), not over the 3D view
      line.hidden = !!w.manifest.map;
      return sources;
    },
    returnFocus() {
      from?.focus();
      from = undefined;
    },
  };
}
