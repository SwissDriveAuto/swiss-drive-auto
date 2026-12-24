/** Small pictures for the walls and roofs of the landmarks: grey, so the colour of a shape's corners tints them; made here, so they are free. */
import { deflateSync, crc32 } from 'node:zlib';

/** The same numbers on every computer. */
function random(seed) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A grey PNG, square or `height` high: `pixel` from 0 to 1, row by row. */
export function png(size, pixel, height = size) {
  const rows = Buffer.alloc(height * (size + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < size; x++) rows[y * (size + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(pixel[y * size + x] * 255)));
  const chunk = (type, data) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 0, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}

/** Rows of stones that go on over the edges of the picture. `rows`: the height of each row, px (their sum is the size). */
function courses(size, rows, width, seed, { joint, tone, jointTone, lean = 0 }) {
  const rand = random(seed);
  const out = new Float32Array(size * size);
  let top = 0;
  for (const h of rows) {
    const stones = [];
    let x = Math.floor(rand() * width[1]);
    const start = x;
    while (x < start + size) {
      let w = Math.round(width[0] + rand() * (width[1] - width[0]));
      if (start + size - x - w < width[0]) w = start + size - x;
      stones.push({ x, w, tone: tone[0] + rand() * (tone[1] - tone[0]), dy: Math.round((rand() - 0.5) * joint * 2) });
      x += w;
    }
    for (const s of stones)
      for (let y = 0; y < h; y++)
        for (let k = 0; k < s.w; k++) {
          const edge = Math.min(k, s.w - 1 - k, y + s.dy, h - 1 - y);
          const grain = (rand() - 0.5) * 0.1;
          const v = edge < joint * (0.6 + 0.8 * rand()) ? jointTone + grain : s.tone + grain + lean * (y / h - 0.5) - (edge < joint * 2 ? 0.06 : 0);
          out[((top + y) % size) * size + ((s.x + k) % size)] = v;
        }
    top += h;
  }
  return out;
}

/** Rows of random heights that fill the picture. */
function rowsOf(size, low, high, seed) {
  const rand = random(seed);
  const rows = [];
  let left = size;
  while (left > 0) {
    let h = Math.round(low + rand() * (high - low));
    if (left - h < low) h = left;
    rows.push(h);
    left -= h;
  }
  return rows;
}

/** Walls of rough stones in rows: 4 m. */
export const STONE = { metres: 4, image: () => png(512, courses(512, rowsOf(512, 12, 30, 7), [18, 78], 11, { joint: 1.6, tone: [0.82, 1], jointTone: 0.7 })) };
/** Roofs of stone slabs that lie over each other: 3 m. */
export const SLABS = { metres: 3, image: () => png(256, courses(256, rowsOf(256, 13, 20, 3), [18, 48], 5, { joint: 1, tone: [0.8, 1], jointTone: 0.62, lean: 0.12 })) };
/** Roofs of round clay tiles: 2 m, 10 tiles across and 6 rows. */
export const TILES = {
  metres: 2,
  image: () => {
    const size = 256;
    const rand = random(9);
    const tones = Array.from({ length: 60 }, () => 0.8 + 0.2 * rand());
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const [u, v] = [(x / size) * 10, (y / size) * 6];
        const round = Math.sin((u % 1) * Math.PI);
        out[y * size + x] = tones[Math.floor(v) * 10 + Math.floor(u)] * (0.55 + 0.45 * Math.sqrt(round)) * (v % 1 > 0.9 ? 0.72 : 1) + (rand() - 0.5) * 0.05;
      }
    return png(size, out);
  },
};
