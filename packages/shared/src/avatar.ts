/**
 * Generated avatars: no photos are stored. The same person always gets the same colour pair (chosen from a fixed,
 * accessible palette by hashing a stable seed such as the profile id), plus their initials.
 * Every pair has a text/background contrast of at least 4.5:1.
 */
export interface AvatarLook {
  initials: string;
  background: string;
  foreground: string;
}

const PALETTE: ReadonlyArray<readonly [string, string]> = [
  ['#DBEAFE', '#1E3A8A'], ['#DCFCE7', '#14532D'], ['#FEF3C7', '#78350F'], ['#FCE7F3', '#831843'],
  ['#EDE9FE', '#4C1D95'], ['#CCFBF1', '#134E4A'], ['#FFEDD5', '#7C2D12'], ['#E0E7FF', '#312E81'],
  ['#FEE2E2', '#7F1D1D'], ['#ECFCCB', '#365314'], ['#CFFAFE', '#164E63'], ['#F3E8FF', '#581C87'],
];

export const AVATAR_PALETTE_SIZE = PALETTE.length;

export function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = [...(parts[0] ?? '')][0] ?? '';
  const last = parts.length > 1 ? ([...(parts[parts.length - 1] ?? '')][0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

/** FNV-1a: tiny, stable across devices, no dependencies. */
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function avatarFor(name: string, seed?: string | null): AvatarLook {
  const [background, foreground] = PALETTE[hash((seed && seed.length > 0 ? seed : name).toLowerCase()) % PALETTE.length]!;
  return { initials: avatarInitials(name), background, foreground };
}
