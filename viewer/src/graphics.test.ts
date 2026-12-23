import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DETAIL_CHOICES, DETAIL_OFF, detailLevel, deviceQuality, nextQuality, parseQuality, QUALITY_SETTINGS, shadowDistance, sunDirection } from './graphics.ts';

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

describe('the quality of a first start', () => {
  const touch = (width: number, height: number) => deviceQuality({ coarsePointer: true, width, height });

  it('is the lowest on a phone, however it is held', () => {
    assert.equal(touch(360, 640), 'lowest');
    assert.equal(touch(844, 390), 'lowest');
    assert.equal(touch(599, 960), 'lowest');
  });

  it('is the default on a tablet and on a touch desktop', () => {
    assert.equal(touch(600, 960), 'high');
    assert.equal(touch(1180, 820), 'high');
    assert.equal(touch(1920, 1080), 'high');
  });

  it('is the default with a mouse, whatever the size', () => {
    assert.equal(deviceQuality({ coarsePointer: false, width: 390, height: 844 }), 'high');
  });
});

describe('quality option', () => {
  it('parses the URL value', () => {
    assert.equal(parseQuality('low'), 'low');
    assert.equal(parseQuality(' Medium '), 'medium');
    assert.equal(parseQuality('HIGH'), 'high');
  });

  it('falls back for a missing or unknown value', () => {
    assert.equal(parseQuality(null), 'high');
    assert.equal(parseQuality(undefined, 'low'), 'low');
    assert.equal(parseQuality('ultra', 'medium'), 'medium');
    assert.equal(parseQuality(''), 'high');
  });

  it('cycles low, medium, high', () => {
    assert.equal(nextQuality('low'), 'medium');
    assert.equal(nextQuality('medium'), 'high');
    assert.equal(nextQuality('high'), 'lowest');
    assert.equal(nextQuality('lowest'), 'low');
    assert.equal(parseQuality('Lowest'), 'lowest');
  });

  it('keeps low as the old look without shadows', () => {
    assert.equal(QUALITY_SETTINGS.low.shadows, false);
    assert.equal(QUALITY_SETTINGS.low.atmosphere, false);
    assert.ok(QUALITY_SETTINGS.high.shadowMapSize > QUALITY_SETTINGS.medium.shadowMapSize);
  });
});

describe('detail levels', () => {
  it('follow the quality level by default, or what a kind has there', () => {
    assert.equal(detailLevel(0, 'medium'), 'medium');
    assert.equal(detailLevel(0, 'low', false, { low: 'off' }), 'off');
    assert.equal(detailLevel(0, 'high', false, { low: 'off' }), 'high');
  });

  it('take the chosen level at every quality, and off last', () => {
    assert.equal(DETAIL_CHOICES[DETAIL_OFF], 'off');
    assert.equal(detailLevel(DETAIL_CHOICES.indexOf('lowest'), 'high'), 'lowest');
    assert.equal(detailLevel(DETAIL_CHOICES.indexOf('high'), 'lowest', false, { lowest: 'off' }), 'high');
    assert.equal(detailLevel(DETAIL_OFF, 'high'), 'off');
    assert.equal(detailLevel(99, 'medium'), 'medium');
  });

  it('go no higher than the quality in a WebXR session', () => {
    assert.equal(detailLevel(DETAIL_CHOICES.indexOf('high'), 'low', true), 'low');
    assert.equal(detailLevel(DETAIL_CHOICES.indexOf('high'), 'low', true, { low: 'off' }), 'off');
    assert.equal(detailLevel(DETAIL_CHOICES.indexOf('lowest'), 'low', true), 'lowest');
    assert.equal(detailLevel(DETAIL_OFF, 'low', true), 'off');
  });
});

describe('sun direction', () => {
  it('points up at the zenith', () => {
    const d = sunDirection(123, 90);
    close(d.x, 0);
    close(d.y, 1);
    close(d.z, 0);
  });

  it('uses compass bearings in the world frame (x east, z south)', () => {
    const south = sunDirection(180, 0);
    close(south.x, 0);
    close(south.z, 1);
    const east = sunDirection(90, 0);
    close(east.x, 1);
    close(east.z, 0);
    const north = sunDirection(0, 0);
    close(north.z, -1);
  });

  it('is a unit vector with the given elevation', () => {
    const d = sunDirection(130, 48);
    close(Math.hypot(d.x, d.y, d.z), 1);
    close(Math.asin(d.y), (48 * Math.PI) / 180);
    // south-east: east and south both positive
    assert.ok(d.x > 0 && d.z > 0);
  });
});

describe('shadow distance', () => {
  const high = QUALITY_SETTINGS.high;

  it('is zero without shadows', () => {
    assert.equal(shadowDistance(QUALITY_SETTINGS.low, 100), 0);
  });

  it('stays at the near distance on foot, driving and in low flight', () => {
    for (const h of [-5, 0, 1.6, 3, high.shadowNear / 4]) assert.equal(shadowDistance(high, h), high.shadowNear);
  });

  it('grows with the height in steps and covers four times the height', () => {
    const d = shadowDistance(high, 150);
    assert.ok(d >= 600, `${d}`);
    assert.ok(d < 600 * 2 ** 0.25 + 1e-9, `${d}`);
    // a small height change keeps the same distance (stable cascades)
    assert.equal(shadowDistance(high, 148), d);
    assert.equal(shadowDistance(high, 145), d);
  });

  it('never decreases with the height and stops at the far limit', () => {
    let last = 0;
    for (let h = 0; h < 2000; h += 7) {
      const d = shadowDistance(high, h);
      assert.ok(d >= last);
      last = d;
    }
    assert.equal(last, high.shadowFar);
  });
});
