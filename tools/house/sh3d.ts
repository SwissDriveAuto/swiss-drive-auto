/**
 * Reader for the Sweet Home 3D file format: the `Home.xml` entry of a `.sh3d`
 * zip (or a bare Home.xml). Only the format is read; no Sweet Home 3D code is
 * used. Units in the file are centimetres, plan y points down the screen.
 */
import { readFileSync } from 'node:fs';
import { XMLParser } from 'fast-xml-parser';
import { unzipSync } from 'fflate';

export interface Sh3dLevel {
  id: string;
  name?: string;
  elevation: number;
  floorThickness: number;
  height: number;
  elevationIndex: number;
}

export interface Sh3dWall {
  id?: string;
  level?: string;
  xStart: number;
  yStart: number;
  xEnd: number;
  yEnd: number;
  thickness: number;
  height?: number;
  heightAtEnd?: number;
  arcExtent?: number;
  leftSideColor?: string;
  rightSideColor?: string;
}

/** A leaf of a door or window: its hinge as a fraction of the piece's width and depth, its angles in radians. */
export interface Sh3dSash {
  xAxis: number;
  yAxis: number;
  width: number;
  startAngle: number;
  endAngle: number;
}

/** A piece of furniture: the centre of its box, its size, and its turn (clockwise in the plan, radians). */
export interface Sh3dPiece {
  id?: string;
  level?: string;
  name?: string;
  catalogId?: string;
  x: number;
  y: number;
  angle: number;
  width: number;
  depth: number;
  height: number;
  elevation: number;
  color?: string;
  /** Outline (SVG path) of the hole a staircase cuts into the floor above; only staircases have it. */
  staircaseCutOutShape?: string;
}

export interface Sh3dDoorOrWindow extends Sh3dPiece {
  /** Mirrored left to right. */
  mirrored: boolean;
  sashes: Sh3dSash[];
}

export interface Sh3dRoom {
  id?: string;
  level?: string;
  name?: string;
  points: [number, number][];
}

export interface Sh3dHome {
  /** Default wall height of the home, cm (attribute `wallHeight`), if set. */
  wallHeight?: number;
  /** Compass north direction, radians clockwise from plan "up", if a compass is present. */
  northDirection?: number;
  levels: Sh3dLevel[];
  walls: Sh3dWall[];
  doorsOrWindows: Sh3dDoorOrWindow[];
  /** All other furniture, also inside groups. */
  pieces: Sh3dPiece[];
  rooms: Sh3dRoom[];
}

type XmlNode = Record<string, unknown>;

const num = (v: unknown, fallback?: number): number | undefined => {
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const req = (v: unknown, what: string): number => {
  const n = num(v);
  if (n === undefined) throw new Error(`Home.xml: missing number for ${what}`);
  return n;
};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

const ARRAY_TAGS = new Set(['level', 'wall', 'doorOrWindow', 'pieceOfFurniture', 'furnitureGroup', 'room', 'point', 'compass', 'sash']);

/** Reads `Home.xml` from a `.sh3d` file (zip) or returns the text of a bare XML file. */
export function readHomeXml(file: string): string {
  const data = readFileSync(file);
  const isZip = data[0] === 0x50 && data[1] === 0x4b;
  if (!isZip) return data.toString('utf8');
  const entries = unzipSync(new Uint8Array(data), { filter: (f) => f.name === 'Home.xml' });
  const xml = entries['Home.xml'];
  if (!xml) throw new Error(`${file}: no Home.xml inside (saved with Sweet Home 3D older than 5.3?)`);
  return new TextDecoder().decode(xml);
}

export function parseHomeXml(xml: string): Sh3dHome {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    parseAttributeValue: false,
    isArray: (name, _path, _leaf, isAttribute) => !isAttribute && ARRAY_TAGS.has(name),
  });
  const doc = parser.parse(xml) as XmlNode;
  const home = doc.home as XmlNode | undefined;
  if (!home) throw new Error('Home.xml: no <home> element');

  const doorsOrWindows: Sh3dDoorOrWindow[] = [];
  const pieces: Sh3dPiece[] = [];
  const pieceOf = (d: XmlNode, tag: string, groupLevel?: string): Sh3dPiece => ({
    id: str(d.id),
    level: str(d.level) ?? groupLevel,
    name: str(d.name),
    catalogId: str(d.catalogId),
    x: req(d.x, `${tag} x`),
    y: req(d.y, `${tag} y`),
    angle: num(d.angle, 0)!,
    width: req(d.width, `${tag} width`),
    depth: req(d.depth, `${tag} depth`),
    height: req(d.height, `${tag} height`),
    elevation: num(d.elevation, 0)!,
    color: str(d.color),
    staircaseCutOutShape: str(d.staircaseCutOutShape),
  });
  const collectFurniture = (container: XmlNode, groupLevel?: string) => {
    for (const d of (container.doorOrWindow as XmlNode[] | undefined) ?? []) {
      doorsOrWindows.push({
        ...pieceOf(d, 'doorOrWindow', groupLevel),
        mirrored: d.modelMirrored === 'true',
        sashes: ((d.sash as XmlNode[] | undefined) ?? []).flatMap((s) => {
          const sash = { xAxis: num(s.xAxis), yAxis: num(s.yAxis), width: num(s.width), startAngle: num(s.startAngle), endAngle: num(s.endAngle) };
          // a sash that is not complete says nothing
          return Object.values(sash).includes(undefined) ? [] : [sash as Sh3dSash];
        }),
      });
    }
    for (const p of (container.pieceOfFurniture as XmlNode[] | undefined) ?? []) pieces.push(pieceOf(p, 'pieceOfFurniture', groupLevel));
    for (const g of (container.furnitureGroup as XmlNode[] | undefined) ?? []) collectFurniture(g, str(g.level) ?? groupLevel);
  };
  collectFurniture(home);

  const compass = (home.compass as XmlNode[] | undefined)?.[0];
  return {
    wallHeight: num(home.wallHeight),
    northDirection: compass ? num(compass.northDirection) : undefined,
    levels: ((home.level as XmlNode[] | undefined) ?? []).map((l, i) => ({
      id: str(l.id) ?? `level-${i}`,
      name: str(l.name),
      elevation: num(l.elevation, 0)!,
      floorThickness: num(l.floorThickness, 12)!,
      height: num(l.height, num(home.wallHeight, 250))!,
      elevationIndex: num(l.elevationIndex, i)!,
    })),
    walls: ((home.wall as XmlNode[] | undefined) ?? []).map((w) => ({
      id: str(w.id),
      level: str(w.level),
      xStart: req(w.xStart, 'wall xStart'),
      yStart: req(w.yStart, 'wall yStart'),
      xEnd: req(w.xEnd, 'wall xEnd'),
      yEnd: req(w.yEnd, 'wall yEnd'),
      thickness: req(w.thickness, 'wall thickness'),
      height: num(w.height),
      heightAtEnd: num(w.heightAtEnd),
      arcExtent: num(w.arcExtent),
      leftSideColor: str(w.leftSideColor),
      rightSideColor: str(w.rightSideColor),
    })),
    doorsOrWindows,
    pieces,
    rooms: ((home.room as XmlNode[] | undefined) ?? []).map((r) => ({
      id: str(r.id),
      level: str(r.level),
      name: str(r.name),
      points: ((r.point as XmlNode[] | undefined) ?? []).map((p): [number, number] => [req(p.x, 'room point x'), req(p.y, 'room point y')]),
    })),
  };
}

/** Sweet Home 3D colours are ARGB hex (`FFRRGGBB`); returns `#rrggbb`. */
export function sh3dColor(argb: string | undefined): string | undefined {
  if (!argb || !/^[0-9a-fA-F]{6,8}$/.test(argb)) return undefined;
  return `#${argb.slice(-6).toLowerCase()}`;
}
