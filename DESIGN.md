---
version: "2.0"
name: Peal
description: "Dual-theme design system for Peal across workspace app, marketing site, blog, documentation, and transactional email. Light mode uses a warm-neutral canvas (#fafaf9) with crisp white cards (#ffffff) and deep ink (#0c0a09). Dark mode uses a deep indigo-tinted near-black canvas (#090a0f) with a 4-step charcoal surface ladder, 3-step hairline borders, and subtle top-edge highlights. Peal blue (#415eee) is the single chromatic UI accent; lavender (#b9a6ff) and sun (#ffca00) are reserved for the mark, BrandField glows, and pixel art. All components are built on Effect UI (effect/ui/kit) and Tailwind CSS v4 using semantic CSS custom properties with zero dark: utility classes."
---

# Peal Design System

This document is the canonical visual and interaction specification for Peal. It is kept in lockstep with [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) and [tokens.css](packages/peal-ui/src/styles/tokens.css). [tokens.test.ts](packages/peal-ui/test/tokens.test.ts) checks the neutral surfaces against tokens.css and WCAG AA contrast in both modes.

## Core Principles

1. **Fixed brand anchors.** Peal's mark and brand identity rest on seven non-negotiable anchors:
   - Brand blue: `#415eee`
   - Lavender: `#b9a6ff` (mark, BrandField glows, and pixel art only — never body text)
   - Sun: `#ffca00` (mark, BrandField glows, and pixel art only — never body text)
   - Warm light canvas: `#fafaf9`
   - Light primary surface: `#ffffff`
   - Light primary ink: `#0c0a09`
   - Destructive crimson: `#d92d20`
2. **Restrained single chromatic accent.** `#415eee` (and its luminance-tuned dark-mode tokens) is scarce: brand mark, primary/active emphasis, links, selection, scheduled states, and focus rings. Never introduce a second chrome accent and never flood sections with decorative blue fills.
3. **Hierarchy through surface steps and 1px hairlines.** Structure comes from subtle surface luminance steps and 1px hairline borders — never heavy drop shadows. Drop shadows appear only on floating overlays (popovers, menus, dialogs, command palettes, toasts).
4. **Token-only dual theming.** Light and dark themes switch exclusively through semantic CSS custom properties (`:root` for light, `:root.dark` / `:root[data-theme="dark"]` for dark) paired with `color-scheme: light` / `color-scheme: dark`. Component code never uses Tailwind `dark:` utilities, guaranteeing visual consistency across both modes.
5. **Accessibility and product invariants outrank taste.** Every foreground/background pair passes WCAG 2.1 AA (`>= 4.5:1` for body and small text; `>= 3:1` for UI graphics and focus rings) in both light and dark modes. Every interactive primitive uses `effect/ui/kit` for ARIA roles, roving keyboard navigation, Escape dismissal, and focus restoration. `prefers-reduced-motion` disables ambient animations everywhere.

---

## Color System

### Light Theme (`:root`)

#### Surface Ladder

| Role          | Token                                   | Hex                      | Usage                                                 |
| ------------- | --------------------------------------- | ------------------------ | ----------------------------------------------------- |
| Canvas        | `--background`, `--canvas`              | `#fafaf9`                | App floor, site floor, sidebar rail                   |
| Surface 1     | `--card`, `--surface-1`                 | `#ffffff`                | Primary cards, workspace panels, tables               |
| Surface 2     | `--muted`, `--secondary`, `--surface-2` | `#f5f5f4`                | Inset panels, code blocks, quiet pills, table headers |
| Surface 3     | `--accent`, `--surface-3`               | `#efeeec`                | Hover fills, active navigation rows, pressed surfaces |
| Surface 4     | `--popover`, `--surface-4`              | `#ffffff`                | Floating menus, popovers, dialogs, command palette    |
| Top highlight | `--surface-highlight`                   | `rgb(255 255 255 / 80%)` | Subtle inner top highlight on lifted panels           |

#### Hairline Ladder

| Role              | Token                          | Hex       | Usage                                               |
| ----------------- | ------------------------------ | --------- | --------------------------------------------------- |
| Tertiary hairline | `--hairline-tertiary`          | `#efeeec` | Subtle internal table/list cell dividers            |
| Hairline          | `--border`, `--hairline`       | `#e7e5e4` | Structural borders for cards, panels, rails, tables |
| Strong hairline   | `--input`, `--hairline-strong` | `#d6d3d1` | Form input borders, prominent menu/dialog rims      |

#### Ink Hierarchy (4-Step — all `>= 4.5:1` on Canvas through Surface 3)

| Step         | Token                                  | Hex       | Contrast on `#fafaf9` / `#efeeec` |
| ------------ | -------------------------------------- | --------- | --------------------------------- |
| Primary ink  | `--foreground`, `--ink`                | `#0c0a09` | `18.9:1` / `17.0:1`               |
| Muted ink    | `--ink-muted`                          | `#44403c` | `9.9:1` / `8.9:1`                 |
| Subtle ink   | `--ink-subtle`                         | `#57534e` | `7.3:1` / `6.6:1`                 |
| Tertiary ink | `--muted-foreground`, `--ink-tertiary` | `#716b66` | `5.0:1` / `4.5:1`                 |

#### Brand Blue Ramp (Light)

| Token                     | Hex       | Usage                                                                  |
| ------------------------- | --------- | ---------------------------------------------------------------------- |
| `--brand`                 | `#415eee` | Brand fills (white text `5.2:1`), focus rings (`5.0:1`), scheduled dot |
| `--brand-hover`           | `#2f47c9` | Hover fill for brand surfaces (white text `7.3:1`)                     |
| `--brand-pressed`         | `#22339a` | Pressed state for brand fills (white text `10.5:1`)                    |
| `--brand-focus`, `--ring` | `#415eee` | Focus-visible ring                                                     |
| `--brand-tint`            | `#e8ecfd` | Soft selection and active highlight surface                            |
| `--brand-text`            | `#2f47c9` | Links and inline brand text (`7.0:1` on canvas, `6.2:1` on tint)       |

---

### Dark Theme (`:root.dark`, `:root[data-theme="dark"]`)

The dark palette is derived directly from Peal's deep indigo (`#0f1650`) and warm ink (`#0c0a09`). True black (`#000000`) is never used as a canvas or surface.

#### Surface Ladder (4-Step Charcoal)

| Role          | Token                                   | Hex                     | Usage                                        |
| ------------- | --------------------------------------- | ----------------------- | -------------------------------------------- |
| Canvas        | `--background`, `--canvas`              | `#090a0f`               | Deep indigo-tinted near-black page floor     |
| Surface 1     | `--card`, `--surface-1`, `--sidebar`    | `#101219`               | Primary cards, workspace panels, sidebar     |
| Surface 2     | `--muted`, `--secondary`, `--surface-2` | `#161923`               | Inset containers, code blocks, table headers |
| Surface 3     | `--accent`, `--surface-3`               | `#1d202d`               | Interactive hover containers, active rows    |
| Surface 4     | `--popover`, `--surface-4`              | `#222636`               | Elevated popovers, menus, dialogs, tooltips  |
| Top highlight | `--surface-highlight`                   | `rgb(255 255 255 / 6%)` | 1px top inner edge on lifted dark panels     |

#### Hairline Ladder (3-Step)

| Role              | Token                          | Hex       | Usage                                       |
| ----------------- | ------------------------------ | --------- | ------------------------------------------- |
| Tertiary hairline | `--hairline-tertiary`          | `#1a1d28` | Subtle row/cell partitions                  |
| Hairline          | `--border`, `--hairline`       | `#252836` | Primary structural borders                  |
| Strong hairline   | `--input`, `--hairline-strong` | `#35394b` | Form control borders, floating overlay rims |

#### Ink Hierarchy (4-Step — all `>= 4.5:1` on Canvas through Surface 4)

| Step         | Token                                | Hex       | Contrast on `#090a0f` / `#222636` |
| ------------ | ------------------------------------ | --------- | --------------------------------- |
| Primary ink  | `--foreground`, `--ink`              | `#f5f5f4` | `18.1:1` / `13.8:1`               |
| Muted ink    | `--ink-muted`                        | `#c2c6d6` | `11.6:1` / `8.8:1`                |
| Subtle ink   | `--muted-foreground`, `--ink-subtle` | `#a3a8bc` | `8.4:1` / `6.4:1`                 |
| Tertiary ink | `--ink-tertiary`                     | `#9298ae` | `6.9:1` / `5.2:1`                 |

#### Brand Blue Ramp (Dark)

| Token                     | Hex       | Usage                                                          |
| ------------------------- | --------- | -------------------------------------------------------------- |
| `--brand`                 | `#415eee` | Peal brand anchor fill (white text `5.2:1`)                    |
| `--brand-hover`           | `#4b67f4` | Luminous dark hover lift (white text `4.6:1`)                  |
| `--brand-pressed`         | `#3551dc` | Pressed state (white text `6.3:1`)                             |
| `--brand-focus`, `--ring` | `#6b84ff` | Crisp dark focus ring (`4.6:1` even on Surface 4)              |
| `--brand-tint`            | `#16204a` | Deep Peal indigo highlight tint                                |
| `--brand-text`            | `#8da4ff` | Links and inline emphasis (`8.4:1` on canvas, `6.6:1` on tint) |

---

### Semantic States, Charts, and Code Syntax

| State                | Light (`fill` / `text` / `tint`)  | Dark (`fill` / `text` / `tint`)   |
| -------------------- | --------------------------------- | --------------------------------- |
| Success / Published  | `#16a34a` / `#166534` / `#ecfdf3` | `#22c55e` / `#4ade80` / `#102b1d` |
| Warning / Approval   | `#e0a800` / `#854d0e` / `#fef9c3` | `#f59e0b` / `#fbbf24` / `#30240c` |
| Destructive / Failed | `#d92d20` / `#b42318` / `#fef2f2` | `#d92d20` / `#fca5a5` / `#3a1518` |
| Unconfirmed / Draft  | `#a8a29e` / `#57534e` / `#f5f5f4` | `#7d8398` / `#a3a8bc` / `#1d202d` |

- **Charts**: `--chart-1..5` map Peal blue, lavender, sun, deep/lifted blue, and neutral slate (`#415eee`, `#b9a6ff`, `#ffca00`, `#22339a`, `#716b66` in light; `#6b84ff`, `#b9a6ff`, `#ffca00`, `#8da4ff`, `#9298ae` in dark).
- **Code syntax**: Shiki and code blocks consume `--code-background` (= `--muted`), `--code-foreground`, `--code-comment`, `--code-punctuation`, `--code-keyword`, `--code-string`, `--code-constant`, `--code-type`, and `--code-deleted`. Every token passes `>= 4.5:1` on `--code-background` in both light and dark modes.

---

## BrandField

The BrandField (`#0f1650` -> `#16206a` -> `#1e2d8c` radial base layered with `#415eee` blue, `#b9a6ff` / `#8e86fa` lavender, and `#ffca00` sun glows plus `0.32` grain) is an intentional dark anchor shared by both light and dark themes for marketing heroes, closing CTA bands, and editorial covers. Text inside BrandField is always crisp white (`#ffffff`) with translucent white rails (`16%`), ticks (`55%`), and captions (`60%`).

---

## Typography

One unified typeface family: **Geist Sans** for UI and editorial copy, **Geist Mono** strictly for code, identifiers, numeric readouts where monospaced alignment aids scanning, taxonomy eyebrows, and `<kbd>` shortcuts.

| Role             | Size   | Weight      | Line Height | Tracking            |
| ---------------- | ------ | ----------- | ----------- | ------------------- |
| Display XL       | `56px` | `600`       | `1.05`      | `-0.03em`           |
| Display LG       | `40px` | `600`       | `1.10`      | `-0.025em`          |
| Display MD       | `30px` | `600`       | `1.18`      | `-0.02em`           |
| Headline         | `24px` | `600`       | `1.25`      | `-0.02em`           |
| Section Title    | `18px` | `500`–`600` | `1.35`      | `-0.015em`          |
| Card Title       | `15px` | `600`       | `1.40`      | `-0.01em`           |
| Body             | `14px` | `400`       | `1.50`      | `0`                 |
| Body SM          | `13px` | `400`       | `1.45`      | `0`                 |
| Caption          | `12px` | `400`       | `1.40`      | `0`                 |
| Button / Control | `14px` | `500`       | `1.20`      | `0`                 |
| Eyebrow (Mono)   | `12px` | `400`–`500` | `1.30`      | `+0.4px` (`0.04em`) |
| Keycap (`<kbd>`) | `12px` | `400`       | `1.00`      | `0`                 |

- Headings stay at weight `500`–`600` — never `700+`.
- `font-variant-numeric: tabular-nums` is baked into every metric, table cell, price, badge, countdown, and count.

---

## Geometry, Density, and Elevation

### Radii

- `4px` (`rounded-sm`): `<kbd>` keycaps, status chips, compact badges
- `6px` (`rounded-md`): tags, filter chips, menu rows, tab triggers
- `8px` (`rounded-lg`, `--radius`): inputs, selects, menus, popovers, toasts (`rounded-full` pill corners for action buttons and filter pills)
- `12px` (`rounded-xl`, `rounded-dialog`): cards, panels, tables, lists, dialogs, drawers
- `16px` (`rounded-frame`): product showcase frames and media stages

### Control Heights & Touch Targets

- Extra Small: `28px` (`h-7`) — compact toolbar actions and view-bar filters
- Small: `30px` (`h-7.5`)
- Default: `32px` (`h-8`) — buttons, text inputs, selects, horizontal tab lists align on one baseline
- Search / Large: `38px` (`h-9.5`)
- Coarse pointers (`@media (pointer: coarse)`): interactive controls expand hit area to `>= 44px` (`min-h-11`).

### Workspace Geometry, Density & Motion

The workspace shell uses dense, keyboard-first proportions backed by `workspaceGeometryPx`, `motionMs`, and `motionEasing` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) and verified by [geometry.test.ts](packages/peal-ui/test/geometry.test.ts):

- **Shell frame:** `8px` outer `--canvas` gutter (`--workspace-gutter`), `244px` expanded / `52px` collapsed (`⌘\`) left sidebar rail (`--workspace-rail-width` / `--workspace-rail-collapsed-width`), and an inset `rounded-xl` (`12px`) `--surface-1` workspace panel with `1px` `--hairline` border and subtle `--shadow-panel` elevation.
- **Sidebar cadence:** `28px` workspace switcher + circular `28×28` quick search and create triggers, `28px` nav rows (`padding: 0 8px`, `gap: 8px`, `rounded-lg`, `13px` weight `500`, `14px` icon, instant `--surface-3` active fill with `0ms` transition), `28px` sentence-case section headers (`12px` weight `500`), and a consolidated `uiAccountMenu` in the sidebar footer. Mobile navigation uses `uiDrawer`.
- **Header & view bars:** Sticky `44px` location header (`padding: 0 12px`, bottom hairline, breadcrumb + right actions) and single-line `44px` view/filter bar with `28px` pill filter tabs (`padding: 0 10px`, `12px` weight `500`, `rounded-full`).
- **Grouped data lists & split panes:** `36px` `--surface-2` group headers (`13px` weight `500`, inline `tabular-nums` count), `44px` inset `rounded-lg` rows (`uiDataList` + `uiDataRow` + `uiContextMenu`, monospaced ID/date with `tabular-nums`, `24px` hairline label pills, `--surface-2` fill + `2px` `--brand` left edge on the active keyboard cursor), `400px` left list / flexible right detail split panes (`uiSplitPane`), and `380px` inspector drawers (`uiInspectorPane`).
- **Motion:** Highlight fade-in `0ms`, highlight fade-out `150ms`, quick transitions `100ms`, regular transitions `250ms`, easing `cubic-bezier(0.25, 0.46, 0.45, 0.94)` (`--ease-out-quad`). Floating overlays animate via `[data-starting-style]` / `[data-ending-style]` (`overlay-motion`) and disable motion under `prefers-reduced-motion`.

See [INTERACTIONS.md](INTERACTIONS.md) for the keyboard grammar, scope stack, focus zones, and modality arbitration contract.

### Elevation & Shadows

- Cards, sidebars, toolbars, and tables rely on surface step + 1px hairline border (`--border`), with a subtle top inner edge (`--surface-highlight`) on dark elevated panels — zero drop shadow.
- Floating overlays (popovers, dropdown menus, tooltips, command palette, dialogs, toasts) use `--shadow-overlay` or `--shadow-dialog` paired with `--hairline-strong` / `--border`.

---

## Theme Plumbing (Zero FOUC)

All web surfaces (`peal-web`, `peal-site`, `peal-blog`, `peal-docs`) share [theme.ts](packages/peal-ui/src/lib/theme.ts):

- Storage key: `peal-theme` with values `"system" | "light" | "dark"` (default `"system"`).
- Pre-paint inline `<script>` executes in `<head>` before first paint, setting `.dark`, `data-theme`, `data-theme-preference`, `color-scheme`, and `<meta name="theme-color">`.
- Third-party embeds synchronize with theme changes: Shiki code blocks consume `--code-*`, Cloudflare Turnstile reads `getResolvedTheme()` and updates on `subscribeTheme()`, and Shotstack Studio restyles via CSS custom properties only.

---

## Component Architecture (`peal-ui`)

- Every reusable primitive, overlay, layout, chart, emoji picker, and marketing/blog block lives once in `packages/peal-ui/src/effect/` on `effect/ui`, `effect/ui/html`, and `effect/ui/kit`.
- Styled with Tailwind CSS v4 and `data-slot` plus kit `data-*` state attributes (`data-checked`, `data-active`, `data-open`, `data-invalid`, `data-disabled`) so state changes never rebuild large class strings in JS.
- Marketing (`peal-site`) and blog (`peal-blog`) render static blocks via `HtmlServer.renderToHtml` (0 KB client JS) and hydrate only interactive islands (`SiteHeader`, `HeroStage`, `AccountPricer`, `FaqSection`, `RateCard`, `CodeBlock`, `ConnectMenu`, `SiteFooter`) via a zero-React Effect UI Astro bridge (< 25 KB gzipped per island).
- Transactional emails (`peal-emails`) remain on `react-email`, consuming typed light `emailColors` and `stateDots` from [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts).

---

## Product & Compliance Guardrails

- **Analytics**: Never sum organic and paid metrics.
- **AI suggestions**: Never auto-apply; always require explicit user confirmation.
- **Inbox delivery safety**: Never offer a Resend action on `unconfirmed` outbound messages.
- **Legal disclosures**: Preserve required consumer & labor law notices (billing cancellation/withdrawal controls on the billing page only, platform API disclosures).
- **Pricing**: Always source prices and tiers from `peal-contract/rate-card`.
- **HTML safety**: Zero raw HTML injection (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`) in app and email code.
