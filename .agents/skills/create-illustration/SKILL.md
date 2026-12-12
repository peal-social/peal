---
name: create-illustration
description: >-
  Design, build, visually verify, and wire animated flat 2:1 isometric SVG
  empty-state illustrations in packages/peal-web matching Peal's dual-theme
  design system and rest-plus-spring-dock motion contract. Use whenever adding
  a new empty-state illustration, updating an existing one, or extending the
  #ui/empty primitive across workspace pages.
---

# Peal Empty-State Illustrations (`create-illustration`)

Use this skill to create or update Peal's animated flat architectural SVG empty-state illustrations so every workspace page shares one cohesive visual grammar, dual-theme token palette, and tactile motion cadence.

## Where everything lives

- **SVG builders:** `packages/peal-web/src/ui/empty-illustrations.ts` (`#ui/empty-illustrations`)
- **Motion keyframes & utilities:** `packages/peal-web/src/styles/tailwind.css` (`empty-dock`, `empty-dock-tilt`, `empty-dock-pulse`, `empty-hover-dock`)
- **Empty-state primitive:** `packages/peal-web/src/ui/empty.ts` (`#ui/empty`, built on `@effectcn/empty` with `[data-slot="empty-state-illustration"]`)
- **Design tokens:** `packages/peal-web/src/styles/tokens.css` (light & dark neutral surface ladder + `#415eee` Peal brand accent)

## Visual & geometry contract

Every illustration follows the exact same mathematical and visual system:

1. **Canvas & sizing:**
   - `viewBox="0 0 112 100"`, `fill="none"`, `aria-hidden="true"` (decorative companion to `#ui/empty`'s heading).
   - Default class: `cn("h-24 w-[108px] shrink-0 overflow-visible", options.class)`.
   - Attribute: `.attr("data-slot", "empty-illustration-<name>")`.
2. **Exact 2:1 isometric projection:**
   - Axis `u` (down-right): `(1, 0.5)`
   - Axis `v` (up-right): `(1, -0.5)`
   - Axis `z` (vertical up): `(0, -1)`
   - Helper projection from center `(cx, cy)`:
     ```ts
     const isoP = (
       cx: number,
       cy: number,
       su: number,
       sv: number
     ): [number, number] => [cx + su + sv, cy + 0.5 * su - 0.5 * sv];
     ```
   - Every corner uses smooth quadratic fillets (`Q`), `stroke-linecap="round"`, and `stroke-linejoin="round"`.
3. **Token-only dual theming (zero `dark:` utilities, zero hardcoded neutrals):**
   - **Occlusion fill:** `var(--background)` — solid canvas fill underneath every foreground silhouette and dashed target slot so hidden lines behind overlapping objects are cleanly masked in both light (`#f9f9fa`) and dark (`#121213`) modes.
   - **Resting wireframe:** `color-mix(in oklab, var(--muted-foreground) 68%, transparent)` (`stroke-width: 1.35–1.45`).
   - **Faint interior / tracks / grid ticks:** `color-mix(in oklab, var(--muted-foreground) 32%, transparent)` (`stroke-width: 1.15–1.3`).
   - **Floating focal piece:** `var(--foreground)` (`stroke-width: 1.5–1.55`).
   - **Single restrained accent:** `var(--brand)` (`#415eee`) for one small isometric dot, node, or short signal arc — never flood fills, never gradients, never drop shadows.
4. **Composition rule (grounded base + dashed target + 1 poised focal piece):**
   - Grounded resting geometry in muted linework (`WIRE_MUTED` / `WIRE_FAINT`), with an optional dashed landing slot (`stroke-dasharray="2.4 2.6"` and `fill="var(--background)"` so underlying tracks stop cleanly at the rim).
   - Exactly **one** bright focal element poised `~9–14px` above its resting slot, ready to dock into place.
5. **Strict back-to-front painter's order (no Escher occlusion glitches):**
   - Always paint shapes from **smallest ground `y` (furthest back) to largest ground `y` (closest to viewer)**, and lowest `z` to highest `z`.
   - If the animated focal piece sits _behind_ a taller grounded foreground element in isometric space (such as a tall back bar sitting behind closer bars), render the animated `<g>` **before** the closer grounded shapes so closer elements cleanly occlude it during the dock transition.

## Motion contract (`tailwind.css`)

Wrap the animated focal piece in two nested `<g>` elements so hover and loop transforms compose cleanly without resetting the keyframe animation:

```ts
h.g.class("empty-hover-dock").children(
  h.g
    .class("empty-dock-tilt") // or "empty-dock" for vertical-only objects like stacked frames or bar prisms
    .attrs({
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .children(/* focal paths + brand accent with class "empty-dock-pulse" */)
);
```

- **`empty-dock`** / **`empty-dock-tilt`**: `6.4s` infinite loop — calm poised rest (`0%–32%`), spring dip & alignment toward the slot (`32%–51%`, `+5.5px` overshoot settling at `+4.5px`), brief docked hold (`51%–63%`), smooth lift back (`63%–79%`), quiet rest (`79%–100%`).
- **`empty-dock-pulse`**: syncs the `var(--brand)` accent (`opacity: 0.55 → 1 → 0.55`) with the docked phase.
- **`empty-hover-dock`**: when `[data-slot="empty-state"]:hover` matches, smoothly pulls the focal piece `+3.5px` toward its slot (`260ms cubic-bezier(0.22, 1, 0.36, 1)`). Make sure the resting height accommodates `5.5px + 3.5px = 9px` downward travel without colliding awkwardly with lower geometry.
- **Accessibility:** every class disables animations and transitions under `@media (prefers-reduced-motion: reduce)`.

## Workflow for adding a new illustration

1. **Optional concept exploration:** If the subject metaphor is non-obvious, sketch 1–2 minimalist dark monochrome concept images first, then translate the best silhouette into exact 2:1 isometric math.
2. **Generate rounded 2:1 isometric paths:** Write a small temporary Bun script in your scratch directory using `isoP`, `roundedPoly`, and `extrudePoly` to produce exact 2-decimal SVG path strings (avoid hand-eyeballing Bezier curves).
3. **Visually verify at all 3 motion positions in both themes:** Render a temporary HTML preview at `y = 0` (poised), `y = +5.5px` (docked), and `y = +9px` (hover + dock) on both Dark (`#121213`) and Light (`#f9f9fa`) surfaces. Check:
   - Crisp optical weight matching the existing illustrations at `108×96px`.
   - Zero line crossings inside solid-filled silhouettes or dashed target slots.
   - Zero backwards painter's-order clipping at `y = 0`, `+5.5px`, and `+9px`.
   - Zero clipping at the `0 0 112 100` viewBox boundaries.
4. **Add the Effect UI builder:** Add `empty<Name>Illustration` to `packages/peal-web/src/ui/empty-illustrations.ts` using pure `Html.H<Msg>` (`h.svg` / `h.g` / `h.path` / `h.ellipse` / `h.circle`) builders (zero raw HTML, zero React, zero `dark:` classes).
5. **Wire into the workspace page:**
   - Pass `illustration: empty<Name>Illustration(h)` to panel `#ui/empty` calls (empty page or nothing selected in a split inspector) across `packages/peal-web/src/pages/`. Empty filtered lists and narrow panes (`< 480px`) stay compact text-only without an illustration.
6. **Verify before committing:**
   ```sh
   bun run fmt && bun run check
   bun run typecheck
   bun run test
   ```
   Remember: never name other products in code, comments, docs, commits, or PRs.
