---
title: Omit no-op child click handlers inside Effect UI link rows so parent click handlers run
author: Maxime
date: 2026-12-11
branch: feat/rail-inbox-agent-contexts
id: l-5d13ec6a
scope: repo
status: active
src: agent
touches:
  - ".github/test-failure-log.md"
  - DESIGN.md
  - INTERACTIONS.md
  - packages/peal-e2e/tests/agent.e2e.ts
  - packages/peal-e2e/tests/inbox.e2e.ts
  - packages/peal-e2e/tests/rail.e2e.ts
  - packages/peal-ui/src/effect/workspace/data-list.ts
  - packages/peal-ui/src/effect/workspace/rail.ts
  - packages/peal-ui/src/effect/workspace/shell.ts
  - packages/peal-ui/src/lib/design-tokens.ts
---

## Decided

- In Effect UI (`effect/ui/html`), only attach `.on("click", ...)` to child elements when a real message is provided (`onOpen !== undefined`). Returning `undefined` from a child `.on("click", () => undefined)` still registers a handler on that child node, and `effect/ui/html/internal/dom.js` treats the first matching node with a `click` handler as handled (`return true`) and stops bubbling to ancestor `.on("click")` handlers.

## Tried and ruled out

- Unconditionally attaching `.on("click", () => onOpen)` to inner cells of `uiDataRow` while putting `onFollow` on the outer `<a>`: `HtmlScene.click(HtmlLocator.role("link", ...))` clicked the `<a>` directly and passed, but in a real browser clicks land on the inner `<div>`/`<span>`, swallowing `onFollow` so the mobile Inbox drawer never closed on row navigation.

## Watch out

- When testing ancestor click handlers in `HtmlScene`, click an inner child node (e.g., `Locator.inside(link, Locator.attr("data-slot", "data-row-subtitle"))`) so bubbling is exercised.

## In the code:

- `packages/peal-ui/src/effect/workspace/data-list.ts` (`uiDataRow`)
- `packages/peal-web/test/inbox/inbox-page-wiring.test.ts`
