import assert from 'node:assert/strict';
import test from 'node:test';
import { CANVAS_PIXELS, logoPlace, otherShape, PICTURE_FORMATS, pictureFov, pictureFrame, pictureName, pictureSize, type PictureFormat, type Size, windowFov } from './pause-picture.ts';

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

test('the logo is at the bottom left inside every picture, and not stretched', () => {
  for (const logo of [{ width: 240, height: 120 }, { width: 100, height: 160 }, { width: 2000, height: 100 }])
    for (const s of [HD, { width: 2400, height: 1260 }, { width: 1080, height: 1080 }, { width: 1080, height: 1920 }, { width: 393, height: 852 }]) {
      const at = logoPlace(s, logo);
      assert.ok(at.x > 0 && at.y > s.height / 2 && at.y + at.height < s.height && at.x + at.width < s.width / 2, `${s.width}x${s.height}`);
      assert.ok(Math.abs(at.width / at.height - logo.width / logo.height) < 1e-6, 'not stretched');
    }
});

test('the name of the file', () => {
  const now = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(pictureName('Swiss Drive Auto', { width: 1080, height: 1920 }, now), 'swiss-drive-auto-20260102-030405-1080x1920.png');
  assert.equal(pictureName('Éxample: Drive!', { width: 1, height: 2 }, now), 'example-drive-20260102-030405-1x2.png');
  assert.equal(pictureName('…', { width: 1, height: 2 }, now), 'picture-20260102-030405-1x2.png');
});

test('an opened picture: the angle of the window that shows its frame, also in a window of another shape', () => {
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a}, not ${b}`);
  const phone = { width: 393, height: 852 };
  for (const window of [HD, phone])
    for (const format of PICTURE_FORMATS) {
      const screen = otherShape({ format, ...HD }, window);
      assert.equal(screen, format === 'screen' && window === phone ? 1920 / 1080 : undefined, format);
      near(pictureFov(format, windowFov(format, 50, window, screen), window, screen), 50, format);
    }
  assert.equal(windowFov('screen', 50, HD), 50, 'the very same number');
  assert.equal(otherShape({ format: 'screen', width: 1279, height: 720 }, HD), undefined, 'rounded to pixels');
  const frame = pictureFrame('screen', phone, 16 / 9);
  near(frame.width / frame.height, 16 / 9, 'its shape');
  const s = pictureSize('screen', phone, 2, LIMITS, 16 / 9);
  assert.ok(Math.abs(s.width / s.height - 16 / 9) < 0.01);
});
