/** The location line and the coordinates, with invented streets and places at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAddressTiles, type AddressInput } from '../../tools/map/world/address.ts';
import type { AddressManifest } from '../../tools/map/world/address-format.ts';
import { LV95, tmercConverter } from '../../tools/lib/crs.ts';
import { AddressTiles, decodeAddressTile, describeLocation, findPosition, formatCoordinates, headingOf, LocationTracker, parsePosition, positionText, yawOf, type AddressTile, type Coordinates, type Where } from './location.ts';
import { useLocale } from './locale.ts';
import { jsonBytes } from './test-source.ts';

/** Both parts as a wide window shows them. */
const line = (c: Coordinates): string => `${c.degrees}  ·  ${c.grid}`;

describe('coordinates', () => {
  it('shows WGS84 and LV95 with the height, from the world frame', () => {
    // swisstopo's published example: E 2 700 000, N 1 100 000 is 46° 02' 38.86" N, 8° 43' 49.80" E
    assert.equal(line(formatCoordinates({ e0: 2699000, n0: 1101000 }, 1000, 600.4, 1000)), "46.04413° N  8.73050° E  ·  E 2'700'000  N 1'100'000  ·  600 m");
  });

  it('keeps its width at a height of 1000 m', () => {
    const at = (y: number) => formatCoordinates({ e0: 2699000, n0: 1101000 }, 1000, y, 1000).grid.length;
    assert.equal(at(999), at(1000));
  });

  it('writes the hemisphere letters in the language of the player, the grid axes unchanged', async () => {
    // a frame centred south of the equator and west of Greenwich: its origin is at exactly 30° south, 60° west
    const southWest = { kind: 'tmerc', lat0: -30, lon0: -60, e0: 500000, n0: 500000 } as const;
    const northEast = () => line(formatCoordinates({ e0: 2699000, n0: 1101000 }, 1000, 600.4, 1000));
    const south = () => line(formatCoordinates({ e0: 500000, n0: 500000 }, 0, 600, 0, southWest));
    assert.equal(south(), "30.00000° S  60.00000° W  ·  E 500'000  N 500'000  ·  600 m");
    try {
      await useLocale('tr');
      assert.equal(northEast(), "46.04413° K  8.73050° D  ·  E 2'700'000  N 1'100'000  ·  600 m");
      assert.equal(south(), "30.00000° G  60.00000° B  ·  E 500'000  N 500'000  ·  600 m");
    } finally {
      await useLocale('en');
    }
  });
});

// a fictional area: the origin at E 2'600'500 / N 1'200'500, tiles of 1 km from E 2'600'000 / N 1'201'000
const E = 2600000;
const N = 1200000;
const origin = { e0: E + 500, n0: N + 500 };
/** World frame of an LV95 point. */
const w = (e: number, n: number) => ({ x: e - origin.e0, z: origin.n0 - n });
const where = (e: number, n: number, extra: Partial<Where> = {}): Where => ({ ...w(e, n), driving: false, aboveGround: 1.6, ...extra });

const input: AddressInput = {
  addresses: [
    { street: 'Invented Lane', number: '3', place: '9999 Testville', e: E + 200, n: N + 515 },
    { street: 'Invented Lane', number: '5', place: '9999 Testville', e: E + 260, n: N + 515 },
    { street: 'Side Alley', number: '1', place: '9999 Testville', e: E + 215, n: N + 512 },
    { street: 'Far Farm Road', number: '90', place: '9999 Testville', e: E + 700, n: N + 150 },
  ],
  roads: [
    { cls: 'road4', name: 'Invented Lane', area: 'Testville', points: [E + 100, N + 500, 400, E + 900, N + 500, 400] },
    { cls: 'road4', name: 'Side Alley', area: 'Testville', points: [E + 200, N + 500, 400, E + 200, N + 700, 400] },
    { cls: 'road6', ref: '12', points: [E + 100, N + 300, 400, E + 900, N + 300, 400] },
    { cls: 'motorway', ref: 'A9 · E99', points: [E + 100, N + 100, 400, E + 900, N + 100, 400] },
    { cls: 'path1', points: [E + 100, N + 800, 400, E + 900, N + 800, 400] },
  ],
  exits: [{ kind: 'exit', number: '42', name: 'Testville', e: E + 600, n: N + 110 }],
  localities: [{ name: 'Testville', ring: [[E + 150, N + 450], [E + 950, N + 450], [E + 950, N + 950], [E + 150, N + 950]] }],
};
const built = buildAddressTiles(input, { originE: E, originN: N + 1000, size: 1000 }, { minE: E, minN: N, maxE: E + 1000, maxN: N + 1000 }, origin);
const tiles: AddressTile[] = [...built.values()].map((t) => decodeAddressTile(JSON.parse(JSON.stringify(t.tile))));

describe('a pasted position', () => {
  const full = { e: 2600120, n: 1200340, above: 20, heading: 107 };

  it('reads a link of the viewer, alone or in a text, also with encoded commas and other options', () => {
    assert.deepEqual(parsePosition('https://localhost:5181/?at=2600120,1200340,20,107'), full);
    assert.deepEqual(parsePosition('https://example.test/play?quality=low&at=2600120%2C1200340%2C20%2C107&roads=0#x'), full);
    assert.deepEqual(parsePosition('look here (https://example.test/?at=2600120,1200340,20,107).'), full);
    assert.deepEqual(parsePosition('https://example.test/?at=2600120,1200340,20,%2B467'), full);
  });

  it('reads back what the copy button writes', () => {
    const origin = { e0: 2600000, n0: 1200000 };
    const text = positionText(origin, { x: 120, z: -340, y: 560, aboveGround: 20, yaw: yawOf(107) }, 'https://example.test/');
    assert.deepEqual(parsePosition(text), full);
    assert.equal(headingOf(yawOf(107)), 107);
  });

  it('reads only the numbers: two, three or four, with spaces and apostrophes', () => {
    assert.deepEqual(parsePosition('2600120,1200340,20,107'), full);
    assert.deepEqual(parsePosition('2600120,1200340,20'), { e: 2600120, n: 1200340, above: 20 });
    assert.deepEqual(parsePosition(' 2600120, 1200340 '), { e: 2600120, n: 1200340 });
    assert.deepEqual(parsePosition("2'600'120.5 1’200’340"), { e: 2600120.5, n: 1200340 });
    assert.deepEqual(parsePosition('2.60012e6,1.20034e6'), { e: 2600120, n: 1200340 });
    assert.deepEqual(parsePosition('?at=2600120,1200340,.5,90'), { e: 2600120, n: 1200340, above: 0.5, heading: 90 });
    // a world with its own frame may have small or negative numbers
    assert.deepEqual(parsePosition('-1200,350'), { e: -1200, n: 350 });
  });

  it('leaves names and unfinished input to the search by name', () => {
    for (const text of ['', '2600120', '2600120,', '12,,5', 'Dorfstrasse 12, 3000', 'Station 4', '12 34th Street', '2,600,120 1,200,340', `2600120,1200340,20,${'9'.repeat(310)}`, 'https://example.test/?at=', 'https://example.test/?at=here,there', 'https://example.test/?race=1,2', 'https://example.test/?at=2600120,1200340,20,bad']) assert.equal(parsePosition(text), undefined, text);
  });
});

describe('a position on a map', () => {
  const swiss = { e0: 2600000, n0: 1200000 };
  /** A map of 10 km around its origin. */
  const around = (x: number, z: number) => (Math.hypot(x, z) < 5000 ? ('here' as const) : ('none' as const));
  const at = (text: string, frame: Parameters<typeof findPosition>[1] = { origin: swiss, mapAt: around }) => {
    const p = findPosition(text, frame);
    return p && { x: Math.round(p.x), z: Math.round(p.z), degrees: p.degrees, map: p.map };
  };

  it('is east and north, with a comma, a comma and a space, or a space', () => {
    for (const text of ['2600120,1200340', '2600120, 1200340', '2600120 1200340']) assert.deepEqual(at(text), { x: 120, z: -340, degrees: false, map: 'here' }, text);
    assert.deepEqual(findPosition('https://example.test/?at=2600120,1200340,20,90', { origin: swiss, mapAt: around })?.arrival, { above: 20, yaw: yawOf(90) });
  });

  it('is latitude and longitude, in this order, in the same three ways', () => {
    const { lat, lon } = LV95.toWgs84({ e: 2600120, n: 1200340 });
    for (const sep of [',', ', ', ' ']) {
      const text = `${lat.toFixed(6)}${sep}${lon.toFixed(6)}`;
      const p = at(text)!;
      assert.ok(p.degrees && p.map === 'here' && Math.hypot(p.x - 120, p.z + 340) < 3, `${text}: ${JSON.stringify(p)}`);
    }
    assert.equal(at('46.9,7.4', { origin: swiss, mapAt: () => 'none' })?.degrees, true, 'without a map there, it is still the place that was meant');
    assert.equal(at(`${lat},${lon}`, { origin: swiss, mapAt: (x, z) => (around(x, z) === 'here' ? 'far' : 'none') })?.map, 'far');
  });

  it('on a map with its own frame: latitude and longitude there, and small numbers where they lie on the map', () => {
    const frame = { kind: 'tmerc', lat0: 40, lon0: -30, e0: 5_500_000, n0: 5_200_000 } as const;
    const origin = { e0: frame.e0, n0: frame.n0 };
    const { lat, lon } = tmercConverter(frame).toWgs84({ e: 5_500_300, n: 5_200_200 });
    assert.deepEqual(at(`${lat.toFixed(7)} ${lon.toFixed(7)}`, { origin, projection: frame, mapAt: around }), { x: 300, z: -200, degrees: true, map: 'here' });
    // a frame that counts from 0: 40.5 m east and 30.2 m north lie on its map
    const small = { ...frame, e0: 0, n0: 0 };
    assert.deepEqual(at('40.5, 30.2', { origin: { e0: 0, n0: 0 }, projection: small, mapAt: around }), { x: 41, z: -30, degrees: false, map: 'here' });
    assert.deepEqual(at(`${lat.toFixed(7)}, ${lon.toFixed(7)}`, { origin: { e0: 0, n0: 0 }, projection: small, mapAt: (x, z) => (x > 100 && z < -100 ? around(x, z) : 'none') }), { x: 300, z: -200, degrees: true, map: 'here' });
  });

  it('takes whole degrees too', () => {
    const { e, n } = LV95.fromWgs84({ lat: 47, lon: 8 });
    const origin = { e0: Math.round(e), n0: Math.round(n) };
    for (const text of ['47, 8', '47 8']) assert.deepEqual(at(text, { origin, mapAt: around }), { x: 0, z: 0, degrees: true, map: 'here' }, text);
    assert.equal(at('12 34')?.map, 'none');
  });

  it('on both sides of the 180th meridian', () => {
    const projection = { kind: 'tmerc', lat0: -17, lon0: 180, e0: 5_500_000, n0: 5_200_000 } as const;
    const frame = { origin: { e0: projection.e0, n0: projection.n0 }, projection, mapAt: around };
    for (const x of [-300, 300]) {
      const { lat, lon } = tmercConverter(projection).toWgs84({ e: projection.e0 + x, n: projection.n0 });
      for (const same of [lon, lon > 180 ? lon - 360 : lon]) if (same <= 180) assert.deepEqual({ ...at(`${lat.toFixed(7)}, ${same.toFixed(7)}`, frame), z: 0 }, { x, z: 0, degrees: true, map: 'here' });
    }
  });

  it('is not latitude and longitude: a link, three numbers, more than 90° and the other side of the earth', () => {
    for (const text of ['https://example.test/?at=46.95,7.44', '46.95, 7.44, 20', '95.5, 7.44', '46.95, 190.5', '-46.95, -172.56', '-33.9, 151.2', '0.5, 90.5']) {
      const p = at(text);
      assert.equal(p?.map, 'none', text);
      assert.equal(p?.degrees, false, text);
    }
    assert.equal(at('Station 4'), undefined);
  });
});

describe('the location line', () => {
  it('names the street with the nearest number on it, postcode and locality', () => {
    assert.equal(describeLocation(tiles, where(E + 210, N + 502)).text, 'Invented Lane 3, 9999 Testville');
    assert.equal(describeLocation(tiles, where(E + 255, N + 502)).text, 'Invented Lane 5, 9999 Testville');
  });

  it('takes the number from the street one is on, not from a nearer address on another street', () => {
    // 8 m from Side Alley 1, 19 m from Invented Lane 3, but on Invented Lane
    assert.equal(describeLocation(tiles, where(E + 215, N + 504)).text, 'Invented Lane 3, 9999 Testville');
    assert.equal(describeLocation(tiles, where(E + 201, N + 540)).text, 'Side Alley 1, 9999 Testville');
    // Side Alley's only number is more than 80 m away
    assert.equal(describeLocation(tiles, where(E + 201, N + 650)).text, 'Side Alley, Testville');
  });

  it('names the street and the locality where no house is near', () => {
    assert.equal(describeLocation(tiles, where(E + 800, N + 502)).text, 'Invented Lane, Testville');
  });

  it('names a numbered road without a name by its number', () => {
    assert.equal(describeLocation(tiles, where(E + 500, N + 305)).text, 'Road 12');
  });

  it('names the motorway by its numbers and the exit when near one', () => {
    assert.equal(describeLocation(tiles, where(E + 500, N + 104, { driving: true })).text, 'A9 · E99 · exit 42 Testville');
    assert.equal(describeLocation(tiles, where(E + 900, N + 104, { driving: true })).text, 'A9 · E99 · exit 42 Testville');
  });

  it('off the roads: the nearest address, else the locality, else nothing', () => {
    assert.equal(describeLocation(tiles, where(E + 690, N + 170)).text, 'Far Farm Road 90, 9999 Testville');
    assert.equal(describeLocation(tiles, where(E + 600, N + 650)).text, 'Testville');
    assert.equal(describeLocation(tiles, where(E + 500, N + 200)).text, '');
    // on an unnamed path: the locality
    assert.equal(describeLocation(tiles, where(E + 500, N + 801)).text, 'Testville');
  });

  it('only the locality high above the ground', () => {
    assert.equal(describeLocation(tiles, where(E + 210, N + 502, { aboveGround: 300 })).text, 'Testville');
  });

  it('keeps the road one is on while it is nearly as near as another', () => {
    const at = where(E + 203, N + 503);
    const first = describeLocation(tiles, at);
    assert.ok(first.text.startsWith('Invented Lane'));
    // 2 m from Side Alley, 3 m from Invented Lane: Invented Lane is kept
    assert.ok(describeLocation(tiles, where(E + 202, N + 503), first.road).text.startsWith('Invented Lane'));
    assert.ok(describeLocation(tiles, where(E + 202, N + 503)).text.startsWith('Side Alley'));
  });
});

describe('loading and debouncing', () => {
  it('loads the tiles around the player on demand and changes the line only when it holds', async () => {
    const manifest: AddressManifest = { files: 'nav/address/{x}_{y}.json', size: 1000, originX: E - origin.e0, originZ: origin.n0 - (N + 1000), tiles: [[0, 0]], counts: { addresses: 0, roads: 0, exits: 0, localities: 0 } };
    const urls: string[] = [];
    const loader = new AddressTiles(manifest, {
      fetch: async (file) => {
        urls.push(file);
        return jsonBytes(built.get('0_0')!.tile);
      },
    });
    const p = where(E + 210, N + 502);
    assert.deepEqual(loader.near(p.x, p.z, 600), []);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(urls, ['nav/address/0_0.json']);
    assert.equal(loader.near(p.x, p.z, 600).length, 1);
    const tracker = new LocationTracker(loader);
    assert.equal(tracker.update(0, p), false, 'a new line is a candidate first');
    assert.equal(tracker.update(100, p), false, 'too soon');
    assert.equal(tracker.update(300, p), true);
    assert.equal(tracker.text, 'Invented Lane 3, 9999 Testville');
    // one look elsewhere is not enough to change it
    assert.equal(tracker.update(600, where(E + 800, N + 502)), false);
    assert.equal(tracker.update(900, p), false);
    assert.equal(tracker.text, 'Invented Lane 3, 9999 Testville');
    assert.equal(urls.length, 1);
  });
});
