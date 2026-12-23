/**
 * The engine's own credits, from CREDITS.md at the repository root. `?raw` is Vite's (the local app's and a host's
 * build alike), so the file is loaded when it is asked for: plain Node, as in a host's tests, can import the engine.
 */
/// <reference types="vite/client" />
import { parseCredits, type WorkCredit } from './works-credits.ts';

/** The sounds, models and textures by others that the engine ships, for a host's own page. */
export async function worksCredits(): Promise<readonly WorkCredit[]> {
  const { default: markdown } = await import('../../CREDITS.md?raw');
  return parseCredits(markdown).map(({ files: _files, ...work }) => work);
}
