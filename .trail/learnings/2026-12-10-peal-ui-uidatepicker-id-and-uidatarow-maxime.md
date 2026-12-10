---
title: peal-ui uiDatePicker id and uiDataRow trailing click isolation
author: Maxime
date: 2026-12-10
branch: t3/2a893e68
id: l-61685406
scope: repo
status: active
src: agent
touches:
  - "packages/peal-ui/src/effect/overlays.ts#uiDatePicker"
  - "packages/peal-ui/src/effect/overlays.ts#uiTooltip"
  - "packages/peal-ui/src/effect/workspace/data-list.ts#uiDataRow"
---

Two Effect UI Kit / peal-ui subtleties verified in Chrome DevTools:

1. Effect UI Kit's DatePicker delegates to DateField, which places props.name on a hidden <input type="hidden"> and strips name from the visible text <input>. Passing name on h.input inside picker.input(...) is silently overwritten; set id (defaulting to options.key) on the visible h.input AND name on DatePicker props so form submission works and Chrome DevTools reports zero unnamed-field issues.
2. In uiDataRow (packages/peal-ui/src/effect/workspace/data-list.ts), rendering options.trailing inside the clickable onOpen container causes clicks on trailing action buttons (delete, external link, switch) to bubble into row onOpen. Keep options.trailing as a sibling beside the clickable main area.
3. In uiTooltip, when options.trigger is a non-string view (icon-only), default aria-label on the trigger button to options.triggerAriaLabel ?? options.label without overriding text triggers.
