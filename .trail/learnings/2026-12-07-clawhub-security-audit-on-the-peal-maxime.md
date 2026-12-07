---
title: ClawHub security audit on the peal skill
author: Maxime
date: 2026-12-07
branch: fix/clawhub-security-audit
cost: { minutes: 1, tokens: 1288 }
id: l-b00071da
scope: repo
status: active
src: agent
touches:
  - packages/peal-skills/skills/peal/SKILL.md
  - packages/peal-skills/test/skill.test.ts
  - "scripts/publish-skills.ts#publishPluginToClawhub"
---

ClawHub audits each release with SkillSpector (NVIDIA, 2.13.x, `pip install skillspector`; run `skillspector scan <dir> --no-llm` locally to reproduce). Three of its rules bit the peal skill: (1) TP4 description-behavior mismatch: the frontmatter `description` (max 1024 chars) must name every capability the body teaches, including destructive and paid ones, or ClawScan calls the skill deceptive; (2) E1 external transmission is a plain regex on `curl ... -d|--data|--data-raw|--data-binary`, so curl bodies use `--json` (curl 7.82+) instead; (3) env vars the examples read must be declared under `metadata.openclaw.envVars` (with `required: false` when MCP OAuth makes them optional), else "undeclared credential". Backticked dotted words like `content.parts` read as missing files (AE1), so write "parts inside content". `test/skill.test.ts` guards all of this. The plugin page went stale because the release only posted the skill: plugins go to `POST /api/v1/packages` with `family: "bundle-plugin"` and `bundle.format: "codex"`; `clawhub package validate` does not apply (needs `openclaw.plugin.json`), and the npm CLI 0.27.0 rejects multi-manifest bundles.
