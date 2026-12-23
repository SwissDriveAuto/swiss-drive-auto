/** What a road line is for a route: its class, who may use it and in which direction. */
import { isMotorwayAccess } from '../roads.ts';
import { NAV_FLAG, type NavClass } from './nav-format.ts';

/** The swissTLM3D road attributes the layer reads. */
export interface NavRoadAttributes {
  objektart: string;
  belagsart?: string | null;
  kunstbaute?: string | null;
  richtungsgetrennt?: string | null;
  kreisel?: string | null;
  befahrbarkeit?: string | null;
  verkehrsbeschraenkung?: string | null;
  verkehrsbedeutung?: string | null;
}

const CLASS_OF: Readonly<Record<string, NavClass>> = {
  Autobahn: 'motorway',
  Autostrasse: 'expressway',
  Einfahrt: 'ramp',
  Ausfahrt: 'ramp',
  '10m Strasse': 'road10',
  '8m Strasse': 'road8',
  '6m Strasse': 'road6',
  '4m Strasse': 'road4',
  Verbindung: 'link',
  '3m Strasse': 'road3',
  Zufahrt: 'access',
  Dienstzufahrt: 'access',
  Platz: 'square',
  Raststaette: 'square',
  '2m Weg': 'path2',
  '2m Wegfragment': 'path1',
  '1m Weg': 'path1',
  '1m Wegfragment': 'path1',
  'Markierte Spur': 'trail',
};
const MOTOR_ONLY = new Set<NavClass>(['motorway', 'expressway', 'ramp']);
export const NO_CARS = new Set<NavClass>(['path2', 'path1', 'trail']);
const CARRIED = new Set(['Bruecke', 'Bruecke mit Galerie', 'Bruecke mit Treppe', 'Gedeckte Bruecke', 'Steg', 'Staudamm', 'Staumauer, Wehr']);
const CLOSED = new Set(['Allgemeines Fahrverbot', 'Gesperrt']);

/**
 * The graph class and flags of a road line, or undefined when it is not part
 * of the graph (via ferratas, ferries, car trains). Cars may use road classes
 * unless the line is marked not drivable, closed or a stair; one-way for cars
 * are separated carriageways (motorways, ramps, dual roads) and roundabouts,
 * both digitised in the direction of travel. Walkers may use everything but
 * motorways, expressways and their ramps. A motorway access road counts as a
 * 6 m road, not as a ramp: some are named streets, open to walkers.
 */
export function classifyNavRoad(a: NavRoadAttributes): { cls: NavClass; flags: number } | undefined {
  const cls = isMotorwayAccess(a) ? 'road6' : CLASS_OF[a.objektart];
  if (!cls) return undefined;
  let flags = 0;
  const stairs = !!a.kunstbaute && a.kunstbaute.includes('Treppe') && !a.kunstbaute.startsWith('Bruecke');
  if (!NO_CARS.has(cls) && a.befahrbarkeit !== 'Falsch' && !CLOSED.has(a.verkehrsbeschraenkung ?? '') && !stairs) flags |= NAV_FLAG.car;
  if (flags & NAV_FLAG.car && (a.richtungsgetrennt === 'Wahr' || a.kreisel === 'Wahr')) flags |= NAV_FLAG.oneway;
  if (a.kreisel === 'Wahr') flags |= NAV_FLAG.roundabout;
  if (!MOTOR_ONLY.has(cls)) flags |= NAV_FLAG.foot;
  if (a.kunstbaute === 'Tunnel') flags |= NAV_FLAG.tunnel;
  if (a.kunstbaute && CARRIED.has(a.kunstbaute)) flags |= NAV_FLAG.bridge;
  return { cls, flags };
}
