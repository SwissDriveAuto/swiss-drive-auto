import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import { run } from '../../blocks/main.ts';
import { writeGlb } from '../../house/gltf.ts';
import { Mesh } from '../../house/mesh.ts';
import { encodeGround } from './ground-format.ts';
import { OBJECT_KINDS } from './objects-format.ts';
import { dropRaceBuild, publishedRaceBuild, raceBuildOf, replaceManifest, withPackage, writeRaceBuild } from './race-build.ts';
import { RAILS_FILE, RAILS_FORMAT, RAILS_VERSION, type RailPath } from './rails-format.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_REFINABLE, type WorldManifest } from './types.ts';

const lines = (width: number, name = 'Invented tunnel') => ({ format: 'yourmap-road-lines', version: 1, lines: [{ kind: '6m Strasse', width, points: [0, 1, 2, 3, 4, 5], tunnel: { name } }], junctions: [] });
const portals = (open: number, name = 'Invented tunnel') => ({ format: 'yourmap-tunnels', version: 1, portals: [{ x: 1, y: 2, z: 3, open, name }], lines: 1, length: 10 });

/** A tiny fictional block: a coarse and a fine terrain tile, one road, one house. */
const manifest = {
  format: 'yourmap-world',
  version: 2,
  origin: { e0: 2600000, n0: 1208000 },
  area: { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 8000 },
  levels: [{ roadsFitted: false }, { roadsFitted: true }],
  terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 1, 2, 1 | TILE_FLAG_REFINABLE | TILE_FLAG_GROUND], [1, 0, 0, 1, 2, TILE_FLAG_GROUND]] },
  ground: { files: 'ground/{level}/{x}_{y}.bin', size: 4, tiles: 2 },
  buildings: { level: 1, files: 'buildings/{x}_{y}.glb', tiles: [[0, 0, 1, 2, 1, 1]] },
  roads: { level: 1, files: 'roads/{x}_{y}.glb', tiles: [[0, 0, 1, 2, 1, 1]] },
  roadLines: { level: 1, files: 'roads/lines/{x}_{y}.json', tiles: [[0, 0, 1, 2, 1, 1]] },
  tunnels: { files: ['roads/tunnels.json'], portals: 0, lines: 0, length: 0 },
} as unknown as WorldManifest;

const house = (height: number, generator: string) => {
  const m = new Mesh();
  m.triangle([1, height, 3], [7, 5, 6], [4, 8, 9], [0, 1, 0]);
  return writeGlb([{ name: 'walls', mesh: m }], generator);
};

describe('race build', () => {
  let map: string;
  let dir: string;
  const put = async (file: string, data: string | Uint8Array) => {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), data);
  };
  const ids = async () => (await raceBuildOf(dir, manifest)).groups;

  before(async () => {
    map = await mkdtemp(path.join(os.tmpdir(), 'race-build-'));
    dir = path.join(map, '2592-1200');
    for (const f of ['terrain/0/0_0.bin', 'terrain/1/0_0.bin', 'ground/0/0_0.bin', 'ground/1/0_0.bin', 'roads/0_0.glb']) await put(f, f);
    await put('roads/lines/0_0.json', JSON.stringify(lines(6)));
    await put('roads/tunnels.json', JSON.stringify(portals(4)));
    await put('buildings/0_0.glb', house(2, 'one'));
    await put('manifest.json', JSON.stringify(manifest));
    await put('block.json', '{}');
  });
  after(() => rm(map, { recursive: true, force: true }));

  /** The ids of a map with these objects in its first tile. */
  const withObjects = async (...objects: unknown[]) => {
    const m = { ...manifest, objects: { level: 1, files: 'objects/{x}_{y}.json', tiles: [[0, 0, 0, 0, 2, 0], [1, 0, 0, 0, 1, 0]] } } as unknown as WorldManifest;
    await put('objects/0_0.json', JSON.stringify({ format: 'yourmap-objects', version: 1, objects }));
    await put('objects/1_0.json', JSON.stringify({ format: 'yourmap-objects', version: 1, objects: [{ kind: 'windmill', osm: 'n9', x: 5, z: 6 }] }));
    return (await raceBuildOf(dir, m)).groups;
  };
  const lamp = { kind: 'street-lamp', osm: 'n1', x: 1, z: 2, heading: 0.5 };
  const zebra = { kind: 'crossing', osm: 'n2', x: 3, z: 4, heading: 1 };

  it('has an id for the street objects that decide where something solid stands, and only then', async () => {
    const bare = { kind: 'crossing', osm: 'n8', x: 7, z: 8, heading: 1, marked: false };
    assert.deepEqual(await withObjects(bare), await ids(), 'nothing solid: the race build of the map without the layer');
    const { objects: id, ...others } = await withObjects(lamp, zebra);
    assert.equal(id, 'd6c05256', 'as before the other kinds were solid: a map with lamps and crossings only keeps its id');
    assert.deepEqual(others, await ids(), 'the ids of the other groups stay');
    assert.equal((await withObjects({ ...zebra, osm: 'n7' }, { ...lamp, osm: 'n6' })).objects, id, 'the same places with other numbers');
    for (const o of [[{ ...lamp, x: 1.5 }, zebra], [{ ...lamp, heading: 2 }, zebra], [lamp, { ...zebra, marked: false }], [lamp]]) assert.notEqual((await withObjects(...o)).objects, id);
  });

  it('counts every kind of street object that is solid, and the shelter and the bench of a bus stop', async () => {
    const seen = new Set([(await withObjects(lamp)).objects]);
    const stop = { kind: 'bus-stop', osm: 'n3', x: 9, z: 9, heading: 1 };
    const more = [...OBJECT_KINDS.filter((kind) => kind !== 'street-lamp').map((kind) => ({ ...stop, kind })), { ...stop, shelter: true }, { ...stop, bench: true }, { ...stop, shelter: true, bench: true }];
    for (const o of more) seen.add((await withObjects(lamp, o)).objects);
    assert.equal(seen.size, 1 + more.length, 'each gives an id of its own');
    const place = { kind: 'parking-space', osm: 'w8', x: 9, z: 9, heading: 1 };
    assert.equal((await withObjects(lamp, { ...place, lines: 'both', guessed: ['place'] })).objects, (await withObjects(lamp, place)).objects, 'the lines of a car park are only paint');
    assert.notEqual((await withObjects(lamp, place)).objects, (await withObjects(lamp)).objects);
    assert.equal((await withObjects(lamp, { ...stop, kind: 'windmill' })).objects, (await withObjects(lamp)).objects, 'a kind that nothing knows does not');
  });

  it('counts the paved ground of an airport, on which a car drives as on a road, and its fence, but not its paint, aircraft and lights', async () => {
    const { objects: id } = await withObjects(lamp);
    const paving = { kind: 'paving', x: 125, z: 125, paths: [[0, 0, 9, 0, 9, 9]] };
    const paint = [{ kind: 'runway', osm: 'w1', x: 1, z: 1, heading: 0, length: 900, width: 30 }, { kind: 'taxi-lines', x: 1, z: 1, paths: [[0, 0, 9, 9]] }, { kind: 'aircraft', x: 1, z: 1, heading: 0, size: 'small' }, { kind: 'airport-lights', x: 1, z: 1, paths: [[0, 0]], colour: 'blue' }, { kind: 'windsock', x: 1, z: 1 }];
    const fence = { ...paving, kind: 'airport-fence', height: 3 };
    assert.equal((await withObjects(lamp, ...paint)).objects, id);
    assert.equal(new Set([id, (await withObjects(lamp, paving)).objects, (await withObjects(lamp, { ...paving, paths: [[0, 0, 9, 0, 9, 8]] })).objects, (await withObjects(lamp, fence)).objects, (await withObjects(lamp, { ...fence, height: 4 })).objects]).size, 5);
  });

  it('names the block, what it covers and an id per group', async () => {
    const b = await raceBuildOf(dir, manifest);
    assert.equal(b.id, '2592-1200');
    assert.deepEqual(b.area, { minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 });
    assert.deepEqual(Object.keys(b.groups), ['roads', 'tunnels', 'terrain', 'buildings', 'ground']);
    for (const id of Object.values(b.groups)) assert.match(id, /^[0-9a-f]{8}$/);
  });

  it('names the rail ballast that changes obstacles and drops its id when rails are not published', async () => {
    const rails = { files: [RAILS_FILE], paths: 1, length: 100, tunnel: 0, stations: 1 };
    const file = { format: RAILS_FORMAT, version: RAILS_VERSION, x0: 0, z0: 0, stations: [{ name: 'Station', stops: [{ path: 0, at: 20 }] }] };
    const track: RailPath = { points: [0, 0, 0, 10000, 0, 0], kind: 'main', spans: [], switches: [] };
    const build = async (path: RailPath, x0 = 0, name = 'Station') => {
      await put(RAILS_FILE, JSON.stringify({ ...file, x0, paths: [path], stations: [{ ...file.stations[0], name }] }));
      return raceBuildOf(dir, { ...manifest, rails });
    };
    const first = await build(track);
    const { rails: id, ...otherGroups } = first.groups;
    assert.match(id!, /^[0-9a-f]{8}$/);
    assert.deepEqual(otherGroups, await ids());
    assert.equal((await build({ ...track, points: [0, 200, 0, 10000, 400, 0], switches: [25] }, 0, 'Renamed')).groups.rails, id);
    assert.notEqual((await build(track, 1)).groups.rails, id);
    assert.notEqual((await build({ ...track, spans: [[0, 25, 'street']] })).groups.rails, id);
    assert.equal((await build({ ...track, spans: [[0, 100, 'bridge']] })).groups.rails, undefined);
    assert.deepEqual(publishedRaceBuild({ ...manifest, rails, raceBuild: [first] }, (layer) => layer !== 'rails'), [{ ...first, groups: otherGroups }]);
  });

  it('keeps every id when nothing that a vehicle meets changes', async () => {
    const was = await ids();
    await put('roads/0_0.glb', 'another look of the road');
    await put('terrain/0/0_0.bin', 'another terrain far away');
    await put('terrain/1/0_0.bin', gzipSync('terrain/1/0_0.bin'));
    await put('buildings/0_0.glb', house(2, 'two'));
    // another name, what the line says about its sources, and the same data written in another way
    const { lines: roads, ...head } = lines(6, 'Renamed tunnel');
    await put('roads/lines/0_0.json', JSON.stringify({ lines: roads.map((l) => Object.fromEntries(Object.entries({ ...l, kind: 'another name', lanes: [1, 1], widthSource: 'osm', source: 'osm' }).reverse())), ...head, source: 'swisstopo' }, null, 2));
    await put('roads/tunnels.json', JSON.stringify(portals(4, 'Renamed tunnel')));
    assert.deepEqual(await ids(), was);
  });

  it('changes the id of the group that changed, and no other', async () => {
    const changes: [string, string, string | Uint8Array][] = [
      ['roads', 'roads/lines/0_0.json', JSON.stringify(lines(7))],
      ['tunnels', 'roads/tunnels.json', JSON.stringify(portals(5))],
      ['terrain', 'terrain/1/0_0.bin', 'higher'],
      ['buildings', 'buildings/0_0.glb', house(3, 'two')],
      ['ground', 'ground/1/0_0.bin', 'paved'],
    ];
    for (const [group, file, data] of changes) {
      const was = await ids();
      await put(file, data);
      const is = await ids();
      assert.deepEqual(Object.keys(is).filter((g) => is[g] !== was[g]), [group], file);
    }
  });

  it('is the same with and without the lawns of the parks and the vineyards, and another one when the ground changes', async () => {
    const tile = { size: 2, a: new Uint8Array(16).fill(7), b: new Uint8Array(16), trees: new Uint16Array(0) };
    const idOf = async (t: Parameters<typeof encodeGround>[0]): Promise<string | undefined> => {
      await put('ground/1/0_0.bin', gzipSync(encodeGround(t)));
      return (await ids()).ground;
    };
    const plain = await idOf(tile);
    assert.equal(await idOf({ ...tile, lawn: Uint8Array.from([255, 0, 9, 1]) }), plain);
    assert.equal(await idOf({ ...tile, vines: Uint8Array.from([255, 0, 9, 1, 40, 0, 41, 42]) }), plain);
    assert.equal(await idOf({ ...tile, lawn: new Uint8Array(4).fill(9), vines: new Uint8Array(8).fill(3) }), plain);
    assert.notEqual(await idOf({ ...tile, a: new Uint8Array(16).fill(8), lawn: new Uint8Array(4).fill(1) }), plain);
    await put('ground/1/0_0.bin', 'ground/1/0_0.bin');
  });

  it('is written into the manifest of a block built before it, by the command', async () => {
    const lines: string[] = [];
    assert.equal(await run(['race-build', '--map-dir', map], (l) => lines.push(l)), 0);
    assert.match(lines[0]!, /2592-1200 {2}no race build/);
    assert.equal(await readFile(path.join(dir, 'manifest.json'), 'utf8'), JSON.stringify(manifest), 'nothing written without --yes');
    assert.equal(await run(['race-build', '--map-dir', map, '--yes'], () => {}), 0);
    const { raceBuild, ...rest } = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as WorldManifest;
    assert.deepEqual(rest, manifest);
    assert.deepEqual(raceBuild, [await raceBuildOf(dir, manifest)]);
    assert.equal((await writeRaceBuild(dir)).changed, false);
    assert.equal(await run(['race-build', '--map-dir', path.join(map, 'none'), '--yes'], () => {}), 1);
  });

  it('goes from the manifest before a build changes the files', async () => {
    const file = path.join(dir, 'manifest.json');
    await writeRaceBuild(dir);
    await dropRaceBuild(dir);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), manifest);
    await dropRaceBuild(path.join(map, 'none'));
  });

  it('is not written over a manifest that changed meanwhile', async () => {
    const file = path.join(dir, 'manifest.json');
    const newer = JSON.stringify({ ...manifest, imagery: 'written by a build' });
    const was = await readFile(file, 'utf8');
    await writeFile(file, newer);
    await assert.rejects(replaceManifest(file, was, manifest), /the manifest changed/);
    assert.equal(await readFile(file, 'utf8'), newer);
    await writeFile(file, JSON.stringify(manifest));
  });

  it('counts a coarse tile that is not refined, as its finer ones are not all built', async () => {
    const m = structuredClone(manifest);
    m.terrain.tiles[0]![5] &= ~TILE_FLAG_REFINABLE;
    const terrain = async (of: WorldManifest) => (await raceBuildOf(dir, of)).groups.terrain;
    const [was, wasRefined] = [await terrain(m), await terrain(manifest)];
    await put('terrain/0/0_0.bin', 'other heights');
    assert.notEqual(await terrain(m), was);
    assert.equal(await terrain(manifest), wasRefined);
  });

  it('is not written while the package is being built', async () => {
    const lines: string[] = [];
    const was = await readFile(path.join(dir, 'manifest.json'), 'utf8');
    await withPackage(dir, async () => assert.equal(await run(['race-build', '--map-dir', map, '--yes'], (l) => lines.push(l)), 1));
    assert.match(lines.join('\n'), /2592-1200 {2}failed: .*in use/);
    assert.equal(await readFile(path.join(dir, 'manifest.json'), 'utf8'), was);
  });

  it('is made only of files inside the package', async () => {
    const other = path.join(map, 'other.bin');
    await writeFile(other, 'of another package');
    await rm(path.join(dir, 'terrain/1/0_0.bin'));
    await symlink(other, path.join(dir, 'terrain/1/0_0.bin'));
    await assert.rejects(ids(), /leads outside/);
    await rm(path.join(dir, 'terrain/1/0_0.bin'));
    await assert.rejects(ids(), /missing/);
    await put('terrain/1/0_0.bin', 'back');
    await assert.rejects(raceBuildOf(dir, { ...manifest, tunnels: { files: ['../other.bin'] } } as unknown as WorldManifest), /refused path/);
  });

  it('loses the groups whose layers are not published', async () => {
    const m = { ...manifest, raceBuild: [{ ...(await raceBuildOf(dir, manifest)) }] };
    m.raceBuild[0]!.groups.later = 'aaaa0001';
    assert.deepEqual(Object.keys(publishedRaceBuild(m, (l) => l !== 'ground' && l !== 'tunnels')![0]!.groups), ['roads', 'terrain', 'buildings', 'later'], 'the road lines keep theirs without the tunnels');
    assert.equal(publishedRaceBuild(manifest, () => true), undefined);
  });
});
