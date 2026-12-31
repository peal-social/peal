# Support & Self-Hosting Help Triage

Covers general usage questions and `.github/ISSUE_TEMPLATE/self-hosting.yml` (label `question`).

## Step 1 — Check If It Is Actually a Bug

Before treating a support or self-hosting issue as a question, verify it is not a real Peal bug:

- The user followed `SELF_HOST.md`, `docker-compose.yaml`, or `packages/site/src/content/docs/` accurately and hit an unexpected failure.
- A `ServerConfig.ts` variable is missing or miswired in `docker-compose.yaml`, or an image/migration fails on a clean 2-container Docker Compose setup.
- A documented API, MCP tool, CLI command, or UI flow contradicts the code.

**If it looks like a bug:** stop and follow [bug-report.md](bug-report.md).

## Step 2 — Peal Cloud vs Self-Hosted Routing

### Peal Cloud (`peal.social` / `app.peal.social` / `api.peal.social`)

If the question concerns hosted Peal Cloud behavior (account access, Stripe Managed Payments billing/invoices, hosted OAuth apps, workspace limits, or a possible service outage):

1. Check `packages/site/src/content/docs/` (`plans-and-limits.mdx`, `guides/billing.mdx`, `guides/x-links-and-costs.mdx`, `guides/troubleshooting.mdx`).
2. **If docs answer it:** pick `outcome: "close"`, `comment_template: "close-invalid"`, explain briefly, link the exact docs page (see [doc-links.md](doc-links.md)), and mention `https://status.peal.social` if they asked about availability.
3. **If docs do NOT cover it** (hosted account/billing investigation, platform OAuth quota, or suspected hosted outage): pick `outcome: "escalate"` with `escalation.area: "cloud"`, `labels_to_add: ["needs-owner"]`, `comment_template: "escalated"`.

### Self-Hosting Help (`self-hosting.yml`)

Peal explicitly provides a **Self-hosting help** issue form (`.github/ISSUE_TEMPLATE/self-hosting.yml`, label `question`) for Docker Compose (`docker-compose.yaml` — `peal` + `postgres`), prebuilt GHCR images, or building from source.

1. Check if the report includes setup type, commit or image tag, services (Postgres version, S3 store, mail provider, proxy, enabled env var names without values), problem description, and sanitized logs (`docker compose logs peal postgres`).
   - If key details are missing -> `outcome: "needs-info"`, `labels_to_add: ["question", "requires-more"]`, `comment_template: "needs-info"`, listing what is missing (remind them to share env var **names** only, never secret values).
2. Check `SELF_HOST.md`, `docker-compose.yaml`, and `packages/site/src/content/docs/`:
   - `self-hosting.mdx` (`https://peal.social/docs/self-hosting`)
   - `self-hosting/platform-apps.mdx` (`https://peal.social/docs/self-hosting/platform-apps`)
   - `self-hosting/operate.mdx` (`https://peal.social/docs/self-hosting/operate`)
   - `environment-variables.mdx` (`https://peal.social/docs/environment-variables`)
3. **If docs directly answer the setup question:** `outcome: "close"`, `comment_template: "close-invalid"`, giving the concise answer and linking the exact docs page + [GitHub Discussions Q&A](https://github.com/peal-social/peal/discussions/categories/q-a) / [Discord](https://discord.gg/VBZ5pPT9ss) for follow-up.
4. **If docs are missing or wrong for a valid self-hosting setup:** route to [docs.md](docs.md) (`fix` with `fix_route: "docs"`, or `escalate`).
5. **If it is a real self-hosting bug or deployment incompatibility needing team input:** `outcome: "escalate"`, `escalation.area: "self-hosting"`, `labels_to_add: ["question", "needs-owner"]`.

## Step 3 — General Usage Q&A

For general "how do I..." questions not tied to a bug or Cloud incident:

- `outcome: "close"`, `comment_template: "close-invalid"`
- `summary`: state politely that this is a usage question rather than a bug, link the exact docs page from [doc-links.md](doc-links.md) when one answers it, and point to [GitHub Discussions Q&A](https://github.com/peal-social/peal/discussions/categories/q-a) and [Discord](https://discord.gg/VBZ5pPT9ss).
