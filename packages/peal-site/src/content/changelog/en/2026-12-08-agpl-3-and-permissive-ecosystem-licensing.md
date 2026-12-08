---
title: AGPL-3.0 for Peal, with Apache-2.0 and MIT for the SDK, API contract, skills, and n8n nodes
date: 2026-12-08
summary: Peal's server, web app, CLI, MCP server, and stacks now use AGPL-3.0-only, while the API contract, TypeScript SDK, agent skills, shared domain ids, and n8n nodes stay permissive under Apache-2.0 and MIT.
post: "Peal's core is now licensed under AGPL-3.0-only, while the API contract, TypeScript SDK, agent skills, and n8n nodes stay permissive under Apache-2.0 and MIT. Self-hosting stays free with every feature."
---

Peal's server, web app, CLI, MCP server, AI processes, docs, site, and infrastructure stacks are now licensed under the GNU Affero General Public License, version 3 (`AGPL-3.0-only`).

The packages you integrate into your own software remain under permissive licences so your code stays under the licence you choose:

- `packages/peal-contract`, `packages/peal-sdk` (`@peal-social/sdk`), `packages/peal-skills`, and `packages/peal-domain/shared` stay under `Apache-2.0`, each with its own `LICENSE` and `NOTICE`.
- `packages/peal-n8n` (`@peal-social/n8n-nodes-peal`) stays under `MIT`.

Self-hosting Peal remains free with every feature included. If you modify Peal and offer it to others over a network, AGPL-3.0 asks you to share your source changes under the same licence. Commercial terms are available from Peal at `hello@peal.social` for teams that prefer not to use AGPL-3.0.

We also removed the unused `@shotstack/shotstack-studio` patch so Peal ships with no PolyForm Shield code, while keeping video rendering through `@shotstack/schemas` (MIT) and each workspace's own Shotstack API account. Everything published under Apache-2.0 prior to this change remains available under Apache-2.0.
