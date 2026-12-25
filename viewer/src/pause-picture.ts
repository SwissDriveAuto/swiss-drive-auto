/**
 * The picture of a pause, in numbers: its formats and sizes, the part of the screen that each one shows, where the logo
 * and the credits stand in it, and its file name. Drawing and saving it are in game-picture.ts.
 */

/** The whole screen, or a format of the social networks (width : height). */
export type PictureFormat = 'screen' | '1.91:1' | '1:1' | '9:16';
export const PICTURE_FORMATS: readonly PictureFormat[] = ['screen', '1.91:1', '1:1', '9:16'];

export interface Size {
  width: number;
  height: number;
}

/** What the networks show; a picture is this size or a whole multiple of it. */
const SHARED: Readonly<Record<Exclude<PictureFormat, 'screen'>, Size>> = {
  '1.91:1': { width: 1200, height: 630 },
  '1:1': { width: 1080, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
};

export interface PictureLimits {
  /** The longest side that the graphics card can draw, pixels. */
  side: number;
  /** The most pixels of a picture. */
  pixels: number;
}
/** What a canvas can hold on every device (iPhones and iPads: 4096 × 4096). */
export const CANVAS_PIXELS = 4096 * 4096;

/** The part of a window that a format shows, in its middle and as large as possible: nothing is in a picture that the screen does not show. */
export function pictureFrame(format: PictureFormat, window: Size): Size {
  if (format === 'screen') return { width: window.width, height: window.height };
  const aspect = SHARED[format].width / SHARED[format].height;
  return window.width / window.height > aspect ? { width: window.height * aspect, height: window.height } : { width: window.width, height: window.width / aspect };
}

/**
 * The size of a picture, pixels: at least as fine as the screen (`ratio`: its pixels for one of the window). The fixed
 * formats have the size of the networks, or the smallest whole multiple that is not coarser than the screen. What is
 * over the limits gets smaller, with the same shape.
 */
export function pictureSize(format: PictureFormat, window: Size, ratio: number, limits: PictureLimits): Size {
  const frame = pictureFrame(format, window);
  const fits = ({ width, height }: Size) => Math.max(width, height) <= limits.side && width * height <= limits.pixels;
  let size: Size;
  if (format === 'screen') size = { width: Math.round(frame.width * ratio), height: Math.round(frame.height * ratio) };
  else {
    const base = SHARED[format];
    const times = (n: number): Size => ({ width: base.width * n, height: base.height * n });
    // (a pixel less than the screen is not coarser)
    let n = Math.max(1, Math.ceil((frame.height * ratio - 1) / base.height));
    while (n > 1 && !fits(times(n))) n--;
    size = times(n);
  }
  if (fits(size)) return size;
  const k = Math.min(limits.side / Math.max(size.width, size.height), Math.sqrt(limits.pixels / (size.width * size.height)));
  return { width: Math.max(1, Math.floor(size.width * k)), height: Math.max(1, Math.floor(size.height * k)) };
}

/** The angle from the top to the bottom of a picture, degrees, when that of the window is `fov`. */
export function pictureFov(format: PictureFormat, fov: number, window: Size): number {
  const share = pictureFrame(format, window).height / window.height;
  return share === 1 ? fov : (Math.atan(Math.tan((fov * Math.PI) / 360) * share) * 360) / Math.PI;
}

/** Where the logo and the credits stand, pixels. */
export interface PictureMarks {
  logo?: Size & { x: number; y: number };
  /** The right end of the lines and the lower edge of the last one; `font`: the size of the letters, `step`: from one line to the next. */
  credits?: { x: number; y: number; font: number; step: number; lines: string[] };
}

/** The logo is at most this part of the width; the credits this one. Together with the edges they leave a gap. */
const LOGO_WIDTH = 0.28;
const CREDITS_WIDTH = 0.6;

/** The credits in lines of at most `room`: a new line between two sources, inside the credit of one only when it is longer than a line. */
function creditLines(credits: readonly string[], room: number, widthOf: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  const add = (text: string, gap: string) => {
    if (line && widthOf(line + gap + text) > room) {
      lines.push(line);
      line = '';
    }
    line = line ? line + gap + text : text;
  };
  const end = () => {
    if (line) lines.push(line);
    line = '';
  };
  for (const credit of credits) {
    if (widthOf(credit) <= room) add(credit, ' · ');
    else {
      end();
      for (const word of credit.split(' ')) add(word, ' ');
      end();
    }
  }
  end();
  return lines;
}

/**
 * The logo at the bottom left, the credits at the bottom right. `widthOf`: how wide a text is with letters of 1 pixel.
 * Credits that need more than two lines, or have one that is longer than a line, get smaller letters, but never less than four fifths.
 */
export function pictureMarks({ width, height }: Size, logo: Size | undefined, credits: readonly string[], widthOf: (text: string) => number): PictureMarks {
  const short = Math.min(width, height);
  const edge = Math.round(short * 0.03);
  const out: PictureMarks = {};
  if (logo && logo.width > 0 && logo.height > 0) {
    const k = Math.min((width * LOGO_WIDTH) / logo.width, (short * 0.15) / logo.height);
    const w = logo.width * k;
    const h = logo.height * k;
    out.logo = { width: w, height: h, x: edge, y: height - edge - h };
  }
  // letters as large as the whole picture asks: a tall one is looked at as large as a wide one
  for (const share of [1, 0.9, 0.8]) {
    const font = Math.sqrt(width * height) * 0.02 * share;
    const room = (width * CREDITS_WIDTH) / font;
    const lines = creditLines(credits, room, widthOf);
    if (lines.length) out.credits = { x: width - edge, y: height - edge, font, step: font * 1.3, lines };
    if (lines.length <= 2 && credits.every((c) => widthOf(c) <= room)) break;
  }
  return out;
}

/** The part of a canvas that the marks need. */
type Pen = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'drawImage' | 'measureText' | 'fillText' | 'strokeText' | 'font' | 'fillStyle' | 'strokeStyle' | 'lineWidth' | 'lineJoin' | 'textAlign' | 'textBaseline' | 'shadowColor' | 'shadowBlur'>;
const font = (size: number): string => `600 ${size}px system-ui, sans-serif`;

/** Draws the logo and the credits, readable on light and dark ground. */
export function drawMarks(pen: Pen, size: Size, logo: { image: CanvasImageSource; size: Size } | undefined, credits: readonly string[]): PictureMarks {
  pen.save();
  pen.font = font(100);
  const marks = pictureMarks(size, logo?.size, credits, (text) => pen.measureText(text).width / 100);
  if (logo && marks.logo) {
    pen.shadowColor = 'rgba(0, 0, 0, 0.55)';
    pen.shadowBlur = marks.logo.height * 0.08;
    pen.drawImage(logo.image, marks.logo.x, marks.logo.y, marks.logo.width, marks.logo.height);
    pen.shadowBlur = 0;
  }
  if (marks.credits) {
    const { x, y, font: letters, step, lines } = marks.credits;
    pen.font = font(letters);
    pen.textAlign = 'right';
    pen.textBaseline = 'bottom';
    pen.lineJoin = 'round';
    pen.lineWidth = letters * 0.22;
    pen.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    pen.fillStyle = '#fff';
    // all the dark edges first, so that none lies on the letters of another line
    const at = (i: number) => y - (lines.length - 1 - i) * step;
    lines.forEach((line, i) => pen.strokeText(line, x, at(i)));
    lines.forEach((line, i) => pen.fillText(line, x, at(i)));
  }
  pen.restore();
  return marks;
}

/** `swiss-drive-auto-20261225-143012-1080x1920.png`: the name of the game, the time of the player's clock and the size. */
export function pictureName(game: string, size: Size, now: Date): string {
  const slug = game.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'picture';
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  return `${slug}-${date}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}-${size.width}x${size.height}.png`;
}
