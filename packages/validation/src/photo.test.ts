import { describe, expect, it } from 'vitest';
import { checkPhoto, PHOTO_KEEP_DAYS, PHOTO_MAX_BYTES, PHOTO_MAX_PER_TASK, photoExtension } from './domain';

describe('photo rules (mirror of migration 0031)', () => {
  it('constants are the agreed ones', () => {
    expect(PHOTO_MAX_BYTES).toBe(6 * 1024 * 1024);
    expect(PHOTO_MAX_PER_TASK).toBe(5);
    expect(PHOTO_KEEP_DAYS).toBe(30);
  });
  it('accepts jpeg, png, webp up to exactly 6 MB', () => {
    for (const t of ['image/jpeg', 'image/png', 'image/webp']) expect(checkPhoto({ size: 1, contentType: t })).toBeNull();
    expect(checkPhoto({ size: PHOTO_MAX_BYTES, contentType: 'image/jpeg' })).toBeNull();
  });
  it('refuses empty, too big, non-integer and non-numeric sizes with plain words', () => {
    expect(checkPhoto({ size: 0, contentType: 'image/jpeg' })).toMatch(/empty/i);
    expect(checkPhoto({ size: PHOTO_MAX_BYTES + 1, contentType: 'image/jpeg' })).toMatch(/6 MB/);
    expect(checkPhoto({ size: Number.NaN, contentType: 'image/jpeg' })).not.toBeNull();
    expect(checkPhoto({ size: -5, contentType: 'image/jpeg' })).not.toBeNull();
    expect(checkPhoto({ size: 10.5, contentType: 'image/jpeg' })).not.toBeNull();
  });
  it('refuses other file types (case matters not, spoofed names do not help: type only)', () => {
    for (const t of ['application/pdf', 'image/gif', 'image/svg+xml', 'text/html', '', 'jpeg']) expect(checkPhoto({ size: 10, contentType: t })).toMatch(/JPEG, PNG or WebP/);
    expect(checkPhoto({ size: 10, contentType: 'IMAGE/JPEG' })).toBeNull();
  });
  it('maps type to extension', () => {
    expect(photoExtension('image/jpeg')).toBe('jpg');
    expect(photoExtension('IMAGE/PNG')).toBe('png');
    expect(photoExtension('image/webp')).toBe('webp');
    expect(photoExtension('image/gif')).toBeNull();
  });
});
