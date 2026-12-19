# Self-Hosting Peal V2

Peal is licensed under **AGPL-3.0-only** and runs on your own server with **exactly 2 containers**:

1. **`peal`** — Non-root (`bun`) unified Effect 4 server, Effect UI web app, `/v1` HTTP API, `/rpc` CLI endpoint, and `/api/mcp` Remote MCP server on port `3001`.
2. **`postgres`** — PostgreSQL 18 storing durable domain events, projections, scheduled jobs, and Better Auth sessions.

There is **no Redis**, **no Temporal**, **no Elasticsearch**, and **no `.env.example`** at the repository root.

## 60-Second Quickstart

```bash
git clone https://github.com/peal-social/peal.git
cd peal

# Generate unique 32-byte secrets for production
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
export PEAL_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export PEAL_APP_URL="https://peal.yourdomain.com"
export PEAL_API_URL="https://peal.yourdomain.com"

docker compose up -d
```

Open `http://localhost:3001` (or your HTTPS reverse proxy such as Caddy or Cloudflare Tunnel). The `peal` container probes `GET /readyz` (PostgreSQL connectivity + schema readiness; returns `503` until ready) while `GET /healthz` provides lightweight liveness. Override `PEAL_PORT` to bind a different host port, `PEAL_IMAGE` to pin a specific release tag or `@sha256:` digest, or `DATABASE_URL` to point at an external PostgreSQL 18 database.

## Baseline vs. Production Checklist

All optional integration variables are forwarded automatically by `docker-compose.yaml` (`${VAR:-}`): export them in your shell or pass `--env-file` without editing the Compose file.

| Concern             | Baseline Self-Host (`$0`)                                                                                                                                                              | Production Self-Host                                                                                                                                                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Billing & limits    | `PEAL_BILLING_ENABLED=false` (default — unlimited connections, unlimited seats, Remote MCP & client review links unlocked)                                                             | Keep `PEAL_BILLING_ENABLED=false` unless operating a multi-tenant commercial deployment                                                                                                                                                                                  |
| Secrets             | Replace `BETTER_AUTH_SECRET`, `PEAL_ENCRYPTION_KEY`, and `POSTGRES_PASSWORD`                                                                                                           | Rotate via your VPS secret manager; never commit secrets                                                                                                                                                                                                                 |
| Media uploads       | Text-only scheduling works immediately                                                                                                                                                 | Configure `S3_BUCKET`, `S3_ENDPOINT`, `S3_PUBLIC_BASE_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (Cloudflare R2, AWS S3, or MinIO) for original-byte SigV4 uploads                                                                                                 |
| Transactional email | Optional — omitting `RESEND_API_KEY` when `NODE_ENV=production` fails closed with `MailDeliveryError` instead of silently capturing emails into RAM (development/test capture locally) | Set `RESEND_API_KEY` + `PEAL_EMAIL_FROM` for team invites and proactive 7-day / 3-day OAuth expiry alerts; optionally set `RESEND_WEBHOOK_SECRET` (`whsec_...`) to verify `POST /api/webhooks/resend` bounce/complaint/delay/failure webhooks (returns `503` when unset) |
| Sign-in providers   | Email/session auth enabled                                                                                                                                                             | Optionally add `GITHUB_CLIENT_ID`/`SECRET` or `GOOGLE_CLIENT_ID`/`SECRET`                                                                                                                                                                                                |
| Social & Ads OAuth  | Connect platforms incrementally                                                                                                                                                        | Set per-platform OAuth credentials (`LINKEDIN_*`, `X_*`, `META_*`, `THREADS_*`, `TIKTOK_*`, `YOUTUBE_*`, `BLUESKY_OAUTH_CLIENT_ID`, `GOOGLE_ADS_*` including `GOOGLE_ADS_DEVELOPER_TOKEN`) as needed                                                                     |

Every environment variable accepted by Peal is documented in [environment-variables.mdx](./packages/site/src/content/docs/environment-variables.mdx).

## Backups & Upgrades

```bash
# Back up PostgreSQL 18
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-peal}" "${POSTGRES_DB:-peal}" > "peal-backup-$(date +%F).sql"

# Upgrade containers
docker compose pull && docker compose up -d
```
