import { describe, expect, it } from 'vitest';
import { BRAND } from './brand';
import { contrastRatio, DARK_PALETTE, LIGHT_PALETTE, paletteFor } from './palette';

const AA = 4.5;
const PAIRS: [string, keyof typeof LIGHT_PALETTE, keyof typeof LIGHT_PALETTE][] = [
  ['body text on screen', 'ink', 'bg'], ['body text on cards', 'ink', 'card'], ['quiet text on screen', 'muted', 'bg'],
  ['quiet text on cards', 'muted', 'card'], ['quiet text on subtle tiles', 'muted', 'subtle'],
  ['button text on primary', 'onPrimary', 'primary'], ['link/ghost text on cards', 'accent', 'card'], ['link text on screen', 'accent', 'bg'],
  ['text on the soft primary tint', 'onPrimarySoft', 'primarySoft'], ['text on ok tint', 'onOkBg', 'okBg'],
  ['text on warning tint', 'onWarnBg', 'warnBg'], ['text on danger tint', 'onDangerBg', 'dangerBg'],
  ['white on the success button', 'onSolid', 'ok'], ['white on the danger button', 'onSolid', 'danger'],
  ['management teal on cards', 'teal', 'card'], ['danger text on cards', 'danger', 'card'],
];

describe('palettes', () => {
  it('light and dark define exactly the same colours', () => {
    expect(Object.keys(DARK_PALETTE).sort()).toEqual(Object.keys(LIGHT_PALETTE).sort());
  });
  it('every colour is a #RRGGBB value', () => {
    for (const p of [LIGHT_PALETTE, DARK_PALETTE]) for (const [k, v] of Object.entries(p)) expect(v, k).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });
  it('dark is really dark and light is really light (screen versus text)', () => {
    expect(contrastRatio(DARK_PALETTE.bg, '#000000')).toBeLessThan(contrastRatio(DARK_PALETTE.bg, '#FFFFFF'));
    expect(contrastRatio(LIGHT_PALETTE.bg, '#FFFFFF')).toBeLessThan(contrastRatio(LIGHT_PALETTE.bg, '#000000'));
  });
  for (const [mode, p] of [['light', LIGHT_PALETTE], ['dark', DARK_PALETTE]] as const) {
    for (const [what, fg, bg] of PAIRS) {
      it(`${mode}: ${what} meets WCAG AA (4.5:1)`, () => { expect(contrastRatio(p[fg], p[bg])).toBeGreaterThanOrEqual(AA); });
    }
  }
  it('paletteFor picks by resolved mode', () => {
    expect(paletteFor('dark')).toBe(DARK_PALETTE);
    expect(paletteFor('light')).toBe(LIGHT_PALETTE);
  });
  it('contrastRatio is symmetric and 21 for black on white, 1 for the same colour', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#3949AB', '#3949AB')).toBe(1);
  });
});

describe('Arna One brand', () => {
  it('uses the four brand colours exactly', () => {
    expect(BRAND).toEqual({ ivory: '#F8F6F2', gold: '#D4AF7A', charcoal: '#2B2B2B', onyx: '#0B0B0B' });
  });
  it('light mode: Ivory surface, Onyx text, Gold actions', () => {
    expect(LIGHT_PALETTE.bg).toBe(BRAND.ivory);
    expect(LIGHT_PALETTE.ink).toBe(BRAND.onyx);
    expect(LIGHT_PALETTE.primary).toBe(BRAND.gold);
    expect(LIGHT_PALETTE.onPrimary).toBe(BRAND.onyx);
  });
  it('dark mode: Onyx surface, Ivory text, Gold actions', () => {
    expect(DARK_PALETTE.bg).toBe(BRAND.onyx);
    expect(DARK_PALETTE.ink).toBe(BRAND.ivory);
    expect(DARK_PALETTE.primary).toBe(BRAND.gold);
    expect(DARK_PALETTE.onPrimary).toBe(BRAND.onyx);
  });
  it('Charcoal is the dark-mode divider', () => {
    expect(DARK_PALETTE.line).toBe(BRAND.charcoal);
  });
  it('gold text is only used where it is readable (the deeper gold in light mode)', () => {
    expect(contrastRatio(LIGHT_PALETTE.accent, LIGHT_PALETTE.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(DARK_PALETTE.accent, DARK_PALETTE.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(BRAND.gold, LIGHT_PALETTE.card)).toBeLessThan(4.5); // why the deeper gold exists
  });
});
