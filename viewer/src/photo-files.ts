/**
 * The picture files of the surfaces, the leaves and the skies. A host can leave them out: the game then draws its own
 * patterns, and does not ask again. One that only failed to come (no connection for a moment) is asked for again the
 * next time that somebody wants it.
 */

/** What another try can mend: no connection, or a server in trouble. */
class NoAnswer extends Error {}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A picture file, with its colours as they are. The caller closes it. */
export async function photoFile(url: string): Promise<ImageBitmap> {
  const interrupted = (e: unknown): never => {
    throw new NoAnswer(`${url}: ${messageOf(e)}`);
  };
  const res = await fetch(url).catch(interrupted);
  // (408 and 429: the server asks for another try later)
  if (!res.ok) throw new (res.status >= 500 || res.status === 408 || res.status === 429 ? NoAnswer : Error)(`${url}: ${res.status}`);
  const file = await res.blob().catch(interrupted);
  return createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

/** Calls `load` when it is first asked, and keeps what comes; undefined, with a line in the console that begins with `without`, when that cannot be had. */
export function loadedOnce<A extends unknown[], T>(without: string, load: (...args: A) => Promise<T>): (...args: A) => Promise<T | undefined> {
  let loading: Promise<T | undefined> | undefined;
  return (...args) =>
    (loading ??= load(...args).catch((e: unknown) => {
      console.info(`${without}: ${messageOf(e)}`);
      if (e instanceof NoAnswer) loading = undefined;
      return undefined;
    }));
}
