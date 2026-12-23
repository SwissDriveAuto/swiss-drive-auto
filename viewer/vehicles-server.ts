/**
 * The vehicles in the user folder: `<USER_DIR>/vehicles/<id>/object.json` and `model.glb`, the folder that the check of
 * the object kit accepts. Served read-only at `/vehicles/`, with the list that vehicle-list.ts `vehicleFolder` reads.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Connect } from 'vite';
import { isSlug } from '../tools/lib/slug.ts';
import { isVehicleType, KINDS, MODEL_GLB, OBJECT_JSON, PACKAGE_LIMITS } from '../tools/object/standard.ts';
import type { VehicleEntry } from './src/vehicle-list.ts';

const PREFIX = '/vehicles/';
const INDEX = 'index.json';
const LIMITS: Readonly<Record<string, number>> = { [OBJECT_JSON]: PACKAGE_LIMITS.json, [MODEL_GLB]: KINDS.vehicle.bytes };

/** A file of a vehicle; undefined for everything else: another name, a link, a file that is too large. */
function read(dir: string, id: string, file: string): Buffer | undefined {
  const max = Object.hasOwn(LIMITS, file) ? LIMITS[file]! : 0;
  if (!isSlug(id) || !max) return undefined;
  try {
    const at = path.join(dir, id, file);
    if (!lstatSync(path.join(dir, id)).isDirectory()) return undefined;
    const info = lstatSync(at);
    return info.isFile() && info.size <= max ? readFileSync(at) : undefined;
  } catch {
    return undefined;
  }
}

/** The vehicles in a folder. What is wrong in a file shows when the vehicle is chosen. */
export function listVehicles(dir: string): VehicleEntry[] {
  let ids: string[];
  try {
    ids = readdirSync(dir).sort();
  } catch {
    return []; // no folder, no vehicles
  }
  return ids.flatMap((id) => {
    try {
      const o = JSON.parse(read(dir, id, OBJECT_JSON)?.toString('utf8') ?? 'null') as { vehicle?: unknown; name?: unknown } | null;
      return isVehicleType(o?.vehicle) ? [{ id, kind: o.vehicle, name: typeof o.name === 'string' && o.name ? o.name : id }] : [];
    } catch {
      return [];
    }
  });
}

export function vehiclesMiddleware(userDir: string): Connect.NextHandleFunction {
  const dir = path.join(userDir, 'vehicles');
  return (req, res, next) => {
    const url = (req.url ?? '').split('?')[0]!;
    if (!url.startsWith(PREFIX)) return next();
    const [id = '', file = '', ...more] = url.slice(PREFIX.length).split('/');
    const get = req.method === 'GET' || req.method === 'HEAD';
    const body = !get || more.length ? undefined : id === INDEX && !file ? Buffer.from(JSON.stringify(listVehicles(dir))) : read(dir, id, file);
    res.setHeader('Cache-Control', 'no-store');
    if (!body) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.setHeader('Content-Type', file === MODEL_GLB ? 'model/gltf-binary' : 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(body.length));
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
