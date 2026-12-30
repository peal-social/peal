---
title: "Monitor Obsidian block system & Dub-Monitor mega-navbar in @peal/site"
author: Maxime
date: 2026-12-18
branch: t3/f9f0493d
id: l-d5852549
scope: repo
status: superseded
src: agent
touches:
  - SELF_HOST.md
  - bun.lock
  - oxfmt.config.ts
  - packages/site/astro.config.mjs
  - packages/site/package.json
  - packages/site/public/llms.txt
  - packages/site/public/robots.txt
  - packages/site/src/components/site-footer.astro
  - packages/site/src/components/site-header.astro
  - packages/site/src/data/changelog.ts
---

> Superseded on 2026-12-30. The site was redesigned in light, without illustrations or a dark theme outside the docs. Follow DESIGN.md.

packages/site implements a Monitor-inspired Obsidian architectural design system (Geist weight 500 + JetBrains Mono, #000000 canvas, continuous 1180px border-x hairline rail #1c1c1c, 9x9px corner registration nodes, zero-radius grid cells vs rounded-full pill controls, Peal Blue/Lavender/Yellow optical prisms, dark-first with clean Light inversion) built from 22 plug-anywhere blocks in packages/site/src/components/blocks/*.astro and a Dub-structured mega-navbar (Product 3+2, Solutions Stage+SDK, Resources, Pricing) in site-header.astro. Keep overflow-x-clip on <main>/<section> so CornerNodes never overflow mobile without breaking position:sticky; keep FeatureSplitBand grid tracks flipped (lg:grid-cols-[1fr_360px] when align=window-left); wrap ComparisonTable toggle+table in a local .peal-compare-scope div for Astro scoped :has() filtering.
