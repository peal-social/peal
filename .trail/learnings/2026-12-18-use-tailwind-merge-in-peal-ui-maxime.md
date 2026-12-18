---
title: "Use tailwind-merge in @peal/ui tokens cn() and cx() instead of custom concatenation"
author: Maxime
date: 2026-12-18
branch: t3/f9f0493d
id: l-db66c6f2
scope: repo
status: active
replaces: l-6666b247
src: agent
touches:
  - bun.lock
  - packages/site/astro.config.mjs
  - packages/site/src/layouts/base-layout.astro
  - packages/site/src/styles/site.css
  - packages/ui/package.json
  - packages/ui/src/app/PealIcon.ts
  - packages/ui/src/tokens/cx.ts
  - packages/ui/src/tokens/index.ts
  - packages/ui/test/ui-primitives.test.ts
---

## Decided
- Back `cn()` and its backwards-compatible alias `cx()` in `packages/ui/src/tokens/cx.ts` (exported from `@peal/ui/tokens`) with exact-pinned `tailwind-merge` (`3.7.3` in `packages/ui/package.json`), approved by the owner to replace custom string concatenation and resolve Tailwind CSS v4 utility conflicts cleanly across `@peal/ui`, `@peal/app`, and `@peal/site`.
- Keep the `[popover][data-slot="toaster"]` browser UA reset (`inset: auto`, `background: transparent`, `overflow: visible`) in `packages/ui/src/tokens/colors.css` so top-layer toast stacks position cleanly without clipping shadows.

## Tried and ruled out
- Custom concatenation-only `cx.ts` without `tailwind-merge`: Tailwind v4 stylesheet order let earlier base classes win over appended overrides, forcing manual class-stripping logic and error-prone caller conventions.
- Using `bg-card` on dark-mode switch thumbs: `--card` (`#18181d`) reads darker than `--muted` (`#202026`) and looks like a dark cutout; keep `bg-white` on thumbs.

## In the code:
- `packages/ui/package.json`
- `packages/ui/src/tokens/cx.ts`
- `packages/ui/src/tokens/index.ts`
- `packages/ui/src/tokens/colors.css`
- `packages/ui/test/ui-primitives.test.ts`
