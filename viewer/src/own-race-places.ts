/**
 * Where the player's own races are, for the search and the canton filter of "My races" (race-map.ts), computed in the
 * page from the courses: nothing of it is stored or sent. The borders of the municipalities come with the first race
 * that needs them; until then, and when they cannot be loaded, the races have no places. (No DOM, no three.js.)
 */
import type { RacePlaces } from './race-places.ts';
import type { PlacedCourse, Settlement, SettlementFile } from './race-places-at.ts';

export interface OwnRacePlacesHost {
  /** A race as it is now; undefined while its gates are not known. */
  course(id: string): PlacedCourse | undefined;
  /** The settlements around, for villages and for towns abroad; the same object while they are the same. */
  settlements?(): SettlementFile | undefined;
  /** Places are new or other ones. */
  changed(): void;
  /** Tests: another module. */
  load?(): Promise<Pick<typeof import('./race-places-at.ts'), 'racePlacesInSteps' | 'readBorders' | 'settlementsOf'>>;
}

/** The work rests after this long, ms, so that no picture waits for it (somebody may drive on the split screen). */
const SLICE_MS = 4;
/** After a failed load, the time before it is tried again, ms. */
const RETRY_MS = 10_000;

/** What the places were made from: the gates in LV95 as they are looked up, and the settlements. */
interface Made {
  key: string;
  settlements: SettlementFile | undefined;
}

function keyOf({ package: { origin }, kind, start, checkpoints, finish }: PlacedCourse): string {
  const at = (p: { x: number; z: number } | undefined): string => (p && origin ? `${origin.e0 + p.x},${origin.n0 - p.z}` : '');
  return [kind, ...[start, ...checkpoints, finish].map(at)].join('|');
}

export class OwnRacePlaces {
  private readonly host: OwnRacePlacesHost;
  private readonly known = new Map<string, Made & { places: RacePlaces | undefined }>();
  private readonly due = new Map<string, Made & { course: PlacedCourse }>();
  /** The race that is computed now; another one, or none, when it changed or went meanwhile: its places are then not kept. */
  private doing: (Made & { id: string }) | undefined;
  private working = false;
  private failedAt = -Infinity;

  constructor(host: OwnRacePlacesHost) {
    this.host = host;
  }

  /** The places of race `id`; those from before a change until the new ones are here. */
  of(id: string): RacePlaces | undefined {
    return this.known.get(id)?.places;
  }

  /** These are the player's races now: computes what is new or changed, and says so with `changed`. Cheap when nothing did. */
  want(ids: readonly string[]): void {
    const all = new Set(ids);
    for (const map of [this.known, this.due]) for (const id of map.keys()) if (!all.has(id)) map.delete(id);
    if (this.doing && !all.has(this.doing.id)) this.doing = undefined;
    const settlements = this.host.settlements?.();
    for (const id of ids) {
      const course = this.host.course(id);
      this.due.delete(id);
      if (!course) continue;
      if (!course.start || !course.package.origin) {
        this.known.delete(id);
        if (this.doing?.id === id) this.doing = undefined;
        continue;
      }
      const made: Made = { key: keyOf(course), settlements };
      const current = (m: Made | undefined): boolean => m?.key === made.key && m.settlements === settlements;
      if (this.doing?.id === id) {
        if (current(this.doing)) continue;
        this.doing = undefined;
      }
      if (!current(this.known.get(id))) this.due.set(id, { ...made, course });
    }
    if (this.due.size && !this.working && performance.now() - this.failedAt > RETRY_MS) void this.work();
  }

  private async work(): Promise<void> {
    this.working = true;
    let since = 0;
    const rest = async (): Promise<void> => {
      if (performance.now() - since < SLICE_MS) return;
      await new Promise((done) => setTimeout(done));
      since = performance.now();
    };
    let news = false;
    try {
      const m = await (this.host.load?.() ?? import('./race-places-at.ts'));
      since = performance.now();
      await m.readBorders(rest);
      let names: { of: SettlementFile | undefined; list: Settlement[] } | undefined;
      for (let next = this.next(); next; next = this.next()) {
        const [id, { course, key, settlements }] = next;
        if (names?.of !== settlements || !names) names = { of: settlements, list: settlements ? m.settlementsOf(settlements) : [] };
        const doing = (this.doing = { id, key, settlements });
        const places = await m.racePlacesInSteps(course, names.list, rest);
        if (this.doing === doing) {
          news ||= JSON.stringify(places) !== JSON.stringify(this.of(id));
          this.known.set(id, { key, settlements, places });
          this.doing = undefined;
        }
        await rest();
      }
    } catch (err) {
      console.warn('[races] the places of the own races could not be computed; the list works without them', err);
      this.failedAt = performance.now();
      this.due.clear();
      this.doing = undefined;
    } finally {
      this.working = false;
    }
    if (news) this.host.changed();
  }

  private next(): [string, Made & { course: PlacedCourse }] | undefined {
    const [first] = this.due;
    if (first) this.due.delete(first[0]);
    return first;
  }
}
