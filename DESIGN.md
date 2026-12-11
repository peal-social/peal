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

| Role              | Token                          | Hex                    | Usage                                                                                           |
| ----------------- | ------------------------------ | ---------------------- | ----------------------------------------------------------------------------------------------- |
| Tertiary hairline | `--hairline-tertiary`          | `#efeeec`              | Subtle internal table/list cell dividers                                                        |
| Hairline          | `--border`, `--hairline`       | `#e7e5e4`              | Structural borders for cards, panels, rails, tables                                             |
| Strong hairline   | `--input`, `--hairline-strong` | `#d6d3d1`              | Form input borders, the selection bar's rim                                                     |
| Field hover       | `--input-hover`                | `#b8b4b1`              | A text field's border under the pointer and focused                                             |
| Control hover     | `--control-hover`              | `--foreground` at `5%` | Secondary, outline and ghost buttons and the select trigger under the pointer, over any surface |
| Control pressed   | `--control-pressed`            | `--foreground` at `8%` | The same buttons pressed (`aria-pressed`)                                                       |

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

| Role              | Token                          | Hex                     | Usage                                                              |
| ----------------- | ------------------------------ | ----------------------- | ------------------------------------------------------------------ |
| Tertiary hairline | `--hairline-tertiary`          | `#1a1d28`               | Subtle row/cell partitions                                         |
| Hairline          | `--border`, `--hairline`       | `#252836`               | Primary structural borders                                         |
| Strong hairline   | `--input`, `--hairline-strong` | `#35394b`               | Form control borders, the selection bar's rim                      |
| Field hover       | `--input-hover`                | `#515669`               | A text field's border, hovered and focused                         |
| Control hover     | `--control-hover`              | `--foreground` at `6%`  | Buttons and the select trigger under the pointer, over any surface |
| Control pressed   | `--control-pressed`            | `--foreground` at `10%` | The same buttons pressed (`aria-pressed`)                          |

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

- **Destructive fill under the pointer** (`--destructive-hover`): `#b42318` in both themes, the filled destructive button's hover (white text `6.6:1`; on `--destructive` itself white text is `4.8:1`).
- **Charts**: `--chart-1..5` map Peal blue, lavender, sun, deep/lifted blue, and neutral slate (`#415eee`, `#b9a6ff`, `#ffca00`, `#22339a`, `#716b66` in light; `#6b84ff`, `#b9a6ff`, `#ffca00`, `#8da4ff`, `#9298ae` in dark).
- **Code syntax**: Shiki and code blocks consume `--code-background` (= `--muted`), `--code-foreground`, `--code-comment`, `--code-punctuation`, `--code-keyword`, `--code-string`, `--code-constant`, `--code-type`, and `--code-deleted`. Every token passes `>= 4.5:1` on `--code-background` in both light and dark modes.

---

## BrandField

The BrandField (`#0f1650` -> `#16206a` -> `#1e2d8c` radial base layered with `#415eee` blue, `#b9a6ff` / `#8e86fa` lavender, and `#ffca00` sun glows plus `0.32` grain) is an intentional dark anchor shared by both light and dark themes for marketing heroes, closing CTA bands, and editorial covers. Text inside BrandField is always crisp white (`#ffffff`) with translucent white rails (`16%`), ticks (`55%`), and captions (`60%`).

---

## Typography

One unified typeface family: **Geist Sans** for UI and editorial copy, **Geist Mono** strictly for code, identifiers, numeric readouts where monospaced alignment aids scanning, taxonomy eyebrows, and `<kbd>` shortcuts.

### Workspace type scale

The app's text sizes come from one named scale, exposed as Tailwind font-size tokens with paired line heights (`text-micro` … `text-title1`) and mirrored in `typeScalePx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts). The sizes are optically matched to the reference measurements: Geist's cap height is `0.710em` against the measured face's `0.727em`, so each Geist size is the measured size × `1.024`, and each line height is the measured line box unchanged.

| Token     | Size      | Line Height | Typical use                                      |
| --------- | --------- | ----------- | ------------------------------------------------ |
| `micro`   | `11.25px` | `13.3px`    | Counters, dense metadata                         |
| `mini`    | `12.3px`  | `14.5px`    | Secondary labels, filter tabs, keycaps           |
| `small`   | `13.3px`  | `15.7px`    | Default UI text: rows, menus, nav, controls, IDs |
| `regular` | `15.35px` | `18.2px`    | Body copy, prominent row titles                  |
| `large`   | `18.4px`  | `21.8px`    | Dialog titles                                    |
| `title3`  | `20.5px`  | `24.2px`    | Section titles                                   |
| `title2`  | `24.6px`  | `29px`      | Page titles                                      |
| `title1`  | `36.9px`  | `43.6px`    | Hero headings inside the app                     |

- **Weights:** `450` normal, the app's body weight: peal-web sets it on `html` and `body`, and Tailwind's `font-normal` is `450`. The site, blog and docs set no default weight, so their body copy stays `400`. `500` medium, `600` semibold. Headings stay at `500`–`600`, never `700+`. Typed text in text inputs, textareas, native selects, the search field and the command palette's input is `400`; the keyboard shortcuts sheet's large search field types at `500`.
- **Letter-spacing:** `0` for every UI size. Only the identifier style tightens.
- **Line heights:** the scale's line heights are single-line UI line boxes. Copy that wraps (popover, toast and card text, table cells, empty-state descriptions, dialog bodies) uses `leading-copy`: `1.45` (`--leading-copy`, `lineHeights.copy`), the small and mini copy line height.
- **Workspace utilities** keep their names and read the scale (`textUtilitiesScale`):
  - `text-ui`: `small` (`13.3px` / `15.7px`), letter-spacing `0`.
  - `text-ui-xs`: `mini` (`12.3px` / `14.5px`), letter-spacing `0`.
  - `text-ui-id`: `small`, weight `450`, letter-spacing `-0.3px`, `tabular-nums`.
  - `text-ui-lg`: `regular` (`15.35px` / `18.2px`).
  - `text-modal-title`: `large` (`18.4px` / `21.8px`), weight `600`, letter-spacing `0`.
- The scale and the `text-ui*` utilities live in peal-ui's globals.css, so the site's islands and the docs' menus that use them get the same sizes on purpose.
- `font-variant-numeric: tabular-nums` is baked into every metric, table cell, price, badge, countdown, and count.

### Editorial display (site, blog, docs)

| Role                    | Size   | Weight      | Line Height | Tracking            |
| ----------------------- | ------ | ----------- | ----------- | ------------------- |
| Display XL              | `56px` | `600`       | `1.05`      | `-0.03em`           |
| Display LG              | `40px` | `600`       | `1.10`      | `-0.025em`          |
| Display MD              | `30px` | `600`       | `1.18`      | `-0.02em`           |
| Headline                | `24px` | `600`       | `1.25`      | `-0.02em`           |
| Section Title           | `18px` | `500`–`600` | `1.35`      | `-0.015em`          |
| Card Title              | `15px` | `600`       | `1.40`      | `-0.01em`           |
| Body                    | `14px` | `400`       | `1.50`      | `0`                 |
| Body SM                 | `13px` | `400`       | `1.45`      | `0`                 |
| Caption                 | `12px` | `400`       | `1.40`      | `0`                 |
| Button / Control (site) | `14px` | `500`       | `1.20`      | `0`                 |
| Eyebrow (Mono)          | `12px` | `400`–`500` | `1.30`      | `+0.4px` (`0.04em`) |

---

## Geometry, Density, and Elevation

### Radii

Semantic radii (`radiiPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts)):

- `3px` (`rounded-keycap`, `--radius-keycap`): `<kbd>` keycaps, checkboxes
- `4px` (`rounded-sm`): status chips, compact badges
- `5px` (`rounded-segmented`, `--radius-segmented`): the segmented control's items
- `6px` (`rounded-md`): filter chips
- `8px` (`rounded-lg`, `--radius`; `rounded-highlight`, `--radius-highlight`): controls, inputs, tooltips, menu and palette row highlights, list row highlights and group headers (`rounded-highlight`)
- `10px` (`rounded-card`): cards, the sidebar's workspace switcher
- `12px` (`rounded-xl`, `rounded-dialog`; `rounded-overlay`, `--radius-overlay`): the workspace panel, popovers, menus, context menus, select and combobox lists, the command palette, toasts, tables, confirm and form dialogs, the keyboard shortcuts sheet, the top corners of a bottom drawer
- `16px` (`rounded-frame`): product showcase frames and media stages
- `rounded-none` (square): underlined (`line`) tab triggers, which draw their state with a `2px` bottom border
- `rounded-full` (pill): buttons (every size but `inline`), toolbar and header icon buttons, the search field, view tabs, tag pills, filter pills
- `21px` (`rounded-composer`, `--radius-composer`): composer-size dialogs (`uiDialog` with `size: "composer"`, the `750px` fast-create modal).

### Control Heights & Touch Targets

- Toolbar: `28px` (`h-7`, `controlHeightsPx.toolbar`) — button sizes `sm` and `xs`, icon buttons (`icon-sm`, `icon-xs`), the search field and view-bar filters
- Small: `30px` (`h-7.5`) — the select trigger
- Default: `32px` (`h-8`) — buttons, text inputs, native selects, horizontal tab lists align on one baseline
- Search / Large: `38px` (`h-9.5`)
- Keycap (`<kbd>`, `uiKbd`, `keycapPx`): `23px` tall (`--keycap-height`), `20px` minimum width, `4px` padding, `1px` border, `3px` radius (`rounded-keycap`), `mini` text (`12.3px`) at weight `450` on a `13.2px` line, Geist Sans, `--ink-subtle` text, a `--hairline` border and no fill. `uiKbdSequence` sets keycaps `4px` apart: a modifier sits next to its key (`⌘` `K`), and "then" goes between the keys of a sequence (`G` then `P`).
- Compact keycap (`uiKbd` and `uiKbdSequence` with `size: "compact"`, `keycapPx.compact`), only inside tooltips: `19.2px` tall (`--keycap-compact-height`), `18px` minimum width, `2px` padding, `4px` radius (`rounded-sm`), `mini` text at weight `400` on a `13.2px` line, with the same `1px` `--hairline` border, `--ink-subtle` text and no fill.
- Coarse pointers (`@media (pointer: coarse)`): interactive controls expand hit area to `>= 44px` (`min-h-11`). The inline link button (`uiButton` or `uiLinkButton` with size `inline`, "Read more") keeps its `16.5px` line: it sits in a sentence or a line of text, which WCAG 2.5.8 (Target Size, Minimum) exempts as an inline target.

### Form controls

`formControlPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`buttonClasses`, `uiButton`, `uiLinkButton`, `uiInput`, `uiTextarea`, `uiNativeSelect`, `uiSearchField`, and the `uiSelect` trigger):

- **Buttons** are pills (`rounded-full`) at weight `500` with no border. The default size is `32px` tall with padding `0 12px`, a `4px` gap and `small` text. Sizes `sm` and `xs` are the toolbar size: `28px` tall with padding `0 10px` (`8px` before a leading icon), a `4px` gap, `mini` text and a `14px` icon. Icon buttons `icon-sm` and `icon-xs` are `28×28` with a `14px` icon; `icon` stays `32px` and `icon-lg` `38px`; `lg` stays `38px`.
  - **Brand** (the primary action): `--brand` fill, white text, `--shadow-panel`; `--brand-hover` under the pointer and `--brand-pressed` while pressed.
  - **Secondary** and **outline** look the same: transparent, so the button takes the surface it sits on (a card, a popover, a dialog, a drawer), with `--ink-muted` text and its edge a `1px` ring drawn as a shadow (`rgb(12 10 9 / 7%)` in light, `rgb(255 255 255 / 7%)` in dark) over the panel shadow (`--shadow-control-ring`). Under the pointer it takes the `--control-hover` tint and `--foreground` text; while held down or open (`aria-expanded`) the ring strengthens to `10%` (`--shadow-control-ring-pressed`) and the tint stays.
  - **Ghost** (header and toolbar text and icon buttons): transparent with `--ink-tertiary` text until the pointer is on it, then the `--control-hover` tint and `--foreground` text; it keeps them while its menu is open (`aria-expanded`).
  - **Pressed** (a toggle button: `uiButton` with `pressed`, which sets `aria-pressed`; or `data-pressed`), for secondary, outline and ghost: the `--control-pressed` tint, the pressed ring (`--shadow-control-ring-pressed`) and `--foreground` text, under the pointer too. A toggle keeps one variant and one label in both states; the pressed look shows the state, never a switch between variants. A single choice among a few (an ordering, a filter value) is a row of such toggles, each with `aria-pressed`.
  - **Control tints** (`controlFillPercent`): `--control-hover` is `--foreground` at `5%` in light and `6%` in dark, `--control-pressed` at `8%` and `10%`, mixed with transparent (`color-mix(in oklab, …)`), so they darken or lighten whatever surface is under them: `--canvas`, `--card` and `--popover` alike. Over each of those, the hover tint is at least `1.1:1` against the bare surface and the pressed tint at least `1.18:1`, and `--foreground` and `--ink-muted` text keep at least `4.5:1` (`tokens.test.ts`).
  - **Default** (ink fill) and **destructive** (the `--destructive-tint` fill with `--destructive-text`) keep their colours; they take the sizes above.
  - **Destructive solid** (`destructive-solid`), the answer of a destructive confirmation: `--destructive` fill, white text (`4.8:1`), `--shadow-panel`, `--destructive-hover` under the pointer.
  - **Inline link** (size `inline`, with the `link` variant: "Read more"): `16.5px` tall, the `mini` line plus padding `1px 4px`, `8px` radius (`rounded-lg`), `mini` text at weight `450`.
- **Text inputs and textareas:** an input is `32px` tall; both have padding `6px 12px`, `8px` radius, a `1px` `--input` border on a transparent fill (the field takes the surface it sits on, as buttons do), `small` text at weight `400` and a `--muted-foreground` placeholder. Under the pointer the border turns `--input-hover`; focused, it keeps `--input-hover` and adds a `1px` `--brand-focus` outline laid over the border (`outline-offset: -1px`), with no glow. An invalid field (`aria-invalid`, or its field's `data-invalid`) has a `1px` `--destructive` border, kept under the pointer; focused, the `--brand-focus` outline covers it, since the invalid rule sets only the border and the focus rule the outline (`field-states.test.ts` compiles the classes and checks it). The border fades over `150ms` on plain `ease`. A disabled field is at `50%` opacity. A read-only field (`readOnly` on `uiInput` and `uiTextarea`) looks like one at rest and keeps its `--input` border under the pointer; focused, it still takes the focus outline. A native select is a form field and takes the text input's box.
- **Field text** (`uiField`): the description and the error are `mini` on the copy line (`leading-copy`), the description in `--muted-foreground`, the error at weight `500` in `--destructive-text`.
- **Select trigger** (`uiSelect`): a borderless value, `30px` tall (`28px` at `sm`, `24px` at `xs`), padding `1px 28px 1px 10px`, `8px` radius, a transparent `1px` border, `small` text at weight `450`, its `10px` chevron `11px` from the end. It is transparent and takes the `--control-hover` tint under the pointer; while its list is open it keeps that tint and adds `--shadow-control-ring-pressed` (the pressed ring and the panel shadow). Focused, it has the text field's `1px` `--brand-focus` outline laid over its border (`outline-offset: -1px`), not a ring; invalid (`invalid`, which sets `aria-invalid`), its border turns `--destructive` and the focus outline covers it. By default it fills its box; with `width: "fit"` it is as wide as its value, and with `text: "mini"` its value is `mini` at weight `500` (an analytics widget's header, see "Analytics widgets").
- **Search field** (`uiSearchField`, the filter field of lists and catalogues): a `28px` pill, padding `6px 25px 6px 32px`, its `14px` search icon `12px` from the start in `--ink-tertiary` (at `50%` opacity with the field when it is disabled), `small` text at weight `400`, and the text input's border and states. The large one (`size: "large"`, the keyboard shortcuts sheet's) is a `44px` pill, padding `12px 25px 12px 36px`, its `16px` icon `12px` from the start, `small` text at weight `500`, its border `--input-hover` at rest, with the same focus outline. It is named by its `ariaLabel`, or, without one, by a visible `<label for>` naming its `id` (the staff console's fields).
- **Contrast:** `--input-hover` is `2.1:1` on `--card` in light and `2.6:1` in dark, more than `--input` (`1.5:1` and `1.6:1`). It never stands alone: a field's label (or `aria-label`) and its rest border name it, and focus adds the `--brand-focus` outline (over `3:1`), so the hover border is a cue, not the field's only boundary.

### Settings layout

`settingsPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiSettingsPage`, `uiSettingsTitle`, `uiSettingsGroup`, `uiSettingsCard`, `uiSettingsRow`, `uiSettingsCardBody`):

- **Anatomy:** every settings page (and the billing page, which uses the same layout) has, in order: its alerts, if any; the page title, an `h2` with the page's name (`WorkspaceShell.pages.*`); then its sections, each under an `h3`, one level below. The shell's location header holds the page's `h1`. A page whose first section is named after it makes that section's title the page title (`uiSettingsGroup` with `heading: "page"`); any other page starts with `uiSettingsTitle`.

- **Column:** `608px` wide and centred; its cards are `640px` (`max-w-160`), reaching `16px` past the column on each side, so headings sit `16px` in from a card's edge, level with the row labels. The page has `40px` above it from `sm` up (`24px` below), under the panel's `43px` header. Sections are `44px` apart (`settingsPx.groupGap`), and each heading is `12px` above its card. An alert at the top sits `12px` above what follows it (`settingsPx.alertGap`), and the page title `32px` above the first section's heading (`settingsPx.titleGap`): their negative bottom margins take the difference off the column's gap.
- **Page title:** an `h2`, `title2` (`24.6px`) at weight `500` on a `32px` row, with an optional `small` description in `--muted-foreground`.
- **Section heading:** an `h3`, `small` at weight `500` (`--destructive-text` for a danger section), an optional `mini` description in `--muted-foreground`.
- **Card:** `rounded-card` (`10px`), `--card` fill, no border, `--shadow-settings-card`: the panel shadow in light; in dark, where the card and the panel share `--card`, a `1px` `--hairline` ring under the panel shadow.
- **Row:** the card is a size container (`@container`): once it is `512px` wide (`@lg`, `settingsPx.rowBreakpoint`) a row sets its label and control side by side, and below that the control goes under the label at full width. The panel, not the viewport, decides: on a `390px` phone the card is under `512px`, so a long French label ("Nom de l'espace de travail") keeps its own line above the field and the button. A row is at least `64px` tall with a description, `60px` without, padding `16px`, a `12px` gap between the label and the control; the label is `small` at weight `500`, the description `mini` at weight `450` in `--muted-foreground` on its own `14.5px` line box (so a two-line row is `64px`). Rows are divided by a `1px` `--hairline` at the bottom of every row but the last, inset `16px` from each side (`divide-row-inset`).
- **Text input in a row:** `256px` wide (`w-64`) by default once the card is `512px` wide, full width below: a call site passes `w-full @lg:w-64`, since `cx()` doesn't merge classes and the field's own `w-full` outranks a bare `w-64`.

### Detail pages

`detailPagePx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiDetailPage`, `uiDetailSection`, `uiPropertySection`, `uiPropertyRow`, `propertyButtonClass`, `uiCommentComposer` in `peal-ui/effect/workspace/detail-page`, `uiIconMenu`; a post's page, `/:ws/posts/:postId`):

- **Location header:** the breadcrumb ("Posts ›"), then the `h1`: the post's code in `text-ui-id` (`small` at weight `450`) and its first line in `small` at weight `500`, `6px` after it, truncating first so the code and, from `sm` up, the breadcrumb keep their width. A `28×28` ghost `⋯` icon button follows (`uiIconMenu`, its `14px` icon in `--ink-tertiary`), named "More actions" for assistive tech and in a tooltip, opening the post's actions as a menu `4px` below it: Duplicate, Publish now (a draft), Back to draft (a scheduled post or one awaiting approval), then after a separator the destructive Cancel the post and Discard the draft, which ask first (see "Dialogs"). The list row's context menu holds the same rows after Open and Select. The page has no shareable address of its own beyond the app's, so the header's end holds no copy-link button.
- **Columns:** the page is a size container (`@container/detail-page`). Wider than `800px` (`detail-wide:`, `@container detail-page (width > 800px)`; the panel's width, never the viewport's, so the server's HTML and the first paint agree) the content column, at most `620px` (`--detail-content-width`), and the properties column, `363px` (`--detail-properties-width`), sit side by side `43px` apart (`--detail-column-gap`), centred as a pair, their tops `60px` under the header (`--detail-top`). At `800px` and narrower (the `772px` panel of a `1024px` window, a phone) one column at most `620px` wide holds the properties, then the content, `24px` under the header, padded `16px` at the sides (`24px` from `sm` up). Both layouts keep `64px` under the last section and `32px` between the properties and the content when they are one column. The properties come first in the page's order in both layouts, so the keyboard and a screen reader follow the one column's order.
- **Content column:** no cards around sections, `32px` between them. The post's text first, `regular` at weight `450` on a `25.5px` line (`detailPagePx.bodyLineHeight`), wrapping; a thread shows each part in order under its "Part 2" label (`mini` at weight `500` in `--ink-muted`, `8px` above the text), the parts `24px` apart; a draft's "Edit the draft" ghost button follows. A `1px` `--hairline` sits `24px` under the text. Each section after it has its heading `regular` at weight `600` on a `23px` line, an optional `mini` description in `--ink-muted` on the copy line `4px` below, and its content `12px` below. "On each channel" is a list of rows, each padded `8px` above and below with its details `8px` under it: the channel's `14px` mark, its name (`small` at weight `500`), its platform (`mini` in `--ink-muted`) and at the end its status badge, with the details (live since, the post's link, a failure's reason and "Post again", "To check" with its two answers, counts) under it, indented to the name. Review links: two `uiSelect` triggers (`28px`, each named by its visible label, the label above it and the trigger's box both on the column's edge, so only the trigger's text sits `10px` in) and the brand "Create a link" button on one line.
- **Comments:** each comment is an `18px` avatar, the author's name (`small` at weight `500`) and the time (`mini` in `--ink-muted`, `tabular-nums`) on one line, `8px` apart, then the text (`small` at weight `450` on the copy line) `4px` below, indented to the name (`26px`); a thread's comments are `12px` apart, its answer field and its Answer and Resolve buttons under them, and threads `8px` apart. The composer is a card: `12px` radius (`rounded-xl`), a `1px` `--input` border (`--input-hover` while focus is in it, fading over `150ms`), `--card` fill and `--shadow-panel`, padded `12px 16px 10px`; its textarea is borderless, at least `44px` tall, `regular` at weight `400` on a `25.5px` line, its placeholder the field's label; `8px` under it, at its bottom end a `28px` send icon button (`icon-sm`), ghost and disabled while the field is empty, `brand` once it holds text. ⌘Enter (Ctrl+Enter) sends from the field; Enter alone is a new line.
- **Properties column:** an `aside` named "Properties"; sections `24px` apart. The first section has no heading, as the column's name is its label; each other heading is `small` at weight `500` in `--ink-muted`, padded `0 8px` on a `28px` line, and its rows follow `4px` apart. A row is `28px` tall, padded `0 8px`, `8px` radius, a `14px` icon in `--ink-tertiary` (or a status dot centred in a `14px` box, or a channel's mark) `8px` before the value (`small` at weight `500`, truncating). A row whose value is edited here is a ghost button (`propertyButtonClass`) that opens its editor: the `--control-hover` tint under the pointer and while its popover is open (`aria-expanded`), fading over `150ms`, a `1px` `--brand-focus` focus outline. The rows: Status; Scheduled for (the date and time in the post's own time zone, named; a draft's "Not scheduled", named "Scheduled for: Not scheduled" for assistive tech, opens the date and time field, the time zone it is read in under it, and Schedule; once scheduled, focus moves to the post's time row); the slot a queue placed it in; how many review links work (the content column's "Review links" makes them); then the Approval section (awaiting approval, with Request changes and Approve `6px` apart, `4px` under its row) and the Channels section. The post's tags and recycling aren't read by this page yet, so it shows neither.
- **Touch:** on coarse pointers the `⋯` button, the property buttons and the send button take the `44px` hit area (see "Control Heights & Touch Targets").

### Home

`homePagePx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiHomePage`, `uiWorkspaceMark`, `uiSetupBlock`, `uiQuickActions`, `uiQuickAction` in `peal-ui/effect/workspace/home-page`; a section is `uiDetailSection`; the workspace's Home, `/:ws`, drawn by `homeView`):

- **Location header:** "Home" as the `h1`, with no actions of its own.
- **Column:** the page is a size container (`@container/home-page`). Wider than `800px` (`home-wide:`, `@container home-page (width > 800px)`; the panel's width, as on detail pages) one column at most `1080px` wide (`--home-content-width`), centred, `56px` from the panel's edges (`--home-padding-x`) and `70px` under the header (`--home-top`), `10px` lower than a detail page's title (`--detail-top`), as measured on the reference page: at a `1440px` window it starts `56px` in from the panel. At `800px` and narrower it takes a detail page's one column's padding: `24px` under the header, `16px` at the sides (`24px` from `sm` up). `64px` under the last section. A read failure's alert comes first, `12px` above the header.
- **Page header:** the workspace's mark (`uiWorkspaceMark`: its initial, white on `--brand`, `22px` square with `4px` corners, `mini` at weight `600`, hidden from assistive tech since the name follows), then `24px` below it the page title, an `h2` with the workspace's name in `title2` (`24.6px`) at weight `600` on a `32px` line, wrapping, and `6px` under it a one-line description in `regular` (`15.35px`) at weight `450` in `--muted-foreground` ("Write once. Peal posts it everywhere."). Until the workspaces list has this workspace (or when it can't be read) its name isn't known: the mark and the title are skeletons (`uiSkeleton`) of their size, `22px` square and a `24px` bar on the title's `32px` line, never the workspace's id; the description stays. The sections start `32px` below it, `44px` apart (as in settings).
- **Get started** (only while the workspace has no channel: its channels are loaded and none is connected): a `section` named by its title, its border `1px` dashed `--hairline-strong` with `12px` corners (`rounded-xl`), across the column, padded `48px` above and below and `24px` at the sides, centred: the channels illustration (at most `100px` tall), its title `16px` below (an `h2`, `small` at weight `500`: "Connect your channels"), the description `4px` under it (`mini` at weight `450` in `--muted-foreground` on the copy line, wrapping within `480px`), then `12px` below two `28px` pill buttons `8px` apart: "Connect a channel" (`brand`) and "Platforms" (outline, `/platforms`). Under the pointer its illustration docks as an empty state's does (`empty-hover-dock`; still with reduced motion). Its place is not kept while the channels load: most workspaces have channels, and a kept place would collapse on every visit, so only a brand-new workspace sees the block appear; a read failure shows the alert instead. No cards, no tinted fills.
- **Quick actions:** a list named "Quick actions" of up to three links, in a grid of three columns wider than `800px` and one under the other narrower, `4px` apart, set `8px` out so their icons line up with the column's edge. Each is a `28px` ghost row (padding `0 8px`, `8px` radius): a `16px` icon in `--ink-tertiary`, `8px` before its label (`small` at weight `500`) and, `8px` after it, a `mini` line in `--ink-muted` that truncates: "Connect a channel" with the count connected (shown once it is known; left out while "Get started" shows, as the block offers it), "New post" with "Draft it, schedule it or post it now." (only for those who may write or schedule posts), "New chat" with the agent's welcome line (only for those who may use the assistant). With none of them, no list. Under the pointer the `--control-hover` tint, fading over `150ms`; focused, a `1px` `--brand-focus` outline; `44px` tall on coarse pointers.
- **Connect your assistant:** a section as on detail pages (`uiDetailSection`): its heading `regular` at weight `600` on a `23px` line, with "MCP · OAuth" as a tag pill `8px` after it (see "Tags and avatars"), its description `mini` in `--ink-muted` `4px` below, its content `12px` below. The assistants are in-place tabs (`uiTabs`, view-tab pills that wrap onto a second line rather than scroll; `wrap`), named "Assistant", their panel `16px` under them: the field's label (`small` at weight `500`: how this assistant takes the setup), then `8px` below a read-only text input (`32px`, Geist Mono, `--code-foreground`) holding the setup, its text all selected when it takes focus, at least `240px` wide and growing, with "Copy the setup for …" (the copy button) `8px` after it or under it when the row is too narrow, then the sign-in note (`mini` in `--muted-foreground`, copy line) `8px` below. Then, `12px` under the tabs' panel, "Another assistant? Most take this configuration.", a ghost text button (`mini` at weight `500` in `--ink-tertiary`, at least `28px` tall, padding `6px 8px`, `8px` radius, wrapping rather than overflowing a phone's column, set `8px` out so its text lines up with the column; the `--control-hover` tint and `--foreground` text under the pointer and while open) with `aria-expanded`, opening the configuration `8px` under it: a `pre` (`8px` radius, `1px` `--input` border, padding `6px 12px`, Geist Mono `mini` on the copy line, scrolling sideways and focusable) and its copy button. "Try it" follows `32px` below: an `h3` (`small` at weight `500` in `--ink-muted`), then `4px` below the prompts as plain rows padded `8px` above and below, each its title (`small` at weight `500`), its text `2px` under it (`mini` in `--ink-muted`, copy line) and at the end, `12px` after it, a `28×28` copy icon button named "Copy “…”" with the prompt's title, "Copied “…”" once copied (`44px` on coarse pointers).
- **Copy button** (`uiCopyButton`): a `28px` pill, padding `0 10px`, `6px` gap, `mini` text at weight `500` in `--ink-muted`, a `1px` `--hairline` edge on `--surface-2` at `65%`; under the pointer `--surface-3` and `--foreground` text; a `14px` copy icon that turns into a check in `--success` once copied, the label then "Copied.". With no label it is `28×28` and named by `ariaLabel` (a `copiedLabel` alone doesn't give it a label). A labelled one is named by its label. The outcome is announced as a toast (`ShowToastCommand`) wherever it is used: "Copied." once the clipboard has the text, and when the clipboard refuses, the failure ("Copying failed. Select the text and copy it yourself.") with the text it holds selected so it can be copied by hand; never "Copied." when it wasn't.

### Analytics widgets

`analyticsWidgetPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiWidgetCard`, `uiWidgetMetric` in `peal-ui/effect/workspace/widget-card`; the Analytics board, `/:ws/analytics`). The reference app shows no dashboard on the plan measured, so a widget is built from its measured catalog card, type scale, select triggers and view-tab pills.

- **Board:** a grid of widgets `16px` apart (`analyticsWidgetPx.gridGap`): one column, two from `md`, four from `xl`; a widget spans one to four columns and one or two rows.
- **Card:** the settings card's surface (see "Settings layout"): `rounded-card` (`10px`), `--card` fill, no border and no tint, `--shadow-settings-card` (the panel shadow in light; in dark, where the card and the panel share `--card`, a `1px` `--hairline` ring under it), padding `16px`, its header and body `12px` apart. The card is a size container named `analytics-widget`.
- **Header:** from a `480px` card (`widget-wide:`, `@container analytics-widget (width >= 480px)`, `analyticsWidgetPx.wideFrom`) one `28px` line: the title, an `h2` in `small` at weight `500`, truncating, then `8px` after it, at the end, the widget's period and channel selects and its `⋯` menu, `4px` apart. The selects are `uiSelect` triggers at `sm` (`28px`) with `mini` text at weight `500` (`text: "mini"`), as wide as their value up to `160px` (`analyticsWidgetPx.selectMaxWidth`), truncating, each named for assistive tech ("Followers — Period", "Followers — Channel"). The `⋯` is a `uiIconMenu` (`28×28` ghost, see "Detail pages") named "More options for Followers" in its tooltip and for assistive tech, holding move, resize, duplicate, rename and remove. `480px` is what the line needs: two selects at their widest, the `⋯` and their gaps leave the title at least `84px` (`analyticsWidgetPx.titleMinWidth`, "Engagement" whole in both languages). Narrower (a one-column widget of the board, a two-column widget at a `1100px` window, a phone's one column) the `⋯` stays at the end of the title's line, so the title has the line to itself, and the selects take a line of their own `8px` under the range line (`analyticsWidgetPx.narrowControlsGap`), from the start, wrapping if they must; they never stretch to the card's width. A trigger's box starts at the card's content edge, so its text sits `10px` in (its padding), as the review-link selects of a post's page do. On coarse pointers they reach `44px` (see "Control Heights & Touch Targets").
- **Range line:** under the title, `2px` below its line and across the whole card, never beside the selects, `mini` at weight `450` in `--ink-muted`, Geist Sans with `tabular-nums`: the range in the page's locale (`Intl.DateTimeFormat#formatRange` with `dateStyle: "medium"`: "Nov 12 – Dec 11, 2026", "12 nov. – 11 déc. 2026"), each end in a `time` element carrying its ISO date in `datetime`.
- **Metric** (Followers, Engagement, Account views…): no card of its own. The label is `mini` at weight `500` in `--ink-muted`; `4px` under it the value in `title2` (`24.6px`) at weight `600` with `tabular-nums`, Geist Sans, and on its baseline, `8px` after it, the change against the days before in `mini` at weight `450`: `--success-text` for more, `--destructive-text` for fewer, `--ink-muted` for "No change". The words say the direction, so colour is never the only cue. The caption ("Over 30 days", what the followers gained) follows `4px` below, `mini` at weight `450` in `--ink-muted`.
- **Breakdown** (likes, reposts, replies, quotes; posts by platform): tag pills (see "Tags and avatars") with the count as the pill's value, `6px` apart, wrapping: a long name ("Google Business Profile") truncates, its count never.
- **Chart or table:** the description sentence, then at the end of its line the Chart / Table switch, view-tab pills in a toggle group (`uiToggleGroup` with `pill`, see "Tabs and segmented controls"); the table gives the chart's figures.
- **Empty and failed:** an empty widget shows a list empty state (text only, no illustration, its line an `h3` under the widget's `h2`); a failed read shows the alert with its "Try again". The board with no widget keeps the panel empty state and its illustration.
- **View bar:** at the start the 7d / 30d / 90d view tabs (a toggle group) and the "Organic metrics only" tag pill, never truncated (`full`, so "Statistiques organiques uniquement" keeps its last word), a fact about every figure on the page, not a control: organic and paid metrics are never summed, and the board has no paid metric to switch on. At the end Export (its popover) and Reset layout as `28px` ghost buttons with their `14px` icon, then the brand "Add widgets".

### Staff console

`staffConsolePx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`staffPage`, `staffSearchForm`, `staffFilterField`, `staffTextField`, `staffRows`, `staffRow`, `staffFigure` in `packages/peal-web/src/staff/layout.ts`; the pages under `/admin`). The console keeps its own shell and its theme (WCAG 2.1 AA, as the app), and its sidebar rows (see "Workspace Geometry"). The reference app's workspace administration pages (members, billing) are the analogue measured.

- **Column:** the settings column (see "Settings layout"): `640px` wide (`max-w-160`) and centred, `24px` under the panel's header (`40px` from `sm`), its blocks `16px` apart (`staffConsolePx.blockGap`). The panel scrolls; a page with a view bar keeps it at the top (sticky).
- **View bar:** only where the page has an action of its own: System's "Try again" (re-reads the server status and the publishing queue), a `28px` ghost pill at the bar's end (see "Header & view bars"), never a button floating above the cards.
- **Cards:** every titled block is a widget card (`uiWidgetCard`, see "Analytics widgets"): `rounded-card` (`10px`), `--card`, no border and no tint, `--shadow-settings-card`, padding `16px`, its header one `28px` line (the `h2` title in `small` at weight `500`; a title that is an identifier, a short code or a paying workspace's ID, in Geist Mono at weight `450`, `titleMono`). The card's status pills (`uiBadge`, `6px` apart, `staffCardStatus`) go in its `controls`: from a `480px` card (`widget-wide:`) at the end of the title's line; narrower, on a line of their own under the title, from the start and wrapping, so a narrow card's title (an email, an ID) keeps the whole line. A card's one link ("API rate overrides") stays at the end of the title's line (`menu`). Server status, Publishing queue, a workspace, a short link, an account, a paying workspace, its limit overrides and credit problems, webhooks, the rate-limit override and the legal request form are such cards.
- **Figures:** a headline count is a widget metric (`uiWidgetMetric`: `title2` at weight `600`, Geist Sans, `tabular-nums`); a detail figure (`staffFigure`) is its `mini` label at weight `500` in `--ink-muted` over the value in `small`, `4px` under it. Geist Mono only for identifiers (a release, an ID, a hash, a short code, an action name); counts, dates and times are Geist Sans with `tabular-nums`. A card's figures sit one per line, three across from a `480px` card (`widget-wide:`), `16px` apart. Rate limits states its defaults as one `small` line in `--foreground` with `tabular-nums` above its list, `16px` in like the rows ("Default: N req/min · Without payment method: N req/min").
- **Search pages** (Workspaces, Accounts, Short links, Refunds): no card around the search. A toolbar row at the top of the column (`staffSearchForm`, the page's one search landmark): the label, `mini` at weight `500` in `--ink-muted`, `6px` above the row (`staffConsolePx.labelGap`), names the field (`for`), so the field takes no `aria-label` of its own (`uiSearchField` without `ariaLabel`, with the `id` the label names); the search field (`uiSearchField`, `28px`) takes the row, and `8px` after it (`staffConsolePx.searchButtonGap`) the `28px` secondary "Search" pill submits. Filters that apply as they are typed (Audit log) are labelled search fields side by side from `sm`, `12px` apart (`staffConsolePx.fieldGap`); as search fields, Escape clears one, and the list reads again.
- **Action fields** (a staff reason, a refund ID, a workspace to apply a contract request to): the same visible label over a `32px` text input (`staffTextField`), side by side from `sm`, `12px` apart; their hint follows in `mini` in `--muted-foreground`. A placeholder only gives an example ("ws_...", "abc123"), never the label again. On Accounts the staff reason is its own field under the search row, outside the search form, so Enter in it searches nothing.
- **Result rows** (`staffRows`, `staffRow`): a `role="list"` (the rows hold buttons, so it is not a listbox). On the page the list is a settings card (`10px`, `--card`, `--shadow-settings-card`); in a card it reaches the card's edges (`-16px` each side). A row is at least `44px` tall (`staffConsolePx.row.height`), `50px` with a sub-line (`staffConsolePx.row.twoLineHeight`, as the entity rows), padding `0 12px 0 16px` across and `6px` above and below (`staffConsolePx.row.paddingY`, so a wrapped row keeps the room); its title is `small` at weight `500`, or an identifier in Geist Mono at weight `450` (`titleIsId`), over the sub-line in `mini` at weight `450` in `--ink-muted` (Geist Mono when it is an identifier), both truncating. At the end, `8px` after them, the row's status pills and actions (`28px` pills, `6px` apart). Once the title would have less than `192px` (`staffConsolePx.row.titleMinWidth`) beside them, they wrap under it, at the end, `6px` below (`staffConsolePx.row.wrapGap`). Every action is described by its row's title (`aria-describedby` the title's `id`, `staffRowTitleId`), so assistive tech tells "Ban" on one row from "Ban" on the next. Rows are divided by a `1px` `--hairline` inset `16px` (`divide-row-inset`). On coarse pointers the row's pills take `44px` (see "Control Heights & Touch Targets").
- **Account rows** (Accounts, `staffAccountRow`): Open, Act as this account, Resend confirmation (only while the address is unconfirmed), Sign out and Reset 2FA, then last, `16px` after the others (`staffConsolePx.row.dangerGap`), Ban (destructive) or Lift the ban, so the destructive action is never between two others. A contract request's Apply and Close sit `8px` apart (`staffConsolePx.row.pairGap`).
- **Lists that page** keep the list's "Load more" (`28px` outline pill) and the bookmarkable link to the next page under the list, centred.

### Workspace Geometry, Density & Motion

The workspace shell uses dense, keyboard-first proportions backed by `workspaceGeometryPx`, `menuPx`, `commandPalettePx`, `motionMs`, and `motionEasing` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) and verified by [geometry.test.ts](packages/peal-ui/test/geometry.test.ts):

- **Shell frame:** wider than `880px` (see "Breakpoints"), an `8px` outer `--canvas` gutter (`--workspace-gutter`) above and after the panel, with the `36px` bottom tray below it (no gutter when there is no tray, since the sidebar's footer runs to the window's bottom), the `244px` expanded / `52px` collapsed (`⌘\`) left sidebar rail (`--workspace-rail-width` / `--workspace-rail-collapsed-width`), and an inset `rounded-xl` (`12px`) `--surface-1` workspace panel with `1px` `--hairline` border and subtle `--shadow-panel` elevation. At `880px` and narrower the rail hides and the panel is full-bleed: no gutter, radius, border or shadow.
- **Sidebar cadence:** a `43px` top row (`--workspace-header-height`) that lines up with the header's hairline, holding the `28px` workspace switcher + circular `28×28` quick search and create triggers; `28px` nav rows `1px` apart, so one starts every `29px` (`sidebarPx`), with padding `0 9px 0 6px`, a `6px` gap, `rounded-lg`, `13.3px` (`text-ui`) at weight `500` in `--ink-muted` and a `14px` icon in `--ink-tertiary`. The current row takes the `--surface-3` fill at `90%` and `--foreground` text and icon, its fill there at once and gone at once when another row becomes current; a row under the pointer (or `highlighted`, `data-highlighted`, as the workbench draws it) takes `--surface-2` at `70%` and `--foreground` text, its fill shown at once and fading out over `150ms` (`--speed-highlight-in`, `--speed-highlight-out`) while its text fades over `150ms` both ways (`--speed-control-fade`), through `sidebar-row-fade`. `28px` sentence-case section headings, padded `0 4px`, `12.3px` (`text-ui-xs`) at weight `500` in `--ink-muted`, `8px` below what comes before them; they don't collapse, and a long label truncates. A consolidated `uiAccountMenu` sits in the sidebar footer. On coarse pointers a row is `44px` tall. At `880px` and narrower the sidebar opens as a `uiDrawer` from the header's menu button.
- **Header & view bars:** Sticky `43px` location header (`--workspace-header-height`, `padding: 0 12px`, bottom hairline, breadcrumb + right actions; its `h1` takes focus from script when what had focus goes away, such as the drawer's menu button once the window grows wider than `880px`) and a `43px` view/filter bar (`--workspace-view-bar-height`), padded `6px 8px` so its first tab sits `8px` from the panel's edge, in line with the rows' highlight inset. Inspector and split-pane headers use the same `43px`. Below `md` the header is at least `48px` and the view bar at least `44px`; coarse pointers keep the `44px` minimum at every width.
- **View bar composition** (`uiViewBar`): at the start the view tabs (see "Tabs and segmented controls"), the search field and the Filter popover; at the end (`ml-auto`) the Display popover and the primary action ("New post", a `28px` `brand` text button). Filter and Display are `28×28` icon buttons (`uiIconPopover`, `IconPopover`): pills, transparent until the pointer is on them or their popover is open, a `14px` icon in `--ink-tertiary`, named by a tooltip that is also their accessible name; a `6px` `--brand` dot at the top end corner says a filter is set or the display differs from the default. The dot sits out of the flow and the buttons carry no count or changing label, so their state never changes the bar's size. A layout switch (the Posts list or calendar, the Media grid or list) lives inside the Display popover, as its first segmented control, not in the bar. The search field (`viewBarSearchClass`) is `96px` at least and takes the room the bar has up to `160px`, up to `240px` while focused or holding a query.
- **View bar wrap rule:** wider than `880px` the bar is one `43px` line: the start group never wraps and its search field gives up width first. At `880px` and narrower the start group may wrap too. Only when the start group at its narrowest and the end group can't share a line does the end group take a line of its own, still ending at the bar's right edge, never at the start of a line; nothing scrolls sideways. In English the Posts bar is one line from `881px` up with the sidebar (its search field `102px` wide at `881px`); in French its longer tab labels and "Nouvelle publication" put its end group on a second line from `881px` to about `1040px` (and below about `785px` once the panel is full-width).
- **Data lists & split panes:** `44px` rows and `36px` group headers (see "Data lists"), `400px` left list / flexible right detail split panes (`uiSplitPane`), and `380px` inspector drawers (`uiInspectorPane`).
- **Menus** (dropdown and context menus, `menuPx`): `32px` rows and `6px 0` list padding (`menuPx.row`, `menuPx.listPaddingY`), so a menu is `6px`, its rows and section gaps, `6px`, and `2px` of border tall; rows full width with padding `0 18px 0 14px`, `small` text at weight `450`, a `16px` icon or check, `8px` gap, keycaps at the end; `12px` gap between sections (`menuPx.sectionGap`, `--menu-section-gap`), a `1px` `--hairline` centred in it. A submenu opens `4px` to the side of its row, which ends in a chevron. Checkbox and radio items show a `16px` check while checked. When any row of a menu has an icon or a check, the rows without one keep an empty `16px` leading slot, so every label starts at the same x.
- **Row highlight** (`overlay-row`): a `::before` inset `0 4px` (`--overlay-row-inset`) with `rounded-highlight` corners and a neutral fill (`--overlay-row-fill`, `--foreground` at `8%`; `--destructive-tint` on destructive rows). It appears at once (`--speed-highlight-in`) and fades out over `150ms` (`--speed-highlight-out`) on plain `ease`.
- **Selects and comboboxes** (`selectPx`): list padding `4px 0`, `32px` options with padding `0 35px 0 12px`, `small` text at weight `450`, and a `16px` check at the end of the selected one. The list is at least the trigger's width plus `24px` (`--select-extra-width`). A select opens item-aligned: the selected option sits over the trigger (falling back to below it near the viewport's top or bottom edge, and on touch). Aligned, the list keeps `8px` from the viewport's top and bottom (its positioner's margin) and the overlay kit holds it at least `5px` from the left and right edges.
- **Tooltips** (`tooltipPx`): `--popover` surface, `1px` `--hairline` border, `8px` radius, `--shadow-tooltip`, padding `5px 8px`, `mini` text at weight `450` on an `18px` line, keycaps `8px` after the label, compact ones (see "Control Heights & Touch Targets"); a tooltip with keys is `31.2px` tall (`tooltipPx.heightWithKeys`: `5px`, a `19.2px` compact keycap, `5px` and the border), one without is `30px`. When the keys are one key or a chord, the trigger also carries them as `aria-keyshortcuts` (`Meta+K`, `C`), derived from the same keys; a sequence (`G` then `P`) has no `aria-keyshortcuts` form. Peal keeps the tooltip's text at `--popover-foreground` on `--popover` (over `4.5:1` in both themes).
- **Command palette:** `720px` wide, `40px` input, `46px` rows (`commandPalettePx`), through `--command-palette-width` and `--command-palette-row-height`, at most `450px` tall (`--command-palette-max-height`), with its top edge at `13vh` (`commandPalettePx.topVh`) and `30px` group labels (`commandPalettePx.groupLabel`); the `13vh` top (`--command-palette-top`) applies from `sm` up. Radius `12px`, `1px` `--hairline` border, opaque `--popover`, `--shadow-dialog`, and no painted backdrop: its backdrop is transparent, yet still keeps the page behind it inert and closes the palette when pressed. The input row is `40px` (padding `11px 12px`, `small` text at weight `400`) inside `6px` of padding; group labels are `mini` at weight `500` with `12px` side padding; rows are `small` at weight `450` with `12px` side padding, a `16px` icon and an `8px` gap, their highlight inset `2px 0`. A sub-page (Help, the workspaces, the theme, the post filters) names itself in a scope chip above the input, `6px` in from the input row's start and top: a `22px` pill (`commandScopeChipPx`), padding `0 6px`, `mini` text at weight `500` in `--foreground` on the `--control-pressed` fill; the input row then has no search icon. Pressing the chip, or Backspace in the empty input, goes back to the root page, and the chip says so to assistive tech ("Back to all commands", its description). On coarse pointers the chip takes the `44px` hit area around it, under the input row, which sits above it (`relative z-1`), so a tap on the input never goes to the chip. A sub-page's group named as the sub-page (Help on the Help page) shows no heading: it keeps the name for assistive tech only.

### Breakpoints

`breakpointsPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts); the `sidebar:` variant in globals.css (`@media (width > 880px)`) is the one place the shell's breakpoint is written for CSS, and a media query, never a width read in script, so the server's HTML and the first paint agree.

- **Wider than `880px`** (`sidebar:`): the `244px` sidebar (or the `52px` rail) beside the panel, inset `8px` above, after and below, radius `12px`, `1px` `--hairline` border and `--shadow-panel`; the header shows the collapse button, not the menu button, and `⌘\` or `[` collapses or expands the sidebar. The bottom tray sits under the panel on the canvas, without a top hairline. An open drawer closes when the window grows past `880px` (a `change` listener on the media query while the drawer is open), and focus goes to the page heading, since the menu button that opened it is hidden.
- **`880px` and narrower:** the sidebar hides and the header's menu button opens it as a `uiDrawer` from the left; the panel is full-bleed, with no inset, radius, border or shadow, and the bottom tray takes a top hairline. `⌘\` and `[` open or close the drawer here; the collapse state they set wider than `880px` stays as it was. At `768px` the panel is the window's width and the Posts view bar keeps one line (see "View bar wrap rule").
- **Below `768px`** (`md`): the header is at least `48px` and the view bar at least `44px` (see "Header & view bars"); split panes stack their list above the detail.
- **Below `640px`** (`sm`): the keyboard shortcuts sheet becomes a bottom drawer and the command palette drops its `13vh` top. Peal keeps its header and drawer here: there is no bottom tab bar.
- The staff console's shell follows the same breakpoint: its navigation sits beside an inset panel wider than `880px`, and above a full-bleed panel at `880px` and narrower.
- **Variant order:** Tailwind writes custom variants after its own, so a `sidebar:` rule comes after the `md:`, `lg:` and `xl:` rules in the CSS and wins over them whatever the width: never set one property with `sidebar:` and a built-in breakpoint on the same element. And `sidebar` is in `px` while `sm`, `md`, `lg` and `xl` are in `rem`: when a person raises the browser's default text size the built-in breakpoints move with it and `880px` doesn't, so `md` (`48rem`, `960px` at a `20px` default) can come after `sidebar`, and the shell then shows the sidebar beside a panel whose `md:` header and view-bar rules don't apply yet.

### Tabs and segmented controls

`viewTabPx` and `segmentedPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiViewTabs`, `uiTabs`, `uiToggle`, `uiToggleGroup`, `uiThemeToggle`):

- **View tabs** (the views of a list in its view bar, the filters a view bar switches): separate pills with no track, `28px` tall with padding `0 10px`, `mini` text at weight `500`, `6px` apart. At rest a tab is transparent with `--ink-muted` text and the secondary ring (`--shadow-control-ring`); under the pointer it takes the `--control-hover` tint and `--foreground` text; the current one takes the `--control-pressed` fill, the pressed ring (`--shadow-control-ring-pressed`) and `--foreground` text. Background, colour and ring fade over `150ms` on plain `ease` (`--speed-control-fade`, `ease-control`). A tab's count is `micro` in `--ink-muted`, over `4.5:1` on the bare surface, the hover tint and the pressed fill in both themes (`tokens.test.ts`).
- **Semantics follow what the tabs do.** Views with their own address are links in a `nav` (`uiViewTabs`), the current one with `aria-current="page"`; a plain click switches the view in place and replaces the address with the view's (no new history entry, the page keeps its instance, so its layout, grouping and ordering stay), and a click with a modifier (⌘, Ctrl, Shift, Alt) or the middle button opens the link. Filters without an address are a toggle group (`uiToggleGroup` with `pill`), each item with `aria-pressed`. Panels that switch in place are the kit's tabs (`uiTabs`, `role="tablist"`, roving focus, `aria-selected`). Their view-tab pills scroll sideways when the row is too narrow, or wrap onto more lines with `wrap` (Home's assistants).
- **Segmented control** (`uiToggleGroup`, by default, and `uiTabs` with `segmented`: the Display popover's layout, grouping and ordering; the theme switch): a transparent track with equal items `2px` apart, full width in a popover, the label above it. Items are `32px` tall with a `5px` radius (`rounded-segmented`), `mini` text at weight `500`, a `14px` icon; the selected one takes the `--control-pressed` fill, the pressed ring and `--foreground` text. The sidebar's compact theme switch keeps the toolbar's `28px` square items.
- **Contrast:** tab text keeps `4.5:1` on the pressed fill in both themes (`--foreground` and `--ink-muted` over `--control-pressed`, `tokens.test.ts`). A tab's text names it, so its ring is not its only boundary; the current tab shows its state by the pressed fill and its `--foreground` text, as a pressed button does, and carries `aria-current` or `aria-selected`.
- On coarse pointers view tabs, tab triggers and toggle items reach `44px` (see "Control Heights & Touch Targets").

### Tags and avatars

`tagPillPx` and `avatarPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiTag`, `uiTagDot`, `uiTagGroup`, `uiAvatar`, `uiAvatarEmpty`):

- **Tag pill:** `24px` tall, padding `0 8px`, a `1px` `--input` border on a transparent fill, `mini` text at weight `450` in `--ink-muted`; an `8px` colour dot centred in a `14px` box, or a `14px` icon in `--ink-tertiary`, sits `6px` before the text. A pill is at most `160px` wide; a longer label is truncated, its whole text still in the page for assistive technology, with no `title` to read it twice. A pill with a value (`value`, a breakdown's count) truncates only its label: the value follows it `4px` after, with `tabular-nums`, and keeps its width. A `full` pill (a guardrail such as "Organic metrics only") has no maximum width and never truncates. In a group the pills shrink and truncate rather than overflow a narrow row. Border, colour and background fade over `150ms` on plain `ease`. Project and date chips are the same pill with their icon.
- **Group:** pills `6px` apart, right-aligned at the end of a list row.
- **Contrast:** a tag is not a control; its text (`--ink-muted`, over `4.5:1`) identifies it, so its `--input` border is decoration and needs no `3:1`.
- **Avatar:** a circle, `18px` in a list row (`xs`), `24px` (`sm`), `32px` (`md`) or `40px` (`lg`) in headers and menus. Every size sets its initials in `micro` at weight `500` in `--muted-foreground` on `--surface-3`, and fades its filter over `150ms`.
- **No one assigned:** an `18px` dashed circle in `--ink-tertiary` (`uiAvatarEmpty`), named for assistive technology.

### Data lists

`dataListPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiDataList`, `uiDataGroup`, `uiDataRow`, `uiDataGroupHeader`; the Posts, Media and Notifications lists):

- **Rows:** `44px` tall (`55px` at the inbox density) and edge to edge, so one starts every `44px` (`--workspace-row-height`). The columns start `16px` in and sit `8px` apart: the row checkbox, a `14px` state icon (a status dot centred in it), the identifier (`text-ui-id`) in a `10ch` column (`--workspace-row-id-width`, `88.8px`, room for the widest real identifier, "POST-WMWM" at `84.4px`), what the page puts first (a post's channel icons), the title (`small` at weight `500`, truncating), then at the end the row's tag pills, avatar (`18px`, see "Tags and avatars") and actions, and the date, `mini` at weight `450` in `--ink-muted` with `tabular-nums`, on one line (`whitespace-nowrap`), right-aligned in a column as wide as the date and at least `60px`. Each page shows its full label: Posts and Notifications the date and time ("Dec 11, 09:41 AM", "11 déc., 09:41"), since the time a post goes out matters, and Media its medium date. Only the active row's checkbox is in the tab order (`tabindex="-1"` on the others): the others are reached through their row, with `x` or the pointer.
- **Highlight:** every state is drawn on the row's `::before` (`list-row`), inset `0 8px` (`--workspace-row-inset`) with `rounded-highlight` corners, so no state moves the layout.
  - Under the pointer, and while the row is open in the inspector (`aria-current`): a `--surface-2` fill (`--workspace-row-fill`), there at once (`--speed-highlight-in`) and fading out over `150ms` (`--speed-highlight-out`). While the keyboard drives the list (`data-modality="keyboard"`, see INTERACTIONS.md) the pointer's hover draws nothing.
  - Keyboard cursor (keyboard focus on the active row, or the active row of a keyboard-driven list): the same fill and a `1px` inset ring in `--brand-focus` (`--workspace-row-cursor-ring`), shown at once. The ring is the list's focus indicator, so it keeps `3:1` against every colour beside it (WCAG 1.4.11 and 2.4.7): `4.7:1` on the fill, `5.2:1` on `--card` and `4.4:1` on a selected neighbour's `--brand-tint` in light; `5.3:1`, `5.7:1` and `4.8:1` in dark. A lighter brand tint (`--brand` at `30%` over `--hairline`) is closer to the measured reference but reaches only `1.7:1` on the fill, so the ring takes the focus colour. Only the active row draws it, even when keyboard focus stayed on a row the pointer has since moved away from, so the row with the ring is always the row `x` and `o` act on.
  - Selected: a `--brand-tint` fill and a `1px` inset ring of `--brand` at `45%` (`--workspace-row-selected-ring`). That ring is decoration: the row's checked checkbox, a `--brand` fill with a white check that a selected row always shows, says the row is selected. Selected with the cursor on it: the tint and the cursor's ring.
  - In forced colours, where box-shadows are dropped, the cursor keeps a `1px` outline in the system's colour.
- **Group header:** `36px` (`--workspace-group-header-height`), inset `8px` from the panel's edges like the rows' highlight, `rounded-highlight`, a `--surface-2` fill and padding `0 8px`, its parts `8px` apart: a collapse chevron (a `20px` button with a `16px` icon in `--ink-tertiary`, pointing down while the group is open, `aria-expanded`), the `14px` state icon, the name (`small` at weight `500`) and the count (`small` at weight `450` in `--ink-muted`, `tabular-nums`), and at the end a `24px` round "+" icon button in `--ink-tertiary` when the page can create in that group. Under the pointer the chevron's colour, and the "+" button's colour and `--surface-3` fill, fade to `--foreground` over `150ms` on plain `ease` (`--speed-control-fade`, `ease-control`); the chevron turns a quarter over `100ms` (`--speed-quick`), at once under reduced motion. A collapsed group hides its rows, and `j` and `k` skip them; folding a group takes its rows out of the selection and moves the cursor to the next row still shown (or the one before), and unfolding it selects nothing.
- **Groups:** in a listbox each group is a `uiDataGroup`, `role="group"` named by its header's name (`aria-labelledby`), holding the header and then its rows, so the list owns only groups and options and the header's buttons sit outside every option. Groups sit `4px` apart (`--workspace-group-gap`), so a header keeps its distance from the last row above it.
- **Selection bar:** while it shows, the panes a list scrolls in keep `72px` of scroll padding at the bottom (`--selection-bar-clearance`; `88px` on coarse pointers, where its buttons are `44px`), the bar's height and its `24px` offset with room to spare, and the list as much room after its last row. A row that takes focus from `j` or `k` (focused without the browser's scroll, then scrolled to the nearest edge) is never under the bar (WCAG 2.4.11).
- **Touch:** on coarse pointers a row stays `44px` and the checkbox takes the `44px` hit area around it; the chevron and the "+" button keep their size and take a hit area `44px` wide and as tall as the header (`36px`), so it never reaches the rows above and below (see "Control Heights & Touch Targets").

### Empty states

`emptyStatePx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiEmptyState`):

- **Panel** (the default: an empty page, nothing selected in a split view): the illustration, at most `100px` tall (the illustrations are `96px`), then one line `16px` below it, `small` at weight `450` in `--muted-foreground`, an optional description as a `mini` line `4px` under it, also in `--muted-foreground`, and an optional button `12px` below that (a `28px` pill, size `sm`). The padding is `64px` above and below. The line carries the message ("No posts yet", not the page's name); the description says what to do or why.
- **List** (an empty or filtered list, a list pane narrower than `480px`): text only, no illustration. The same line, the description as a `mini` note `4px` under it, and an optional ghost button (`small` at weight `500`) `8px` below. The padding is `32px` above and below. A search or filter that matches nothing is a list empty state, whatever the page.
- In both, the line is a heading (`h2` by default, `headingLevel` `3` or `4` under a section's heading), so heading navigation finds it.
- Text is centred and wraps within `320px`, so French strings, about `30%` longer, stay centred.
- The illustrations keep their own drawing and motion ([create-illustration](.agents/skills/create-illustration/SKILL.md)).

### Overlay placement

`overlayPlacementPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) holds the placement:

- **Popovers and menus** (and selects, comboboxes and date pickers that don't open item-aligned) open `4px` from their trigger (`--overlay-popover-offset`, `overlayPlacementPx.popoverOffset`), below it, aligned to its start; near the right edge of the screen they flip to align with its end. Every overlay keeps `8px` from the viewport's edges when it flips or shifts, except an item-aligned select's sides (see "Selects and comboboxes").
- **Tooltips** sit `8px` below their trigger (`--overlay-tooltip-offset`, `overlayPlacementPx.tooltipOffset`), centred on it, and appear after `500ms` (`--tooltip-delay`, `motionMs.tooltipDelay`); keyboard focus opens them at once. Once one has shown, its neighbours open at once for `300ms` (`withTooltips`).
- **Context menus** open at the pointer, offset `4px` along x (`overlayPlacementPx.contextMenuOffsetX`) and level with it.
- **Surfaces:** popovers, menus, context menus, select and combobox lists use `rounded-overlay` (`12px`), a `1px` `--hairline` border, opaque `--popover` and `--shadow-overlay`. Icon buttons that name themselves with a tooltip use `uiTooltip` (or `TooltipTrigger`, which keeps its own open state), never a native `title`.

### Dialogs

`dialogPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiDialog`, `uiAlertDialog`, `uiDrawer`, `uiSheet`):

- **Surface:** `rounded-overlay` (`12px`), a `1px` `--hairline` border, opaque `--popover`, `--shadow-dialog`. Drawers take the same surface, the `1px` `--hairline` on the edge that faces the page.
- **Confirm and form dialogs:** `480px` wide (`--dialog-width`), at most the viewport less `16px` on each side; from `sm` up the top edge sits at `21vh` (`--dialog-top`, `dialogPx.topVh`, about `190px` at a `900px` window), centred horizontally, not vertically; below `sm` the dialog is centred with `16px` around it. The title is `regular` at weight `600` on a `23px` line, padding `24px 24px 0`; the body has padding `4px 24px`, its copy `regular` at weight `450` on a `25.5px` line in `--muted-foreground`, paragraphs `12px` apart; the footer has padding `16px 24px 24px`, its `32px` pill buttons `8px` apart at the end. A form dialog keeps a `32px` ghost close button `20px` from the top and the end, its title padded `56px` at the end to clear it. The dialog's own content sits in the body, `small` on the copy line.
- **Answers:** Cancel (outline) then the confirm; a destructive confirm is **destructive solid** (see "Form controls"). An optional tertiary answer (`tertiary`, outline) sits at the start of the footer.
- **Composer-size dialogs** (`size: "composer"`): `750px` wide, `21px` radius (`rounded-composer`), the same surface; their inner layout belongs to the pages that draw them.
- **Keyboard shortcuts sheet** (`uiShortcutSheet`, `shortcutSheetPx`): from `sm` up a sheet on the right, `360px` wide (`--shortcut-sheet-width`), `12px` from the viewport's top, end and bottom (`--shortcut-sheet-inset`), so it is the viewport's height less `24px`; radius `12px` (`rounded-overlay`), a `1px` `--hairline` border, opaque `--popover` and `--shadow-overlay`, over the modal backdrop. Below `sm` it is a full-width bottom drawer, the kit's `Drawer` as `uiDrawer`'s, which a swipe down closes: at most `85dvh` tall (`--shortcut-sheet-drawer-max-height`), its top corners rounded, a `1px` `--hairline` on its top edge and `--shadow-dialog`. Its content is padded `20px` inside its border on each side and at the top and bottom (`21px` from its outer edge), `16px` as a bottom drawer, as `uiDrawer`'s: the title, an `h2` `regular` at weight `600` on a `23px` line, padded `40px` at the end (`pe-10`) to clear a `28px` ghost close button (`icon-sm`) centred on its line at the end; on coarse pointers the button keeps its `28px` and its place and takes the centred `44px` hit area (see "Switches and checkboxes"). `15px` below it the large search field (see "Form controls"), which takes focus when the sheet opens. The sections follow in a list that scrolls under them, each `24px` below the field or the section before: an `h3` `small` at weight `500` in `--foreground` on a `24px` line box, so it sits `24px` above its first row, then its rows as a `dl`, one row each `35px` tall: the label (`dt`) `small` at weight `500` in `--ink-muted`, the keys (`dd`) at the end, at least `8px` from it, as keycaps (`uiKbdSequence`), "then" between the keys of a sequence. Typing filters the rows by their label or their keys; the keys can be named (`cmd`, `command`, `ctrl`, `control` or `mod` for ⌘, `shift` for ⇧, `alt` or `option` for ⌥), and "then" ("puis") between them is skipped. A section with no matching row goes, and when none matches the list shows a list empty state (see "Empty states").
- **Backdrop:** see "Elevation & Shadows". No close (×) button on a confirm dialog.
- **Focus:** opening, focus goes to the first field of the dialog when it has one (a type-to-confirm input in `body`, the first field of a form or composer-size dialog, whose close button comes last in the popup); otherwise to the safe answer (Cancel), never to the destructive one. Escape closes the topmost dialog and focus goes back to the element that opened it, or, for a dialog a menu item opened, to where the menu gave focus back (see [INTERACTIONS.md](INTERACTIONS.md)). When the answer removes that element (a revoked API key's Revoke button), focus goes to the list it was in.
- **Destructive actions ask first:** revoking an API key, cancelling or discarding a post, disconnecting a channel, deleting media, an article or a chat, and withdrawing a review open a confirm dialog before they run.

### Toasts

`toastPx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`withToasts`):

- **Place:** from `sm` up, a `384px` column (`--toast-width`) `24px` from the viewport's end and bottom (`--toast-inset`); below `sm`, full width less `12px` on each side (the stack undoes the browser's `fit-content` width for popovers), `72px` from the bottom (`--toast-raised-bottom`), which also applies at every width while the posts selection bar shows, so a toast never covers it. Toasts stack `8px` apart.
- **Toast:** at least `42px` tall, `rounded-overlay` (`12px`), a `1px` `--hairline` border, opaque `--popover`, `--shadow-overlay`, padding `12px`, a `16px` leading icon `8px` before the text. The title is `small` at weight `400` on a `16px` line (as tall as the icon); a description follows `2px` below in `mini` on the copy line in `--muted-foreground`. The icon tells the type: a check in `--success-text`, a triangle alert in `--warning-text` for a warning, a circle alert in `--destructive-text` for an error, an info mark in `--ink-tertiary` otherwise (each over `3:1` on `--popover`).
- **Closing:** a transient informational toast has no close button and leaves after `5s`; an error or a warning keeps a `20px` close button, named in the reader's language ("Close the notification"), since its reader may need more time (WCAG 2.2.1). Every timer pauses while the pointer or keyboard focus is on the stack, the window is in the background or the page is hidden, so a toast never leaves while it is being read. Toasts carry no action today: a toast that offers one (an undo) keeps its close button and its action.
- **Region:** `role="region"` named "Notifications (F6)": F6 moves focus into the stack and back.
- **Announcement:** every toast, an error included, is announced politely, the kit's default priority. Peal gives no toast a high priority, so an announcement never cuts into what a screen reader is reading.

### Switches and checkboxes

`togglePx` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) (`uiSwitch`, `uiCheckbox`, the `uiDataRow` checkbox):

- **Switch:** a `30×20` pill (`22×14` at `sm`), `--input` off and `--brand` on, its white thumb `14px` (`10px` at `sm`) and `3px` in (`2px` at `sm`), travelling `10px` (`8px`). The track fades its colour over `150ms` on `ease-out` (`--ease-toggle`); each edge of the thumb moves over `100ms` (`--speed-quick`) on `ease-out`, the trailing edge `50ms` (`--speed-switch-stretch`) after the leading one, so the thumb stretches as it goes. Under reduced motion the thumb moves at once. Disabled, it is at `50%` opacity.
- **Checkbox:** `14×14`, `3px` radius (`rounded-keycap`), a `1px` `--ink-tertiary` border and no fill. Checked, a `--brand` fill and border with a white `10×9` check; indeterminate, the same fill with a white dash (`aria-checked="mixed"`). The state changes at once, with no transition. The border is `--ink-tertiary`, not a lighter grey, because a checkbox's border must reach `3:1` against what it sits on (WCAG 1.4.11): `5.3:1` on `--card` and `--popover`, `4.5:1` on a selected row's `--brand-tint` in light; `6.5:1`, `5.2:1` and `5.5:1` in dark.
- **List rows:** the row checkbox of `uiDataRow` is the same box; unchecked, it shows only while the pointer is on the row, focus is in it or any row of the list is selected, and always on a selected row.
- **Focus:** a `1px` `--brand-focus` ring (the checkbox's offset by `1px`). On coarse pointers both keep their size and take a `44px` hit area around them: a transparent `::after` centred on the control, `max(100%, 44px)` each way, so a `14px` checkbox and a `30px` switch both reach `44px`. The radio, the list row's checkbox and a filter chip's remove button take the same hit area.

### Motion

`motionMs` and `motionEasing` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts):

- Highlight fade-in `0ms`, highlight fade-out `150ms`, quick transitions `100ms`, regular transitions `250ms`, slow `350ms`, easing `cubic-bezier(0.25, 0.46, 0.45, 0.94)` (`--ease-out-quad`).
- Text fields (`uiInput`, `uiTextarea`, `uiNativeSelect`, `uiSearchField`) fade their border over the same `150ms` on plain `ease`.
- Buttons (`buttonClasses`, so `uiButton` and every trigger drawn with it, the dialog and drawer close buttons included), the toast's close button, the `uiSelect` trigger, the sidebar's workspace switcher, account menu, search and create triggers, `TooltipTrigger` icon buttons, view tabs, tab triggers, toggles, segmented items and tag pills fade their background, colour and fill over `150ms` on plain `ease` (`motionMs.controlFade`, `motionEasing.ease`), through `--speed-control-fade` and `ease-control`. A trigger keeps its pressed fill while its popover, menu or select is open (`aria-expanded`) and fades it over the same `150ms` when it closes. Other controls still fade on `transition-colors duration-150` (see "Targets").
- Popovers, menus, context menus, selects, comboboxes, tooltips and the command palette appear and disappear with no animation, with or without reduced motion.
- **Dialogs** move on a spring (`--ease-spring`, `motionEasing.spring`): a `linear()` curve sampled at `32` stops from a critically damped spring, x(t) = 1 − (1 + ωt)·e^(−ωt) with ω·T = `6.4` over the duration T (`springEasingParams`, `springLinear`), which passes half its travel at `26%` of the duration. Confirm and form dialogs and drawers fade their surface and their backdrop in and out over `200ms` (`--speed-dialog-confirm`, `motionMs.dialogConfirm`); a composer-size dialog fades its surface over `300ms` (`--speed-dialog`) and its backdrop over `400ms` in (`--speed-backdrop-in`) and `280ms` out (`--speed-backdrop-out`), and so does the keyboard shortcuts sheet (`data-size="sheet"`). The surface fades from opacity `0` to `1` and the backdrop to `0.95`, with no scale (`overlay-motion`, `modal-backdrop`, on `[data-starting-style]` / `[data-ending-style]`).
- **Switches:** see "Switches and checkboxes". **Toasts** appear and leave with no animation.
- **Loading placeholders** (`uiSkeleton`, `bg-shimmer`): a skeleton holds its box from the first frame, so nothing moves when it shows, but it stays invisible for `300ms` (`--skeleton-delay`, `motionMs.skeletonDelay`), then fades in over `150ms` on plain `ease` (`--speed-control-fade`, `ease-control`), and its light passes across it every `1.6s`. A load that ends sooner never flashes a shimmer: the reference app shows its lists from a local cache at once, with no placeholder, while Peal loads over the network and keeps placeholders for waits that last. Under reduced motion the skeleton appears at `300ms` with no fade, as a still fill with no light.
- Under `prefers-reduced-motion`, `overlay-motion` and `modal-backdrop` drop their fade, the switch thumb moves at once, a skeleton appears after its `300ms` without fading in, and the animated utilities (the hero shimmers, the skeleton's light, the empty-state illustrations) stop. Colour fades are transitions, not animations, and keep running.

### Targets — wired by later pull requests

These values are defined in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) and tokens.css, but not every control renders them yet. Until then the sections above describe what renders.

- **Control fade everywhere:** the remaining `transition-colors duration-150` sites (island-header icon buttons, calendar days, accordion triggers and others in peal-ui and peal-web) move to `--speed-control-fade` and `ease-control`. They belong to the controls the later pull requests restyle; the dialogs pull request moved the dialog, drawer and toast close buttons, and the tabs pull request the tabs, toggles, segmented controls and tag pills.

See [INTERACTIONS.md](INTERACTIONS.md) for the keyboard grammar, scope stack, focus zones, and modality arbitration contract.

### Elevation & Shadows

- Cards, sidebars, toolbars, and tables rely on surface step + 1px hairline border (`--border`), with a subtle top inner edge (`--surface-highlight`) on dark elevated panels — zero drop shadow. Settings cards and analytics widgets are the exception: no border, `--shadow-settings-card` (see "Settings layout" and "Analytics widgets").
- Shadow geometry and alpha follow the reference measurements; the colour is Peal's: ink `rgb(12 10 9)` in light, black in dark. `shadows` and `darkShadows` in [design-tokens.ts](packages/peal-ui/src/lib/design-tokens.ts) mirror tokens.css.
- The shadow tokens live in peal-ui's tokens.css, so the site's islands and the docs' menus that float get the same overlay shadows on purpose.

| Token                           | Used by                                                                                                              | Light                                                                                            | Dark                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--shadow-panel`                | The workspace panel                                                                                                  | `0 3px 6px -2px rgb(12 10 9 / 2%), 0 1px 1px 0 rgb(12 10 9 / 4%)`                                | `0 0.5px 1px 1px rgb(0 0 0 / 30%)`                                                                                                                                |
| `--shadow-tooltip`              | Tooltips                                                                                                             | Same as `--shadow-panel`                                                                         | Same as `--shadow-panel`                                                                                                                                          |
| `--shadow-control-ring`         | Secondary and outline buttons                                                                                        | `0 0 0 1px rgb(12 10 9 / 7%)`, then `--shadow-panel`                                             | `0 0 0 1px rgb(255 255 255 / 7%)`, then `--shadow-panel`                                                                                                          |
| `--shadow-control-ring-pressed` | The same buttons pressed or open, an open select trigger                                                             | `0 0 0 1px rgb(12 10 9 / 10%)`, then `--shadow-panel`                                            | `0 0 0 1px rgb(255 255 255 / 10%)`, then `--shadow-panel`                                                                                                         |
| `--shadow-settings-card`        | Settings cards, analytics widgets                                                                                    | Same as `--shadow-panel`                                                                         | `0 0 0 1px var(--hairline)`, then `--shadow-panel`                                                                                                                |
| `--shadow-overlay`              | Popovers, menus, context menus, selects, comboboxes, date pickers, toasts, the keyboard shortcuts sheet from `sm` up | `0 6px 18px 0 rgb(12 10 9 / 2%), 0 3px 9px 0 rgb(12 10 9 / 4%), 0 1px 1px 0 rgb(12 10 9 / 4%)`   | `0 3px 8px 0 rgb(0 0 0 / 12.5%), 0 2px 5px 0 rgb(0 0 0 / 12.5%), 0 1px 1px 0 rgb(0 0 0 / 12.5%)`                                                                  |
| `--shadow-dialog`               | Dialogs, drawers, the command palette                                                                                | `0 9px 48px 0 rgb(12 10 9 / 8%), 0 6px 24px 0 rgb(12 10 9 / 10%), 0 1px 1px 0 rgb(12 10 9 / 4%)` | `0 4px 40px 0 rgb(0 0 0 / 10%), 0 3px 20px 0 rgb(0 0 0 / 12.5%), 0 3px 12px 0 rgb(0 0 0 / 12.5%), 0 2px 8px 0 rgb(0 0 0 / 12.5%), 0 1px 1px 0 rgb(0 0 0 / 12.5%)` |

- Popovers, menus, selects, comboboxes, tooltips, the command palette, dialogs, drawers and toasts pair their shadow with a `1px` `--hairline` border on an opaque surface.
- **Modal backdrop** (`modal-backdrop`): dialogs, alert dialogs, drawers and sheets lay `--backdrop-modal` over the page, `rgb(0 0 0 / 25%)` in light and `rgb(0 0 0 / 40%)` in dark, on a layer at opacity `0.95` (`--backdrop-modal-opacity`), with no blur. The command palette paints none.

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
