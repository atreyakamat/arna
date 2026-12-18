import { describe, expect, it } from 'vitest';
import { AVATAR_PALETTE_SIZE, avatarFor, avatarInitials } from './avatar';

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('avatars', () => {
  it('initials: first and last word, upper case, safe on odd input', () => {
    expect(avatarInitials('nidhi kavlekar')).toBe('NK');
    expect(avatarInitials('Atreya')).toBe('A');
    expect(avatarInitials('  Mary  Ann  Smith ')).toBe('MS');
    expect(avatarInitials('')).toBe('?');
  });
  it('the same seed always gives the same look; the seed beats the name', () => {
    expect(avatarFor('A B', 'id-1')).toEqual(avatarFor('A B', 'id-1'));
    expect(avatarFor('A B', 'id-1').background).toBe(avatarFor('Z Z', 'id-1').background);
  });
  it('spreads people over the palette', () => {
    const used = new Set(Array.from({ length: 200 }, (_, i) => avatarFor('x', `person-${i}`).background));
    expect(used.size).toBeGreaterThanOrEqual(AVATAR_PALETTE_SIZE - 2);
  });
  it('every colour pair is readable (contrast 4.5:1)', () => {
    for (let i = 0; i < 300; i += 1) {
      const a = avatarFor('x', `p${i}`);
      expect(contrast(a.background, a.foreground)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
