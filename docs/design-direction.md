# Design direction: calm, soft, light on the device

**Feel:** calm and quiet, like a well-run shop floor. Soft surfaces, one accent, generous space. Motion only confirms what the person just did.

## Rules
- **Colour:** Light and Dark palettes live in `packages/shared/src/palette.ts` (WCAG AA tested). The user picks on first launch and can change it any time (web header button, phone Profile -> Appearance).
- **Motion budget:** only `transform`, `opacity` and colour/shadow transitions. Never animate layout (width, height, top, left, margin).
- **Reduced motion:** every animation is off when the device asks for less motion. Web: all motion sits inside `@media (prefers-reduced-motion: no-preference)`. Phone: `useReduceMotion` in `apps/mobile/src/components/motion.ts`.
- **Durations:** 120-320 ms for responses to a tap; the web background drift is 40 s and `pointer-events: none`.
- **No always-on loops** except the slow background drift on web. Loading pulses stop under reduced motion.

## What is in
- Web: soft two-pool gradient wash behind the app, translucent sticky header, staggered page rise, dialog pop, button press, smooth hover and focus. Guarded by `apps/web/src/motion.static.test.ts`.
- Phone: press-scale on buttons and list rows, one gentle fade-in per screen (native driver, no new native module).

## Not yet (backlog)
- Arna One brand pack (palette, type) adoption.
- Skeleton loaders and list-item enter animations.
