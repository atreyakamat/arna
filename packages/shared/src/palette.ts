import { BRAND } from './brand';
import type { ResolvedTheme } from './theme';

/** Every colour the phone app uses, per mode. Status colours always come with words; colour is never the only signal. */
export interface Palette {
  /** Brand gold: fills for actions (buttons, selected chips). Never used for small text on light surfaces. */
  primary: string; onPrimary: string; primarySoft: string; onPrimarySoft: string;
  /** Gold that is dark enough to read as text, links and icons on screens and cards. */
  accent: string;
  teal: string; tealSoft: string;
  ink: string; muted: string; line: string; outline: string; bg: string; card: string; subtle: string;
  /** Text and icons placed on a solid ok or danger fill (buttons, ticks). */
  onSolid: string;
  ok: string; okBg: string; onOkBg: string;
  warn: string; warnBg: string; onWarnBg: string;
  danger: string; dangerBg: string; onDangerBg: string;
  info: string; infoBg: string;
  /** Late-arrival bars in charts; and the "done" tick in password hints. */
  late: string; good: string;
}

export const LIGHT_PALETTE: Palette = {
  primary: BRAND.gold, onPrimary: BRAND.onyx, primarySoft: '#F1E6D2', onPrimarySoft: '#4A3510',
  accent: '#7A5A1E',
  teal: '#7A5A1E', tealSoft: '#F1E6D2',
  ink: BRAND.onyx, muted: '#5C5850', line: '#E6E1D7', outline: '#CFC9BD', bg: BRAND.ivory, card: '#FFFDF9', subtle: '#F0EDE6',
  onSolid: '#FFFFFF',
  ok: '#2E7D32', okBg: '#E8F5E9', onOkBg: '#1B5E20',
  warn: '#B26A00', warnBg: '#FFF4E5', onWarnBg: '#663C00',
  danger: '#D32F2F', dangerBg: '#FFE4E1', onDangerBg: '#8C1D18',
  info: '#7A5A1E', infoBg: '#F1E6D2',
  late: '#ED9B24', good: '#15803D',
};

export const DARK_PALETTE: Palette = {
  primary: BRAND.gold, onPrimary: BRAND.onyx, primarySoft: '#2B2418', onPrimarySoft: '#EBD7B3',
  accent: BRAND.gold,
  teal: BRAND.gold, tealSoft: '#2B2418',
  ink: BRAND.ivory, muted: '#A8A398', line: BRAND.charcoal, outline: '#46433D', bg: BRAND.onyx, card: '#161616', subtle: '#1E1E1E',
  onSolid: BRAND.onyx,
  ok: '#5BBF6E', okBg: '#12301A', onOkBg: '#A5E3B0',
  warn: '#E0A030', warnBg: '#33260F', onWarnBg: '#F5D08A',
  danger: '#F2766F', dangerBg: '#3A1819', onDangerBg: '#F9B9B5',
  info: BRAND.gold, infoBg: '#2B2418',
  late: '#E0A030', good: '#5BBF6E',
};

export const paletteFor = (mode: ResolvedTheme): Palette => (mode === 'dark' ? DARK_PALETTE : LIGHT_PALETTE);

const channel = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
/** WCAG contrast ratio between two #RRGGBB colours (1 to 21). */
export const contrastRatio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
