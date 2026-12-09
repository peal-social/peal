---
title: peal-ui cx() does not merge Tailwind v4 utilities and popover viewports need explicit inset/slot resets
author: Maxime
date: 2026-12-09
branch: t3/ui-ux-audit-vs-linear
id: l-6666b247
scope: repo
status: active
src: agent
touches:
  - DESIGN.md
  - packages/peal-ui/src/effect/overlays.ts
  - packages/peal-ui/src/effect/overlays/command.ts
  - packages/peal-ui/src/effect/primitives.ts
  - packages/peal-ui/src/effect/primitives/collapsible.ts
  - packages/peal-ui/src/effect/primitives/display.ts
  - packages/peal-ui/src/effect/primitives/toggle.ts
  - packages/peal-ui/src/effect/primitives/toolbar.ts
  - packages/peal-ui/src/effect/toast.ts
  - packages/peal-ui/src/effect/workspace/data-list.ts
---

## Decided

- Branch mutually exclusive Tailwind utilities in `peal-ui` components rather than appending overrides after conflicting base utilities. `cx()` is `Html.classNames()` (plain concatenation, no `tailwind-merge`), so Tailwind CSS v4 stylesheet order silently lets base utilities (`border border-transparent`, `px-3`, `px-1.5`, `gap-3 p-4`, `h-8`, `p-[3px]`) win over later `@utility hairline` / `px-2` / `px-0` / `gap-2 p-3` / `h-7.5` / `p-0` classes.
- Reset `[data-slot="toaster"]` in `globals.css`'s `[popover]:is(...)` rule and pass `inset-auto right-4 bottom-14` in `toast.ts`. Browser UA `[popover]` styles set `inset: 0`, opaque `Canvas` background, and `overflow: auto`, which otherwise pins toasts to `(0, 0)` and clips `--shadow-overlay`.
- Use `import * as Net from "node:net"` (lazy property access inside server-only `visitorAddress`) in `packages/peal-web/src/measurement/relay.ts` instead of `import { isIP } from "node:net"`. Eager named destructuring hits Vite's browser-external Proxy getter at module eval and breaks `/__workbench/` and client dev hydration.

## Tried and ruled out

- Keeping `border border-transparent` in `buttonBaseClass` and `badgeBaseClass` while applying `hairline` / `hairline-strong` in variant maps: compiled CSS rendered `1px solid rgba(0, 0, 0, 0)` (invisible borders) on `outline`, `secondary`, and `destructive` variants.
- Using `bg-card` on `uiSwitch`/`uiSlider` thumbs and `uiTabs` active pills: in dark mode `--card` (`#101219`) sinks darker than `--muted` (`#161923`) and looks like a dark cutout inside switch tracks; use `bg-white` on thumbs and `bg-surface-3 shadow-control` on active tab pills.

## In the code:

- `packages/peal-ui/src/effect/cx.ts`
- `packages/peal-ui/src/effect/primitives.ts`
- `packages/peal-ui/src/effect/overlays.ts`
- `packages/peal-ui/src/effect/toast.ts`
- `packages/peal-ui/src/effect/workspace/shell.ts`
- `packages/peal-ui/src/effect/workspace/sidebar.ts`
- `packages/peal-ui/src/styles/globals.css`
- `packages/peal-web/src/measurement/relay.ts`
