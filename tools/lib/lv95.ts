/**
 * Approximate conversion between WGS84 and Swiss LV95 (EPSG:2056), using the
 * swisstopo polynomial formulas. Accurate to about one metre, which is enough
 * for building query bounding boxes. Not for survey-grade work.
 */

export interface Lv95 {
  e: number;
  n: number;
}

export interface Wgs84 {
  lon: number;
  lat: number;
}

export function wgs84ToLv95({ lon, lat }: Wgs84): Lv95 {
  const phi = (lat * 3600 - 169028.66) / 10000;
  const lam = (lon * 3600 - 26782.5) / 10000;
  const e =
    2600072.37 +
    211455.93 * lam -
    10938.51 * lam * phi -
    0.36 * lam * phi ** 2 -
    44.54 * lam ** 3;
  const n =
    1200147.07 +
    308807.95 * phi +
    3745.25 * lam ** 2 +
    76.63 * phi ** 2 -
    194.56 * lam ** 2 * phi +
    119.79 * phi ** 3;
  return { e, n };
}

export function lv95ToWgs84({ e, n }: Lv95): Wgs84 {
  const y = (e - 2600000) / 1e6;
  const x = (n - 1200000) / 1e6;
  const lam = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x ** 2 - 0.0436 * y ** 3;
  const phi =
    16.9023892 + 3.238272 * x - 0.270978 * y ** 2 - 0.002528 * x ** 2 - 0.0447 * y ** 2 * x - 0.014 * x ** 3;
  return { lon: (lam * 100) / 36, lat: (phi * 100) / 36 };
}
