/**
 * The local app: reads the URL and asks the local server what it serves (`/packages.json`), then starts the game
 * engine (game.ts) with the house at `./house/`, the world package at `./map/`, the user data under `./api/user/`
 * and the settings in this browser. `boot` starts it again after `window.vt.dispose()`. See viewer/README.md.
 */
import { startGame, type GameHandle, type StartPoint } from './game.ts';
import { urlOptions } from './settings.ts';
import { blockPickerPlugin } from './local-plugins.ts';
import { Splash } from './splash.ts';
import { HttpUserStore } from './user-store.ts';
import { PackageSource } from './world-package.ts';

const HOUSE_URL = './house/';
const MAP_URL = './map/';
const BLOCK_PICKER_URL = './blocks.html';

/** `?at=E,N[,height[,heading]]`: start over this LV95 point (height above the ground, m, default 180; heading in degrees from north, default 0). */
function startPoint(params: URLSearchParams): StartPoint | undefined {
  const v = (params.get('at') ?? '').split(',').map(Number);
  if (v.length < 2 || v.some((x) => !Number.isFinite(x))) return undefined;
  return { e: v[0]!, n: v[1]!, height: v[2] ?? 180, heading: v[3] ?? 0 };
}

function numberParam(params: URLSearchParams, name: string): number | undefined {
  const v = Number(params.get(name));
  return params.has(name) && Number.isFinite(v) ? v : undefined;
}

function localStore(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined; // storage disabled: settings and best times last for the visit only
  }
}

/** Which packages the local server serves (undefined: a server that does not say). */
async function served(): Promise<{ house?: boolean; map?: boolean; interior?: boolean } | undefined> {
  const res = await fetch('./packages.json', { cache: 'no-store' });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`./packages.json: HTTP ${res.status}`);
  return res.json();
}

/** Starts the local game; the handle's debug object becomes `window.vt` (console and test scripts). */
export async function boot(): Promise<GameHandle> {
  const params = new URLSearchParams(location.search);
  const splash = new Splash(document.getElementById('splash')!);
  splash.step('Reading the packages…', 0, 0.05);
  let packages: Awaited<ReturnType<typeof served>>;
  try {
    packages = await served();
  } catch (err) {
    splash.fail(err instanceof Error ? err.message : String(err));
    throw err;
  }
  const handle = await startGame({
    container: document.getElementById('game')!,
    ...(packages?.map === false ? {} : { source: new PackageSource(MAP_URL) }),
    ...(packages?.house === false ? {} : { house: { url: HOUSE_URL, interior: !!packages?.interior && params.get('interior') !== '0' } }),
    userStore: new HttpUserStore(),
    settingsStorage: localStore(),
    // `?imagery=0` / `?addresses=0`: play without the aerial imagery looks or the address layer, as a published map without them does
    features: { imagery: params.get('imagery') !== '0', removals: true, xr: true, addresses: params.get('addresses') !== '0' },
    start: startPoint(params),
    visit: {
      settings: urlOptions(params),
      quality: params.get('quality'),
      reversedDepth: params.get('depth') !== 'standard',
      framebufferScale: numberParam(params, 'fb'),
      foveation: numberParam(params, 'foveation'),
      colours: params.get('colours') === 'finish' ? 'finish' : 'kind',
      roads: params.get('roads') !== '0',
      buildings: params.get('buildings'),
      ground: params.get('ground'),
    },
    loading: splash,
    plugins: [blockPickerPlugin(BLOCK_PICKER_URL)],
  });
  // `window.vt` lets go of a disposed game, so its scene and data can be freed (unless a newer game has taken its place)
  const debug = handle.debug;
  debug.dispose = () =>
    handle.dispose().then(() => {
      if ((window as { vt?: unknown }).vt === debug) delete (window as { vt?: unknown }).vt;
    });
  Object.assign(window, { vt: debug });
  return handle;
}

void boot();
