/**
 * The engine's own credits, from CREDITS.md at the repository root. `?raw` is Vite's (the local app's and a host's
 * build alike), so only game.ts and engine.ts import this module: node cannot load it.
 */
/// <reference types="vite/client" />
import markdown from '../../CREDITS.md?raw';
import { parseCredits, type WorkCredit } from './works-credits.ts';

/** The sounds, models and textures by others that the engine ships, for a host's own page. */
export const worksCredits = (): readonly WorkCredit[] => parseCredits(markdown).map(({ files: _files, ...work }) => work);
