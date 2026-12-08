# peal-skills

Agent skill (`skills/peal/`) and multi-client plugin manifests (`plugin.json`, `.claude-plugin/`, `.cursor-plugin/`, `.codex-plugin/`, `server.json`) published to ClawHub (`https://clawhub.ai/peal/skills/peal` and `https://clawhub.ai/peal/plugins/peal`) and the Official MCP Registry (`io.github.peal-social/peal`).

## ClawHub security-audit review gate

Every PR that modifies `packages/peal-skills/` (and its site mirror under `packages/peal-site/public/.well-known/agent-skills/`) must pass this checklist before approval. Treat any violation below as a blocking review finding:

- **Complete capability disclosure (Excessive Agency):** Every write, public, destructive, or spend-bearing action taught anywhere in `skills/peal/SKILL.md` or `skills/peal/references/*.md` (across MCP, HTTP API, and the `peal` CLI) must be explicitly named in both the `SKILL.md` YAML frontmatter `description` (≤ 1,024 chars) and the `## What it can do, and when` table with a clear user-confirmation boundary. Do not omit CLI-only or HTTP-only actions; ClawHub audits every capability the skill documents.
- **Declared environment variables & credential hygiene:** Every `$ENV_VAR` referenced in `SKILL.md` or `references/*.md` must be declared under `metadata.openclaw.envVars` in `SKILL.md` (`required: false` when MCP signs in with OAuth). Never place credentials (`$PEAL_API_KEY`, tokens, keys, secrets) on the same line as `curl`.
- **No `curl -d` / `--data*`:** Use `curl --json` (requires curl 7.82+) in every HTTP example, never `-d`, `--data`, `--data-raw`, or `--data-binary`, which ClawHub's SkillSpector LLM stage flags as external data exfiltration.
- **No ambiguous dot-paths in prose:** Avoid unquoted dotted field names (such as `content.parts`) in prose where scanners misread them as missing local file paths.
- **Codex implicit-invocation scope (`skills/peal/agents/openai.yaml`):** Because `policy.allow_implicit_invocation: true`, keep `short_description` (25–64 chars) scoped to explicit user requests for Peal, and keep `dependencies.tools[].description` aligned with the MCP server's actual actions and user-confirmation guardrails.

## Manifests, mirror & releases

- **Lockstep version:** Keep `version` identical across `plugin.json`, `.claude-plugin/plugin.json`, `.cursor-plugin/plugin.json`, `.codex-plugin/plugin.json`, `server.json`, `skills/peal/SKILL.md` (`metadata.version`), and a matching `CHANGELOG.md` section (use `bun scripts/release.ts version peal-skills <patch|minor|major|x.y.z>`). Keep `name`, `description`, and `license` identical across the four `plugin.json` manifests.
- **Licence split:** Keep `skills/peal/LICENSE`, `SKILL.md` and the four manifests under `Apache-2.0` in the repository, whatever the rest of the repository is under (`AGPL-3.0-only`); `scripts/publish-skills.ts` rewrites only the ClawHub upload bundle to `MIT-0`.
- **Organisation ownership:** ClawHub skill and plugin publishes must always target the `peal` organisation (`DEFAULT_CLAWHUB_OWNER_HANDLE = "peal"`), never a personal profile.
- **Site mirror & verification:** After changing `skills/peal/`, regenerate the site mirror (`bun packages/peal-site/src/write-agent-skills.ts`) and verify with `bun nx run peal-skills:test`, `bun test scripts/publish-skills.test.ts`, and `bun scripts/publish-skills.ts check`.
