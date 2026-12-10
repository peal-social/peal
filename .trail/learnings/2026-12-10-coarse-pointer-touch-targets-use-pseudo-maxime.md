---
title: Coarse-pointer touch targets use pseudo-element hit expansion for small controls and auto height on dense bars
author: Maxime
date: 2026-12-10
branch: t3/87ab5a58
id: l-61177c1c
scope: repo
status: active
src: agent
touches:
  - packages/peal-ui/src/effect/overlays.ts
  - packages/peal-ui/src/effect/overlays/command.ts
  - packages/peal-ui/src/effect/primitives.ts
  - packages/peal-ui/src/effect/toast.ts
  - packages/peal-ui/src/effect/workspace/shell.ts
  - packages/peal-ui/src/effect/workspace/sidebar.ts
  - packages/peal-ui/src/effect/workspace/split-pane.ts
  - packages/peal-ui/src/effect/workspace/view-bar.ts
  - packages/peal-ui/src/styles/globals.css
  - packages/peal-web/src/App.ts
---

## Decided

- In `packages/peal-ui/src/styles/globals.css`, expand coarse-pointer touch hitboxes for small visual controls (`[data-slot="switch"]`, `[data-slot="checkbox"]`, `[data-slot="radio-group-item"]`, `[data-slot="data-row-checkbox"]`, `[data-slot="filter-chip-remove"]`) with `position: relative` and `::after { content: ""; position: absolute; inset: -0.75rem; }` instead of setting `min-height: 2.75rem` directly on them.
- Give square/icon controls (`[data-slot="button"][data-size^="icon"]`, `dialog-close`, `drawer-close`, `toast-close`, `sidebar-search-trigger`, `sidebar-create-trigger`, `theme-toggle-item`, `calendar-day`) both `min-height: 2.75rem` and `min-width: 2.75rem`, and set `height: auto; min-height: 2.75rem` on dense container bars (`tabs-list`, `view-bar`, `sidebar-header`, `workspace-rail-bottom`, `workspace-bottom-tray`) plus `font-size: 1rem` on form inputs to prevent iOS Safari focus zoom.
- Keep `peal-design(no-design-drift)` clean by placing `calc(100vw - 1.5rem)` / `calc(100dvh - 4rem)` viewport caps in `globals.css` rather than arbitrary Tailwind brackets in TS files.

## Tried and ruled out

- Applying `min-height: 2.75rem` directly to `[data-slot="switch"]`, `[data-slot="checkbox"]`, and `[data-slot="button"]` without `min-width`: stretched checkboxes/switches into tall rectangles, left icon buttons narrow (`28×44px`), and clipped controls inside fixed `h-8`/`h-11` containers.
- Arbitrary Tailwind sizing brackets (`max-h-[calc(...)]`, `w-[min(...)]`) in `overlays.ts`, `command.ts`, and `split-pane.ts`: rejected by `peal-design(no-design-drift)`.

## In the code:

- `packages/peal-ui/src/styles/globals.css`
- `packages/peal-ui/src/effect/primitives.ts`
- `packages/peal-ui/src/effect/overlays.ts`
- `packages/peal-ui/src/effect/overlays/command.ts`
- `packages/peal-ui/src/effect/workspace/shell.ts`
- `packages/peal-ui/src/effect/workspace/sidebar.ts`
- `packages/peal-ui/src/effect/workspace/split-pane.ts`
- `packages/peal-ui/src/effect/workspace/view-bar.ts`
