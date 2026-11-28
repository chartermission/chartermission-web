import sharp from 'sharp';

/** A white triangle in a dark translucent circle, `size` px across: marks a picture as a video. */
function playButton(size: number): Buffer {
  const r = size / 2;
  const t = size * 0.19;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<circle cx="${r}" cy="${r}" r="${r - 2}" fill="#0f172a" fill-opacity="0.62" stroke="#ffffff" stroke-opacity="0.9" stroke-width="${Math.max(2, size * 0.025)}"/>` +
      `<path d="M ${r - t * 0.7} ${r - t} L ${r + t * 1.1} ${r} L ${r - t * 0.7} ${r + t} Z" fill="#ffffff"/>` +
      `</svg>`,
  );
}

/**
 * A link-preview picture: 1200×630 for wide pictures, a square for avatars and logos; small JPEG.
 * `play` draws a play button in the middle (video stills).
 */
export async function previewJpeg(data: Buffer, opts: { play?: boolean } = {}): Promise<Buffer> {
  const image = sharp(data, { failOn: 'error', limitInputPixels: 50_000_000 }).rotate();
  const meta = await image.metadata();
  const upright = (meta.orientation ?? 1) >= 5;
  const width = (upright ? meta.height : meta.width) ?? 0;
  const height = (upright ? meta.width : meta.height) ?? 0;
  if (!width || !height) throw new Error('not an image');
  const wide = width / height >= 1.25;
  const side = Math.max(200, Math.min(800, width, height));
  const sized = image
    .resize(wide ? { width: 1200, height: 630, fit: 'cover', position: 'attention' } : { width: side, height: side, fit: 'cover', position: 'attention' })
    .flatten({ background: '#ffffff' });
  if (opts.play) sized.composite([{ input: playButton(Math.round((wide ? 630 : side) * 0.3)), gravity: 'centre' }]);
  return sized.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}
