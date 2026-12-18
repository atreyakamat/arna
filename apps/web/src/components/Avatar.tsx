import { avatarFor } from '@arna/shared'

/** Generated avatar (initials on a stable colour per person). No photos are stored anywhere. */
export function Avatar({ name, seed, size = 32, ring = false }: { name: string; seed?: string; size?: number; ring?: boolean }) {
  const look = avatarFor(name, seed)
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold"
      style={{
        width: size, height: size, fontSize: size * 0.38, background: look.background, color: look.foreground,
        boxShadow: ring ? '0 0 0 2px #0f766e' : undefined,
      }}
    >
      {look.initials}
    </span>
  )
}
