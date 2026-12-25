import { describe, expect, it } from 'vitest';
import { shrinkImage, shrunkSize } from './shrinkImage.js';

describe('shrinkImage (spec 0035, AC-3)', () => {
  it('brings the short side down to 1600 px and never enlarges', () => {
    expect(shrunkSize(4000, 3000)).toEqual({ width: 2133, height: 1600 });
    expect(shrunkSize(3000, 4000)).toEqual({ width: 1600, height: 2133 });
    expect(shrunkSize(1170, 2532)).toEqual({ width: 1170, height: 2532 });
  });

  it('sends a photo of 1 MB or less, a PDF, and a photo the browser cannot read exactly as picked', async () => {
    const small = new File([new Uint8Array(1024 * 1024)], 'screen.png', { type: 'image/png' });
    const pdf = new File([new Uint8Array(2 * 1024 * 1024)], 'steps.pdf', { type: 'application/pdf' });
    const unreadable = new File([new Uint8Array(2 * 1024 * 1024)], 'broken.jpg', { type: 'image/jpeg' });
    expect(await shrinkImage(small)).toBe(small);
    expect(await shrinkImage(pdf)).toBe(pdf);
    expect(await shrinkImage(unreadable)).toBe(unreadable);
  });
});
