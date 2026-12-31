# Self-Hosting Peal

Peal is licensed under **AGPL-3.0-only** and runs on your own server with **exactly 2 containers**:

1. **`peal`** — Non-root (`bun`) unified Effect 4 server, Effect UI web app, `/v1` HTTP API, `/rpc` CLI endpoint, and `/api/mcp` Remote MCP server on port `3001`.
2. **`postgres`** — PostgreSQL 18 storing durable domain events, projections, scheduled jobs, and Better Auth sessions.

There is **no Redis**, **no Temporal**, **no Elasticsearch**, and **no `.env.example`** at the repository root.

## 60-Second Quickstart

Persist generated secrets in a local `.env` file (`chmod 600 .env`, never committed to Git) so restarts and upgrades preserve `PEAL_ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`, and `POSTGRES_PASSWORD`. Regenerating `PEAL_ENCRYPTION_KEY` makes previously encrypted OAuth tokens unreadable.

```bash
git clone https://github.com/peal-social/peal.git
cd peal

# Generate and persist unique secrets in .env (automatically loaded by docker compose)
umask 077
cat <<EOF > .env
POSTGRES_PASSWORD=$(openssl rand -hex 24)
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
PEAL_ENCRYPTION_KEY=$(openssl rand -hex 32)
PEAL_APP_URL=https://peal.yourdomain.com
PEAL_API_URL=https://peal.yourdomain.com
# Required for email/password sign-in in production (NODE_ENV=production requires email verification).
# Omit only if you configure GitHub or Google OAuth sign-in below instead.
RESEND_API_KEY=<your-resend-api-key>
PEAL_EMAIL_FROM="Peal <no-reply@yourdomain.com>"
EOF
chmod 600 .env

./update.sh
```

`update.sh` gets the newest image and checks its signed build record, so it only starts an image that Peal's release workflow built. It saves that image's digest as `PEAL_IMAGE` in `.env`, so later restarts run the same one.

Open `http://localhost:3001` (or your HTTPS reverse proxy such as Caddy or Cloudflare Tunnel). The Docker image runs with `NODE_ENV=production`, which requires email verification for email/password sign-in: set `RESEND_API_KEY` (and `PEAL_EMAIL_FROM`) so verification emails can send, or configure an OAuth/OIDC sign-in provider (`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` or `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`) in `.env`. The `peal` container probes `GET /readyz` (PostgreSQL connectivity + schema readiness; returns `503` until ready) while `GET /healthz` provides lightweight liveness. Override `PEAL_PORT` to bind a different host port, or `DATABASE_URL` to point at an external PostgreSQL 18 database.

## Baseline vs. Production Checklist

All optional integration variables are forwarded automatically by `docker-compose.yaml` (`${VAR:-}`): add them to your `.env` file or pass `--env-file` without editing the Compose file.

| Concern             | Baseline Self-Host (`$0`)                                                                                                                                                                                                                                   | Production Self-Host                                                                                                                                                                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Billing & limits    | `PEAL_BILLING_ENABLED=false` (default — unlimited connections, unlimited seats, Remote MCP & client review links unlocked)                                                                                                                                  | Keep `PEAL_BILLING_ENABLED=false` unless operating a multi-tenant commercial deployment                                                                                                                                                                                                       |
| Secrets             | Persist `BETTER_AUTH_SECRET`, `PEAL_ENCRYPTION_KEY`, and `POSTGRES_PASSWORD` in `.env` (`chmod 600 .env`); never regenerate `PEAL_ENCRYPTION_KEY` across upgrades                                                                                           | Store in `.env` (`chmod 600`) or your VPS secret manager; never commit secrets                                                                                                                                                                                                                |
| Media uploads       | Text-only scheduling works immediately                                                                                                                                                                                                                      | Configure `S3_BUCKET`, `S3_ENDPOINT`, `S3_PUBLIC_BASE_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (Cloudflare R2, AWS S3, or MinIO) for original-byte SigV4 uploads                                                                                                                      |
| Transactional email | Required for email/password sign-in in Docker (`NODE_ENV=production` requires email verification and fails closed with `MailDeliveryError` when `RESEND_API_KEY` is unset). Omit only when signing in exclusively via GitHub/Google OAuth or enterprise SSO | Set `RESEND_API_KEY` + `PEAL_EMAIL_FROM` for email verification, team invites, and proactive 7-day / 3-day OAuth expiry alerts; optionally set `RESEND_WEBHOOK_SECRET` (`whsec_...`) to verify `POST /api/webhooks/resend` bounce/complaint/delay/failure webhooks (returns `503` when unset) |
| Sign-in providers   | Email/password sign-in (with `RESEND_API_KEY`) or GitHub/Google OAuth (`GITHUB_CLIENT_ID`/`SECRET` or `GOOGLE_CLIENT_ID`/`SECRET`)                                                                                                                          | Add `GITHUB_CLIENT_ID`/`SECRET` or `GOOGLE_CLIENT_ID`/`SECRET` (and optionally enterprise SAML/OIDC)                                                                                                                                                                                          |
| Social & Ads OAuth  | Connect platforms incrementally                                                                                                                                                                                                                             | Set per-platform OAuth credentials (`LINKEDIN_*`, `X_*`, `META_*`, `THREADS_*`, `TIKTOK_*`, `YOUTUBE_*`, `BLUESKY_OAUTH_CLIENT_ID`, `GOOGLE_ADS_*`) as needed                                                                                                                                 |

Every environment variable accepted by Peal is documented in [environment-variables.mdx](./packages/site/src/content/docs/environment-variables.mdx).

## One Server per Database

Run a single `peal` container for each database. A new container takes over from the old one through the `peal_writer` table: the old one can't save anything from then on, and it stops itself, usually within a few seconds. Don't edit that table, and stop the old server before you move Peal to another one.

Peal opens up to 24 PostgreSQL connections. Set `PEAL_POSTGRES_MAX_CONNECTIONS` to a lower number if your database allows fewer (Peal Cloud uses 16). Peal deletes synced YouTube and X post metrics after 27 days, so that a short-lived full backup stays within the 30 days those networks allow.

## Backups & Upgrades

Run backup and upgrade commands from the directory containing your `.env` file (or pass `--env-file /path/to/.env`) so `PEAL_ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`, and `POSTGRES_PASSWORD` stay intact:

```bash
# Back up PostgreSQL 18 (keep a separate encrypted backup of .env as well)
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-peal}" "${POSTGRES_DB:-peal}" > "peal-backup-$(date +%F).sql"

# Check and start the newest image, keeping the secrets in .env
git pull && ./update.sh
```

To run one version, add it: `./update.sh 1.2.3`. If the check fails, nothing changes and Peal keeps running.

**Encrypt backups you store elsewhere.** A dump holds your users' data. With [`age`](https://age-encryption.org) installed, encrypt it and delete the plain file:

```bash
age -p -o "peal-backup-$(date +%F).sql.age" "peal-backup-$(date +%F).sql" && rm "peal-backup-$(date +%F).sql"
```

**YouTube and X data.** A full dump includes synced post metrics that can already be 27 days old. If you connect YouTube or X, delete full dumps within a day. For backups you keep longer, stop `peal`, export without the metrics, then start it again:

```bash
docker compose stop peal
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-peal}" "${POSTGRES_DB:-peal}" -Fc \
  --exclude-table-data=peal_analytics_snapshots \
  --exclude-table-data=alchemy_domain_objects > peal.dump
docker compose exec -T postgres psql -X -q -U "${POSTGRES_USER:-peal}" "${POSTGRES_DB:-peal}" -c \
  "COPY (SELECT object, key, value, at FROM alchemy_domain_objects WHERE NOT (starts_with(object, 'Peal.PostMetricSnapshotAggregate/') OR starts_with(object, 'Peal.AdCampaignSnapshotAggregate/') OR object ~ '^Peal\.Workspace(Organic)?AnalyticsView(V[0-9]+)?/')) TO STDOUT" > domain-objects.copy
docker compose start peal
```

Restore `peal.dump` with `pg_restore`, then load `domain-objects.copy` into `alchemy_domain_objects` with `\copy`. Hold the scheduled posts, as described below, before you start Peal. It syncs the metrics again. YouTube also requires a user's data to be gone within 7 days of a deletion request, backups included.

**A restore publishes old posts again, unless you hold them first.** Every post that was scheduled at the time of the backup waits to go out again, even if it was published, changed, or deleted since then. [Restore](./packages/site/src/content/docs/self-hosting/operate.mdx#restore) has the command that holds them. Run it before you start Peal.

**A restore also undoes what you withdrew since the backup.** Removed members, revoked API keys, and revoked links work again. The same section shows how to end that access before you start Peal.
