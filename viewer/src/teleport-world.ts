/**
 * What a teleport (teleport.ts) asks of the loaded world, answered from the
 * collision parts (world.ts: terrain, buildings, the house, ramps), the road
 * centrelines (roadnet.ts: roads to drive onto, bridge decks), the planted
 * trees and, before the tiles at a far point are loaded, the tile boxes of a
 * world package (`readyAt`, `heightBound` in world-package.ts).
 */
import { Vector3 } from 'three';
import type { BesideQueries } from './arrive-beside.ts';
import type { RoadHit, RoadNetwork } from './roadnet.ts';
import { highest, samplePoints, TELEPORT, type Pose2, type TeleportHost } from './teleport.ts';
import { SPECIES, TREE_HEIGHT, TRUNK_HEIGHT } from './trees.ts';
import type { CompositeWorld } from './world.ts';

export interface TeleportWorldDeps {
  /** All collision parts. */
  world: CompositeWorld;
  terrainAt(x: number, z: number): number | undefined;
  /** The road centrelines loaded now (driving, bridges), if any. */
  roads(): RoadNetwork | undefined;
  /** The trunks of the trees planted near (x, z): foot y0, trunk top y1. */
  trunksNear?(x: number, z: number, reach: number): { x: number; z: number; r: number; y0: number; y1: number }[];
  /** A world package: what is loaded, and the safe bound before. */
  streamer?: { readyAt(x: number, z: number, roads: boolean): boolean; heightBound(x: number, z: number): number | undefined; objectTopAt(x: number, z: number): number | undefined; landmarkTopAt?(x: number, z: number): number | undefined; waterAt(x: number, z: number): boolean; coverKnownAt(x: number, z: number): boolean };
}

/** A tree's top from its trunk: the tallest shape's height over its trunk's (a little high for broadleaves: safe). */
const TREE_OVER_TRUNK = Math.max(...SPECIES.map((s) => TREE_HEIGHT[s] / TRUNK_HEIGHT[s]));
/** The crown of a tree goes about this far from its trunk, m. */
const CROWN = 2.5;
/** A building's roof this far over the terrain counts as standing in it, m. */
const INSIDE = 1;
/** A road this far over the terrain is a bridge over the building there, not a road on the ground in its yard, m. */
const BRIDGE = 2;
/** The walker's (and a little more) radius against walls, m. */
const CLEAR_RADIUS = 0.6;

/** Where a vehicle stands on the road of `hit`: it keeps right on a two-lane road (as getting in, drive.ts). */
function inLane(hit: RoadHit): Pose2 {
  const lane = hit.segment.half >= 2.5 ? hit.segment.half / 2 : 0;
  return { x: hit.x + Math.cos(hit.yaw) * lane, z: hit.z - Math.sin(hit.yaw) * lane, yaw: hit.yaw };
}

export function teleportWorld(d: TeleportWorldDeps): Pick<TeleportHost, 'ready' | 'ground' | 'bound' | 'queries'> & { beside: BesideQueries } {
  const buildings = d.world.subset((n) => n === 'house' || n.startsWith('buildings/'));
  const house = d.world.subset((n) => n === 'house');
  const low = new Vector3();
  const high = new Vector3();
  const world: Pick<TeleportHost, 'ready' | 'ground' | 'bound' | 'queries'> = {
    ready: (x, z, roads) => d.streamer?.readyAt(x, z, roads) ?? true,
    ground: (x, z) => d.terrainAt(x, z),
    bound: (x, z) => highest(d.streamer?.heightBound(x, z), d.terrainAt(x, z)),
    queries: {
      road(x, z, reach, yaw) {
        const roads = d.roads();
        const hit = roads?.nearest(x, z, reach, yaw);
        // (a bridge says its height: another road can cross under the lane, nearer to it than the middle of the bridge)
        return hit && { ...inLane(hit), ...(hit.segment.carried && !hit.segment.tunnel ? { y: roads!.heightOn(hit.segment, hit.t) } : {}) };
      },
      deck(x, z, above, yaw) {
        const roads = d.roads();
        const t = d.terrainAt(x, z);
        // of a plain building the roof under the point counts, not its tower; a landmark can be a model without a roof here
        const plain = t !== undefined && d.streamer?.landmarkTopAt?.(x, z) === undefined;
        const roof = plain ? highest(buildings.groundAt(x, z, t + 2000, 4000), t + BRIDGE)! : above;
        const hit = roads?.highestAt(x, z, Math.min(above, roof), yaw);
        if (!hit) return undefined;
        const y = roads!.heightOn(hit.segment, hit.t);
        // under a roof all the same: where two buildings overlap, `object` knows only one of them
        if (buildings.groundAt(x, z, y + 2000, 2000) !== undefined) return undefined;
        return { ...inLane(hit), y };
      },
      blocked(x, z) {
        const t = d.terrainAt(x, z);
        if (t === undefined) return false;
        // a roof over the terrain: inside the building's plan
        if (buildings.groundAt(x, z, t + 2000, 2000 - INSIDE) !== undefined) return true;
        // against a wall
        low.set(x, t + 0.5, z);
        high.set(x, t + 1.8, z);
        return !!buildings.pushOut(low, high, CLEAR_RADIUS);
      },
      object(x, z) {
        const t = d.terrainAt(x, z);
        if (t === undefined) return undefined;
        // (the house: over its plan its own height is near enough)
        return highest(d.streamer?.objectTopAt(x, z), house.groundAt(x, z, t + 2000, 2000 - INSIDE));
      },
      top(x, z) {
        let top: number | undefined;
        for (const [px, pz] of samplePoints(x, z)) top = highest(top, d.world.groundAt(px, pz, 1e5, 2e5), d.terrainAt(px, pz));
        for (const t of d.trunksNear?.(x, z, TELEPORT.topRadius + 3) ?? []) top = highest(top, t.y0 + (t.y1 - t.y0) * TREE_OVER_TRUNK);
        const bridge = d.roads()?.nearest(x, z, TELEPORT.topRadius + 2);
        if (bridge?.segment.carried) top = highest(top, d.roads()!.heightOn(bridge.segment, bridge.t));
        return top;
      },
    },
  };
  return {
    ...world,
    beside: {
      ground: world.ground,
      known: (x, z) => d.streamer?.coverKnownAt(x, z) ?? true,
      top: world.queries.top,
      stand(x, z) {
        const t = d.terrainAt(x, z);
        if (t === undefined || d.streamer?.waterAt(x, z) || world.queries.blocked(x, z)) return false;
        if (d.trunksNear?.(x, z, 3).some((k) => Math.hypot(k.x - x, k.z - z) < k.r + 1)) return false;
        // a bridge over it
        return !d.roads()?.highestAt(x, z, t + 2);
      },
      sees(from, to) {
        if (d.world.blocks(low.set(...from), high.set(...to))) return false;
        const [dx, dz] = [to[0] - from[0], to[2] - from[2]];
        const long = Math.hypot(dx, dz);
        // the crowns of the trees at the line
        return !d.trunksNear?.(from[0] + dx / 2, from[2] + dz / 2, long / 2 + CROWN).some((k) => {
          const along = long ? Math.min(1, Math.max(0, ((k.x - from[0]) * dx + (k.z - from[2]) * dz) / long ** 2)) : 0;
          const y = from[1] + (to[1] - from[1]) * along;
          return Math.hypot(from[0] + dx * along - k.x, from[2] + dz * along - k.z) < CROWN && y > k.y1 && y < k.y0 + (k.y1 - k.y0) * TREE_OVER_TRUNK;
        });
      },
    },
  };
}
