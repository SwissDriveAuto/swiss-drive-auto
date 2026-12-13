import { readFileSync } from 'node:fs';
import type { Manifest, Plan } from './types.ts';

/** Fictional fixtures only: tests never read data/personal. */
export const SAMPLE_DIR = new URL('../../examples/sample-house/', import.meta.url);
export const SAMPLE_HOME_XML = new URL('sweet-home/Home.xml', SAMPLE_DIR);

export const loadSamplePlan = (): Plan => JSON.parse(readFileSync(new URL('plan.json', SAMPLE_DIR), 'utf8')) as Plan;
export const loadSampleManifest = (): Manifest => JSON.parse(readFileSync(new URL('manifest.json', SAMPLE_DIR), 'utf8')) as Manifest;
export const clone = <T>(v: T): T => structuredClone(v);
