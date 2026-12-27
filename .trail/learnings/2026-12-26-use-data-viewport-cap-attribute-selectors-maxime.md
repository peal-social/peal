---
title: Use data-viewport-cap attribute selectors in colors.css instead of custom class names
author: Maxime
date: 2026-12-26
branch: t3/webapp-ux-audit-fixes
id: l-082fbf8f
scope: repo
status: active
src: agent
touches:
  - packages/app/src/app/AppHelpers.ts
  - packages/app/src/app/handlers/ads.ts
  - packages/app/src/app/handlers/auth.ts
  - packages/app/src/app/handlers/chrome.ts
  - packages/app/src/app/handlers/connections.ts
  - packages/app/src/app/handlers/publish.ts
  - packages/app/src/app/handlers/shared.ts
  - packages/app/src/app/handlers/workspace.ts
  - packages/app/src/app/views/AppCommandItems.ts
  - packages/app/src/app/views/AppSettingsRouter.ts
---

## Decided
- Express viewport-cap and safe-area rules in `packages/ui/src/tokens/colors.css` using `[data-viewport-cap~="..."]` attribute selectors (for example `modal-panel`, `modal-safe-bottom`, `palette-panel`, `popover-scroll`, `help-popover`) and apply them via `.attr("data-viewport-cap", ...)` in Effect UI components.
- This satisfies both `peal-design(no-design-drift)` (which bans arbitrary `calc(...)` Tailwind brackets in TS) and `fallow:audit` (which reports `css-dead-surface` on custom `.peal-*` class selectors referenced only inside Effect UI `.class(...)` strings).

## Tried and ruled out
- Defining custom `.peal-modal-panel` / `.peal-popover-scroll` classes in `packages/ui/src/tokens/colors.css`: `bun run fallow:audit` failed the PR gate with `styling_introduced: 5` (`css-dead-surface` unreferenced CSS class).

## In the code:
- `packages/ui/src/tokens/colors.css`
- `packages/ui/src/app/PealModal.ts`
- `packages/ui/src/app/PealCommandPalette.ts`
- `packages/ui/src/app/PealFilterSortBar.ts`
- `packages/ui/src/app/shell/AppShell.ts`
