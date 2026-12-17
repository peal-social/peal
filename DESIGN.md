# Peal V2 Design System

Peal V2 shares one cohesive visual identity across the unified Astro 7 site
(`packages/site`) and the Effect UI webapp (`packages/app`), split cleanly
through subpath exports in [`packages/ui`](packages/ui):

- **`@peal/ui/tokens`** ([`packages/ui/src/tokens/peal-mark.ts`](packages/ui/src/tokens/peal-mark.ts) & [`packages/ui/src/tokens/colors.css`](packages/ui/src/tokens/colors.css)): Shared brand mark (`peal-b2-tight.svg`, also at [`.github/logo/peal-mark.svg`](.github/logo/peal-mark.svg)) and core color ramps.
- **`@peal/ui/marketing`** ([`packages/ui/src/marketing/index.ts`](packages/ui/src/marketing/index.ts)): Developer-first editorial Astro blocks and lightweight Effect UI islands for `packages/site`.
- **`@peal/ui/app`** ([`packages/ui/src/app/index.ts`](packages/ui/src/app/index.ts)): Ported `effectcn` (`effect/ui/kit` + Tailwind v4) primitives and reusable inset sidebar Effect UI shell for `packages/app`.

## Shared Core Color Ramps

Derived directly from the six isometric facets of [`.github/logo/peal-mark.svg`](.github/logo/peal-mark.svg), extended with light reusable tints:

| Family             | `50` (Wash) | `100` (Fill) | `200` (Border) | `400` (Mid) | `500` (Core) | `600` (Deep) | Primary Usage                                                          |
| ------------------ | ----------- | ------------ | -------------- | ----------- | ------------ | ------------ | ---------------------------------------------------------------------- |
| **Blue (`brand`)** | `#eef1fe`   | `#dbe2fd`    | `#c3cffc`      | `#6c83f3`   | `#415eee`    | `#2840bd`    | Primary CTA, focus rings, active nav, scheduled posts, organic series  |
| **Lavender**       | `#f5f2ff`   | `#e8e1ff`    | `#dcd2ff`      | `#cbbdff`   | `#b9a6ff`    | `#9278f5`    | AI/MCP badges, in-review states, paid-ads washes, paid series          |
| **Yellow (`sun`)** | `#fffbeb`   | `#fff3c4`    | `#ffe899`      | `#ffd84d`   | `#ffca00`    | `#e3a800`    | Pre-flight reach warnings, ad spend-cap alerts, token-expiring notices |

## Webapp Navigation & Ergonomics

- **5 top-level workspace nav items:** `Publish` (List & Calendar views + Compose) · `Media` · `Analytics` · `Ads` · `Settings`.
- **Grouped settings navigation:**
  - **Workspace:** `General` · `Connections` · `Members` · `Billing` · `Security`.
  - **Developers:** `API Keys` · `OAuth` · `MCP` · `Webhooks` · `Logs`.
  - **Account (`/account/settings/*`):** `General` · `Security` · `Appearance` · `Notifications`.
- **Light, dark, and system themes:** Calm neutral zinc foundation driven by semantic CSS custom properties (`:root` + `.dark` in [`packages/ui/src/tokens/colors.css`](packages/ui/src/tokens/colors.css)), zero raw HTML injection, zero React dependencies.
