/** The picture with the signs in the road tunnels (tunnel-fittings.ts): our own drawing after the Swiss ones. */
import { CanvasTexture, DataTexture, SRGBColorSpace, type Texture } from 'three';
import { SIGN, SIGN_COLUMNS } from './tunnel-fittings.ts';

const CELL = 64;
const GREEN = '#00843d';
const BLUE = '#0a4ea2';

/** The texture, `SIGN_COLUMNS` cells to a row, the first cell at its top left; one plain texel where there is no canvas (tests). */
export function signTexture(): Texture {
  const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas');
  const c = canvas?.getContext('2d');
  if (!canvas || !c) {
    const none = new DataTexture(new Uint8Array([0, 132, 61, 255]), 1, 1);
    none.needsUpdate = true;
    return none;
  }
  canvas.width = canvas.height = CELL * SIGN_COLUMNS;
  c.fillStyle = GREEN;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineCap = c.lineJoin = 'round';
  const cell = (i: number, draw: () => void) => {
    c.save();
    c.translate((i % SIGN_COLUMNS) * CELL, Math.floor(i / SIGN_COLUMNS) * CELL);
    c.fillStyle = c.strokeStyle = '#ffffff';
    draw();
    c.restore();
  };
  c.font = `bold ${CELL * 0.4}px sans-serif`;
  for (let i = 1; i < 32; i++) cell(i, () => c.fillText(`${i * 10} m`, CELL / 2, CELL / 2, CELL * 0.94));
  const line = (width: number, points: readonly (readonly [number, number])[]) => {
    c.lineWidth = width;
    c.beginPath();
    points.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
  };
  // someone who runs to a door
  cell(SIGN.man, () => {
    c.fillRect(42, 8, 16, 48);
    c.beginPath();
    c.arc(29, 13, 5, 0, 2 * Math.PI);
    c.fill();
    line(7, [[26, 23], [22, 37]]);
    line(4, [[26, 23], [35, 28], [39, 23]]);
    line(4, [[25, 22], [16, 24], [12, 31]]);
    line(5, [[22, 37], [31, 43], [30, 55]]);
    line(5, [[22, 37], [17, 47], [7, 48]]);
  });
  cell(SIGN.arrow, () => {
    line(7, [[10, 32], [50, 32]]);
    line(7, [[36, 18], [51, 32], [36, 46]]);
  });
  cell(SIGN.sos, () => {
    c.fillStyle = BLUE;
    c.fillRect(0, 0, CELL, CELL);
    c.fillStyle = '#ffffff';
    c.font = `bold ${CELL * 0.42}px sans-serif`;
    c.fillText('SOS', CELL / 2, CELL / 2 + 1, CELL * 0.86);
  });
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  // (the shader counts the rows from the top)
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}
