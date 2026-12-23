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
| **Blue (`brand`)** | `#eef1fe`   | `#dbe2fd`    | `#c3cffc`      | `#6c83f3`   | `#415eee`    | `#2840bd`    | Selection, focus rings, active nav, scheduled posts, organic series    |
| **Lavender**       | `#f5f2ff`   | `#e8e1ff`    | `#dcd2ff`      | `#cbbdff`   | `#b9a6ff`    | `#9278f5`    | AI/MCP badges, in-review states, paid-ads washes, paid series          |
| **Yellow (`sun`)** | `#fffbeb`   | `#fff3c4`    | `#ffe899`      | `#ffd84d`   | `#ffca00`    | `#e3a800`    | Pre-flight reach warnings, ad spend-cap alerts, token-expiring notices |

Blue marks what is selected or in focus. It never fills a button in the webapp: actions are ink (see **Buttons**).

## Webapp foundations

Tokens live in [`packages/app/src/styles/app.css`](packages/app/src/styles/app.css). Use them through Tailwind classes.

- **Typefaces:** Inter Variable with its optical-size axis, and Geist Mono for code, keys, tokens, and URLs only. `packages/app/src/main.ts` loads both from the bundle, so every machine renders the same faces. Numbers use Inter with `tabular-nums`.
- **Neutrals:** `gray-*` in light and `obsidian-*` in dark. `zinc-*` is for data (logo colours) and theme previews, not for UI.
- **Contrast:** text is at least 4.5:1 and large text 3:1 in both themes. `gray-500` and `obsidian-400` are the lightest text colours allowed.
- **Focus:** `focus-visible:ring-2 focus-visible:ring-ring` on every control. Fields use `focus:border-blue-400` with a 3px soft ring.

| Role                 | Classes                                                                    |
| -------------------- | -------------------------------------------------------------------------- |
| Page title (one h1)  | `text-2xl leading-8 font-medium`                                           |
| Card or group title  | `text-[15px] font-medium`                                                  |
| Row title, body      | `text-sm`, with `font-medium` for a row's own name                         |
| Field label          | `text-[13px] font-medium`                                                  |
| Caption, meta, badge | `text-xs`                                                                  |
| Metric               | `text-[28px]` or `text-3xl`, `font-normal tracking-[-0.02em] tabular-nums` |

Corners: `rounded-2xl` for page cards and lists, `rounded-xl` for fields and boxes inside a card, `rounded-full` for buttons, tabs, and segments. A card never holds another bordered card; separate its parts with space or a hairline. Labels use sentence case, and no label sits above a heading in capitals.

## Webapp components

- **Buttons:** `primary` is ink (black, white in dark) and there is one per view, in the page header. Row actions are `secondary`, the quieter one of a pair is `ghost`, and destructive ones are `danger`. Shortcut hints hide on touch screens.
- **Page header:** the title on the left, at most one line that sums up the page, and the page's actions on the right. On a phone the actions stay beside the title and wrap below it when they don't fit. Search lives in the sidebar and on `⌘K`, not in the header.
- **Networks:** `PealPlatformIcon`, `PealPlatformLabel`, `PealPlatformAvatar`, and `PealAdNetworkLabel` show a network by its mark in the text colour. Don't use initials or coloured dots. An icon without its name needs an accessible name.
- **Choices:** `PealTabs` when the choice swaps the content below it, `PealSegmented` for a setting with a few values, `PealSelect` for longer lists. Selected chips are blue-tinted, never filled.
- **Lists:** rows share one bordered `PealSettingsListCard` with hairlines, a column header from `md` up, and the count in its footer. On a phone the row's name takes the full width.
- **Charts:** gridlines at round values with their labels in a left gutter, dates placed under their points, and red only for errors.
- **Status:** a badge for a state someone should notice. A healthy state is plain muted text.
- **Empty states:** say what is missing ("No posts yet"), what it's for, and offer the one action that fills it. A filter with no results says "No matching posts" and offers to clear it.

## Webapp Navigation & Ergonomics

- **6 top-level workspace nav items:** `Overview` · `Publish` (list, calendar, and queue views, and the composer) · `Media` · `Analytics` · `Ads` · `Settings`. A count shows only above zero.
- **Grouped settings navigation:**
  - **Workspace:** `General` · `Connections` · `Members` · `Billing` · `Security`.
  - **Developers:** `API Keys` · `OAuth` · `MCP` · `Webhooks` · `Logs`.
  - **Account (`/account/settings/*`):** `General` · `Security` · `Appearance` · `Notifications`.
- **Light, dark, and system themes:** Neutral surfaces driven by semantic CSS custom properties (`:root` + `.dark` in [`packages/ui/src/tokens/colors.css`](packages/ui/src/tokens/colors.css)), zero raw HTML injection, zero React dependencies.
