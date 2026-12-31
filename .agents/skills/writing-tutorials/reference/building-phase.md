# Phase 1: Build and Verify the Tutorial Workflow

Follow these steps to prove the tutorial's workflow, code, and commands against Peal before drafting any MDX documentation.

## Step 1: Gather Requirements

Confirm these details with the user before writing code or running experiments:

1. **Tutorial topic:** What concrete task or integration will the reader complete? (for example, "schedule multi-network posts from Python with Standard Webhooks", "stream live post statuses with SSE `/watch`", "build an n8n approval pipeline", or "connect Claude over MCP to draft weekly posts").
2. **Target section and audience:**
   - App/workflow guide (`packages/site/src/content/docs/guides/<name>.mdx`)
   - Developer/integration guide (`packages/site/src/content/docs/developers/<name>.mdx`)
   - Agent/MCP guide (`packages/site/src/content/docs/agents/<name>.mdx`)
3. **Surfaces covered:** Web app UI, HTTP API (`curl`), TypeScript SDK (`@peal-social/sdk`), Python SDK (`peal-social`), CLI (`@peal-social/cli`), Standard Webhooks, SSE `/watch`, MCP server (`/api/mcp`), or an external tool (n8n, Make, Zapier).
4. **Deployment note:** Whether any step differs between Peal Cloud (`https://app.peal.social`, `https://api.peal.social`) and self-hosting (`SELF_HOST.md`, `docker-compose.yaml`).

Do not proceed until scope and target section are clear.

## Step 2: Verify Against Peal's Ground Truth

Never guess an endpoint, field name, CLI flag, UI label, or MCP tool. Check the actual source first:

- **OpenAPI contract:** Inspect `packages/sdk/fern/openapi/openapi.json` for exact HTTP methods, `/v1/...` paths, and required vs optional JSON fields.
- **Scopes and browser-session-only endpoints:** Check `accessByOperation` in `packages/site/src/lib/api-reference.ts` for each operation's scope or `session` boundary. `openapi.json` doesn't carry this, and `docs.test.ts` doesn't catch a `curl` example that calls a session-only endpoint.
- **SDK wrappers:** Inspect `packages/sdk/fern/custom/` for custom helpers (such as `peal.webhooks.constructEvent` or `PealClient` defaults).
- **CLI commands:** Inspect `packages/cli/src/` or run `node packages/cli/dist/bin.mjs --help` after building.
- **Domain and platform rules:** Check `packages/shared/src/TargetOptions.ts`, `packages/shared/src/WebhookEvents.ts`, and `packages/domain/src/`.
- **App UI labels and flows:** Check `packages/app/src/features/` and the interactive `/demo` workspace for exact button names, tab labels, and disabled-state explanations.
- **MCP tools and human-only boundaries:** Check `packages/server/src/mcp/` and `packages/site/src/content/docs/agents/permissions.mdx`.

Write a short plan listing:

- Exact endpoints, SDK methods, CLI commands, MCP tools, or app screens used
- Synthetic Northstar identifiers used (`ws_northstar`, `post_winter_blend`, `conn_li_northstar`, `tgt_linkedin`, `peal_sk_...`)
- Every source file that the tutorial depends on (this becomes the `sources:` frontmatter in Phase 2)

Present the plan and get user approval before building any standalone example or harness.

## Step 3: Build and Exercise the Workflow

Keep tutorial code simple and focused on teaching one clear path.

- **For API, SDK, CLI, Webhook, or SSE tutorials:**
  - Test against Peal's local dev server (`http://127.0.0.1:4000`) or verify every request/response shape against `packages/sdk/fern/openapi/openapi.json` and the server test harness.
  - Run TypeScript examples (camelCase options/methods, `PealClient` declared before use) and Python examples (snake_case keys/methods, `python3 -m py_compile`) to prove zero syntax or contract errors.
  - Confirm every API key example, `curl` included, calls only API-key-callable endpoints according to `accessByOperation` (never browser-session-only operations such as `/v1/ApproveAdChange`).
  - Confirm webhook verification uses Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`) and `PEAL_WEBHOOK_SECRET`.
- **For Web App / UI guides:**
  - Walk the exact click path in the `/demo` workspace or local app using `@effect/ui-devtools` and `chrome-devtools-cli`.
  - Record exact button labels, navigation paths, and any new light/dark screenshots needed in `packages/site/public/docs/screenshots/<name>-{light,dark}.webp` (1280px wide).
- **For MCP / Agent tutorials:**
  - Verify the MCP server address (`https://api.peal.social/api/mcp` or `<your-url>/api/mcp`), exact tool names, required OAuth/API scopes, and explicit human-only approval steps.

## Step 4: Validate Commands and Snippets

Before wrapping up Phase 1, verify:

1. Every `curl`, CLI (`peal ...`), TypeScript, and Python snippet uses synthetic Northstar data (`ws_northstar`, `post_winter_blend`, `conn_li_northstar`) and never contains real keys or personal data.
2. Every request body includes all required fields from `packages/sdk/fern/openapi/openapi.json` and zero unknown fields.
3. Any temporary test scripts live in scratch storage and will not pollute the repository.

## Step 5: Confirm Before Phase 2

Summarize what you verified (exact endpoints/commands/screens tested, any screenshots captured, and the proposed step sequence and `sources:` list), then ask the user:

> "Everything is verified. Ready for me to move to Phase 2 and write the tutorial MDX page?"

Wait for explicit confirmation before starting Phase 2.
