/**
 * Saving a picture in the pause: the box with the formats, the frame that shows what will be in the picture, and the
 * picture itself.
 *
 * The game draws the picture in its own size and shape into its own canvas, between two frames: the canvas gets the
 * size of the picture, the scene is drawn once by the same renderer (so sky, haze, shadows and smooth edges are those of
 * the screen), the pixels are copied at once, and all is put back before the frame of the screen is drawn. So the canvas
 * needs no `preserveDrawingBuffer`, and nobody sees another size. The world stands still meanwhile (game-pause.ts).
 */
import { Vector2, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import type { GameState } from './game-state.ts';
import { t } from './locale.ts';
import { CANVAS_PIXELS, drawLogo, PICTURE_FORMATS, pictureFov, pictureFrame, pictureName, pictureSize, type PictureFormat, type PictureLimits, type Size } from './pause-picture.ts';
import { readRecipe, writeRecipe, type PictureRecipe } from './picture-recipe.ts';
import type { PluginHost } from './plugins.ts';
import { closeButton, iconButton, titleRow } from './ui-buttons.ts';
import type { WaterMirror } from './water-mirror.ts';

/** The picture waits at most this long for finer terrain and for the logo, ms: a click of the player opens the share dialog of a browser only for some seconds. */
const LOAD_MS = 3000;
/** The box comes back when the camera stood still for this long, ms. */
const STILL_MS = 350;
const MOVES_CLASS = 'camera-moves';
/** When a device cannot make a picture, it is tried this many times, each with half the pixels. */
const TRIES = 3;

/** A finished picture (`pause.picture` slot). */
export interface PausePicture {
  /** A PNG of the scene, with the logo of the host when it has one, and with the recipe inside (`readRecipe`). The sources of the map are not in it (`credits`). */
  blob: Blob;
  format: PictureFormat;
  /** Pixels. */
  width: number;
  height: number;
  /** A name for the file. */
  fileName: string;
  /** The notices of the sources of the map, word for word as on the page "Credits", one on each line: for the place where the picture is published. */
  credits: string;
  /** All that is needed to make the same picture again: what `readRecipe(blob)` gives. Undefined when it could not be written: the picture is there all the same. */
  recipe: PictureRecipe | undefined;
}

/** What the `pause.picture` slot gets. */
export interface PausePictureTools {
  /** The format that the player has chosen now. */
  readonly format: PictureFormat;
  /**
   * Makes the picture as the player sees it in the frame; it takes up to about four seconds. Rejects when the pause or
   * the box ended meanwhile, and when the device cannot make it. A second call while one is on its way gets the same picture.
   */
  take(): Promise<PausePicture>;
}

export interface GamePictureHost {
  container: HTMLElement;
  game: Pick<GameState, 'worldPkg'>;
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  plugins: Pick<PluginHost, 'slots' | 'call'>;
  /** What is mirrored in rivers and lakes (water-mirror.ts), drawn again for the size of the picture. */
  waterMirror: Pick<WaterMirror, 'draw'>;
  /** The address of the host's logo. */
  logo: string | undefined;
  /** For the name of the file. */
  gameName: string;
  /** The notices of the sources of the map, one on each line. */
  credits(): string;
  /** Asks the player for a picture file to open (game-open-picture.ts). */
  openFile(): void;
  /** The game is in the pause. */
  paused(): boolean;
  /** The recipe of a picture with the camera as it stands now. */
  recipe(picture: PictureRecipe['picture']): PictureRecipe | undefined;
  signal: AbortSignal;
}

interface Job {
  format: PictureFormat;
  /** The terrain for it is there. */
  ready: boolean;
  tries: number;
  pixels: number;
  done(picture: PausePicture): void;
  fail(err: unknown): void;
  promise: Promise<PausePicture>;
}

/** The pause, or the box, ended before the picture was there. */
class Cancelled extends Error {}

/** What comes in time, ms; undefined for what does not. */
export async function inTime<T>(work: Promise<T> | undefined, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

export const windowSize = (): Size => ({ width: window.innerWidth, height: window.innerHeight });

export function makeGamePicture(host: GamePictureHost) {
  const { container, game, renderer, scene, camera, plugins, signal } = host;
  let format: PictureFormat = 'screen';
  /** The shape of the opened picture of a whole screen, when that of the window is another one. */
  let shape: number | undefined;
  let box: { root: HTMLElement; frame: HTMLElement; marks: HTMLCanvasElement; size: HTMLElement; status: HTMLElement; save: HTMLButtonElement; formats: HTMLButtonElement[]; unwatch(): void } | undefined;
  let job: Job | undefined;
  let movedAt = -Infinity;

  // ---------------------------------------------------------------- the logo

  let logoUrl = host.logo;
  let logo: { image: HTMLImageElement; size: Size } | undefined;
  let logoLoad: Promise<void> | undefined;
  /** Without its logo a picture is still a picture: the host reads why in the console. One that is late is in the next picture. */
  function loadLogo(): Promise<void> {
    if (!logoUrl) return Promise.resolve();
    return (logoLoad ??= (async () => {
      const image = new Image();
      // (a logo of another server without this would lock the canvas)
      image.crossOrigin = 'anonymous';
      image.src = logoUrl;
      try {
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('it has no size of its own (an SVG needs width and height)');
        logo = { image, size: { width: image.naturalWidth, height: image.naturalHeight } };
        showFrame();
      } catch (err) {
        console.warn(`the logo for the pictures could not be read: ${logoUrl}`, err);
      }
    })());
  }

  // ---------------------------------------------------------------- the picture

  const limits = (pixels = CANVAS_PIXELS): PictureLimits => ({ side: renderer.capabilities.maxTextureSize, pixels });
  const sizeNow = (f: PictureFormat, pixels?: number): Size => pictureSize(f, windowSize(), Math.max(window.devicePixelRatio, renderer.getPixelRatio()), limits(pixels), shape);

  function take(): Promise<PausePicture> {
    if (job) return job.promise;
    if (!box || !host.paused()) return Promise.reject(new Cancelled('there is no pause with the box for pictures'));
    let done!: Job['done'];
    let fail!: Job['fail'];
    const promise = new Promise<PausePicture>((resolve, reject) => ([done, fail] = [resolve, reject]));
    const own: Job = { format, ready: false, tries: 0, pixels: CANVAS_PIXELS, done, fail, promise };
    job = own;
    const world = game.worldPkg;
    // the terrain is as fine as the pixels of the picture ask, not those of the screen
    if (world) world.viewHeight = Math.max(renderer.domElement.height, (sizeNow(format).height * window.innerHeight) / pictureFrame(format, windowSize(), shape).height);
    void Promise.all([inTime(loadLogo(), LOAD_MS), world?.settled(LOAD_MS)]).then(() => (own.ready = true));
    showState();
    return promise;
  }

  function end(finish: (j: Job) => void): void {
    const j = job;
    job = undefined;
    if (game.worldPkg) game.worldPkg.viewHeight = undefined;
    if (j) finish(j);
    showState();
  }

  /** Just before the frame of the screen is drawn: draws the picture when one is asked for and all is there. */
  function draw(): void {
    const j = job;
    if (!j?.ready) return;
    // (once: it waits for the file now)
    j.ready = false;
    const size = sizeNow(j.format, j.pixels);
    let canvas: HTMLCanvasElement;
    let recipe: PictureRecipe | undefined;
    try {
      [canvas, recipe] = shoot(j.format, size);
      if (logo) drawLogo(canvas.getContext('2d')!, size, logo);
    } catch (err) {
      return again(j, size, err);
    }
    canvas.toBlob((blob) => {
      if (job !== j) return;
      if (!blob) return again(j, size, new Error('the browser made no file of the picture'));
      void withRecipe(blob, recipe).then((file) => {
        if (job === j) end(() => j.done({ ...file, format: j.format, ...size, fileName: pictureName(host.gameName, size, new Date()), credits: host.credits() }));
      });
    }, 'image/png');
  }

  /** The file with its recipe inside. A picture is worth more than its recipe: without one it is still saved. */
  async function withRecipe(png: Blob, recipe: PictureRecipe | undefined): Promise<Pick<PausePicture, 'blob' | 'recipe'>> {
    if (!recipe) return { blob: png, recipe };
    try {
      const blob = await writeRecipe(png, recipe);
      return { blob, recipe: await readRecipe(blob) };
    } catch (err) {
      console.warn('the picture is saved without its recipe', err);
      return { blob: png, recipe: undefined };
    }
  }

  /** A picture that is too large for the device gets smaller. */
  function again(j: Job, size: Size, err: unknown): void {
    if (++j.tries >= TRIES || renderer.getContext().isContextLost()) return end(() => j.fail(err));
    console.warn(`no picture of ${size.width} × ${size.height} pixels: a smaller one is tried`, err);
    j.pixels = (size.width * size.height) / 2;
    j.ready = true;
  }

  function recipeOf(picture: PictureRecipe['picture']): PictureRecipe | undefined {
    try {
      return host.recipe(picture);
    } catch (err) {
      console.warn('the picture has no recipe', err);
      return undefined;
    }
  }

  /** The scene in this format and size, without the logo, and its recipe. All that it changes is as before when it returns or throws. */
  function shoot(f: PictureFormat, size: Size): [HTMLCanvasElement, PictureRecipe | undefined] {
    const before = { size: renderer.getSize(new Vector2()), ratio: renderer.getPixelRatio(), fov: camera.fov, aspect: camera.aspect };
    const lens = { fov: pictureFov(f, camera.fov, windowSize(), shape), aspect: size.width / size.height };
    try {
      renderer.setDrawingBufferSize(size.width, size.height, 1);
      Object.assign(camera, lens);
      camera.updateProjectionMatrix();
      const gl = renderer.getContext();
      // (a browser gives a smaller buffer when the card has no room)
      if (gl.isContextLost() || gl.drawingBufferWidth !== size.width || gl.drawingBufferHeight !== size.height) throw new Error(`the graphics card draws ${gl.drawingBufferWidth} × ${gl.drawingBufferHeight} pixels`);
      host.waterMirror.draw(camera, host.game.worldPkg?.water, true);
      renderer.render(scene, camera);
      const canvas = Object.assign(document.createElement('canvas'), size);
      // (opaque: the soft edges of leaves and grass are partly clear in the canvas of the game)
      const pen = canvas.getContext('2d', { alpha: false });
      if (!pen) throw new Error('the browser has no canvas of this size');
      // in the same task as the drawing: after it the buffer is empty
      pen.drawImage(renderer.domElement, 0, 0);
      return [canvas, recipeOf({ format: f, ...size })];
    } finally {
      renderer.setDrawingBufferSize(before.size.x, before.size.y, before.ratio);
      camera.fov = before.fov;
      camera.aspect = before.aspect;
      camera.updateProjectionMatrix();
    }
  }

  /** "Save": the file goes to the downloads of the player. */
  async function save(): Promise<void> {
    if (job) return;
    say('');
    try {
      const { blob, fileName, recipe } = await take();
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      say(t(recipe ? 'game.picture.saved' : 'game.picture.plain', { file: fileName }));
    } catch (err) {
      if (err instanceof Cancelled) return;
      console.warn('the picture could not be saved', err);
      say(t('game.picture.failed'));
    }
  }

  // ---------------------------------------------------------------- the box and the frame

  const formatName = (f: PictureFormat): string => (f === 'screen' ? t('game.picture.screen') : f);

  function open(): void {
    if (box || !host.paused()) return;
    void loadLogo();
    const root = Object.assign(document.createElement('div'), { id: 'pause-picture', className: 'panel' });
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', t('game.picture.title'));
    // a click leaves the focus where it is: Enter saves, Space lifts the camera; and a button that has it from Tab takes its own keys
    root.addEventListener('mousedown', (e) => (e.target as Element).closest('button') && e.preventDefault());
    root.addEventListener('keydown', (e) => (e.code === 'Enter' || e.code === 'Space') && e.stopPropagation());
    const choices = Object.assign(document.createElement('div'), { className: 'picture-formats' });
    choices.setAttribute('role', 'radiogroup');
    choices.setAttribute('aria-label', t('game.picture.format'));
    const formats = PICTURE_FORMATS.map((f, i) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: formatName(f), title: `${formatName(f)} (${i + 1})` });
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => choose(f));
      return b;
    });
    choices.append(...formats);
    const saveButton = Object.assign(document.createElement('button'), { type: 'button', className: 'picture-save', textContent: t('game.picture.save') });
    saveButton.addEventListener('click', () => void save());
    const size = Object.assign(document.createElement('div'), { className: 'small' });
    const status = Object.assign(document.createElement('div'), { className: 'small picture-status' });
    status.setAttribute('role', 'status');
    const actions = Object.assign(document.createElement('div'), { className: 'picture-actions' });
    const fill = () => {
      const own = plugins.slots.get('pause.picture').flatMap((entry) => plugins.call('a pause.picture entry', () => entry.render({ get format() { return format; }, take })) ?? []);
      actions.replaceChildren(saveButton, iconButton('open', t('game.picture.open'), host.openFile), ...own);
    };
    fill();
    root.append(titleRow(t('game.picture.title'), closeButton(t('game.picture.close'), close)), choices, size, actions, Object.assign(document.createElement('div'), { className: 'small', textContent: t('game.picture.invite') }), Object.assign(document.createElement('div'), { className: 'small', textContent: t('game.picture.recipe') }), status);
    const frame = Object.assign(document.createElement('div'), { id: 'pause-frame' });
    frame.setAttribute('aria-hidden', 'true');
    const marks = document.createElement('canvas');
    frame.append(marks);
    container.append(frame, root);
    box = { root, frame, marks, size, status, save: saveButton, formats, unwatch: plugins.slots.watch((slot) => slot === 'pause.picture' && fill()) };
    choose(format);
  }

  function close(): void {
    if (!box) return;
    if (job) end((j) => j.fail(new Cancelled('the box for pictures was closed')));
    box.unwatch();
    box.root.remove();
    box.frame.remove();
    box = undefined;
    movedAt = -Infinity;
    container.classList.remove(MOVES_CLASS);
  }

  function choose(f: PictureFormat): void {
    if (job) return;
    // the line about the last picture has its size
    if (f !== format) say('');
    format = f;
    box?.formats.forEach((b, i) => b.setAttribute('aria-checked', String(PICTURE_FORMATS[i] === f)));
    showFrame();
    showState();
  }

  /** The frame, with the logo as it will be in the picture. */
  function showFrame(): void {
    if (!box) return;
    const { width, height } = pictureFrame(format, windowSize(), shape);
    Object.assign(box.frame.style, { width: `${width}px`, height: `${height}px` });
    box.frame.classList.toggle('whole', format === 'screen' && !shape);
    const ratio = Math.min(window.devicePixelRatio, 2);
    box.marks.width = Math.round(width * ratio);
    box.marks.height = Math.round(height * ratio);
    const pen = box.marks.getContext('2d');
    if (pen && logo) drawLogo(pen, box.marks, logo);
    const size = sizeNow(format);
    box.size.textContent = `${size.width} × ${size.height}`;
  }

  function showState(): void {
    if (!box) return;
    for (const b of [box.save, ...box.formats]) b.disabled = !!job;
    if (job) say(t('game.picture.making'));
    else if (box.status.textContent === t('game.picture.making')) say('');
  }

  function say(what: string): void {
    if (!box) return;
    box.status.textContent = what;
    // (on a low screen it stands below the edge of the box)
    if (what) box.status.scrollIntoView({ block: 'nearest' });
  }

  window.addEventListener('resize', showFrame, { signal });
  signal.addEventListener('abort', close, { once: true });

  return {
    get isOpen() {
      return !!box;
    },
    /** A picture is on its way: the camera stands. */
    get busy() {
      return !!job;
    },
    open,
    close,
    save: () => void save(),
    choose,
    /** Says something in the box, which opens for it. */
    tell(text: string): void {
      open();
      say(text);
    },
    /** The format of an opened picture (without one the player's choice stays), and the shape of one of a whole screen, when the window has another one; undefined: the pictures of this window again. */
    useShape(opened: { format?: PictureFormat; screen: number | undefined } | undefined): void {
      shape = opened?.screen;
      choose(opened?.format ?? format);
    },
    /** The next format, or the one before. */
    step: (by: number) => choose(PICTURE_FORMATS[(PICTURE_FORMATS.indexOf(format) + by + PICTURE_FORMATS.length) % PICTURE_FORMATS.length]!),
    /** Once per frame of the pause: the box goes away while the camera moves. */
    moves(now: number, moved: boolean, dragging: boolean): void {
      if (moved || (dragging && now - movedAt < STILL_MS)) movedAt = now;
      if (box) container.classList.toggle(MOVES_CLASS, now - movedAt < STILL_MS);
    },
    draw,
    take,
    /** Another logo (tests). */
    useLogo(url: string | undefined): Promise<void> {
      logoUrl = url;
      logo = logoLoad = undefined;
      return loadLogo();
    },
  };
}

export type GamePicture = ReturnType<typeof makeGamePicture>;
