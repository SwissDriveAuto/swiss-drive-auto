/**
 * Takes the shapes of single buildings out of a sheet of swissBUILDINGS3D 3.0 (CityGML, swisstopo open data), so that the
 * scripts beside this one run without the sheet:
 *
 *   unzip -p <sheet>.citygml.zip | node tools/object/landmarks/extract.mjs <east> <north> <id> [<id> …] > tools/object/landmarks/shapes/<landmark>.json
 *
 * `east north`: the point (LV95) that becomes 0 / 0 of the shapes. Coordinates are whole centimetres: east, north, height (LN02).
 */
import { createInterface } from 'node:readline';

const [east, north, ...ids] = process.argv.slice(2);
const origin = [Number(east), Number(north), 0];
const wanted = new Set(ids);
const bodies = new Map();
let body;
let polygon;
for await (const line of createInterface({ input: process.stdin })) {
  const start = /<bldg:Building(?:Part)? gml:id="([^"]+)"/.exec(line);
  if (start && wanted.has(start[1])) bodies.set(start[1], (body = []));
  if (!body) continue;
  if (line.includes('</bldg:Building>')) body = undefined;
  else if (line.includes('<gml:Polygon')) polygon = [];
  else if (line.includes('</gml:Polygon>')) body.push(polygon);
  const list = /<gml:posList[^>]*>([^<]+)</.exec(line);
  if (!list) continue;
  const v = list[1].trim().split(/\s+/).map((n, i) => Math.round((Number(n) - origin[i % 3]) * 100));
  // (the last point of a ring repeats the first)
  polygon.push(v.slice(0, -3));
}
for (const id of ids) if (!bodies.get(id)?.length) throw new Error(`${id}: not in the sheet`);
const lines = [...bodies].map(([id, polygons]) => `${JSON.stringify(id)}: [\n${[...new Set(polygons.map((p) => JSON.stringify(p)))].join(',\n')}\n]`);
process.stdout.write(`{ "origin": ${JSON.stringify(origin.slice(0, 2))}, "bodies": {\n${lines.join(',\n')}\n} }\n`);
