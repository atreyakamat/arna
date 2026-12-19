/** Arna One mark and name. The mark has an Onyx-stroke version for light surfaces and an Ivory-stroke version for dark ones. */
export default function Logo({ size = 28, showName = true, descriptor = false, className = '' }: { size?: number; showName?: boolean; descriptor?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`} role="img" aria-label="Arna One">
      <span className="relative inline-block shrink-0" style={{ width: size, height: size }} aria-hidden="true">
        <img src="/brand/symbol-light.png" alt="" width={size} height={size} className="block h-full w-full object-contain dark:hidden" />
        <img src="/brand/symbol-dark.png" alt="" width={size} height={size} className="hidden h-full w-full object-contain dark:block" />
      </span>
      {showName && (
        <span className="leading-tight" aria-hidden="true">
          <span className="block font-semibold tracking-tight">Arna <span className="text-brand-ink">One</span></span>
          {descriptor && <span className="block text-[0.65rem] font-normal uppercase tracking-widest text-slate-500">Workforce Management</span>}
        </span>
      )}
    </span>
  )
}
