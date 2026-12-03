# Agent skills & plugin (`peal-skills`)

Apache-2.0 package holding Peal's Agent Skills (`skills/<name>/`, each with its
own `LICENSE` since skills install by folder copy) and multi-client plugin
manifests. No build step; `nx run peal-skills:test` (`test/skill.test.ts`)
validates against `peal-cli/out/help.txt`, `peal-contract/out/openapi.json`, and
`peal-mcp/out/tools.json`.

## Skills

- `skills/peal/`: keep `SKILL.md` under 500 lines and overflow into
  `references/`. Prefer the HTTP API for posts/media, and CLI or MCP for what
  the API does not cover yet. Update skills and docs whenever a CLI command,
  API route, error code, or MCP tool changes.
- Published at `/.well-known/agent-skills/` (index 0.2.0, `skill-md` + SHA-256)
  from `packages/peal-site/public/` via
  `bun packages/peal-site/src/write-agent-skills.ts`. `npx skills add peal-social/peal`
  and skills.sh discover it automatically.
- New skills go in `skills/<name>/` with a `LICENSE`, `servedSkills` (if served
  by `peal-site`), and this package's README.

## Plugin manifests & directories

- **Three synced manifests** (all pointing to Peal Cloud's
  `https://app.peal.social/api/mcp`, OAuth, no header; `test/skill.test.ts`
  enforces identical name, version, description, license, and endpoint):
  - `plugin.json` + `mcp.json` (Agent Plugins 1.0.0, `streamable-http`)
  - `.claude-plugin/plugin.json` + `.mcp.json` (Claude, `http`)
  - `.cursor-plugin/plugin.json` (Cursor, inline server)
    Root `.claude-plugin/marketplace.json` and `.cursor-plugin/marketplace.json`
    point here. Bump the version in all three for directory releases.
- **OpenAI (`extensions."com.openai"` in `plugin.json`):** OpenAI ignores
  `.codex-plugin/` when present here. Holds EN/FR `publication.translations` and
  the 5 positive + 3 negative review cases whose `tools_triggered` are checked
  against `peal-mcp/out/tools.json` (update on tool rename). Never put reviewer
  credentials or instructions in this file.
- **Hermes Agent (`extensions."com.nousresearch.hermes"`):** Server is
  `untrusted` (tools publish, message, and spend). Hermes (0.23.5) only does
  OAuth for servers in `config.yaml`, so docs instruct
  `hermes mcp add peal --url … --auth oauth` with `trust: untrusted` (no entry
  in Hermes's `optional-mcps/` catalog by owner decision). Hermes's security
  scanner blocks installation on any critical finding, including `curl` on the
  same line as `*KEY`, `*TOKEN`, `*SECRET`, `*PASSWORD`, or `*CREDENTIAL` —
  always put `-H "Authorization: Bearer $PEAL_API_KEY"` on its own continuation
  line. Validate with `hermes plugins validate packages/peal-skills`.
- **Icons & ClawHub:** Fixed paths (never in manifests): `assets/icon.png` for
  ClawHub (PNG, ≤ 512 KB, ≤ 2048×2048) and `agents/openai.yaml` (`interface`:
  `display_name`, `short_description`, `icon_small`, `icon_large`) for Codex
  and ClawHub. ClawHub republishes skills under MIT-0 (accepted by owner on
  2026-11-28 for ClawHub's copy only; skills remain Apache-2.0 everywhere else).
  OpenClaw uses `--bundle-format claude`.
- **Claude validation:** Root `CLAUDE.md` triggers a warning in
  `claude plugin validate`, so run without `--strict`:
  `claude plugin validate packages/peal-skills --profile directory`.
- **Peal Cloud MCP listing requirements:** Keep tool titles and
  read/destructive/idempotent/open-world hints (`packages/peal-mcp`), OAuth with
  PKCE, and `MCP_DYNAMIC_REGISTRATION` enabled on Peal Cloud.
