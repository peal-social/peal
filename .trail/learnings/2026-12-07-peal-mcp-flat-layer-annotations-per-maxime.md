---
title: "peal-mcp flat Layer annotations & per-provider visibility"
author: Maxime
date: 2026-12-07
branch: t3/3fd4e776
id: l-a8e8a7e1
scope: repo
status: active
src: agent
touches:
  - ".claude-plugin/marketplace.json"
  - ".cursor-plugin/marketplace.json"
  - packages/peal-docs/docs/developers/mcp/index.mdx
  - packages/peal-docs/docs/developers/mcp/tools.mdx
  - packages/peal-docs/docs/fr/developers/mcp/index.mdx
  - packages/peal-docs/docs/fr/developers/mcp/tools.mdx
  - packages/peal-docs/docs/fr/self-hosting/environment-variables.mdx
  - packages/peal-docs/docs/self-hosting/environment-variables.mdx
  - packages/peal-mcp/README.md
  - packages/peal-mcp/out/tools.json
---

## Decided
- Per-provider MCP tool curation lives declaratively in packages/peal-mcp/src/ProviderPolicy.ts using Effect 4 McpServer.visibility (enforced on both tools/list and tools/call).
- Tool titles, accurate readOnly/destructive/idempotent/openWorld annotations, sanitized compact JSON Schemas, and auto-bound workspaceId resolution live in packages/peal-mcp/src/ToolCatalog.ts.
- McpOriginGuard in packages/peal-server/src/Auth/Routes.ts enforces allowed browser Origins (403/CORS preflight) first and RFC 9728 HTTP 401 + WWW-Authenticate on unauthenticated /mcp and /api/mcp requests second.

## Watch out
- Keep explicit flat Layer.Layer<never, never, ...> return annotations on toCuratedMcp and WorkspaceTools in packages/peal-mcp/src/PealMcp.ts (matching @alchemy.run/domain/Ai's toMcp). Leaving McpServer.toolkit's inferred ToolkitRequirements unannotated across 14 Layer.mergeAll arms causes exponential conditional-type expansion in tsgo (4+ min hangs in peal-server and peal-stacks-app typechecks).
- After formatting packages/peal-skills/skills/peal/SKILL.md (bun run fmt), always re-run bun packages/peal-site/src/write-agent-skills.ts so packages/peal-site/public/.well-known/agent-skills/index.json stays byte-matched to SKILL.md's SHA-256 digest.
