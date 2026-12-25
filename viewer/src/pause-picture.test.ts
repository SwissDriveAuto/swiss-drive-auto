import assert from 'node:assert/strict';
import test from 'node:test';
import { CANVAS_PIXELS, drawMarks, PICTURE_FORMATS, pictureFov, pictureFrame, pictureMarks, pictureName, pictureSize, type PictureFormat, type Size } from './pause-picture.ts';

const LIMITS = { side: 16384, pixels: CANVAS_PIXELS };
const HD = { width: 1920, height: 1080 };
const size = (f: PictureFormat, window: Size, ratio = 1, limits = LIMITS) => {
  const { width, height } = pictureSize(f, window, ratio, limits);
  return `${width}x${height}`;
};

test('the size of each format: that of the networks, or the whole multiple that is as fine as the screen', () => {
  assert.deepEqual(PICTURE_FORMATS.map((f) => size(f, HD)), ['1920x1080', '2400x1260', '1080x1080', '1080x1920']);
  assert.deepEqual(PICTURE_FORMATS.map((f) => size(f, { width: 1200, height: 640 })), ['1200x640', '1200x630', '1080x1080', '1080x1920']);
  assert.deepEqual(PICTURE_FORMATS.map((f) => size(f, HD, 2)), ['3840x2160', '4800x2520', '2160x2160', '2160x3840'], 'a 4K screen');
  assert.equal(size('screen', { width: 393, height: 852 }, 2.75), '1081x2343', 'a phone');
});

test('a picture is never over the limits of the device, and keeps its shape', () => {
  assert.equal(size('1.91:1', HD, 2, { side: 4096, pixels: CANVAS_PIXELS }), '3600x1890', 'a smaller multiple first');
  assert.equal(size('9:16', HD, 2, { side: 1000, pixels: CANVAS_PIXELS }), '562x1000');
  for (const f of PICTURE_FORMATS)
    for (const pixels of [CANVAS_PIXELS, 1e6, 2e5]) {
      const window = { width: 5120, height: 2880 };
      const s = pictureSize(f, window, 2, { side: 8192, pixels });
      assert.ok(s.width * s.height <= pixels && Math.max(s.width, s.height) <= 8192, `${f} ${s.width}x${s.height}`);
      const frame = pictureFrame(f, window);
      assert.ok(Math.abs(s.width / s.height - frame.width / frame.height) < 0.01, f);
    }
});

test('the frame is inside the window and touches two sides, and the angle of the picture is that of the frame', () => {
  for (const window of [HD, { width: 393, height: 852 }, { width: 1000, height: 1000 }])
    for (const f of PICTURE_FORMATS) {
      const frame = pictureFrame(f, window);
      assert.ok(frame.width <= window.width + 1e-9 && frame.height <= window.height + 1e-9);
      assert.ok(Math.abs(frame.width - window.width) < 1e-9 || Math.abs(frame.height - window.height) < 1e-9, f);
      const half = (fov: number) => Math.tan((fov * Math.PI) / 360);
      assert.ok(Math.abs(half(pictureFov(f, 70, window)) / half(70) - frame.height / window.height) < 1e-9, f);
    }
  assert.equal(pictureFov('screen', 70, HD), 70, 'the very same number');
});

/** Letters of about the width of a sans-serif. */
const widthOf = (text: string) => text.length * 0.56;
const CREDITS = ['© swisstopo', '© OpenStreetMap (openstreetmap.org/copyright)', 'Contains modified Copernicus Sentinel data 2024'];

test('the credits have a new line between two sources, and inside one only when it is too long', () => {
  const lines = (size: Size, credits: string[]) => pictureMarks(size, undefined, credits, widthOf).credits!.lines;
  assert.deepEqual(lines({ width: 2400, height: 1260 }, CREDITS.slice(0, 2)), ['© swisstopo · © OpenStreetMap (openstreetmap.org/copyright)']);
  const tall = pictureMarks({ width: 1080, height: 1920 }, undefined, CREDITS.slice(0, 2), widthOf).credits!;
  assert.deepEqual(tall.lines, CREDITS.slice(0, 2));
  const long = 'a notice of a source that has many more words in it than one line of a tall picture can ever have';
  assert.ok(lines({ width: 1080, height: 1920 }, [long]).length > 1);
  assert.equal(lines({ width: 1080, height: 1920 }, [long]).join(' '), long);
  // many sources: smaller letters, still readable
  assert.ok(pictureMarks({ width: 1080, height: 1920 }, undefined, [...CREDITS, long], widthOf).credits!.font >= tall.font * 0.79);
});

test('the logo and the credits are inside every picture and never meet', () => {
  for (const logo of [{ width: 240, height: 120 }, { width: 100, height: 160 }, { width: 2000, height: 100 }])
    for (const s of [HD, { width: 2400, height: 1260 }, { width: 1080, height: 1080 }, { width: 1080, height: 1920 }, { width: 393, height: 852 }]) {
      const { logo: at, credits } = pictureMarks(s, logo, CREDITS, widthOf);
      assert.ok(at && credits);
      assert.ok(at.x > 0 && at.y > 0 && at.y + at.height < s.height);
      assert.ok(Math.abs(at.width / at.height - logo.width / logo.height) < logo.width / logo.height / 20, 'not stretched');
      assert.equal(credits.lines.join(' ').replaceAll(' · ', ' '), CREDITS.join(' '), 'nothing is lost');
      for (const line of credits.lines) assert.ok(at.x + at.width < credits.x - credits.font * widthOf(line), `apart in ${s.width}x${s.height}`);
      assert.ok(credits.x < s.width && credits.y < s.height && credits.font >= Math.min(s.width, s.height) * 0.016);
    }
  assert.deepEqual(pictureMarks(HD, undefined, [], widthOf), {}, 'without a logo and without sources there is nothing');
});

test('the marks: the logo, then the credits in white with a dark edge', () => {
  const calls: string[] = [];
  const pen = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    measureText: () => ({ width: 2400 }),
    drawImage: () => calls.push('logo'),
    strokeText: (text: string) => calls.push(`edge ${text}`),
    fillText: (text: string) => calls.push(`text ${text}`),
  } as unknown as CanvasRenderingContext2D;
  drawMarks(pen, HD, { image: {} as CanvasImageSource, size: { width: 10, height: 10 } }, ['© A']);
  assert.deepEqual(calls, ['save', 'logo', 'edge © A', 'text © A', 'restore']);
  calls.length = 0;
  drawMarks(pen, HD, undefined, []);
  assert.deepEqual(calls, ['save', 'restore']);
});

test('the name of the file', () => {
  const now = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(pictureName('Swiss Drive Auto', { width: 1080, height: 1920 }, now), 'swiss-drive-auto-20260102-030405-1080x1920.png');
  assert.equal(pictureName('Éxample: Drive!', { width: 1, height: 2 }, now), 'example-drive-20260102-030405-1x2.png');
  assert.equal(pictureName('…', { width: 1, height: 2 }, now), 'picture-20260102-030405-1x2.png');
});
