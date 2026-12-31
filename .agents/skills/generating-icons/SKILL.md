---
name: generating-icons
description: Adds or creates UI icons, official brand logo marks, Peal mark usages, and site artwork for Peal across `@peal/ui`, `@peal/app`, `@peal/site`, and `@peal/emails`. Covers `pealIcons` (`lucide` 24x24 outline tuples), `brandLogos` (official single-path monochrome marks), the 64x64 three-ribbon Peal mark, email raster PNGs, and docs ASCII art. Use when asked to add, draw, replace, or audit an icon, social/ad network logo, brand mark, or header graphic in Peal.
---

# Generating Peal Icons and Marks

Adds or authors icons and brand marks in Peal's native token registries without React or icon codegen pipelines.

## Constraints

> **CRITICAL:** Peal bans React and `lucide-react` workspace-wide (enforced by `packages/utils/test/repo-invariants.test.ts`). Never install `lucide-react`, never emit `.tsx` icon components, and never add raw `innerHTML` SVG strings.

- **Prefer `lucide` over custom paths for UI icons:** `packages/ui/src/tokens/icons.ts` curates icons directly from `lucide` (version pinned in `packages/ui/package.json`) as `PealIconNode` (`[tag, attrs][]`) tuples. Always check whether `lucide` already ships a matching icon before drawing custom geometry.
- **Keep UI icons 24x24 outline with live strokes:** `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `stroke-linecap="round"`, `stroke-linejoin="round"`. Only use child tags supported by both `packages/ui/src/app/PealIcon.ts` and `packages/site/src/components/primitives/icon.astro`: `path`, `circle`, `rect`, `line`, `polyline`, `polygon`, `ellipse`.
- **Keep brand logos official and monochrome:** `packages/ui/src/icons/brand-logos.ts` holds official one-color paths filled with `currentColor`. Cite the official brand guideline URL in a comment above each entry, and never redraw, stretch, or recolor part of a mark.
- **Style is decided by the markup and the call site:** An outline icon only stays an outline if nothing fills it. Always inspect call sites for `fill-current` or `[&_path]:fill-*` overrides that fill open stroked paths into blobs.
- **Keep `@peal/emails` free of SVGs:** Email templates in `packages/emails/src/` use the static raster PNG `packages/app/public/assets/email/peal-mark-v1.png` (`LOGO_PATH` in `packages/emails/src/layout.ts`). Never embed inline `<svg>` in emails.
- **Pass unique `idPrefix` for the Peal mark:** Both `pealMarkSvg` (`packages/ui/src/app/PealMarkSvg.ts`) and `packages/site/src/components/peal-mark.astro` use `<clipPath>` IDs derived from `idPrefix`. When rendering more than one mark on a page, give each instance a distinct `idPrefix`.

## CRITICAL: Load the Reference First

**Before adding or drawing any icon, brand mark, or graphic, load [reference/conventions.md](reference/conventions.md).** It defines the three icon/asset systems, grid metrics, supported SVG tags, naming rules, accessibility attributes, and visual preview commands.

## Workflow

Run commands from the repository root.

1. **Choose the right system.**
   - **UI glyph** (buttons, nav, status, actions): System A in `packages/ui/src/tokens/icons.ts`.
   - **External product/network mark** (social networks, ad networks, AI clients, languages): System B in `packages/ui/src/icons/brand-logos.ts`.
   - **Peal logo mark, email mark, or docs header art**: System C (`packages/ui/src/tokens/peal-mark.ts`, `packages/app/public/assets/email/peal-mark-v1.png`, or `packages/site/src/lib/docs-art.json`).
2. **Check for an existing asset.**
   - Inspect `packages/ui/src/tokens/icons.ts` for existing `PealIconName` keys (note aliases like `alertTriangle` and `sliders`).
   - Inspect `packages/ui/src/icons/brand-logos.ts` for existing `BrandLogoId` keys.
3. **Add a System A UI icon.**
   - First check `lucide` (`ls packages/ui/node_modules/lucide/dist/esm/icons | grep <keyword>`) for a matching icon. Import it alphabetically in `packages/ui/src/tokens/icons.ts` and add its camelCase key in alphabetical order to `pealIcons`.
   - Only if `lucide` has no match, author a `PealIconNode` tuple on the `24x24` grid with 2px padding (`2` to `22`), live strokes, round caps/joins, supported tags only, and no `transform`, `style`, `class`, `<text>`, or `<image>`.
   - Both `@peal/ui` / `@peal/app` (`pealIcon` in `packages/ui/src/app/PealIcon.ts`) and `@peal/site` (`packages/site/src/components/primitives/icon.astro`) consume `pealIcons` automatically.
4. **Add a System B official brand logo.**
   - Fetch the official monochrome path from the brand's published press kit or brand guidelines.
   - Add an alphabetical entry in `packages/ui/src/icons/brand-logos.ts` with a doc comment citing the source URL, `name`, `path`, and optional `viewBox` / `fillRule: "evenodd"` only when the official mark requires it.
   - Wire into `packages/ui/src/app/PealPlatform.ts` (`pealPlatformIcon`, `pealPlatformAvatar`, `pealPlatformLabel`, `pealAdNetworkLabel`) or `packages/site/src/components/primitives/brand-logo.astro` / `agent-badge.astro` as needed.
5. **Update a System C asset (Peal mark, email logo, or docs header art).**
   - **Docs art:** Add a 2,160-character encoded string to `packages/site/src/lib/docs-art.json` keyed by page ID (see [reference/conventions.md](reference/conventions.md)), then verify it renders on the page.
   - **Email logo:** Add a new versioned raster PNG (such as `peal-mark-v2.png`) under `packages/app/public/assets/email/`, and update `LOGO_PATH` in `packages/emails/src/layout.ts`, `LOGO` in `packages/emails/scripts/preview.ts`, and the logo URLs in `packages/emails/test/templates.test.ts`. Keep the old PNG, because emails already sent still load it.
   - **Peal mark:** Reuse `pealMark` and never redraw it. If its geometry changes, update every static copy listed in [reference/conventions.md](reference/conventions.md).
6. **Check call sites when wiring or swapping icons.**
   - Color icons through text utility classes (`text-*`), never fill classes on outline icons.
   - Search the call site for stale fill overrides (`grep -n "fill-" <file>` or `git grep -n "fill-" <file>`) when swapping a filled brand logo for an outline UI icon.
   - Set accessibility attributes accurately: decorative icons paired with visible text stay `aria-hidden="true"`; standalone brand marks without adjacent text pass `label: true` (`role="img"` + `aria-label`); standalone site `<Icon>` elements pass `ariaLabel`.
7. **Preview visually.**
   - Run `bun run --cwd packages/site dev` and open `http://localhost:4321/dev/tokens`, which lists every `pealIcons` entry at 18px. Use `/dev/components` for `editorialArt`. Neither page lists `brandLogos`, so inspect a new logo where it is rendered. Verify light and dark mode, and check real rendered sizes at the call site.
   - For app surfaces, verify live with `@effect/ui-devtools` MCP and `chrome-devtools-cli`.
   - For standalone SVG inspection on macOS, render a quick PNG preview with `qlmanage -t -s 1200 -o <scratch> <file>.svg`.
8. **Test and verify.**
   ```bash
   bun run --cwd packages/ui test
   bun run verify
   ```
   Confirm `packages/ui/test/brand-logos.test.ts` passes (it verifies every platform in `allSocialPlatforms` exists in `brandLogos` and checks `label: true` vs decorative rendering).

## Common Mistakes

- [ ] Importing `lucide-react` or authoring React `.tsx` icon components
- [ ] Hand-drawing a custom path when `lucide` already exports an exact match
- [ ] Using unsupported SVG elements (`<g>`, `<defs>`, `<clipPath>`, `<mask>`, `<text>`, `<image>`) or attributes (`transform`, `style`, `class`) inside a `PealIconNode` tuple
- [ ] Leaving `fill-current` or `[&_path]:fill-*` on a usage site of a stroked `pealIcon`
- [ ] Adding a social platform to `allSocialPlatforms` without adding its mark to `brandLogos`
- [ ] Redrawing, stretching, or recoloring part of a third-party brand logo instead of using its official monochrome path
- [ ] Rendering multiple `pealMarkSvg` or `<PealMark>` components on one page with the same `idPrefix`
- [ ] Putting inline SVGs in `@peal/emails` instead of using the raster PNG (`peal-mark-v1.png`)
- [ ] Forgetting to bump the email PNG filename (`peal-mark-v2.png`) when changing the email logo (mail clients cache it for a year)
- [ ] Skipping real-size preview in both light and dark themes

> Adapted from [medusajs/medusa](https://github.com/medusajs/medusa) under the MIT License (see [LICENSE](LICENSE)).
