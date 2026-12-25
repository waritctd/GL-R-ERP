// Shrinks a phone photo in the browser before upload (spec 0035), so one call stays small on mobile data.

export const SHRINK_ABOVE_BYTES = 1024 * 1024;
const MAX_SHORT_SIDE = 1600;
const JPEG_QUALITY = 0.85;
// Past this many pixels a phone browser may hand back a blank canvas (iOS Safari stops near 16.7 million).
const MAX_CANVAS_PIXELS = 16_000_000;

/** The size to draw at: the short side at most 1600 px, never enlarged. */
export function shrunkSize(width, height) {
  const scale = Math.min(1, MAX_SHORT_SIDE / Math.min(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** The picture as the browser shows it, phone rotation applied. */
async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A JPEG or PNG above 1 MB becomes a JPEG whose short side is at most 1600 px, with white behind transparent areas.
 * Anything else, a photo the browser cannot read, one too long or wide for a phone's canvas, and a result that is
 * not smaller all come back as the original file, so the reporter is never stuck: the server rules decide.
 */
export async function shrinkImage(file) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size <= SHRINK_ABOVE_BYTES) return file;
  try {
    const image = await decode(file);
    const { width, height } = shrunkSize(image.width, image.height);
    if (width * height > MAX_CANVAS_PIXELS) return file;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    image.close?.();
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY); });
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}
