/**
 * Reading a house package (docs/house-schema.md) in the viewer: the manifest
 * lists the plan and the GLBs, relative to the package folder.
 */
import type { Manifest, Plan } from '../../tools/house/types.ts';

export interface PackageFiles {
  plan: string;
  floors: { level: string; name: string; url: string }[];
  roof?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Resolves `file` (relative to the package folder) against `baseUrl`, refusing paths that leave the folder. */
export function packageUrl(baseUrl: string, file: string): string {
  if (typeof file !== 'string' || file === '' || file.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(file) || file.split(/[\\/]/).includes('..')) {
    throw new Error(`manifest: "${String(file)}" must be a relative path inside the package folder`);
  }
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return base + file.replace(/^\.\//, '');
}

/**
 * Checks the parts of the manifest the viewer needs and returns the URLs of
 * the package files. The full schema check is `npm run house -- validate`.
 */
export function packageFiles(manifest: unknown, baseUrl: string): PackageFiles {
  if (!isObject(manifest)) throw new Error('manifest: not a JSON object');
  const m = manifest as Partial<Manifest>;
  if (m.schemaVersion !== 1) throw new Error(`manifest: unsupported schemaVersion ${String(m.schemaVersion)}`);
  if (typeof m.plan !== 'string') throw new Error('manifest: "plan" is missing');
  if (!Array.isArray(m.floors) || m.floors.length === 0) {
    throw new Error('manifest: "floors" is empty; build the package first (npm run house -- build <dir>)');
  }
  const floors = m.floors.map((f, i) => {
    if (!isObject(f) || typeof f.level !== 'string' || typeof f.glb !== 'string') throw new Error(`manifest: floors[${i}] needs "level" and "glb"`);
    return { level: f.level, name: f.name ?? f.level, url: packageUrl(baseUrl, f.glb) };
  });
  const roof = isObject(m.roof) && typeof m.roof.glb === 'string' ? packageUrl(baseUrl, m.roof.glb) : undefined;
  return { plan: packageUrl(baseUrl, m.plan), floors, ...(roof ? { roof } : {}) };
}

/** Light check of a fetched plan; the viewer uses levels, walls, slabs, rooms and stairs. */
export function checkPlan(plan: unknown): Plan {
  if (!isObject(plan)) throw new Error('plan: not a JSON object');
  for (const key of ['levels', 'walls', 'slabs'] as const) {
    if (!Array.isArray(plan[key])) throw new Error(`plan: "${key}" is missing`);
  }
  return plan as unknown as Plan;
}
