/** The whole Arna Luxury Living logo (mark and company name), for sign-in style pages. */
export function CompanyLogo({ width = 180, className = '' }: { width?: number; className?: string }) {
  return (
    <span className={`block ${className}`} role="img" aria-label="Arna Luxury Living">
      <img src="/brand/lockup-light.png" alt="" width={width} className="mx-auto block h-auto dark:hidden" style={{ width }} />
      <img src="/brand/lockup-dark.png" alt="" width={width} className="mx-auto hidden h-auto dark:block" style={{ width }} />
    </span>
  )
}

/** Arna Luxury Living mark with the app name: dark strokes on light surfaces, white on dark ones. */
export default function Logo({ size = 28, showName = true, descriptor = false, className = '' }: { size?: number; showName?: boolean; descriptor?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`} role="img" aria-label="Arna One by Arna Luxury Living">
      <span className="relative inline-block shrink-0" style={{ width: size, height: size }} aria-hidden="true">
        <img src="/brand/symbol-light.png" alt="" width={size} height={size} className="block h-full w-full object-contain dark:hidden" />
        <img src="/brand/symbol-dark.png" alt="" width={size} height={size} className="hidden h-full w-full object-contain dark:block" />
      </span>
      {showName && (
        <span className="leading-tight" aria-hidden="true">
          <span className="block whitespace-nowrap font-semibold tracking-tight">Arna <span className="text-brand-ink">One</span></span>
          <span className="hidden whitespace-nowrap text-[0.65rem] font-normal uppercase tracking-widest text-slate-500 sm:block">{descriptor ? 'Workforce Management' : 'Arna Luxury Living'}</span>
        </span>
      )}
    </span>
  )
}
