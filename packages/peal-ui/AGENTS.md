# peal-ui

Design system primitives (`src/components/*`), framework-agnostic recipes (`src/recipes/*`), Effect UI bindings (`src/effect/*`), executable design tokens (`src/lib/design-tokens.ts` + `src/styles/tokens.css`), consent/measurement (`src/lib/site/`), support chat (`src/lib/support/`), and email art (`src/lib/email-art/`).

Token/height parity, framework-agnostic recipes, `@base-ui/react` / `@ui-sdk/core/web.css` bans, `posthog-js` single-importer & lockstep, `sideEffects`, gzip budgets, and deterministic email art are enforced by `oxlint.config.ts`, `test/*`, and `scripts/repo-invariants.test.ts`.

## Judgment & porting rules

- **Thin DOM glue:** Keep pure logic separate from DOM glue so Node Vitest tests cover behavior without a browser.
- **Porting shadcn components:** Run `bunx shadcn add`, swap Radix/Base UI parts to `@ui-sdk/react`, use `data-[selected]:` (not bare `data-selected:`), and accept all user-facing strings as props (never hardcode English copy in `peal-ui`).
- **Measurement events are add-only:** Never rename or delete event names in `measurement/events.ts`.
- **Support CSS:** Target `.crisp-client`, `[data-*]`, and CSS variables only — never hashed Crisp class names; re-verify after Crisp upgrades.
- **Brand marks:** Record provenance and trademark terms in `src/brand-marks/README.md`; never draw logos from memory.
