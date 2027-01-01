import jsQR from 'jsqr';
import sharp from 'sharp';
/** Reads a picture of a QR code with an independent library, at the size of a phone's camera picture. */
export async function scan(image: string | Buffer): Promise<string | undefined> {
  const { data, info } = await sharp(image as string).resize(700, 700, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data;
}
