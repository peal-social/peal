# Peal Icons (`peal-ui/icons`)

Single source of truth for all SVG assets across Peal (`peal-web`, `peal-site`, `peal-docs`, and future custom UI icons).

- `peal/` — Peal's official 6-triangle hexagon vector mark (`mark.svg`) and its mathematically derived 18×18 tiny-square pixel mark (`pixel-mark.svg`).
- `platforms/` — Authentic true-color SVG marks for all 20 supported publishing & inbox platforms.
- `clients/` — Authentic true-color SVG marks for all AI agents, coding clients, and developer integrations (including Claude, Claude Duet, Cursor, Codex, ChatGPT, OpenAI Dots, Grok Bot, Muse, OpenClaw, and official NousResearch Hermes Agent `nous-girl-black.svg` / `nous-girl-white.svg` assets).

## Usage

Import typed Effect UI renderers directly from `peal-ui/icons`:

```ts
import { clientIcon, pealMark, pealPixelMark, platformIcon } from "peal-ui/icons";
```

Every `.svg` file in this directory is tested by `test/icons.test.ts` so inline renderers and raw SVG files never drift.
