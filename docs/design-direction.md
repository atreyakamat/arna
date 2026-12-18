# Design direction: calm, soft, light on the device

**Feel:** calm and quiet, like a well-run shop floor. Soft surfaces, one accent, generous space. Motion only confirms what the person just did.

## Rules
- **Colour:** Light and Dark palettes live in `packages/shared/src/palette.ts` (WCAG AA tested). The user picks on first launch and can change it any time (web header button, phone Profile -> Appearance).
- **Motion budget:** only `transform`, `opacity` and colour/shadow transitions. Never animate layout (width, height, top, left, margin).
- **Reduced motion:** every animation is off when the device asks for less motion. Web: all motion sits inside `@media (prefers-reduced-motion: no-preference)`. Phone: `useReduceMotion` in `apps/mobile/src/components/motion.ts`.
- **Durations:** 120-320 ms for responses to a tap. The web background is static and `pointer-events: none` (a moving layer under the blurred header redraws every frame on cheap phones).
- **No always-on loops.** Loading pulses stop under reduced motion.
- **Page rise:** once per page change (the page wrapper in `Shell.tsx` is keyed by the address), never when content inside a page swaps.
- **Phone reduced-motion:** read once for the whole app (`createSharedFlag` in `@arna/shared`) and shared by every button and row. Until the phone answers, nothing moves.
- **Print:** the coloured background is hidden, so PDF reports stay plain.

## What is in
- Web: soft two-pool gradient wash behind the app (static), translucent sticky header, page rise on page change, dialog pop, button press, smooth hover and focus. Guarded by `apps/web/src/motion.static.test.ts`.
- Phone: press-scale on buttons and list rows, one gentle fade-in per screen (native driver, no new native module).

## Not yet (backlog)
- Inter on the phone (needs bundling the font files and per-weight font names; the web already uses Inter).
- Vector (SVG) version of the symbol for print.
- Skeleton loaders and list-item enter animations.

## Brand (Arna One, adopted 18 Dec 2026)
- Colours: Ivory #F8F6F2, Arna Gold #D4AF7A, Charcoal #2B2B2B, Onyx #0B0B0B. Light: Ivory surfaces, Onyx text. Dark: Onyx surfaces, Ivory text. Gold marks actions only (dark text on it).
- Plain gold is too pale to read as text on Ivory, so links and gold text use a deeper gold (`accent` on the phone, `brand-ink` on the web). Tests check contrast.
- Logo, favicons, app icon and splash come from `docs/brand/corrected/` (the pack's light symbol was white on Ivory and unreadable; see `docs/brand/README.md`).
