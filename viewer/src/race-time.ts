/** A race's estimated time (race-estimate.ts) in words, for the designers and the races list. */
import { formatDistance } from './route.ts';
import { t } from './locale.ts';
import { RACE_LIMITS } from './car-specs.ts';
import type { EstimateVehicle, RaceEstimate } from './race-estimate.ts';

export * from './race-estimate.ts';

/** An estimated time to show: "about 3:05" (rounded to 5 s), "about 45 s" under a minute. */
export function formatEstimate(s: number): string {
  const r = Math.max(5, Math.round(s / 5) * 5);
  if (r < 60) return t('races.estimate.seconds', { seconds: r });
  const h = Math.floor(r / 3600);
  const m = Math.floor((r % 3600) / 60);
  const sec = String(r % 60).padStart(2, '0');
  return t('races.estimate.time', { time: h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}` });
}

/** The estimate's headline: "12.4 km · about 3:05". */
export const estimateHead = (e: Pick<RaceEstimate, 'length' | 'seconds'>): string => `${formatDistance(e.length)} · ${formatEstimate(e.seconds)}`;

/** The estimate's headline and its fine print (how it was measured, the vehicle, the laps). */
export function estimateText(e: Pick<RaceEstimate, 'length' | 'seconds'> & { routed: boolean }, laps: number, vehicle: EstimateVehicle): { head: string; detail: string } {
  const kart = vehicle === 'kart';
  const speed = RACE_LIMITS[vehicle].topSpeed;
  const how = t(e.routed ? 'races.estimate.roads' : 'races.estimate.straight');
  return {
    head: estimateHead(e),
    detail: laps > 1 ? t(kart ? 'races.estimate.detailLapsKart' : 'races.estimate.detailLaps', { count: laps, length: formatDistance(e.length / laps), how, speed }) : t(kart ? 'races.estimate.detailKart' : 'races.estimate.detail', { how, speed }),
  };
}
