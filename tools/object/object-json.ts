/** The rules for the fields of `object.json`. Browser-safe. */
import { isSlug } from '../lib/slug.ts';
import { checkGarage } from './garage.ts';
import { isAt, isAtNear, isPlaceMap, metresBetween, placeAt, type PlaceMap } from './place.ts';
import { isNum, isObj, textOf, type Findings, type Rule } from './report.ts';
import { HEIGHTS, isCollisionShape, isKind, isNamedMeasure, isVehicleType, KINDS, LICENCES, LICENCE_TXT, MAX_REPLACED, MAX_SHAPES, MAX_SIDE, MAX_TEXT, OBJECT_FIELDS, OBJECT_FORMAT, OBJECT_JSON, OBJECT_VERSION, OWN_WORK, REALITY_KINDS, REALITY_WORDS, SOURCE_USES, VEHICLES, type ObjectFile, type RealityWord } from './standard.ts';

const list = (ids: readonly string[]): string => ids.join(', ');
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(v);
const isPair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => isNum(n));

function webAddress(v: unknown): URL | undefined {
  if (!isText(v, MAX_TEXT.url)) return undefined;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Google's maps, Street View and Earth: not allowed as a source (AGENTS.md §3). */
const isGoogleMap = (u: URL): boolean =>
  /(^|\.)(maps|earth)\.google\.[a-z.]+$/.test(u.hostname) || u.hostname === 'maps.app.goo.gl' || (/(^|\.)(google\.[a-z.]+|goo\.gl)$/.test(u.hostname) && /^\/(maps|earth|streetview)(\/|$)/.test(u.pathname));

/** The object, when every field is right. `anyGround`: a made-up building may stand on free ground too (a host decides that for its own game; the standard does not allow it). */
export function checkObjectJson(json: unknown, hasLicenceText: boolean, out: Findings, anyGround = false): ObjectFile | undefined {
  const before = out.problems.length;
  const bad = (rule: Rule, field: string, problem: string, fix: string): void => out.problem(rule, `${OBJECT_JSON}: ${field}`, problem, fix);
  if (!isObj(json)) {
    out.problem('json', OBJECT_JSON, 'it is not a list of fields', 'Start with { and end with }, as in the example.');
    return undefined;
  }
  const o = json;
  if (o.format !== OBJECT_FORMAT || o.version !== OBJECT_VERSION) bad('format', 'format, version', 'not the format that this check knows', `Write "format": "${OBJECT_FORMAT}" and "version": ${OBJECT_VERSION}.`);
  if (typeof o.id !== 'string' || !isSlug(o.id)) bad('id', 'id', 'not an id', 'Use only a to z, 0 to 9 and single dashes, at most 64, for example "wooden-fountain".');
  if (!isKind(o.kind)) bad('kind', 'kind', `"${textOf(o.kind)}" is not a kind that this check knows`, `Use one of: ${list(Object.keys(KINDS))}.`);
  if (!isText(o.name, MAX_TEXT.name)) bad('name', 'name', 'no name', `Write what it is, in at most ${MAX_TEXT.name} characters.`);
  if (!isText(o.author, MAX_TEXT.author)) bad('author', 'author', 'no author', 'Write the name that the credits show. It is public, and it can be an invented one.');

  const side = (v: unknown): v is number => isNum(v, 0.01, MAX_SIDE);
  if (!isObj(o.size) || !side(o.size.width) || !side(o.size.length) || !side(o.size.height)) bad('size', 'size', `not three numbers from 0.01 to ${MAX_SIDE}`, 'Write { "width": 2, "length": 1, "height": 1.5 } in metres.');

  checkLicence(o, hasLicenceText, bad);

  if (typeof o.real !== 'boolean') bad('real', 'real', 'not true or false', 'Write true when it looks like one that really stands somewhere, false when you invented it.');
  if (o.place !== undefined && o.kind !== 'vehicle') checkPlace(o, bad);
  if (o.reality !== undefined) checkReality(o, bad, out, anyGround);
  if (o.kind === 'vehicle') checkVehicleFields(o, bad);
  else {
    checkCollision(o, bad);
    if (o.vehicle !== undefined) bad('vehicle', 'vehicle', 'only the kind "vehicle" has it', 'Remove it, or write "kind": "vehicle".');
  }
  if (o.garage !== undefined) checkGarage(o, bad);
  for (const field of Object.keys(o)) if (!OBJECT_FIELDS.includes(field)) out.note('json', `${OBJECT_JSON}: ${field}`, 'this check does not know the field and ignores it', 'Look for a typing mistake.');
  return out.problems.length === before ? (o as unknown as ObjectFile) : undefined;
}

type Bad = (rule: Rule, field: string, problem: string, fix: string) => void;

function checkLicence(o: Record<string, unknown>, hasLicenceText: boolean, bad: Bad): void {
  const licenceOf = (v: unknown) => (typeof v === 'string' && Object.hasOwn(LICENCES, v) ? LICENCES[v] : undefined);
  const forModels = (id: string): boolean => !LICENCES[id]!.data;
  const mine = licenceOf(o.licence);
  if (!mine || mine.data) bad('licence', 'licence', `"${textOf(o.licence)}" is not a licence that fits`, `For your own work use ${OWN_WORK.join(' or ')}. For a changed open model, its licence: ${list(Object.keys(LICENCES).filter(forModels))}. Others (no derivatives, no licence) do not fit.`);
  if (!Array.isArray(o.sources) || o.sources.length > 50) return bad('sources', 'sources', 'not a list of at most 50', 'Write [] when you used no source.');
  const taken: string[] = [];
  let whole = true;
  o.sources.forEach((s: unknown, i) => {
    const field = `sources[${i}]`;
    const wrong = (problem: string, fix: string): void => {
      whole = false;
      bad('sources', field, problem, fix);
    };
    if (!isObj(s) || !(SOURCE_USES as readonly unknown[]).includes(s.use)) return wrong('it does not say what it was used for', `Write "use" with one of: ${list(SOURCE_USES)}.`);
    if (!isText(s.title, MAX_TEXT.title)) wrong('no title', 'Write what it is, for example "My own photos" or the name of the model.');
    const url = webAddress(s.url);
    if (s.url !== undefined && !url) wrong('the url is not a web address', 'Copy the address from your browser. It starts with https://.');
    if (url && isGoogleMap(url)) wrong('Google Maps, Street View and Google Earth are not allowed as a source', 'Measure again from open data or your own photos (docs/make-an-object.md).');
    if (s.use === 'measure') {
      if (isNamedMeasure(s as { use: 'measure'; licence?: string }) && s.author !== undefined && !isText(s.author, MAX_TEXT.author)) wrong('the author is not a name', 'Write for example "author": "OpenStreetMap contributors".');
      return;
    }
    // its shape or picture is in the model
    if (!isText(s.author, MAX_TEXT.author) || !url) wrong('a model or a texture needs its author and its url', 'Add both from the page of that work.');
    const licence = licenceOf(s.licence);
    if (licence?.measured) return wrong(`data under ${s.licence as string} cannot be a part of a model`, 'Write "use": "measure" when you only took measures from it, and make the shape yourself.');
    if (!licence) return wrong(`"${textOf(s.licence)}" is not a licence that fits`, `Allowed: ${list(Object.keys(LICENCES).filter((id) => !LICENCES[id]!.measured))}. With another licence, make your own version.`);
    taken.push(s.licence as string);
  });
  // what the sources ask of the model's licence; a wrong one is named above
  if (!mine || !whole) return;
  const licence = o.licence as string;
  const shareAlike = taken.filter((id) => LICENCES[id]!.shareAlike);
  const nonCommercial = taken.filter((id) => LICENCES[id]!.nonCommercial);
  if (new Set(shareAlike).size > 1) bad('licence', 'licence', `sources with ${[...new Set(shareAlike)].join(' and ')} cannot be in one model`, 'Take parts of one of them only.');
  else if (shareAlike.length && nonCommercial.length && !LICENCES[shareAlike[0]!]!.nonCommercial) bad('licence', 'licence', `sources with ${shareAlike[0]} and ${nonCommercial[0]} cannot be in one model`, 'Take parts of one of them only.');
  else if (shareAlike.length && shareAlike[0] !== licence) bad('licence', 'licence', `a source has ${shareAlike[0]}, so the model must have it too`, `Write "licence": "${shareAlike[0]}".`);
  else if (nonCommercial.length && !mine.nonCommercial) bad('licence', 'licence', `a source has ${nonCommercial[0]}, so the model must be non-commercial too`, `Write "licence": "${nonCommercial[0]}".`);
  else if (!mine.credit && taken.some((id) => LICENCES[id]!.credit)) bad('licence', 'licence', `a source asks for a credit, and ${licence} gives it up`, 'Use CC-BY-4.0, or the licence of the source.');
  else if (!OWN_WORK.includes(licence) && !taken.includes(licence)) bad('licence', 'licence', `${licence} is only for a model made from a source with this licence`, `Add that source, or use ${OWN_WORK.join(' or ')} for your own work.`);
  if (!hasLicenceText && [licence, ...taken].some((id) => LICENCES[id]!.text)) bad('licence', 'licence', 'this licence asks for its text and its copyright line', `Copy them into ${LICENCE_TXT} beside object.json.`);
}

function checkVehicleFields(o: Record<string, unknown>, bad: Bad): void {
  if (!isVehicleType(o.vehicle)) bad('vehicle', 'vehicle', 'it does not say which vehicle', `Write "vehicle" with one of: ${list(Object.keys(VEHICLES))} ("bike" is a motorbike).`);
  if (o.collision !== 'none') bad('collision', 'collision', 'a vehicle has the shape of the game', 'Write "collision": "none". Every car and every motorbike collides in the same way.');
  if (o.place !== undefined) bad('place', 'place', 'a vehicle has no place', 'Remove "place".');
}

/** What the inside can be, by the outside: in walls that are not real, nothing is. */
const INSIDES: Readonly<Record<RealityWord, readonly RealityWord[]>> = { real: REALITY_WORDS, 'made-up': ['made-up'], former: ['former', 'made-up'] };
const isReality = (v: unknown): v is RealityWord => (REALITY_WORDS as readonly unknown[]).includes(v);

/** What is real, made up or gone. Whether the words are true, and whether a building stood on the free ground, only a person can say. */
function checkReality(o: Record<string, unknown>, bad: Bad, out: Findings, anyGround: boolean): void {
  const no = (field: string, problem: string, fix: string): void => bad('reality', field, problem, fix);
  const r = o.reality;
  if (!isObj(r)) return no('reality', 'not a list of fields', 'Write { "outside": "made-up", "inside": "made-up" }.');
  if (isKind(o.kind) && !REALITY_KINDS.includes(o.kind)) return no('reality', 'only a building can have it', `Remove it, or write "kind": "landmark" when it is a building.`);
  const { outside, inside, note } = r;
  const words = `Write one of: ${list(REALITY_WORDS)}.`;
  if (!isReality(outside)) return no('reality.outside', `"${textOf(outside)}" is not a word for it`, words);
  if (inside !== undefined && !isReality(inside)) return no('reality.inside', `"${textOf(inside)}" is not a word for it`, words);
  for (const field of Object.keys(r)) if (!['outside', 'inside', 'note'].includes(field)) out.note('json', `${OBJECT_JSON}: reality.${field}`, 'this check does not know the field and ignores it', 'Look for a typing mistake.');

  if (inside === undefined && outside === 'real') no('reality.inside', 'it does not say what is made up or gone', 'Add "inside", or remove "reality": without it the building is real.');
  if (inside !== undefined && !INSIDES[outside].includes(inside)) no('reality.inside', `the inside of a ${outside} building cannot be ${inside}`, `Write ${INSIDES[outside].map((w) => `"${w}"`).join(' or ')}, or leave "inside" out when the model has none.`);
  if (typeof o.real === 'boolean' && o.real !== (outside === 'real')) no('real', o.real ? `a ${outside} building is not real` : 'a building with a real outside is real', `Write "real": ${!o.real}, or correct "outside" in "reality".`);

  const former = outside === 'former' || inside === 'former';
  if (note !== undefined && !(isText(note, MAX_TEXT.note) && /[^\s\p{Cf}\p{DI}]/u.test(note))) no('reality.note', 'not a note', `Write one line of words, at most ${MAX_TEXT.note} characters.`);
  else if (former && note === undefined) no('reality.note', 'what is gone needs a note', 'Write when it stood there and what is a guess, for example "It stood here from 1890 to 1962. The colours are a guess."');
  if (former && Array.isArray(o.sources) && !o.sources.length) no('sources', 'what is gone needs a source', 'Name at least one that shows how it looked, for example an old picture or a book.');

  if (!isObj(o.place)) no('place', 'a building with "reality" needs its place', 'Add "place": where it stands in the map.');
  else if (outside === 'made-up' && o.place.clears !== undefined) no('place.clears', 'a made-up building takes no other thing of the map away', 'Remove "clears". The building that it stands for is in "replaces".');
  else if (outside === 'made-up' && !anyGround && o.place.replaces === undefined) no('place.replaces', 'a made-up building stands in the place of a building of the map', 'Name that building in "replaces". On free ground only a building that once stood there is possible: "outside": "former".');
}

function checkPlace(o: Record<string, unknown>, bad: Bad): void {
  const p = o.place;
  // (with `reality`, `checkReality` says what does not fit)
  if (o.real !== true && o.reality === undefined) return bad('place', 'place', 'an invented object has no place', 'Remove "place", or write "real": true. A made-up or a former building needs "reality" too (docs/make-an-object.md).');
  if (!isObj(p) || !isPlaceMap(p.map) || !isPair(p.at) || !isNum(p.heading, 0, 360)) return bad('place', 'place', 'not a place', 'Write { "map": "lv95", "at": [east, north], "heading": 0 }: Swiss coordinates in metres, and the direction of its front in degrees from north, clockwise. Far from Switzerland write "map": "wgs84" and "at": [longitude, latitude] in degrees.');
  if (!isAt(p.map, p.at)) {
    if (p.map === 'lv95') bad('place', 'place.at', 'not in the area of the Swiss coordinates', 'Write first east (it starts with 2), then north (it starts with 1), both with seven digits. Far from Switzerland write "map": "wgs84" and "at": [longitude, latitude] in degrees.');
    else bad('place', 'place.at', 'not a longitude and a latitude', 'Write first the longitude (-180 to 180, east is positive), then the latitude (-90 to 90, north is positive), in degrees.');
  } else if (p.map === 'wgs84') {
    const { map, at } = placeAt(p.at[1], p.at[0])!;
    if (map === 'lv95') bad('place', 'place.map', 'a place in or near Switzerland has Swiss coordinates', `Write "map": "lv95" and "at": [${at.join(', ')}], and every other "at" in "place" in Swiss coordinates too.`);
  }
  if (p.height !== undefined && !isNum(p.height, ...HEIGHTS)) bad('place', 'place.height', 'not a height', 'Write the metres above the sea of the height 0 of the model, or leave it out: then it stands on the ground.');
  if (p.clears !== undefined) checkClears(o, p.clears, p.at, p.map, bad);
  if (p.replaces === undefined) return;
  if (o.kind !== 'landmark') return bad('place', 'place.replaces', 'only a landmark replaces buildings', 'Remove it, or write "kind": "landmark".');
  if (!Array.isArray(p.replaces) || !p.replaces.length || p.replaces.length > MAX_REPLACED) return bad('place', 'place.replaces', `not a list of 1 to ${MAX_REPLACED}`, 'Name each building of the map that the model stands for, and no other.');
  p.replaces.forEach((r: unknown, i) => checkBox(r, `place.replaces[${i}]`, true, p.at as [number, number], p.map as PlaceMap, bad));
}

/** A building of the map, or a piece of ground (`named`: with a number). */
function checkBox(r: unknown, field: string, named: boolean, from: readonly [number, number], map: PlaceMap, bad: Bad): void {
  const good = isObj(r) && (!named || isText(r.id, 80)) && isPair(r.at) && isAtNear(map, r.at) && isPair(r.size) && r.size.every((v) => isNum(v, 0.1, MAX_SIDE));
  if (!good) return bad('place', field, named ? 'not a building' : 'not a piece of ground', `Write { ${named ? '"id": "…", ' : ''}"at": [${map === 'lv95' ? 'east, north' : 'longitude, latitude'}], "size": [width, depth] }: ${named ? 'its number in the map, ' : ''}the middle of its box and the size of its box in metres.`);
  if (metresBetween(map, from, r.at as [number, number]) > MAX_SIDE) bad('place', field, 'it is far from the landmark', 'Look at the coordinates: a landmark changes only what stands where it is.');
}

function checkClears(o: Record<string, unknown>, clears: unknown, at: readonly [number, number], map: PlaceMap, bad: Bad): void {
  if (o.kind !== 'landmark') return bad('place', 'place.clears', 'only a landmark takes something away', 'Remove it, or write "kind": "landmark".');
  const lists = isObj(clears) ? Object.entries(clears) : [];
  if (!lists.length || !lists.every(([name, l]) => ['buildings', 'pitches'].includes(name) && Array.isArray(l) && l.length > 0 && l.length <= MAX_REPLACED)) return bad('place', 'place.clears', 'it does not say what is gone', `Write { "buildings": […], "pitches": […] }, one or both, each with 1 to ${MAX_REPLACED} entries.`);
  for (const [name, l] of lists) (l as unknown[]).forEach((r, i) => checkBox(r, `place.clears.${name}[${i}]`, name === 'buildings', at, map, bad));
}

function checkCollision(o: Record<string, unknown>, bad: Bad): void {
  const c = o.collision;
  const replaces = isObj(o.place) && o.place.replaces !== undefined;
  // (the same for everybody, also while the model loads)
  if ((c === 'replaced') !== replaces) return bad('collision', 'collision', replaces ? 'a landmark that replaces buildings has their collision' : 'it replaces no building', replaces ? 'Write "collision": "replaced".' : 'Use another collision, or name the buildings in "place".');
  if (c === 'replaced') return;
  // (the box of a model is only known when the model is there)
  if (c === 'box' && o.kind === 'landmark' && o.place !== undefined) return bad('collision', 'collision', 'a landmark with a place needs its shapes', 'Write a list of shapes, or "none". It is solid for everybody, also while the model loads.');
  if (c === 'none' || c === 'box') return;
  if (!Array.isArray(c) || !c.length || c.length > MAX_SHAPES) return bad('collision', 'collision', 'not a collision', `Write "none", "box" (a box of its whole size), or a list of at most ${MAX_SHAPES} shapes.`);
  const sides = isObj(o.size) ? [o.size.width, o.size.length, o.size.height] : [];
  const size = sides.length && sides.every((v) => isNum(v)) ? Math.max(...(sides as number[])) : 0;
  c.forEach((s: unknown, i) => {
    if (!isCollisionShape(s)) return bad('collision', `collision[${i}]`, 'not a shape', 'Write { "shape": "box", "at": [x, z], "width": 1, "length": 1, "height": 1 }, { "shape": "cylinder", "at": [x, z], "radius": 0.5, "height": 1 } or { "shape": "ramp", "at": [x, z], "width": 1, "length": 3, "low": 0, "height": 1, "up": "-z" }, in metres.');
    const far = Math.max(...s.at.map(Math.abs)) + (s.shape === 'cylinder' ? s.radius : Math.max(s.width, s.length) / 2);
    // (an arm can hang over to one side only, so the whole size counts on each)
    if (size && (far > size * 1.05 || s.height > size * 1.05)) bad('collision', `collision[${i}]`, 'it is larger than the object', 'Use the numbers of the model, in metres.');
  });
}
