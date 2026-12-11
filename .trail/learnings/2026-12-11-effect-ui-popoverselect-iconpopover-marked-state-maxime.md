---
title: "Effect UI PopoverSelect, IconPopover marked state, and empty component views"
author: Maxime
date: 2026-12-11
branch: fix/ui-parity-filter-sort-display
id: l-6f40e16b
scope: repo
status: active
src: agent
touches:
  - packages/peal-ui/src/effect/overlays/icon-popover.ts
  - packages/peal-web/src/pages/posts.ts
---

Three non-obvious Effect UI constraints when building nested overlays and dynamic filter items:

1. Nesting uiSelect inside IconPopover (PopoverSelect): Effect UI Select defaults to modal: true, whose holdLayer marks sibling controls inside the parent Popover aria-hidden/inert. Always pass modal: false and alignItemWithTrigger: false (with restore: false) on PopoverSelect; Select's popup Escape handler calls preventDefault() so the parent Dialog ignores Escape, giving clean two-step Escape unwinding (select -> popover) while keeping sibling controls accessible.
2. Exposing IconPopover marked state to screen readers: Effect UI Tooltip.ts overwrites aria-describedby on the trigger, and tests match the exact accessible name (aria-label). Use aria-description (via markedLabel) + data-marked instead of mutating aria-label or aria-describedby.
3. Empty views in Html.component: returning bare null from an Html.component view crashes Effect UI's dev path checker (node._tag on null). Return h.text("") when a child component like PostsTagFilterOption or PostsQueueFilterOption renders nothing.
