---
title: "The web app's live reads must go to the Api's workspace path, since a WebSocket carries no workspace header"
author: Maxime
date: 2026-12-02
branch: fix/inbox-meta-production
cost: { minutes: 1304, tokens: 3798333 }
id: l-dc400357
scope: repo
status: active
src: agent
touches:
  - oxfmt.config.ts
  - oxlint.config.ts
  - MIGRATION.md
  - package.json
  - packages/peal-domain/shared/src/Permission.ts
  - packages/peal-domain/shared/src/MediaAsset.id.ts
  - packages/peal-web/test/errors/report.test.ts
  - packages/peal-sdk/test/generated.test.ts
---

## Decided
Live reads (`.watch`, `.events`) from the browser go to `/api/rpc/<api>/w/<workspace>`, routed by the web app's `byWorkspace` protocol; every other request stays on the plain path with its `peal-workspace` header.

## Tried and ruled out
Sending the live reads on the plain path: a browser WebSocket carries no client-set headers, so the server's session saw a Person, every view's validate failed with MissingPermission, and the web's `liveView` swallowed the refusal (`Stream.catchCause(() => Stream.never)`). Screens kept their first state: messages stayed "on their way", posts stayed "Publishing" (production, 2026-12-02).

## Watch out
A live screen that never updates while commands succeed: look for `Domain.validate` spans ending in MissingPermission in the traces before suspecting the projection.

In the code: packages/peal-web/src/api/workspace-protocol.ts, packages/peal-web/src/api/atoms.ts (browserProtocol), packages/peal-server/src/Auth/WorkspacePath.ts.
