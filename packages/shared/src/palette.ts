import type { ResolvedTheme } from './theme';

/** Every colour the phone app uses, per mode. Status colours always come with words; colour is never the only signal. */
export interface Palette {
  primary: string; onPrimary: string; primarySoft: string; onPrimarySoft: string;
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
  primary: '#3949AB', onPrimary: '#FFFFFF', primarySoft: '#DEE0FF', onPrimarySoft: '#0E2288',
  teal: '#00695C', tealSoft: '#D7F5EF',
  ink: '#1B1B21', muted: '#5F6170', line: '#E3E4EC', outline: '#C6C8D4', bg: '#F5F6FA', card: '#FFFFFF', subtle: '#F1F2F7',
  onSolid: '#FFFFFF',
  ok: '#2E7D32', okBg: '#E8F5E9', onOkBg: '#1B5E20',
  warn: '#B26A00', warnBg: '#FFF4E5', onWarnBg: '#663C00',
  danger: '#D32F2F', dangerBg: '#FFE4E1', onDangerBg: '#8C1D18',
  info: '#3949AB', infoBg: '#E8EAF6',
  late: '#ED9B24', good: '#15803D',
};

export const DARK_PALETTE: Palette = {
  primary: '#8C9BFF', onPrimary: '#0B1240', primarySoft: '#2A3262', onPrimarySoft: '#D3D8FF',
  teal: '#4DB6A5', tealSoft: '#16332F',
  ink: '#EEF0F5', muted: '#A3AABB', line: '#2A303C', outline: '#3D4555', bg: '#12151B', card: '#1B2029', subtle: '#222834',
  onSolid: '#0F1218',
  ok: '#5BBF6E', okBg: '#12301A', onOkBg: '#A5E3B0',
  warn: '#E0A030', warnBg: '#33260F', onWarnBg: '#F5D08A',
  danger: '#F2766F', dangerBg: '#3A1819', onDangerBg: '#F9B9B5',
  info: '#8C9BFF', infoBg: '#222A52',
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
