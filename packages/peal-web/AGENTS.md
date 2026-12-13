# Peal Web (`packages/peal-web`)

Effect UI 4.2 + Tailwind v4 web application for Peal. Follow these rules on every new screen, dialog, or component so autonomous work stays consistent, calm, and free of drift.

## Architecture & Component Rules

- **Import primitives only from `#ui/*`** (enforced by `oxlint.config.ts` and `test/ui-kit.test.ts`). Never import `effect/ui/kit` directly outside `src/ui/**`, and never re-implement native controls, popovers, dialogs, tooltips, selects, tabs, or switches by hand.
- **Reuse the collection shell on every workspace list/table/board screen**: compose `CollectionHeader`, `FilterMenuPopover` + `ActiveFilterCard` + `FilteredFooter`, `DisplayPopover`, `CollectionList` / board, and `SplitInspector` (`src/collection/*`). Add a route in `src/routes.ts` and register navigation items once in `src/shell/navigation-model.ts`.
- **Tokens only**: use CSS variables and Tailwind theme tokens from `src/styles/tokens.css` and `src/styles/tailwind.css` (`bg-canvas`, `bg-surface-input`, `border-border-input`, `shadow-pill-ring`, `shadow-canvas`, `text-ink-primary`/`secondary`/`tertiary`). Never hardcode raw hex/rgb colors in screens, and never use `display: contents`.
- **Keep components modular (`split-large-components-by-role`)**: once a screen's non-view code grows past ~150 lines, split into sibling modules by role (pure query/view helpers, inspector/dialog subcomponents, main screen) rather than one monolithic file.
- **Respect Effect UI traits (`.agents/traits/`)**:
  - `render-optional-children-with-and`, `separate-update-handlers`, `use-null-for-a-model-without-state`, `name-test-harnesses-by-kind` (enforced by Oxlint).
  - `evolve-model-fields`, `model-exclusive-phases-as-variants`, `name-ui-messages-as-facts`, `name-derived-model-values-next`, `compose-views-by-visible-role`.
  - Keep screen-local markup helpers in `lowerCamelCase` (`reserve-pascal-case-for-components`); `#ui/*` primitives keep `PascalCase` to match `effect/ui/kit`.
- **Composed triggers (`Tooltip` + `Popover` / `Menu`)**: always mount `Tooltip` outside `Popover` (via `PopoverTriggerTooltip`) and give the trigger button a stable `h.id(...)` so independent tooltip hover re-renders never drift `Popover`'s auto-generated trigger ID.
- **Per-endpoint JSON codecs**: never combine overlapping untagged `Schema.Struct` shapes in `Schema.Union` for request encoding — Effect Schema strips extra keys when a narrower branch matches first. Give each endpoint its own `Schema.fromJsonString(...)` encoder.
- **Privacy & caching boundaries**:
  - `restore: false` on any component holding PII, secrets (`Schema.Redacted`), or transient UI overlays.
  - Sensitive user-content screens (such as Inbox DMs/comments) stay zero-IDB (`Query.layer` without IndexedDB persistence for those queries).
  - Always wire `refusals.ts` (`isRejectionQueryCause` / `isInfiniteQueryRejection`) so `Unauthorized` or `WorkspaceNotFound` triggers scoped cache cleanup.
- **All copy goes through `src/lib/i18n.ts`** (`t("...")`) — no hardcoded English strings in views.

## Verification Loop for Every Screen

1. **Automated gates**: `bun run check` (0 warnings/errors, zero inline suppressions), `bun run typecheck`, `bun --cwd packages/peal-web vitest run`, `bun test packages/peal-web`, and `bun nx run peal-web:build`.
2. **Behavioral tests (no change-detectors)**: test real `HtmlPlay` flows (navigation, filters/display, optimistic mutations + rollback, refusal handling, keyboard shortcuts, dialog focus/dismissal).
3. **Live inspection with seeded data**:
   - Start API with test routes enabled (`PEAL_TEST_ROUTES=on AUTH_REQUIRE_EMAIL_VERIFICATION=false PUBLIC_URL=http://localhost:3001 bun nx run peal-server:dev`) and run `bun nx run peal-server:seed`.
   - Start `bun nx run peal-web:dev` (`http://localhost:3001`, Effect UI DevTools MCP at `http://127.0.0.1:4774/mcp`).
   - Verify the screen live in both Light and Dark mode across desktop and mobile viewports using Chrome DevTools MCP + Effect UI DevTools MCP (`list_sessions`, `list_instances`, `list_entries`, `get_state`) to confirm zero console errors, clean render counts, and accurate anchor positioning.
