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

// Arna One colours only (Onyx, Charcoal, Ivory, Gold and their tints), so avatars stay black, white and gold.
const PALETTE: ReadonlyArray<readonly [string, string]> = [
  ['#0B0B0B', '#F8F6F2'], ['#2B2B2B', '#D4AF7A'], ['#D4AF7A', '#0B0B0B'],
  ['#F1E6D2', '#4A3510'], ['#E6E1D7', '#0B0B0B'], ['#7A5A1E', '#F8F6F2'],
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
