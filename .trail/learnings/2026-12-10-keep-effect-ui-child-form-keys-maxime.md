---
title: Keep Effect UI child form keys stable against live View stream updates
author: Maxime
date: 2026-12-10
branch: t3/076b5f1c
id: l-ca1bccd1
scope: repo
status: active
src: agent
touches:
  - packages/peal-domain/access/src/Partner/Tenancy.query.ts
  - packages/peal-domain/access/test/Partner.story.test.ts
  - packages/peal-server/src/Platforms/Connect/ConnectRoutes.ts
  - packages/peal-server/test/Partner.test.ts
  - packages/peal-web/src/api/domain-ui.ts
  - packages/peal-web/src/browser/storage-commands.ts
  - packages/peal-web/src/connect-link/pending-link.ts
  - packages/peal-web/src/pages/connect-callback.ts
  - packages/peal-web/src/pages/public.ts
  - packages/peal-web/src/pages/settings/security.ts
---

## Decided

- Key Effect UI form child components by entity/workspace identity alone (for example `partner-details-${workspaceId}`), never by serialized View field values.

## Tried and ruled out

- Keying `PartnerDetailsForm` on `openState.name`, `logoUrl`, `accentColor`, and `returnOrigins` to re-initialize inputs on server updates: when `AccessUI.UpdatePartner` succeeds, the live `AccessUI.Partnership` WebSocket stream pushes the updated snapshot before the child's command `onSuccess` settles, changing the key, unmounting the child fiber mid-submit, and cancelling the success toast.

## In the code:

- `packages/peal-web/src/pages/settings/partner.ts`: `PartnerDetailsForm` mounted with `key: \`partner-details-${h.props.workspaceId}\``
- `packages/peal-e2e/tests/partner-embedding.e2e.ts`: real browser E2E verifying the save toast renders after `UpdatePartner`
