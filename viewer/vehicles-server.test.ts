import assert from 'node:assert/strict';
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { testFolder } from '../tools/lib/test-folder.ts';
import { vehiclesMiddleware } from './vehicles-server.ts';

const SHIPPED = path.join(import.meta.dirname, 'public/models/vehicles');

test('serves the vehicles of the user folder, and nothing else of it', async () => {
  const user = testFolder('yourmap-vehicles-');
  const dir = path.join(user, 'vehicles');
  cpSync(path.join(SHIPPED, 'marmotta'), path.join(dir, 'my-car'), { recursive: true });
  writeFileSync(path.join(user, 'secret.json'), '{}');
  writeFileSync(path.join(dir, 'my-car', 'notes.json'), '{}');
  mkdirSync(path.join(dir, 'broken'));
  writeFileSync(path.join(dir, 'broken', 'object.json'), '{');
  mkdirSync(path.join(dir, 'linked'));
  symlinkSync(path.join(user, 'secret.json'), path.join(dir, 'linked', 'object.json'));
  symlinkSync(path.join(dir, 'my-car'), path.join(dir, 'link'));
  mkdirSync(path.join(dir, 'large'));
  writeFileSync(path.join(dir, 'large', 'model.glb'), new Uint8Array(2 * 1024 * 1024 + 1));
  const handle = vehiclesMiddleware(user);
  const server = createServer((req, res) => handle(req as never, res, () => res.writeHead(418).end()));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const get = (url: string, method = 'GET') => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method });
  try {
    assert.deepEqual(await (await get('/vehicles/index.json')).json(), [{ id: 'my-car', kind: 'car', name: 'Marmotta' }]);
    const glb = await get('/vehicles/my-car/model.glb');
    assert.equal(glb.headers.get('content-type'), 'model/gltf-binary');
    assert.ok((await glb.arrayBuffer()).byteLength > 1000);
    for (const url of ['/vehicles/', '/vehicles/my-car/notes.json', '/vehicles/my-car/object.json/x', '/vehicles/..%2fsecret.json/object.json', '/vehicles/linked/object.json', '/vehicles/link/object.json', '/vehicles/large/model.glb', '/vehicles/none/model.glb', '/vehicles/my-car/toString']) assert.equal((await get(url)).status, 404, url);
    assert.equal((await get('/vehicles/index.json', 'PUT')).status, 404);
    assert.equal((await get('/other')).status, 418);
  } finally {
    server.close();
  }
  const none = vehiclesMiddleware(path.join(user, 'nothing'));
  let body = '';
  none({ url: '/vehicles/index.json', method: 'GET' } as never, { setHeader() {}, end: (b: Buffer) => (body = String(b)) } as never, () => {});
  assert.equal(body, '[]');
});
