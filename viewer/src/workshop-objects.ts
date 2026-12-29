/**
 * The workshop objects of the local app, as the page sees them: what the local server says about them
 * (viewer/workshop-server.ts, which downloads and keeps them), and the function that gives them to the engine
 * (`extraObjects`). The page never knows where they come from.
 */
import type { WorkshopErrorCode } from '../../tools/workshop/errors.ts';
import type { ExtraObject, ObjectArea } from './extra-objects.ts';

/** Below the page's address, as the other parts of the local server. */
export const WORKSHOP_API = 'api/workshop/';

/** Why objects that are on the computer are not shown. */
export const HIDDEN_REASONS = ['noPlace', 'clears', 'otherMap', 'landmark', 'crowded'] as const;
export type HiddenReason = (typeof HIDDEN_REASONS)[number];

export const NOTE_KINDS = ['withdrawn', 'unknown', 'nothing', 'file', 'standard', 'blocked', 'gone', 'kept'] as const;
/** What an update had to say about objects. `kept`: the new version is not good, the one from before stays. */
export interface NoteGroup {
  kind: (typeof NOTE_KINDS)[number];
  count: number;
  /** The first ones. */
  ids: string[];
}

/** `disk`: anything else that failed on the server, which says it in its own window. */
export type WorkshopProblem = Exclude<WorkshopErrorCode, 'address' | 'file'> | 'disk';

export interface WorkshopState {
  /** What the player chose: everything, or a list file. Undefined: nothing yet. */
  choice?: 'all' | 'list';
  /** On this computer. */
  objects: number;
  hidden: Partial<Record<HiddenReason, number>>;
  notes: NoteGroup[];
  /** Another one: other objects are shown than before. */
  version: string;
  /** An update runs, or the objects are being removed; `progress` once it is known what to download. */
  running?: { progress?: { files: number; allFiles: number; bytes: number; allBytes: number } };
  /** How the last update ended, when it did not go well. */
  problem?: WorkshopProblem;
}

export interface WorkshopCredit extends Pick<ExtraObject, 'name' | 'author' | 'licence' | 'sources' | 'reality'> {
  /** The SHA-256 of the text of its licence, when the licence asks for it. */
  text?: string;
}

/** The answer for an area. */
export interface WorkshopArea {
  version: string;
  objects: ExtraObject[];
}

/** The server refused, and says why. */
export class WorkshopRefused extends Error {
  readonly problem: WorkshopProblem;
  constructor(problem: WorkshopProblem) {
    super(`the local server refused: ${problem}`);
    this.problem = problem;
  }
}

export class WorkshopObjects {
  private readonly url: (path: string) => string;
  /** The version of the first objects that the game got: it keeps them until the page is loaded again. */
  private first: string | undefined;

  constructor(base: string = document.baseURI) {
    this.url = (path) => new URL(WORKSHOP_API + path, base).href;
  }

  /** For the engine's option `extraObjects`. */
  readonly inArea = async ({ minE, minN }: ObjectArea, signal: AbortSignal): Promise<readonly ExtraObject[]> => {
    const { version, objects } = (await this.ask(`objects?minE=${minE}&minN=${minN}`, { signal })) as WorkshopArea;
    this.first ??= version;
    return objects;
  };

  /** Whether the game shows other objects than those that are there now. */
  isOld({ version }: WorkshopState): boolean {
    return this.first !== undefined && this.first !== version;
  }

  state = (): Promise<WorkshopState> => this.ask('state') as Promise<WorkshopState>;
  /** Takes a list file and starts to download its objects. */
  choose = (list: Blob | string): Promise<WorkshopState> => this.ask('list', { method: 'PUT', body: list, headers: { 'Content-Type': 'application/json' } }) as Promise<WorkshopState>;
  update = (): Promise<WorkshopState> => this.ask('update', { method: 'POST' }) as Promise<WorkshopState>;
  stop = (): Promise<WorkshopState> => this.ask('stop', { method: 'POST' }) as Promise<WorkshopState>;
  remove = (): Promise<WorkshopState> => this.ask('list', { method: 'DELETE' }) as Promise<WorkshopState>;
  credits = (): Promise<WorkshopCredit[]> => this.ask('credits') as Promise<WorkshopCredit[]>;

  async licenceText(sha256: string): Promise<string> {
    const res = await fetch(this.url(`texts/${sha256}`));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }

  private async ask(path: string, init?: RequestInit): Promise<unknown> {
    const res = await fetch(this.url(path), { cache: 'no-store', ...init });
    const body = (await res.json()) as { problem?: WorkshopProblem };
    if (!res.ok) throw new WorkshopRefused(body.problem ?? 'disk');
    return body;
  }
}
