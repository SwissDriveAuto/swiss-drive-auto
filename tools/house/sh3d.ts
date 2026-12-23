/**
 * Reader for the Sweet Home 3D file format: the `Home.xml` entry of a `.sh3d`
 * zip (home-file.ts opens it). Only the format is read; no Sweet Home 3D code is
 * used. Units in the file are centimetres, plan y points down the screen.
 */
import { XMLParser } from 'fast-xml-parser';
import { cleanText } from '../object/report.ts';

export interface Sh3dLevel {
  id: string;
  name?: string;
  elevation: number;
  floorThickness: number;
  height: number;
  elevationIndex: number;
  /** False: switched off by the user. (`visible` only says which floor was open when the drawing was saved.) */
  viewable: boolean;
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

/** An image on a piece: its real size (cm), and how it is moved, turned and scaled. */
export interface Sh3dTexture {
  image: string;
  width: number;
  height: number;
  xOffset: number;
  yOffset: number;
  angle: number;
  scale: number;
  leftToRight: boolean;
}

/** Another look for one material of a model. */
export interface Sh3dMaterial {
  /** The name of the material in the model. */
  name: string;
  color?: string;
  texture?: Sh3dTexture;
  shininess?: number;
}

/** A piece that stands in the house with a 3D model. */
export interface Sh3dFurniture extends Sh3dPiece {
  /** The file of its model, as `Home.xml` names it. */
  model?: string;
  /** Turns the model before it is fitted into the box, row by row. */
  modelRotation?: number[];
  /** Whether the turned model is centred in the box again. */
  centred: boolean;
  /** Mirrored left to right. */
  mirrored: boolean;
  /** Turns around the horizontal axes, radians. */
  pitch: number;
  roll: number;
  /** The back faces of the model are shown. */
  backFaces: boolean;
  /** The lines along the edges of the model are hidden. */
  hideEdges: boolean;
  /** 0 to 1. */
  shininess?: number;
  texture?: Sh3dTexture;
  materials: Sh3dMaterial[];
  /** Parts of the model were moved in the drawing (an open door, a bent arm). */
  moved: boolean;
  hidden: boolean;
  light: boolean;
  /** Saved by an old version: a door or window among the other furniture. */
  doorOrWindow: boolean;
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
  /** All other furniture but lights and shelves, also inside groups. */
  pieces: Sh3dFurniture[];
  lightsAndShelves: Sh3dFurniture[];
  /** Pieces and doors that cannot be read: their name, and why. */
  unreadable: { name: string; reason: string }[];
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

const ARRAY_TAGS = new Set(['level', 'wall', 'doorOrWindow', 'pieceOfFurniture', 'light', 'shelfUnit', 'furnitureGroup', 'room', 'point', 'compass', 'sash', 'texture', 'material', 'transformation']);
/** Groups inside groups. */
const MAX_DEPTH = 30;
/** Farther or larger than this (cm) is a mistake. */
const MAX_PLACE = 1e6;
const MAX_SIZE = 1e4;

class Unreadable extends Error {}

/** The name of a piece for a message. */
export const nameOf = (p: { name?: string; catalogId?: string; id?: string }): string => cleanText(p.name ?? p.catalogId ?? p.id ?? 'a piece without a name').slice(0, 80);

const list = (v: unknown): XmlNode[] => (Array.isArray(v) ? (v as XmlNode[]) : []);
/** A child without attributes is a text for the parser. */
const attributesOf = (v: XmlNode): XmlNode => (typeof v === 'object' ? v : {});

function textureOf(parent: XmlNode): Sh3dTexture | undefined {
  const t = attributesOf(list(parent.texture)[0] ?? {});
  const image = str(t.image);
  // -1 stands for an unknown size
  const side = (v: unknown): number => ((n) => (n > 0 ? n : 100))(num(v, -1)!);
  return image ? { image, width: side(t.width), height: side(t.height), xOffset: num(t.xOffset, 0)!, yOffset: num(t.yOffset, 0)!, angle: num(t.angle, 0)!, scale: num(t.scale, 1)! || 1, leftToRight: t.leftToRightOriented !== 'false' } : undefined;
}

/** What only a piece with a model has. `version`: of the program that saved the file. */
function furnitureOf(piece: Sh3dPiece, d: XmlNode, tag: string, version: number, hidden: boolean): Sh3dFurniture {
  const rotation = str(d.modelRotation)?.trim().split(/\s+/).map(Number);
  if (rotation && (rotation.length !== 9 || !rotation.every((v) => Math.abs(v) <= 10))) throw new Unreadable('the turn of its model is not valid');
  const flags = num(d.modelFlags) ?? (d.backFaceShown === 'true' ? 1 : 0);
  // the program ignores what a piece does not allow
  const looks = d.texturable !== 'false';
  const turns = d.horizontallyRotatable !== 'false';
  return Object.assign(piece, {
    model: str(d.model),
    ...(rotation ? { modelRotation: rotation } : {}),
    centred: !rotation || (version >= 5500 && d.modelCenteredAtOrigin !== 'false'),
    mirrored: d.resizable !== 'false' && d.modelMirrored === 'true',
    pitch: turns ? num(d.pitch, 0)! : 0,
    roll: turns ? num(d.roll, 0)! : 0,
    backFaces: (flags & 1) !== 0,
    hideEdges: (flags & 2) !== 0,
    ...(looks ? {} : { color: undefined }),
    shininess: looks ? num(d.shininess) : undefined,
    texture: looks ? textureOf(d) : undefined,
    materials: (looks ? list(d.material) : []).map(attributesOf).flatMap((m): Sh3dMaterial[] => {
      const name = str(m.key) ?? str(m.name);
      return name ? [{ name, color: str(m.color), texture: textureOf(m), shininess: num(m.shininess) }] : [];
    }),
    moved: list(d.transformation).length > 0,
    hidden,
    light: tag === 'light',
    doorOrWindow: d.doorOrWindow === 'true',
  });
}

export function parseHomeXml(xml: string): Sh3dHome {
  // Sweet Home 3D writes none, and one can make a small file grow without end
  if (/<!DOCTYPE/i.test(xml)) throw new Error('Home.xml: it has a DOCTYPE, which Sweet Home 3D does not write; not read');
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
  const pieces: Sh3dFurniture[] = [];
  const lightsAndShelves: Sh3dFurniture[] = [];
  const unreadable: Sh3dHome['unreadable'] = [];
  const version = num(home.version, Infinity)!;
  /** One piece that is broken does not stop the others. */
  const reading = (d: XmlNode, read: () => void) => {
    try {
      read();
    } catch (err) {
      unreadable.push({ name: nameOf({ name: str(d.name), catalogId: str(d.catalogId), id: str(d.id) }), reason: err instanceof Unreadable ? err.message : 'a number of it is missing or not valid' });
    }
  };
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
  // the values of a piece in a group are its own place, size and turn in the house: the group's are only a summary
  const collectFurniture = (container: XmlNode, groupLevel?: string, groupHidden = false, depth = 0) => {
    for (const d of list(container.doorOrWindow)) {
      reading(d, () => doorsOrWindows.push({
        ...pieceOf(d, 'doorOrWindow', groupLevel),
        mirrored: d.modelMirrored === 'true',
        sashes: list(d.sash).flatMap((s) => {
          const sash = { xAxis: num(s.xAxis), yAxis: num(s.yAxis), width: num(s.width), startAngle: num(s.startAngle), endAngle: num(s.endAngle) };
          // a sash that is not complete says nothing
          return Object.values(sash).includes(undefined) ? [] : [sash as Sh3dSash];
        }),
      }));
    }
    for (const tag of ['pieceOfFurniture', 'light', 'shelfUnit']) {
      for (const d of list(container[tag])) {
        reading(d, () => {
          const piece = pieceOf(d, tag, groupLevel);
          const { x, y, elevation, width, depth: deep, height } = piece;
          if (![x, y, elevation].every((v) => Math.abs(v) <= MAX_PLACE) || ![width, deep, height].every((v) => v <= MAX_SIZE)) throw new Unreadable('its size or its place cannot be right');
          (tag === 'pieceOfFurniture' ? pieces : lightsAndShelves).push(furnitureOf(piece, d, tag, version, groupHidden || d.visible === 'false'));
        });
      }
    }
    for (const g of list(container.furnitureGroup)) {
      reading(g, () => {
        if (depth >= MAX_DEPTH) throw new Unreadable(`more than ${MAX_DEPTH} groups inside each other`);
        collectFurniture(g, str(g.level) ?? groupLevel, groupHidden || g.visible === 'false', depth + 1);
      });
    }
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
      viewable: l.viewable !== 'false',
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
    lightsAndShelves,
    unreadable,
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
