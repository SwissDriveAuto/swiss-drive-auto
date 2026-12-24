/** A small release of the workshop for tests, served on this computer. All objects are invented. */
import { readFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileKey } from '../blocks/publish-format.ts';
import { sha256 } from './source.ts';

export type Json = Record<string, any>;
const EXAMPLE = path.resolve(import.meta.dirname, '../../examples/objects/wooden-fountain');
/** Of the example of the object standard. */
export const { format: _f, version: _v, ...FIELDS } = JSON.parse(readFileSync(path.join(EXAMPLE, 'object.json'), 'utf8')) as Json;
export const GLB = new Uint8Array(readFileSync(path.join(EXAMPLE, 'model.glb')));
const enc = new TextEncoder();
export const PLACE = { map: 'lv95', at: [2600000, 1200000], heading: 90 };
export const LICENCE = enc.encode('MIT License. Copyright Person Two');

/** The model with another name in it: the same shape, other bytes. */
export function model(name: string): Uint8Array {
  const old = new DataView(GLB.buffer, GLB.byteOffset, GLB.byteLength);
  const n = old.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(GLB.subarray(20, 20 + n))) as Json;
  json.asset.generator = name;
  let text = JSON.stringify(json);
  while (enc.encode(text).length % 4) text += ' ';
  const head = enc.encode(text);
  const out = new Uint8Array(GLB.length - n + head.length);
  out.set(GLB.subarray(0, 20));
  out.set(head, 20);
  out.set(GLB.subarray(20 + n), 20 + head.length);
  const view = new DataView(out.buffer);
  view.setUint32(8, out.length, true);
  view.setUint32(12, head.length, true);
  return out;
}

export interface Made {
  fields?: Json;
  glb?: Uint8Array;
  licence?: Uint8Array;
  place?: Json;
}

/** A server with releases: what it has, by path. A function answers by itself. */
export class Site {
  files = new Map<string, Uint8Array | RequestListener>();
  asked: string[] = [];
  releases: Json[] = [];
  private server: Server | undefined;

  /** Starts it, on this computer only and on a free port; returns its address. */
  async serve(): Promise<string> {
    const server = (this.server = createServer((req, res) => {
      const key = req.url!.replace(/^\/objects\//, '');
      this.asked.push(key);
      const found = this.files.get(key);
      if (typeof found === 'function') found(req, res);
      else res.writeHead(found ? 200 : 404).end(found);
    }));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/objects`;
  }
  close(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }

  file(bytes: Uint8Array, name: string): { sha256: string; size: number } {
    this.files.set(fileKey(sha256(bytes), name), bytes);
    return { sha256: sha256(bytes), size: bytes.length };
  }
  /** Adds a release; `change` makes its index a wrong one, with the right hash. */
  release(objects: Record<string, Made>, change: (index: Json) => void = () => {}): string {
    const places = Object.entries(objects).flatMap(([id, { place }]) => (place ? [{ id, country: 'ch', place }] : []));
    const index: Json = {
      format: 'ymyr-object-release',
      version: 1,
      credits: this.file(enc.encode('Credits'), 'credits.txt'),
      ...(places.length ? { places: this.file(enc.encode(JSON.stringify({ format: 'ymyr-object-places', version: 1, places })), 'places.json') } : {}),
      objects: Object.entries(objects).map(([id, { fields, glb, licence }]) => ({ ...FIELDS, id, ...fields, files: { 'model.glb': this.file(glb ?? model(id), 'model.glb'), ...(licence ? { 'LICENSE.txt': this.file(licence, 'LICENSE.txt') } : {}) } })),
    };
    change(index);
    const bytes = enc.encode(JSON.stringify(index));
    const id = sha256(bytes);
    this.files.set(`releases/${id}.json`, bytes);
    this.releases.push({ id, changes: { new: [], changed: [], removed: [] } });
    this.files.set('releases.json', enc.encode(JSON.stringify({ format: 'ymyr-object-releases', version: 1, releases: this.releases })));
    return id;
  }
  /** The list of the withdrawn models, whole. */
  withdraw(...hashes: string[]): void {
    this.files.set('withdrawn.json', enc.encode(JSON.stringify({ format: 'ymyr-object-withdrawn', version: 1, files: hashes.map((sha256) => ({ sha256, objects: ['an-object'], date: '2026-01-31', reason: 'removed on request' })) })));
  }
  get models(): number {
    return this.asked.filter((key) => key.endsWith('.glb')).length;
  }
}
export const modelKey = (id: string): string => fileKey(sha256(model(id)), 'model.glb');
