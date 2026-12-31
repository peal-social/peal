---
title: Use minimalist isometric wireframe SVGs with motion instead of raster 3D art
author: Maxime
date: 2026-12-18
branch: t3/f9f0493d
id: l-5d333cd1
scope: repo
status: superseded
src: agent
touches:
  - bun.lock
  - packages/site/astro.config.mjs
  - packages/site/package.json
  - packages/site/src/components/site-footer.astro
  - packages/site/src/components/site-header.astro
  - packages/site/src/layouts/base-layout.astro
  - packages/site/src/styles/site.css
  - packages/ui/package.json
  - packages/ui/src/app/PealIcon.ts
  - packages/ui/src/tokens/cx.ts
---

> Superseded on 2026-12-30. The site was redesigned in light, without illustrations or a dark theme outside the docs. Follow DESIGN.md.

## Decided
- Use minimalist 30-degree isometric architectural wireframe SVGs (`fill-card stroke-foreground/20`, `stroke-linejoin="round" stroke-linecap="round"`, crisp `5.3px` extruded slabs via `packages/site/src/lib/iso-geometry.ts`) across `@peal/site` marketing visuals (`packages/site/src/components/visuals/iso-*.astro`) and `control-plane-diagram.astro`.
- Apply Peal's 3 signature brand colors surgically (~90% monochrome wireframe + ~10% semantic dark-mode WCAG-safe accents): Peal Blue (`#415eee` light / `#6c83f3` dark + `fill-[#415eee]/10`) for organic publishing & verified readback, Peal Lavender (`#5b21b6` / `#9278f5` light / `#b9a6ff` dark + `fill-[#9278f5]/10`) for AI agents, Remote MCP & Ads Change Sheets, and Peal Yellow (`#e3a800` light / `#ffca00` dark + `fill-[#ffca00]/15`) for pre-flight keystones, X `$0.20` guardrails, USD caps & `PEAL_ENCRYPTION_KEY` seals.
- Animate isometric scenes and below-the-fold bento grids with exact-pinned vanilla JS `motion` (`15.0.3` in `packages/site/package.json`, pulling zero `react` packages) via `packages/site/src/lib/motion.ts` (`animate`, `inView`, `stagger`) initialized idempotently in `packages/site/src/layouts/base-layout.astro`: spring Z-lift on scroll-in and card hover (`[data-iso-hover-target]`), SVG `pathLength` draws (`[data-iso-draw]`), and calm 2.8s conduit `pathOffset` pulses (`[data-iso-pulse]`), all strictly paused under `prefers-reduced-motion: reduce`.

## Tried and ruled out
- Shaded 3D raster renders and heavy glow/gradient artwork: explicitly rejected by the owner because raster shading clashes with Peal's crisp Swiss wireframe design system, bloats page weight, and fails to adapt cleanly across light/dark Zinc surfaces.
- Installing `framer-motion` directly or React-coupled animation libraries: workspace invariants (`scripts/repo-invariants.test.ts`) ban `react` across the monorepo; vanilla `motion` (`15.0.3`) keeps `react` optional and installs zero React packages.
- Binding hover-lift via `scene.closest("article")` without an explicit attribute: docs and blog pages wrap whole prose articles in `<article>`, so hover targets must use `[data-iso-hover-target]` (falling back to the SVG scene itself).
- Animating above-the-fold hero LCP text with `[data-motion-stagger]`: keep hero headlines immediately visible at `opacity: 1` for zero LCP regression.

## Watch out
- `motion`'s `animate()` returns a thenable `Timeline`; always prefix bare fire-and-forget calls with `void animate(...)` (or retain controls) to satisfy `typescript/no-floating-promises` in `oxlint.config.ts`.
- Avoid `typeof window` in `packages/site/src/lib/motion.ts` (`anti-slop/no-runtime-typeof`) and use `element.dataset` instead of `getAttribute("data-...")` (`unicorn/prefer-dom-node-dataset`).
- Never place 30-degree isometric polygons inside a `preserveAspectRatio="none"` SVG (which distorts the 30-degree projection); keep isometric plinths in a dedicated `preserveAspectRatio="xMidYMid meet"` SVG.

## In the code:
- `packages/site/package.json` (`"motion": "15.0.3"`)
- `packages/site/src/lib/iso-geometry.ts`
- `packages/site/src/lib/motion.ts`
- `packages/site/src/layouts/base-layout.astro`
- `packages/site/src/components/visuals/iso-publishing-stack.astro`
- `packages/site/src/components/visuals/iso-ads-change-sheet.astro`
- `packages/site/src/components/visuals/iso-mcp-bridge.astro`
- `packages/site/src/components/visuals/iso-media-vault.astro`
- `packages/site/src/components/visuals/iso-self-host-containers.astro`
- `packages/site/src/components/visuals/iso-agency-review.astro`
- `packages/site/src/components/marketing/bento-grid.astro`
- `packages/site/src/components/marketing/bento-card.astro`
- `packages/site/src/components/marketing/open-source-proof.astro`
- `packages/site/src/components/marketing/control-plane-diagram.astro`
- `packages/site/src/pages/dev/[...slug].astro`
