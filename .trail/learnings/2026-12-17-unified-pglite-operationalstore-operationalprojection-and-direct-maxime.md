---
title: "Unified PGlite OperationalStore, OperationalProjection, and direct pealDomainUi commands"
author: Maxime
date: 2026-12-17
branch: t3/82d59caa
id: l-639e6158
scope: repo
status: active
src: agent
touches:
  - packages/app/src/App.ts
  - packages/app/src/persistence/DomainClients.ts
---

Ruled out three duplicated layers across server and app: (1) OperationalStoreMemory was deleted because it drifted from SQL on FOR UPDATE SKIP LOCKED leases, GDPR erasure, and job claims; tests and local dev now run OperationalStorePostgres against in-process PgliteSqlLayer (via packages/server/src/db/PgliteSql.ts and packages/server/src/testing.ts). (2) HTTP NDJSON/SSE wire-sniffing in DomainSync.ts was replaced by a first-class @alchemy.run/domain OperationalProjection (packages/domain/src/OperationalProjection.ts) consumed by OperationalSync.ts, so operational sync runs inside the domain runtime for HTTP, MCP, CLI, and workers alike. (3) Single-command RPC wrappers in DomainRpcClient.ts and AppCommands.ts were removed in favor of calling pealDomainUi.<Command>.make({ input }).pipe(Command.match(...)) directly with LiveDomainUiLayer (which auto-generates commandId, injects headers, tracks Held receipts, and reuses one shared PealApi.Client), while AppMessage.RemoteActionCompleted carries optional rollbackSnapshot so failed optimistic mutations roll back cleanly.
