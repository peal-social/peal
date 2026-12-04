# Peal Design Principles

Executable tokens (palette, brand field geometry, syntax contrast, radii, and control heights) live in [`packages/peal-ui/src/lib/design-tokens.ts`](packages/peal-ui/src/lib/design-tokens.ts) and [`packages/peal-ui/src/styles/tokens.css`](packages/peal-ui/src/styles/tokens.css), enforced by `packages/peal-ui/test/{tokens,heights}.test.ts` and `packages/peal-emails/test/theme.test.ts`. Light-only (`no dark:`) is enforced by `scripts/repo-invariants.test.ts`.

This file holds only the visual and UX judgment calls that tests cannot check.

## Aesthetic & color discipline

- **Quiet workspace, loud content:** Warm-stone light canvas with crisp white cards so users' own photos, videos, and captions carry the color.
- **Primary actions use ink (`--primary`), never brand blue:** Reserve brand blue (`--brand` / `--brand-text`) strictly for meaning — active selection, focus rings, scheduled state, links, and brand emphasis.
- **Lavender (`--lavender`) and sun (`--sun`) are fills for illustrations and charts only — never text** (they fail contrast on light surfaces).
- **One primary button per screen/dialog** so the next action is unmistakable.
- **Brand field (`BrandField`) belongs only on the marketing site hero, closing CTA bands, and covers — never inside the workspace app or docs.**

## Typography & elevation

- **No weight `700` (`font-bold`):** Use `600` (`font-semibold`) for headings, `500` (`font-medium`) for labels/controls, and `400` for body.
- **Tracking:** Apply tight negative letter-spacing (`-0.025em`) only on display headings `>= 24px`; leave body text untracked.
- **Numeric alignment & monospace:** Use `tabular-nums` for counts, dates, quotas, and metrics. Use monospace (`Geist Mono`) strictly for "read me verbatim" values (API keys, IDs, URLs, code, shortcuts).
- **Hairlines before shadows:** Separate adjacent regions with 1px `--border` hairlines and surface contrast; reserve shadows exclusively for floating layers (popovers, menus, dialogs, toasts).

## Interaction & copy taste

- **Dense, keyboard-first workflows:** Keep toolbars compact on a single row (`34px` default controls, `30px` dense, `38px` search). Expose keyboard shortcuts through `#shell/keys.ts` so the shortcut sheet stays complete.
- **Prefer Undo over confirmation dialogs** for reversible actions. Reserve destructive confirmation dialogs for irreversible deletes, disconnects, and spend stops.
- **Consent symmetry:** Cookie/consent choices present two equal-weight `outline` buttons (Accept / Reject) — never dim, hide, or visually bias the rejection path.
- **Empty states:** Name what will appear here and offer one concrete action; no jokes, puns, or stock illustrations.
- **UI copy:** Sentence case, plain engineer voice, no exclamation marks, no emoji in chrome. Follow [`packages/peal-docs/WRITING.md`](packages/peal-docs/WRITING.md).
- **Accessibility & responsiveness:** Every icon-only button requires an `aria-label`; respect `prefers-reduced-motion`; dialogs and forms must fit down to `320px`/`375px` viewports in both EN and FR without horizontal overflow.

## Iteration discipline

- Reuse `peal-ui` primitives and recipes (`src/recipes/*`, `src/effect/*`) rather than inventing one-off page styles.
- Never draw a third-party brand logo from memory; use official marks in `packages/peal-ui/src/brand-marks/`.
- Check changed screens in both EN and FR at desktop and narrow mobile widths.
