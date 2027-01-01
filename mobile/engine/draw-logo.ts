/** Stands in for electron/engine/tools/draw-logo.ts: the browser draws the same paths on a canvas. */
import type { Logo } from '../../shared/contracts';
import { DoclyError } from '../../electron/engine/core/errors';

export async function drawLogo(logo: Logo, width: number): Promise<Buffer> {
  const canvas = new OffscreenCanvas(Math.round(width), Math.max(1, Math.round((width * logo.height) / logo.width))), c = canvas.getContext('2d'), k = width / logo.width;
  if (!c) throw new DoclyError('too-large', 'This picture is too large for this device.', 'Choose a smaller size.');
  c.imageSmoothingQuality = 'high';
  for (const { d, at, fill, opacity, hidden } of logo.items) {
    if (hidden) continue;
    const path = new Path2D(d);
    c.save(); c.setTransform(k * at[0], k * at[1], k * at[2], k * at[3], k * at[4], k * at[5]); c.globalAlpha = opacity;
    if (fill.kind === 'picture') { c.clip(path, 'evenodd'); const image = await createImageBitmap(new Blob([Uint8Array.from(atob(fill.image.slice(fill.image.indexOf(',') + 1)), (b) => b.charCodeAt(0))])); c.drawImage(image, fill.x, fill.y, fill.width, fill.height); image.close(); }
    else {
      if (fill.kind === 'solid') c.fillStyle = fill.color;
      else { const g = c.createLinearGradient(...fill.from, ...fill.to); for (const s of fill.stops) g.addColorStop(s.at, s.color); c.fillStyle = g; }
      c.fill(path, 'evenodd');
    }
    c.restore();
  }
  return Buffer.from(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
/** A worker cannot read SVG files. The page turns them into pictures before they get here (see bridge.ts). */
export async function drawSvg(): Promise<never> { throw new DoclyError('corrupted', 'This drawing is damaged and could not be read.'); }
