# Peal Icon and Mark Conventions

Reference for Peal's three visual asset systems across `packages/ui`, `packages/app`, `packages/site`, and `packages/emails`.

## Contents

- [System A: UI Icons (24x24 Outline)](#system-a-ui-icons-24x24-outline)
- [System B: Official Brand Logo Marks](#system-b-official-brand-logo-marks)
- [System C: Peal Mark, Emails, and Site Artwork](#system-c-peal-mark-emails-and-site-artwork)
- [Accessibility Rules](#accessibility-rules)
- [Visual Preview and Verification](#visual-preview-and-verification)

---

## System A: UI Icons (24x24 Outline)

### Registry and Renderers

| Piece                 | File                                                         | Notes                                                                                                                               |
| --------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Registry              | `packages/ui/src/tokens/icons.ts`                            | Exports `PealIconNode`, `pealIcons` (curated icons from `lucide`, version pinned in `packages/ui/package.json`), and `PealIconName` |
| App / UI renderer     | `packages/ui/src/app/PealIcon.ts`                            | `pealIcon(h, icon, className = "h-4 w-4 shrink-0", strokeWidth = 1.75)`                                                             |
| Site renderer         | `packages/site/src/components/primitives/icon.astro`         | `<Icon name={...} size={16} strokeWidth={1.5} />`                                                                                   |
| Product badge wrapper | `packages/site/src/components/primitives/product-mark.astro` | Wraps `Icon` in a rounded tinted badge (`md`: 14px, `sm`: 11px, `strokeWidth={2.25}`)                                               |

### Root SVG Defaults

Both renderers emit the same geometric contract:

| Attribute              | Value                                                     |
| ---------------------- | --------------------------------------------------------- |
| `viewBox`              | `0 0 24 24`                                               |
| `fill`                 | `none`                                                    |
| `stroke`               | `currentColor`                                            |
| `stroke-linecap`       | `round`                                                   |
| `stroke-linejoin`      | `round`                                                   |
| Default `stroke-width` | `1.75` in `@peal/ui` / `@peal/app`; `1.5` in `@peal/site` |

### Supported Child Elements and Attributes

Both `PealIcon.ts` and `icon.astro` ignore any tag or attribute outside this whitelist:

| Tag        | Forwarded attributes                                  |
| ---------- | ----------------------------------------------------- |
| `path`     | `d`, `pathLength`                                     |
| `circle`   | `cx`, `cy`, `r`, `pathLength`                         |
| `rect`     | `x`, `y`, `width`, `height`, `rx`, `ry`, `pathLength` |
| `line`     | `x1`, `y1`, `x2`, `y2`, `pathLength`                  |
| `polyline` | `points`, `pathLength`                                |
| `polygon`  | `points`, `pathLength`                                |
| `ellipse`  | `cx`, `cy`, `rx`, `ry`, `pathLength`                  |

Do not include `transform`, `style`, `class`, `fill`, `stroke`, `id`, `<g>`, `<defs>`, `<clipPath>`, `<text>`, or `<image>` inside a `PealIconNode`.

### Custom `PealIconNode` Grid and Metrics

Prefer importing an existing icon from `lucide`. Draw a custom `PealIconNode` only when `lucide` has no match, and match Lucide's optical system:

- **Canvas:** `24x24`, centered at `(12, 12)`.
- **Live area:** 2px padding on every side (`2` to `22`). Avoid centerlines outside `[2, 22]` so strokes never clip at `stroke-width="2"`.
- **Optical balance:** Tall/narrow or wide/short shapes stay within the `2..22` live box and match the visual weight of sibling icons (squares ~`18x18` from `3..21`, circles radius `9` or `10`, diagonals within `4..20`).
- **Corner radii:** `2` for primary containers (`rect` `rx="2"`), `1` for small inner elements.
- **Minimum clear space:** Keep parallel stroke centerlines at least `4` units apart, which leaves `2` units clear at `stroke-width="2"`, and keep inner closed counters clear so details stay legible at `14px`-`16px`.
- **Live strokes only:** Never expand strokes into filled outlines. Keep all coordinates to at most 2-3 decimals.

Example custom tuple shape:

```ts
const customGlyph: PealIconNode = [
  ["rect", { height: "16", rx: "2", width: "18", x: "3", y: "4" }],
  ["path", { d: "M7 12h10" }],
];
```

### Naming in `pealIcons`

- Use camelCase matching the Lucide export name (`arrowUpRight`, `barChart3`, `circleAlert`, `shieldCheck`).
- Keep imports and `pealIcons` keys sorted alphabetically.
- Reuse existing semantic aliases (`alertTriangle`, `filter`, `sliders`) rather than duplicating entries unnecessarily.

### Call-Site Fill Safety

Outline icons inherit color from `currentColor` via `text-*` classes. Never apply `fill-current`, `fill-*`, or `[&_path]:fill-*` to a `pealIcon` or `<Icon>` wrapper; doing so fills open stroked paths and turns the glyph solid.

---

## System B: Official Brand Logo Marks

### Registry and Renderers

| Piece             | File                                                                                                                    | Notes                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Registry          | `packages/ui/src/icons/brand-logos.ts`                                                                                  | Exports `brandLogos`, `BrandLogoId`, `brandLogoOf(id)`                              |
| App / UI renderer | `packages/ui/src/app/PealBrandLogo.ts`                                                                                  | `pealBrandLogo(h, { logo, size = 16, label, className })`                           |
| Platform helpers  | `packages/ui/src/app/PealPlatform.ts`                                                                                   | `pealPlatformIcon`, `pealPlatformAvatar`, `pealPlatformLabel`, `pealAdNetworkLabel` |
| Site renderers    | `packages/site/src/components/primitives/brand-logo.astro`, `packages/site/src/components/primitives/agent-badge.astro` | `<BrandLogo logo={...} size={16} label={false} />`                                  |
| Contract tests    | `packages/ui/test/brand-logos.test.ts`                                                                                  | Enforces coverage of `allSocialPlatforms` and accessible naming                     |

### Brand Logo Rules

- **Defaults via `brandLogoOf(id)`:** `viewBox: "0 0 24 24"`, `fillRule: "nonzero"`.
- **Custom viewBox / fillRule:** Only set `viewBox` or `fillRule: "evenodd"` when the official mark requires it (for example, `grok-bot` uses `viewBox: "0 0 70 70"` and `fillRule: "evenodd"`; `muse` uses `viewBox: "0 0 100 100"`).
- **Single-path monochrome:** Render with `fill="currentColor"` on one `<path>`. Never mix multiple brand colors, strokes, or partial recoloring inside `brandLogos`.
- **Official geometry only:** Source directly from the brand's official press/brand kit and add a `/** <official-url> */` comment above the entry. Never alter proportions or trace a rough approximation.
- **Naming:** Lowercase kebab-case keys (`bluesky`, `claude`, `cursor`, `discord`, `facebook`, `github`, `google-ads`, `grok-bot`, `instagram`, `linkedin`, `meta`, `muse`, `openai`, `python`, `threads`, `tiktok`, `typescript`, `x`, `youtube`), sorted alphabetically.
- **Coverage invariant:** Every member of `allSocialPlatforms` (`@peal/shared/Platforms`) must have a matching key in `brandLogos`. `packages/ui/test/brand-logos.test.ts` fails if any platform is missing.

---

## System C: Peal Mark, Emails, and Site Artwork

### Peal Three-Ribbon Mark

- **Token definition:** `packages/ui/src/tokens/peal-mark.ts` defines the tight `64x64` three-ribbon isometric hexagon (`pealMark`) and brand facet palette (Peal Blue `#415eee` highlight / `#2840bd` base, Lavender `#b9a6ff` highlight / `#9278f5` base, Yellow `#ffca00` highlight / `#e3a800` base).
- **App renderer:** `pealMarkSvg` in `packages/ui/src/app/PealMarkSvg.ts` (default `size: 28`, `idPrefix: "peal-mark"`, `title: "Peal"`).
- **Site renderer:** `packages/site/src/components/peal-mark.astro` (default `size = 20`, `idPrefix = "site"`, `decorative = false`).
- **Static copies:** `.github/logo/peal-mark.svg` (shown in the root, CLI, and skills READMEs), `packages/app/public/favicon.svg`, `packages/site/public/favicon.svg`, `packages/site/public/favicon-48x48.png`, `packages/site/public/favicon.ico`, and `packages/site/public/apple-touch-icon.png` (used as the organization logo in `packages/site/src/lib/json-ld.ts`). Also check `packages/site/public/og-default.png` whenever the mark changes. The email PNG is a copy too: see [Email Logo](#email-logo-zero-svgs).
- **ClipPath ID rule:** Always supply a unique `idPrefix` whenever multiple marks render in the same document (for example, header + footer + card) so `url(#<prefix>-peal-mark-*)` never collides or goes blank when one instance is hidden.

### Email Logo (Zero SVGs)

- `@peal/emails` renders **zero SVGs** because major mail clients strip or misrender inline SVGs.
- `packages/emails/src/layout.ts` embeds the static raster PNG at `packages/app/public/assets/email/peal-mark-v1.png` (`LOGO_PATH = "/assets/email/peal-mark-v1.png"`, displayed at `40x40`).
- If the email logo changes, add a new versioned filename (such as `peal-mark-v2.png`), and update `LOGO_PATH` in `packages/emails/src/layout.ts`, `LOGO` in `packages/emails/scripts/preview.ts`, and the logo URLs in `packages/emails/test/templates.test.ts`. Keep the old PNG, because emails already sent still load it and email clients cache image URLs for up to a year.

### Docs Header Art and Site Graphics

- **Docs header artwork:** Stored as one 2,160-character string per page ID (60 columns × 36 rows, no line breaks) in `packages/site/src/lib/docs-art.json`. Each character is one cell: its index in the Base64 alphabet (`A-Za-z0-9+/`) is `brightness * 4 + tone`, with brightness `0-15` and tone `0` silver, `1` blue, `2` lavender, `3` gold (see `packages/site/src/lib/docs-art.ts` and `packages/site/src/components/primitives/ascii-art.astro`). Do not base64-encode the grid.
- **Interactive ASCII fields:** Powered by `packages/site/src/lib/ascii-field.ts`, `packages/site/src/lib/ascii-field-frames.ts`, and `packages/site/src/components/primitives/ascii-field.astro`.
- **Editorial visual mapping:** Blog posts and changelogs pick from `editorialArt` keys (`publishing`, `ads`, `mcp`, `media`, `self-host`, `agency`) in `packages/site/src/lib/docs-art.ts`.
- **No vector illustrations:** `DESIGN.md` bans vector, isometric, and stock illustrations on the site. If a page needs a picture, use ASCII artwork from `docs-art.json` or the product itself. Never recolor, crop, or animate ASCII artwork, and keep its `size` between `3px` and `11px`. Never set `preserveAspectRatio="none"` on an icon or mark.

---

## Accessibility Rules

| Component                        | Adjacent visible label                                                                                                                          | Standalone (no visible label)                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `pealIcon` (`PealIcon.ts`)       | Always `aria-hidden="true"`; label the wrapping button or link                                                                                  | Put `aria-label` on the parent control                         |
| `<Icon>` (`icon.astro`)          | Default (`ariaHidden` omitted, `ariaLabel` omitted) renders `aria-hidden="true"`                                                                | Pass `ariaLabel="..."` (sets `role="img"` and `aria-label`)    |
| `pealBrandLogo` / `<BrandLogo>`  | Default (`label` omitted or `false`) renders `aria-hidden="true"`                                                                               | Pass `label: true` (sets `role="img"` and `aria-label={name}`) |
| `pealMarkSvg` (`PealMarkSvg.ts`) | Has no `decorative` option and always renders `role="img"`; wrap it in an `aria-hidden="true"` container when paired beside visible "Peal" text | Default renders `role="img"` and `aria-label`                  |
| `<PealMark>` (`peal-mark.astro`) | Pass `decorative={true}` when paired beside visible "Peal" text                                                                                 | Default renders `role="img"` and `aria-label`                  |

---

## Visual Preview and Verification

1. **Token and component gallery:** Run `bun run --cwd packages/site dev` and open `http://localhost:4321/dev/tokens`, which lists every `pealIcons` entry at 18px. Use `/dev/components` for `editorialArt` (`packages/site/src/pages/dev/[...slug].astro` renders both in dev mode only). Neither page lists `brandLogos`, so inspect a new logo where it is rendered. Verify light and dark mode, and check real rendered sizes at the call site.
2. **Live app check:** When wiring an icon into `@peal/app` or `@peal/site`, inspect rendered output via `@effect/ui-devtools` MCP and `chrome-devtools-cli` at desktop and 390px mobile widths.
3. **Standalone SVG check (macOS):** Render a temporary SVG to PNG with `qlmanage -t -s 1200 -o <scratch> <file>.svg` and inspect both zoomed and real-size clarity.
4. **Automated suite:**
   ```bash
   bun run --cwd packages/ui test
   bun run verify
   ```
