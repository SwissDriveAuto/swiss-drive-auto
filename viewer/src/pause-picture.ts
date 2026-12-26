/**
 * The picture of a pause, in numbers: its formats and sizes, the part of the screen that each one shows, where the logo
 * stands in it, and its file name. Drawing and saving it are in game-picture.ts.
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

/** The part of a window that a format shows, in its middle and as large as possible: nothing is in a picture that the screen does not show. `screen`: the shape (width : height) of an opened picture of a whole screen, when the window has another one. */
export function pictureFrame(format: PictureFormat, window: Size, screen?: number): Size {
  if (format === 'screen' && !screen) return { width: window.width, height: window.height };
  const aspect = format === 'screen' ? screen! : SHARED[format].width / SHARED[format].height;
  return window.width / window.height > aspect ? { width: window.height * aspect, height: window.height } : { width: window.width, height: window.width / aspect };
}

/**
 * The size of a picture, pixels: at least as fine as the screen (`ratio`: its pixels for one of the window). The fixed
 * formats have the size of the networks, or the smallest whole multiple that is not coarser than the screen. What is
 * over the limits gets smaller, with the same shape.
 */
export function pictureSize(format: PictureFormat, window: Size, ratio: number, limits: PictureLimits, screen?: number): Size {
  const frame = pictureFrame(format, window, screen);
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
export function pictureFov(format: PictureFormat, fov: number, window: Size, screen?: number): number {
  return shareOf(fov, pictureFrame(format, window, screen).height / window.height);
}

/** The angle of the window in which a picture has the angle `fov`: `pictureFov` the other way round. */
export function windowFov(format: PictureFormat, fov: number, window: Size, screen?: number): number {
  return shareOf(fov, window.height / pictureFrame(format, window, screen).height);
}

const shareOf = (fov: number, share: number): number => (share === 1 ? fov : (Math.atan(Math.tan((fov * Math.PI) / 360) * share) * 360) / Math.PI);

/** The shape of an opened picture of a whole screen, when that of the window is another one (more than the rounding of its size to pixels). */
export function otherShape({ format, width, height }: Size & { format: PictureFormat }, window: Size): number | undefined {
  const [shape, own] = [width / height, window.width / window.height];
  return format === 'screen' && Math.abs(shape / own - 1) > 0.002 ? shape : undefined;
}

/** The logo is at most this part of the width, and this part of the shorter side in height. */
const LOGO_WIDTH = 0.28;
const LOGO_HEIGHT = 0.15;

/** Where the logo stands in a picture, pixels: at the bottom left, never stretched. */
export function logoPlace({ width, height }: Size, logo: Size): Size & { x: number; y: number } {
  const short = Math.min(width, height);
  const edge = Math.round(short * 0.03);
  const k = Math.min((width * LOGO_WIDTH) / logo.width, (short * LOGO_HEIGHT) / logo.height);
  const h = logo.height * k;
  return { width: logo.width * k, height: h, x: edge, y: height - edge - h };
}

/** Draws the logo, with a soft shadow for light ground. */
export function drawLogo(pen: Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'drawImage' | 'shadowColor' | 'shadowBlur'>, size: Size, logo: { image: CanvasImageSource; size: Size }): void {
  const { x, y, width, height } = logoPlace(size, logo.size);
  pen.save();
  pen.shadowColor = 'rgba(0, 0, 0, 0.55)';
  pen.shadowBlur = height * 0.08;
  pen.drawImage(logo.image, x, y, width, height);
  pen.restore();
}

/** `swiss-drive-auto-20261225-143012-1080x1920.png`: the name of the game, the time of the player's clock and the size. */
export function pictureName(game: string, size: Size, now: Date): string {
  const slug = game.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'picture';
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  return `${slug}-${date}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}-${size.width}x${size.height}.png`;
}
