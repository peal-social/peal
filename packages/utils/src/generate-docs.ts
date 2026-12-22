import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { pealMcpExpose } from "@peal/domain";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import { planRateCard, xApiCostCents } from "@peal/shared/Pricing";
import { allApiScopes } from "@peal/shared/Roles";
import * as Schema from "effect/Schema";

import { REPO_ROOT } from "./lib/repo.ts";

export interface GeneratedDoc {
  readonly content: string;
  readonly relativePath: string;
}

interface EnvVarMeta {
  readonly defaultDisplay: string;
  readonly purpose: string;
  readonly requiredDisplay: string;
  readonly section:
    | "core"
    | "oauth"
    | "socialAndAds"
    | "storage"
    | "integrations";
}

const envVarEntries: readonly (readonly [string, EnvVarMeta])[] = [
  [
    "AXIOM_API_TOKEN",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Axiom EU OpenTelemetry ingest token sent as `Authorization: Bearer ...` when exporting OTLP traces, logs, and metrics (redacted; omit for zero-telemetry self-hosting).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "AXIOM_LOGS_DATASET",
    {
      defaultDisplay: "`peal-<stage>-logs` _(when Axiom enabled)_",
      purpose:
        "Optional Axiom EU dataset name sent in `X-Axiom-Dataset` for OTLP `/v1/logs` exports (defaults to `peal-prod-logs`, `peal-staging-logs`, or `peal-dev-logs` based on `NODE_ENV`).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "AXIOM_METRICS_DATASET",
    {
      defaultDisplay: "`peal-<stage>-metrics` _(when Axiom enabled)_",
      purpose:
        "Optional Axiom EU dataset name sent in `X-Axiom-Metrics-Dataset` for OTLP `/v1/metrics` exports (defaults to `peal-prod-metrics`, `peal-staging-metrics`, or `peal-dev-metrics` based on `NODE_ENV`).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "AXIOM_OTLP_ENDPOINT",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Axiom EU OTLP base URL (or signal-suffixed `/v1/traces` URL); export activates only when both `AXIOM_OTLP_ENDPOINT` and `AXIOM_API_TOKEN` are set. Omit for zero-telemetry self-hosting.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "AXIOM_TRACES_DATASET",
    {
      defaultDisplay: "`peal-<stage>-traces` _(when Axiom enabled)_",
      purpose:
        "Optional Axiom EU dataset name sent in `X-Axiom-Dataset` for OTLP `/v1/traces` exports (defaults to `peal-prod-traces`, `peal-staging-traces`, or `peal-dev-traces` based on `NODE_ENV`).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "BETTER_AUTH_SECRET",
    {
      defaultDisplay: "_(dev-only fallback)_",
      purpose:
        "32+ character secret signing Better Auth human sessions and CSRF tokens. Required (>= 32 chars) in production or whenever `DATABASE_URL` is configured.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "BLUESKY_OAUTH_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Bluesky AT Protocol OAuth client metadata URL hosted by your deployment; omit to connect via App Password (`POST /api/oauth/:workspaceId/social/bluesky/connect`).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "DATABASE_URL",
    {
      defaultDisplay: "_(in-memory dev)_",
      purpose:
        "PostgreSQL 18 connection string (for example, `postgres://peal:peal@postgres:5432/peal`).",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "GITHUB_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose: "GitHub OAuth app client ID for human sign-in.",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "GITHUB_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose: "GitHub OAuth app client secret (redacted).",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "GOOGLE_ADS_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated Google OAuth client ID for Google Ads v26 OAuth (falls back to `GOOGLE_CLIENT_ID` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "GOOGLE_ADS_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated Google OAuth client secret for Google Ads v26 OAuth (redacted; falls back to `GOOGLE_CLIENT_SECRET` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "GOOGLE_ADS_DEVELOPER_TOKEN",
    {
      defaultDisplay: "—",
      purpose:
        "Optional legacy Google Ads API developer token forwarded as the `developer-token` header when set (redacted; Google Ads API access levels are managed per Google Cloud project since September 9, 2026).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "GOOGLE_ADS_GCP_TIER",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Google Ads GCP project access tier hint (`explorer`, `basic`, or `standard`) for adaptive quota budgeting.",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "GOOGLE_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Google OAuth client ID for human sign-in (also used as fallback for YouTube and Google Ads OAuth when dedicated IDs are unset).",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "GOOGLE_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Google OAuth client secret (redacted; also used as fallback for YouTube and Google Ads OAuth when dedicated secrets are unset).",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "HOST",
    {
      defaultDisplay: "`127.0.0.1` (`0.0.0.0` in Docker)",
      purpose:
        "Network interface bound by `@peal/server` (`127.0.0.1` for local dev, `0.0.0.0` inside Docker containers).",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "LINKEDIN_API_VERSION",
    {
      defaultDisplay: "`202611`",
      purpose:
        "Active LinkedIn REST API `Linkedin-Version` monthly header (`YYYYMM`).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "LINKEDIN_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "LinkedIn OAuth 2.0 app client ID for personal profile connections (`openid profile w_member_social`; also used as fallback for company pages if `LINKEDIN_PAGES_CLIENT_ID` is unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "LINKEDIN_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "LinkedIn OAuth 2.0 app client secret for personal profile connections (redacted; also used as fallback for company pages if `LINKEDIN_PAGES_CLIENT_SECRET` is unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "LINKEDIN_PAGES_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated LinkedIn Community Management API OAuth 2.0 app client ID for company/organization page connections (`rw_organization_admin r_organization_social w_organization_social`; falls back to `LINKEDIN_CLIENT_ID` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "LINKEDIN_PAGES_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated LinkedIn Community Management API OAuth 2.0 app client secret for company/organization page connections (redacted; falls back to `LINKEDIN_CLIENT_SECRET` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "META_APP_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Meta Graph API app ID shared by Instagram (Reels & Stories), Facebook Pages, Meta Ads, and Threads fallback.",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "META_APP_SECRET",
    {
      defaultDisplay: "—",
      purpose: "Meta Graph API app secret (redacted).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "NODE_ENV",
    {
      defaultDisplay: "`development` (`production` in Docker)",
      purpose:
        "Runtime environment (`development`, `test`, or `production`). `production` enforces >= 32-char secrets and rejects `PEAL_ENABLE_DEV_SEED=true`.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "PEAL_API_URL",
    {
      defaultDisplay:
        "`http://localhost:4000` (`http://localhost:3001` in Compose)",
      purpose:
        "Public API origin (for example, `https://api.peal.social`) used in RFC 9728 OAuth 2.1 MCP discovery, OAuth callbacks, CORS, and OpenAPI server metadata.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "PEAL_APP_DIST_DIR",
    {
      defaultDisplay: "— (`/app/packages/app/dist` in Docker)",
      purpose:
        "Optional directory of pre-built `@peal/app` static assets served directly by `@peal/server` (enables 2-container Docker Compose self-hosting).",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_APP_URL",
    {
      defaultDisplay:
        "`http://localhost:5173` (`http://localhost:3001` in Compose)",
      purpose:
        "Public web application origin (for example, `https://app.peal.social`) used for explicit CORS, transactional email links, OAuth redirects, and `/review/:token` shares.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "PEAL_BILLING_ENABLED",
    {
      defaultDisplay: "`false`",
      purpose:
        "Set `false` for AGPL-3.0 self-hosting (unlimited entitlements, no Stripe dependency); set `true` on Peal Cloud.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_EMAIL_FROM",
    {
      defaultDisplay: "`Peal <no-reply@peal.social>`",
      purpose:
        "Sender address for transactional invite, review, and token-expiry emails.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_ENABLE_DEV_SEED",
    {
      defaultDisplay: "`false`",
      purpose:
        "Seeds a local in-memory demo workspace and dev tokens on startup when `DATABASE_URL` is unset. Rejected when `NODE_ENV=production`.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_ENCRYPTION_KEY",
    {
      defaultDisplay: "_(dev-only fallback)_",
      purpose:
        "32+ character master key encrypting OAuth refresh tokens and API credentials at rest. Required (>= 32 chars) in production or whenever `DATABASE_URL` is configured.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "PEAL_SERVER_IMAGE",
    {
      defaultDisplay:
        "`ghcr.io/peal-social/peal:latest` _(non-`prod` stack default)_",
      purpose:
        "Container image deployed to `PealServer` by `packages/stacks/src/app.stack.ts` (required fail-closed in `prod` with an immutable `@sha256:` digest or explicit non-`latest` tag) and forwarded to set OTLP `service.version`.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "PORT",
    {
      defaultDisplay: "`4000` (`3001` in Docker)",
      purpose: "HTTP port bound by the Peal server container.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "POSTHOG_API_HOST",
    {
      defaultDisplay:
        "_(derived from `POSTHOG_HOST`, e.g. `https://eu.posthog.com`)_",
      purpose:
        "PostHog REST API base URL used for GDPR person bulk deletion on workspace erasure (automatically derived from `POSTHOG_HOST` when unset).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Server-side PostHog API key for funnel events and GDPR person erasure on workspace deletion (redacted).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_HOST",
    {
      defaultDisplay: "`https://eu.i.posthog.com`",
      purpose:
        "Upstream PostHog EU ingest host (browser traffic uses the first-party `/pulse/site/e/` relay).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_PROJECT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "PostHog project ID targeted during 1-click GDPR person erasure.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_PUBLIC_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Public PostHog browser token injected when product analytics is enabled.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "RESEND_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Resend API key used by `@distilled.cloud/resend` for email verification, invites, and proactive 7-day/3-day OAuth expiry alerts (redacted). Required in production (`NODE_ENV=production`, the Docker default) for email/password sign-in because verification emails fail closed with `MailDeliveryError` when unset (unless you configure an OAuth/OIDC provider such as GitHub or Google); development/test capture emails locally.",
      requiredDisplay: "Yes (for email/password sign-in in production)",
      section: "integrations",
    },
  ],
  [
    "RESEND_WEBHOOK_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Resend Standard Webhooks (Svix) signing secret (`whsec_...`) verifying `POST /api/webhooks/resend` bounce, complaint, delivery-delay, and failure events (redacted; endpoint fails closed with `503` when unset).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "S3_ACCESS_KEY_ID",
    {
      defaultDisplay: "—",
      purpose: "S3 access key ID (redacted).",
      requiredDisplay: "Yes (for media)",
      section: "storage",
    },
  ],
  [
    "S3_BUCKET",
    {
      defaultDisplay: "`peal-media`",
      purpose:
        "Bucket storing original-byte images, videos, and LinkedIn PDF carousels.",
      requiredDisplay: "No",
      section: "storage",
    },
  ],
  [
    "S3_ENDPOINT",
    {
      defaultDisplay: "—",
      purpose: "Custom S3-compatible endpoint URL for SigV4 presigned uploads.",
      requiredDisplay: "Yes (for R2/MinIO)",
      section: "storage",
    },
  ],
  [
    "S3_PUBLIC_BASE_URL",
    {
      defaultDisplay: "—",
      purpose:
        "Public CDN/bucket URL used by social networks when fetching uploaded assets.",
      requiredDisplay: "Yes (for media)",
      section: "storage",
    },
  ],
  [
    "S3_REGION",
    {
      defaultDisplay: "`auto`",
      purpose: "S3 region or `auto` for Cloudflare R2.",
      requiredDisplay: "No",
      section: "storage",
    },
  ],
  [
    "S3_SECRET_ACCESS_KEY",
    {
      defaultDisplay: "—",
      purpose: "S3 secret access key (redacted).",
      requiredDisplay: "Yes (for media)",
      section: "storage",
    },
  ],
  [
    "STRIPE_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Stripe secret key for flat USD plans (`$29 / $49 / $99`), 1-click cancel, and card removal (redacted).",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
  [
    "STRIPE_BILLING_PORTAL_CONFIGURATION",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Stripe Billing Portal Configuration ID (`bpc_...`) enabling self-serve plan switching (`subscription_update`) and payment-method management in Stripe's hosted Customer Portal.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "STRIPE_PRICE_AGENCY",
    {
      defaultDisplay: "—",
      purpose: "Stripe recurring USD Price ID for the Agency plan (`$49/mo`).",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
  [
    "STRIPE_PRICE_PRO",
    {
      defaultDisplay: "—",
      purpose: "Stripe recurring USD Price ID for the Pro plan (`$29/mo`).",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
  [
    "STRIPE_PRICE_SCALE",
    {
      defaultDisplay: "—",
      purpose: "Stripe recurring USD Price ID for the Scale plan (`$99/mo`).",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
  [
    "STRIPE_WEBHOOK_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Stripe webhook signing secret for subscription lifecycle sync (redacted).",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
  [
    "THREADS_APP_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated Threads API app ID (falls back to `META_APP_ID` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "THREADS_APP_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated Threads API app secret (redacted; falls back to `META_APP_SECRET` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "TIKTOK_ADS_APP_ID",
    {
      defaultDisplay: "—",
      purpose:
        "TikTok Marketing API v1.3 app ID for paid ad account OAuth and campaign reporting.",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "TIKTOK_ADS_APP_SECRET",
    {
      defaultDisplay: "—",
      purpose: "TikTok Marketing API v1.3 app secret (redacted).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "TIKTOK_CLIENT_KEY",
    {
      defaultDisplay: "—",
      purpose: "TikTok Login Kit / Content Posting API client key.",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "TIKTOK_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "TikTok Login Kit / Content Posting API client secret (redacted).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_ADS_CONSUMER_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "BYO approved X Ads OAuth 1.0a Consumer Key (only active when `X_ADS_ENABLED=true`; note OAuth 1.0a retires `2027-03-31`).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_ADS_CONSUMER_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "BYO approved X Ads OAuth 1.0a Consumer Secret (redacted; only active when `X_ADS_ENABLED=true`).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_ADS_ENABLED",
    {
      defaultDisplay: "`false`",
      purpose:
        "Fail-closed feature gate for conditional X Ads REST v12 integration (`true` enables BYO OAuth 1.0a X Ads routes and adapter).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "X (Twitter) OAuth 2.0 PKCE client ID (workspaces may also configure Bring Your Own X App credentials).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose: "X (Twitter) OAuth 2.0 PKCE client secret (redacted).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "YOUTUBE_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated Google OAuth client ID for YouTube Data API v3 uploads and Shorts (falls back to `GOOGLE_CLIENT_ID` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "YOUTUBE_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Dedicated Google OAuth client secret for YouTube Data API v3 (redacted; falls back to `GOOGLE_CLIENT_SECRET` if unset).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
];

const envVarCatalog = new Map<string, EnvVarMeta>(envVarEntries);

interface SimpleEnvVarMeta {
  readonly defaultDisplay: string;
  readonly purpose: string;
}

const clientEnvCatalog = new Map<string, SimpleEnvVarMeta>([
  [
    "PEAL_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Scoped API key (`peal_sk_...`) automatically read by `@peal-social/sdk` (TypeScript), `peal-social` (Python), and `@peal-social/cli`.",
    },
  ],
  [
    "PEAL_API_URL",
    {
      defaultDisplay: "`https://api.peal.social`",
      purpose:
        "Overrides the API origin for `@peal-social/cli` (Effect RPC over `/rpc`) when talking to a self-hosted instance.",
    },
  ],
  [
    "PEAL_BASE_URL",
    {
      defaultDisplay: "`https://api.peal.social`",
      purpose:
        "Overrides the base URL in `PealClient` (TypeScript) and `Peal` / `AsyncPeal` (Python) SDK wrappers when self-hosting.",
    },
  ],
  [
    "PEAL_WORKSPACE_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Optional default workspace ID forwarded in the `x-peal-workspace-id` header by `@peal-social/cli`.",
    },
  ],
]);

const composeEnvCatalog = new Map<string, SimpleEnvVarMeta>([
  [
    "PEAL_IMAGE",
    {
      defaultDisplay: "`ghcr.io/peal-social/peal:latest`",
      purpose:
        "Container image tag pulled or built for the `peal` service in `docker-compose.yaml`.",
    },
  ],
  [
    "PEAL_PORT",
    {
      defaultDisplay: "`3001`",
      purpose:
        "Host TCP port published to container port `3001` in `docker-compose.yaml`.",
    },
  ],
  [
    "POSTGRES_DB",
    {
      defaultDisplay: "`peal`",
      purpose:
        "PostgreSQL 18 database name created by the `postgres` service and embedded in the default `DATABASE_URL`.",
    },
  ],
  [
    "POSTGRES_PASSWORD",
    {
      defaultDisplay: "`peal` _(replace in prod)_",
      purpose:
        "PostgreSQL 18 password for `POSTGRES_USER`; always generate a unique secret in production.",
    },
  ],
  [
    "POSTGRES_USER",
    {
      defaultDisplay: "`peal`",
      purpose:
        "PostgreSQL 18 role name created by the `postgres` service and embedded in the default `DATABASE_URL`.",
    },
  ],
]);

const stackEnvCatalog = new Map<string, SimpleEnvVarMeta>([
  [
    "AXIOM_ALERT_WEBHOOK_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "Optional bearer token attached as `secretHeaders.Authorization` on the Axiom `customWebhook` notifier in `packages/stacks/src/telemetry.stack.ts` when `AXIOM_ALERT_WEBHOOK_URL` is configured (redacted; omit to send unsigned webhook notifications).",
    },
  ],
  [
    "AXIOM_ALERT_WEBHOOK_URL",
    {
      defaultDisplay: "—",
      purpose:
        "Optional `https://` webhook URL (no embedded credentials) used by `packages/stacks/src/telemetry.stack.ts` to create an Axiom `OpsAlertWebhookNotifier` attached to baseline EU alert monitors (redacted; omit to deploy monitors without a notifier).",
    },
  ],
  [
    "AXIOM_TELEGRAM_BOT_TOKEN",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Telegram bot token used by `packages/stacks/src/telemetry.stack.ts` together with `AXIOM_TELEGRAM_CHAT_ID` to create an Axiom `TelegramAlertNotifier` (`customWebhook` to Telegram `sendMessage`) attached to baseline EU alert monitors (redacted; fails closed if only one of the pair is set).",
    },
  ],
  [
    "AXIOM_TELEGRAM_CHAT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Optional numeric Telegram chat ID or `@channel` username used by `packages/stacks/src/telemetry.stack.ts` together with `AXIOM_TELEGRAM_BOT_TOKEN` to deliver Axiom alert notifications to Telegram (redacted; fails closed if only one of the pair is set).",
    },
  ],
  [
    "PEAL_DOCKER_SSH_HOST",
    {
      defaultDisplay: "—",
      purpose:
        "Remote Scaleway Start-2-L Docker host endpoint (`ssh://deploy@host`, no embedded password; required fail-closed in `prod`) passed to `Docker.Context` in `packages/stacks/src/app.stack.ts`.",
    },
  ],
  [
    "PEAL_POSTGRES_PASSWORD",
    {
      defaultDisplay: "_(local dev fallback)_",
      purpose:
        "PostgreSQL 18 password provisioned by `packages/stacks/src/app.stack.ts` (required >= 16 chars in `prod` or remote SSH deploys).",
    },
  ],
  [
    "STAGING_AXIOM_TELEGRAM_BOT_TOKEN",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Telegram bot token used by `packages/stacks/src/uptime.stack.ts` together with `STAGING_AXIOM_TELEGRAM_CHAT_ID` to route staging uptime monitor alerts to a separate Telegram chat (redacted; fails closed if only one of the pair is set).",
    },
  ],
  [
    "STAGING_AXIOM_TELEGRAM_CHAT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "Optional numeric Telegram chat ID or `@channel` username used by `packages/stacks/src/uptime.stack.ts` together with `STAGING_AXIOM_TELEGRAM_BOT_TOKEN` to deliver staging uptime monitor alerts (redacted; fails closed if only one of the pair is set).",
    },
  ],
  [
    "UPTIME_DOCKER_SSH_HOST",
    {
      defaultDisplay: "—",
      purpose:
        "Remote Hetzner `peal-sandbox` Docker SSH host endpoint (`ssh://ops@sandbox-ssh.peal.social`, no embedded password) passed to `Docker.Context` in `packages/stacks/src/uptime.stack.ts` (falls back to `PEAL_DOCKER_SSH_HOST` when unset; required fail-closed in `prod`).",
    },
  ],
]);

const humanOnlyCommands = [
  "ApproveAdChange",
  "RejectAdChange",
  "RollbackAdChange",
  "ConfigureAdAccountWrites",
  "CancelSubscription",
  "RemovePaymentMethod",
  "EraseWorkspace",
] as const;

const OpenApiOperationSummarySchema = Schema.Struct({
  summary: Schema.optional(Schema.String),
  "x-fern-sdk-group-name": Schema.optional(Schema.String),
  "x-fern-sdk-method-name": Schema.optional(Schema.String),
  "x-fern-streaming": Schema.optional(Schema.Json),
});

const OpenApiSummarySchema = Schema.fromJsonString(
  Schema.Struct({
    paths: Schema.Record(
      Schema.String,
      Schema.Struct({
        delete: Schema.optional(OpenApiOperationSummarySchema),
        get: Schema.optional(OpenApiOperationSummarySchema),
        patch: Schema.optional(OpenApiOperationSummarySchema),
        post: Schema.optional(OpenApiOperationSummarySchema),
        put: Schema.optional(OpenApiOperationSummarySchema),
      })
    ),
  })
);

const assertCatalogParity = (
  sourceLabel: string,
  catalogLabel: string,
  discoveredVars: readonly string[],
  catalog: ReadonlyMap<string, unknown>
): void => {
  for (const name of discoveredVars) {
    if (!catalog.has(name)) {
      throw new Error(
        `${sourceLabel} declares ${name}, which is missing from ${catalogLabel} in packages/utils/src/generate-docs.ts`
      );
    }
  }

  for (const documented of catalog.keys()) {
    if (!discoveredVars.includes(documented)) {
      throw new Error(
        `${catalogLabel} in packages/utils/src/generate-docs.ts documents stale variable ${documented} not present in ${sourceLabel}`
      );
    }
  }
};

const extractServerEnvVars = (rootDir: string): readonly string[] => {
  const source = readFileSync(
    path.join(rootDir, "packages/server/src/config/ServerConfig.ts"),
    "utf-8"
  );

  const matches = [
    ...source.matchAll(
      /(?:Config\.(?:String|Int|Number|Boolean|Redacted)|optionalNonEmpty(?:String|Redacted))\("(?<varName>[A-Z0-9_]+)"\)/gu
    ),
    ...source.matchAll(/Config\.schema\([^,]+,\s*"(?<varName>[A-Z0-9_]+)"\)/gu),
  ];

  const vars = [
    ...new Set(matches.map((match) => match.groups?.["varName"] ?? "")),
  ].filter((name) => name.length > 0);

  assertCatalogParity("ServerConfig.ts", "envVarCatalog", vars, envVarCatalog);

  return vars;
};

const extractClientEnvVars = (rootDir: string): readonly string[] => {
  const cliSources = [
    readFileSync(path.join(rootDir, "packages/cli/src/cli.ts"), "utf-8"),
    readFileSync(path.join(rootDir, "packages/cli/src/bin.ts"), "utf-8"),
  ].join("\n");

  const tsSdkSource = readFileSync(
    path.join(
      rootDir,
      "packages/sdk/fern/custom/typescript/PealClient.ts.template"
    ),
    "utf-8"
  );

  const pySdkSource = readFileSync(
    path.join(rootDir, "packages/sdk/fern/custom/python/client.py"),
    "utf-8"
  );

  const vars = [
    ...new Set([
      ...[
        ...cliSources.matchAll(
          /Config\.(?:String|Int|Number|Boolean|Redacted)\("(?<varName>[A-Z][A-Z0-9_]+)"\)/gu
        ),
      ].map((match) => match.groups?.["varName"] ?? ""),
      ...[
        ...tsSdkSource.matchAll(
          /readOptionalEnv\("(?<varName>[A-Z][A-Z0-9_]+)"\)/gu
        ),
      ].map((match) => match.groups?.["varName"] ?? ""),
      ...[
        ...pySdkSource.matchAll(
          /os\.getenv\("(?<varName>[A-Z][A-Z0-9_]+)"\)/gu
        ),
      ].map((match) => match.groups?.["varName"] ?? ""),
    ]),
  ]
    .filter((name) => name.length > 0)
    .toSorted((left, right) => left.localeCompare(right));

  assertCatalogParity(
    "CLI/SDK sources",
    "clientEnvCatalog",
    vars,
    clientEnvCatalog
  );

  return vars;
};

const extractComposeOnlyEnvVars = (
  rootDir: string,
  serverVarSet: ReadonlySet<string>
): readonly string[] => {
  const composeSource = readFileSync(
    path.join(rootDir, "docker-compose.yaml"),
    "utf-8"
  );

  const allComposeVars = [
    ...new Set(
      [...composeSource.matchAll(/\$\{(?<varName>[A-Z][A-Z0-9_]*)\b/gu)].map(
        (match) => match.groups?.["varName"] ?? ""
      )
    ),
  ].filter((name) => name.length > 0);

  const composeOnlyVars = allComposeVars
    .filter((name) => !serverVarSet.has(name))
    .toSorted((left, right) => left.localeCompare(right));

  assertCatalogParity(
    "docker-compose.yaml",
    "composeEnvCatalog",
    composeOnlyVars,
    composeEnvCatalog
  );

  return composeOnlyVars;
};

const extractStackOnlyEnvVars = (
  rootDir: string,
  serverVarSet: ReadonlySet<string>
): readonly string[] => {
  const appStackSource = readFileSync(
    path.join(rootDir, "packages/stacks/src/app.stack.ts"),
    "utf-8"
  );

  const euConfigSource = readFileSync(
    path.join(rootDir, "packages/stacks/src/eu-config.ts"),
    "utf-8"
  );

  const telemetryStackSource = readFileSync(
    path.join(rootDir, "packages/stacks/src/telemetry.stack.ts"),
    "utf-8"
  );

  const uptimeStackSource = readFileSync(
    path.join(rootDir, "packages/stacks/src/uptime.stack.ts"),
    "utf-8"
  );

  const combined = `${appStackSource}\n${euConfigSource}\n${telemetryStackSource}\n${uptimeStackSource}`;

  const passthroughVars = [
    ...appStackSource.matchAll(
      /const OPTIONAL_(?:STRING|SECRET)_ENV_VARS = \[(?<body>[\s\S]*?)\] as const;/gu
    ),
  ].flatMap((blockMatch) =>
    [
      ...(blockMatch.groups?.["body"] ?? "").matchAll(
        /"(?<varName>[A-Z][A-Z0-9_]+)"/gu
      ),
    ].map((match) => match.groups?.["varName"] ?? "")
  );

  const directVars = [
    ...[
      ...combined.matchAll(
        /(?:Config\.(?:String|Int|Number|Boolean|Redacted)|optionalConfig(?:String|Redacted))\("(?<varName>[A-Z][A-Z0-9_]+)"\)/gu
      ),
    ].map((match) => match.groups?.["varName"] ?? ""),
    ...[
      ...combined.matchAll(
        /Config\.schema\([^,]+,\s*"(?<varName>[A-Z][A-Z0-9_]+)"\)/gu
      ),
    ].map((match) => match.groups?.["varName"] ?? ""),
    ...[
      ...combined.matchAll(
        /resolveDockerSshEndpointFor\(\s*"(?<varName>[A-Z][A-Z0-9_]+)"/gu
      ),
    ].map((match) => match.groups?.["varName"] ?? ""),
    ...[
      ...combined.matchAll(
        /resolveTelegramAlertPair\(\s*"(?<tokenVar>[A-Z][A-Z0-9_]+)",\s*"(?<chatVar>[A-Z][A-Z0-9_]+)"/gu
      ),
    ].flatMap((match) => [
      match.groups?.["tokenVar"] ?? "",
      match.groups?.["chatVar"] ?? "",
    ]),
    ...[
      ...combined.matchAll(
        /resolveStage(?:Provider)?Secret\(\{[\s\S]*?name:\s*"(?<varName>[A-Z][A-Z0-9_]+)"/gu
      ),
    ].map((match) => match.groups?.["varName"] ?? ""),
  ];

  const stackOnlyVars = [...new Set([...passthroughVars, ...directVars])]
    .filter((name) => name.length > 0 && !serverVarSet.has(name))
    .toSorted((left, right) => left.localeCompare(right));

  assertCatalogParity(
    "packages/stacks/src/{app.stack,eu-config,telemetry.stack,uptime.stack}.ts",
    "stackEnvCatalog",
    stackOnlyVars,
    stackEnvCatalog
  );

  return stackOnlyVars;
};

const renderSimpleEnvTable = (
  vars: readonly string[],
  catalog: ReadonlyMap<string, SimpleEnvVarMeta>
): string => {
  const rows = vars
    .toSorted((left, right) => left.localeCompare(right))
    .map((name) => {
      const meta = catalog.get(name);

      if (meta === undefined) {
        throw new Error(`Missing metadata for ${name}`);
      }

      return `| \`${name}\` | ${meta.defaultDisplay} | ${meta.purpose} |`;
    });

  return [
    "| Variable | Default | Purpose |",
    "| --- | --- | --- |",
    ...rows,
  ].join("\n");
};

const renderEnvTable = (
  vars: readonly string[],
  section: EnvVarMeta["section"],
  requiredHeader: string
): string => {
  const rows = vars
    .filter((name) => envVarCatalog.get(name)?.section === section)
    .toSorted((left, right) => left.localeCompare(right))
    .map((name) => {
      const meta = envVarCatalog.get(name);

      if (meta === undefined) {
        throw new Error(`Missing metadata for ${name}`);
      }

      return `| \`${name}\` | ${meta.requiredDisplay} | ${meta.defaultDisplay} | ${meta.purpose} |`;
    });

  return [
    `| Variable | ${requiredHeader} | Default | Purpose |`,
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
};

const SkillsPackageVersionSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
  })
);

const buildEnvironmentVariablesMdx = (rootDir: string): string => {
  const vars = extractServerEnvVars(rootDir);
  const serverVarSet = new Set(vars);
  const clientVars = extractClientEnvVars(rootDir);
  const composeOnlyVars = extractComposeOnlyEnvVars(rootDir, serverVarSet);
  const stackOnlyVars = extractStackOnlyEnvVars(rootDir, serverVarSet);

  return `---
title: Environment Variables
description: Canonical code-derived reference for every environment variable read by Peal V2 server, CLI, SDKs, Docker Compose, and Alchemy stacks.
section: self-host
order: 50
badge: Reference
---

{/* GENERATED BY packages/utils/src/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate */}

# Environment Variables

Peal keeps self-hosting clean with zero root \`.env.example\` clutter. Every environment variable below (${String(vars.length)} server, ${String(clientVars.length)} CLI/SDK, ${String(composeOnlyVars.length)} Docker Compose, and ${String(stackOnlyVars.length)} Alchemy stack variables) is extracted directly from source (\`ServerConfig.ts\`, \`packages/cli\`, \`packages/sdk/fern/custom\`, \`docker-compose.yaml\`, and \`packages/stacks\`) and enforced against drift in CI.

## Core Runtime & Security

${renderEnvTable(vars, "core", "Required in Prod")}

## Human Sign-In OAuth Providers (Optional)

${renderEnvTable(vars, "oauth", "Required")}

## Social Platform & Paid Ads OAuth Providers (Optional per Platform)

${renderEnvTable(vars, "socialAndAds", "Required")}

## Media Storage (S3 / Cloudflare R2 — Zero Re-Compression)

${renderEnvTable(vars, "storage", "Required for Uploads")}

## Transactional Email, Billing & Telemetry (Optional for Self-Host)

${renderEnvTable(vars, "integrations", "Required")}

## CLI & SDK Client Variables

${renderSimpleEnvTable(clientVars, clientEnvCatalog)}

## Docker Compose Self-Hosting Variables (\`docker-compose.yaml\`)

${renderSimpleEnvTable(composeOnlyVars, composeEnvCatalog)}

## Peal Cloud Alchemy Stack Variables (\`packages/stacks\`)

${renderSimpleEnvTable(stackOnlyVars, stackEnvCatalog)}
`;
};

const mcpToolNameOf = (entry: string): string => {
  if (entry.endsWith(".get")) {
    return `Peal_${entry.slice(0, -4)}_get`;
  }

  return `Peal_${entry}_send`;
};

const formatMcpGroups = () => {
  const toolNames = pealMcpExpose.map(mcpToolNameOf);
  const reads = toolNames.filter((name) => name.endsWith("_get"));

  const adsTools = toolNames.filter((name) => name.includes("AdChange"));

  const publishingTools = toolNames.filter(
    (name) => !reads.includes(name) && !adsTools.includes(name)
  );

  const exposedSet = new Set<string>(pealMcpExpose);

  for (const sensitive of humanOnlyCommands) {
    if (exposedSet.has(sensitive)) {
      throw new Error(
        `Safety violation: human-only command ${sensitive} must never appear in pealMcpExpose`
      );
    }
  }

  return { adsTools, publishingTools, reads, total: toolNames.length };
};

const buildMcpMdx = (): string => {
  const { adsTools, publishingTools, reads, total } = formatMcpGroups();
  const freeMonthly = planRateCard.free.monthlyPriceUsdCents / 100;
  const scopeList = allApiScopes.map((scope) => `\`${scope}\``).join(", ");

  return `---
title: Remote MCP Server
description: Connect Claude Desktop, Cursor, or any MCP client to Peal over Streamable HTTP with RFC 9728 OAuth 2.1 discovery and structural ad-safety invariants.
section: ai-mcp
order: 30
badge: 17 tools
---

{/* GENERATED BY packages/utils/src/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate */}

# Remote MCP Server

Peal includes a first-party **Streamable HTTP Remote MCP server** at \`https://api.peal.social/api/mcp\` (\`/api/mcp\` on self-hosted instances) on every plan—including Free (\`$${String(freeMonthly)}/mo\`) and AGPL-3.0 self-hosting. It is generated directly from \`@peal/domain\` via \`@alchemy.run/domain/Ai\`, guaranteeing zero drift between domain rules and AI agent tools.

## Connect Claude Desktop or Cursor

Add Peal to your MCP client configuration:

\`\`\`json
{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://api.peal.social/api/mcp"
    }
  }
}
\`\`\`

Peal publishes RFC 9728 Protected Resource Metadata for the \`/api/mcp\` resource at \`https://api.peal.social/.well-known/oauth-protected-resource/api/mcp\` (also served at \`/.well-known/oauth-protected-resource\`, on self-hosted instances too) so OAuth 2.1 MCP clients discover authorization endpoints and scopes (${scopeList}) automatically. You can also authenticate with a scoped \`Authorization: Bearer <PEAL_API_KEY>\` header (\`peal_sk_...\`).

## Curated ${String(total)}-Tool Surface

Every MCP tool maps 1:1 to an explicitly allowlisted command or view on \`PealApi\` (\`pealMcpExpose\` in \`packages/domain/src/Apis.api.ts\`):

- **Workspace & Reads (${String(reads.length)}):** ${reads.map((name) => `\`${name}\``).join(", ")}
- **Media, Publishing, Queues & Reviews (${String(publishingTools.length)}):** ${publishingTools.map((name) => `\`${name}\``).join(", ")}
- **Safety-First Ads Proposals (${String(adsTools.length)}):** ${adsTools.map((name) => `\`${name}\``).join(", ")}

## Structural Safety Invariants (What Agents Cannot Do)

The following ${String(humanOnlyCommands.length)} sensitive mutations are **structurally omitted** from \`pealMcpExpose\` AND additionally rejected with HTTP \`403 HumanSessionRequired\` on the HTTP API if called with an API key:

${humanOnlyCommands.map((cmd) => `- \`${cmd}\``).join("\n")}

AI agents can inspect live performance and draft fully reasoned **Change Sheet proposals** (\`Peal_ProposeAdChange_send\`), while real ad spend mutations always require an authenticated human workspace owner. In addition, \`workspace:write\` does not imply \`workspace:publish\` (agents without \`workspace:publish\` can draft and submit for review without scheduling), and scheduling a YouTube post via API key or MCP requires prior explicit human approval (\`HumanSessionRequired\`).
`;
};

const readOpenApiSummary = (rootDir: string) => {
  const openApiRaw = readFileSync(
    path.join(rootDir, "packages/sdk/fern/openapi/openapi.json"),
    "utf-8"
  );

  const spec = Schema.decodeSync(OpenApiSummarySchema)(openApiRaw);
  const grouped = new Map<string, string[]>();
  const streamPaths: string[] = [];
  let endpointCount = 0;

  for (const [routePath, item] of Object.entries(spec.paths)) {
    for (const op of [item.get, item.post, item.put, item.patch, item.delete]) {
      if (op !== undefined) {
        endpointCount += 1;
        const group = op["x-fern-sdk-group-name"] ?? "other";
        const method = op["x-fern-sdk-method-name"] ?? routePath;
        const list = grouped.get(group) ?? [];

        list.push(method);
        grouped.set(group, list);

        if (op["x-fern-streaming"] !== undefined) {
          streamPaths.push(`\`${group}.${method}()\` (\`${routePath}\`)`);
        }
      }
    }
  }

  return { endpointCount, grouped, streamPaths };
};

const buildSkillMd = (rootDir: string): string => {
  const { adsTools, publishingTools, reads, total } = formatMcpGroups();
  const { endpointCount } = readOpenApiSummary(rootDir);
  const linkCost = (xApiCostCents.linkPost / 100).toFixed(2);
  const platformCount = allSocialPlatforms.length;

  const skillsPkg = Schema.decodeSync(SkillsPackageVersionSchema)(
    readFileSync(path.join(rootDir, "packages/skills/package.json"), "utf-8")
  );

  return `---
name: peal
description: Manage a Peal workspace over its Domain-derived Remote MCP server or CLI. Reads workspace members, social connections, entitlements, posts, reviews, organic analytics, and Meta/Google Ads performance; reserves and finalizes media uploads; configures queue slots; drafts, updates, submits for review, schedules, and cancels social posts across ${String(platformCount)} networks; creates client review batches; and proposes Meta & Google Ads Change Sheets. Public scheduling, cancellation, and ad change proposals run only when requested, while real ad spend approvals, billing cancellation, and workspace erasure remain human-only.
license: Apache-2.0
metadata:
  homepage: https://peal.social
  source: https://github.com/peal-social/peal/tree/main/packages/skills/skills/peal
  version: "${skillsPkg.version}"
  openclaw:
    homepage: https://peal.social/docs/mcp
    primaryEnv: PEAL_API_KEY
    envVars:
      - name: PEAL_API_URL
        required: false
        description: Base URL of the Peal API server for CLI calls (defaults to https://api.peal.social). Not needed over Remote MCP.
      - name: PEAL_API_KEY
        required: false
        description: Scoped Peal workspace API key (starts with peal_sk_) for headless CLI or bearer auth. Optional over Remote MCP, which supports OAuth 2.1.
      - name: PEAL_WORKSPACE_ID
        required: false
        description: Optional default workspace ID sent as the x-peal-workspace-id header by the peal CLI.
---

<!-- GENERATED BY the Peal docs generator — DO NOT EDIT DIRECTLY; RUN bun run docs:generate -->

# Peal Agent Skill

Peal is an open-source social media scheduling (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and Meta/Google Ads control plane. Its OpenAPI 3.1 HTTP API (${String(endpointCount)} endpoints), CLI, and Remote MCP server (${String(total)} tools) expose Peal's domain commands, views, and operational REST routes.

## Remote MCP Endpoint (Streamable HTTP)

Connect your MCP client (Claude Desktop, Cursor, or custom agent) to:

\`\`\`json
{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://api.peal.social/api/mcp"
    }
  }
}
\`\`\`

OAuth 2.1 Protected Resource Metadata is published at \`https://api.peal.social/.well-known/oauth-protected-resource/api/mcp\` (also \`/.well-known/oauth-protected-resource\`, on self-hosted servers too). All ${String(total)} curated MCP tools are included on every plan (including Free \`$0/mo\` and AGPL self-hosted \`$0\`).

### Exposed MCP Tools (\`Peal_<Call>_<op>\`)

- **Workspace & Reads (${String(reads.length)}):** ${reads.map((name) => `\`${name}\``).join(", ")}
- **Media, Publishing, Queues & Reviews (${String(publishingTools.length)}):** ${publishingTools.map((name) => `\`${name}\``).join(", ")}
- **Paid Ads Propose-Only (${String(adsTools.length)}):** ${adsTools.map((name) => `\`${name}\``).join(", ")}

## Hard Safety Rules for AI Agents

1. **Human-owner-only ads, billing & erasure protections:** ${humanOnlyCommands.map((cmd) => `\`Peal_${cmd}_send\``).join(", ")} are structurally omitted from the MCP server. Always propose ad mutations with a clear \`rationale\`, \`currentValue\`, \`proposedValue\`, and spend delta for a human owner to approve in the Peal UI.
2. **Scoped publishing & YouTube human approval:** Scheduling requires the \`workspace:publish\` scope (\`workspace:write\` alone drafts and submits for review without scheduling), and scheduling any post targeting YouTube via API key or MCP requires prior explicit human approval (\`HumanSessionRequired\`).
3. **Never blend organic and paid metrics:** Organic metrics (\`Peal\` / \`Native\`) and paid campaign rows (\`attributionWindow\`, \`conversionAction\`) are kept strictly separate.
4. **X API \`$${linkCost}\` link-post block on Peal Cloud:** X bills \`$${linkCost}\` for API posts or replies containing outbound URLs versus \`$0.015\` for standard posts. On Peal Cloud, outbound links in X posts and self-replies are hard-blocked (strip links into an X override so links stay intact on other networks, or require Bring Your Own X App / self-hosting).
5. **TikTok delivery:** Prefer Draft / Inbox mode when human sound/caption polish is desired; Direct Posts are verified publicly live 5 minutes after publishing.

## CLI (\`@peal-social/cli\`)

Every command and read view is generated directly from the Peal domain API:

\`\`\`sh
export PEAL_API_URL="https://api.peal.social"
export PEAL_API_KEY="peal_sk_..."
export PEAL_WORKSPACE_ID="ws_northstar"

peal workspace-connections get --key ws_northstar
peal create-post --json '{"workspaceId":"ws_northstar","postId":"post_1","idempotencyKey":"k1","parts":[{"text":"Hello","mediaIds":[]}],"targets":[{"targetId":"t1","socialAccountId":"conn_li","platform":"linkedin"}]}'
peal workspace-posts get --key ws_northstar
peal workspace-ads get --key ws_northstar
\`\`\`

## Deep Reference Guides

- [Multi-Tenant Profiles, Connect Sessions & Media Uploads](references/connect-and-media.md)
- [Platform Publishing Rules & Pre-Flight Validation](references/publishing-rules.md)
- [Paid Ads Safety Containment & Change Sheets](references/ads-safety.md)
- [Strictly Separated Analytics, Delta Sync & Webhook DLQ](references/analytics-delta.md)
`;
};

const buildSdkAndApiMdx = (rootDir: string): string => {
  const { endpointCount, grouped, streamPaths } = readOpenApiSummary(rootDir);

  const namespaceRows = [...grouped.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(
      ([group, methods]) =>
        `| \`client.${group}\` | ${String(methods.length)} | ${methods
          .toSorted((left, right) => left.localeCompare(right))
          .map((m) => `\`${m}()\``)
          .join(", ")} |`
    );

  return `---
title: HTTP API, CLI & Fern SDKs
description: Typed OpenAPI 3.1 HTTP API (${String(endpointCount)} endpoints), Apache-2.0 TypeScript & Python SDKs generated by Fern, Standard Webhooks verification, and the Peal terminal CLI.
section: api-sdk
order: 40
badge: OpenAPI 3.1
---

{/* GENERATED BY packages/utils/src/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate */}

# HTTP API, CLI & Fern SDKs

Peal derives its HTTP API (${String(endpointCount)} endpoints under \`https://api.peal.social/v1/...\`), OpenAPI 3.1 specification (\`https://api.peal.social/openapi.json\`), and terminal CLI directly from \`@peal/domain\` (\`@alchemy.run/domain/Http\` and \`@alchemy.run/domain/Cli\`). Standalone **Apache-2.0** TypeScript and Python SDKs are generated outside the monorepo with **Fern** (\`packages/sdk/fern/sdk-config.yml\`).

## SDK Resource Namespaces (${String(grouped.size)} Groups, ${String(endpointCount)} Endpoints)

Generated directly from \`packages/sdk/fern/openapi/openapi.json\` (\`x-fern-sdk-group-name\` and \`x-fern-sdk-method-name\`):

| Namespace | Endpoints | Methods |
| --- | --- | --- |
${namespaceRows.join("\n")}

Real-time SSE streams (${String(streamPaths.length)}): ${streamPaths.toSorted((left, right) => left.localeCompare(right)).join(", ")}.

## TypeScript SDK (\`@peal-social/sdk\`)

Hosted at \`peal-social/peal-typescript-sdk\` (Apache-2.0). Automatically reads \`PEAL_API_KEY\` (and \`PEAL_BASE_URL\` when self-hosting), retries transient failures with backoff, supports \`AbortSignal\`, \`.withRawResponse()\`, named environments (\`Production\` / \`Local\`), SSE streaming (\`watch\`), and zero-dependency Standard Webhooks HMAC-SHA256 verification:

\`\`\`bash
npm install @peal-social/sdk
export PEAL_API_KEY="peal_sk_..."
\`\`\`

\`\`\`ts
import { PealClient, PealEnvironment } from "@peal-social/sdk";

// Automatically falls back to process.env.PEAL_API_KEY
const peal = new PealClient({
  environment: PealEnvironment.Production,
  maxRetries: 2,
  timeoutInSeconds: 60,
});

// Create a post and inspect raw HTTP headers via .withRawResponse()
const { data: receipt, rawResponse } = await peal.posts
  .create(
    {
      commandId: "cmd_release_2026_12_15",
      consistency: "strong",
      input: {
        workspaceId: "ws_northstar",
        postId: "post_launch_2026",
        idempotencyKey: "release_2026_12_15",
        parts: [
          {
            text: "Shipping Peal V2 across 8 networks today.",
            mediaIds: [],
          },
        ],
        targets: [
          {
            targetId: "tgt_li",
            platform: "linkedin",
            socialAccountId: "conn_li_northstar",
          },
          {
            targetId: "tgt_bsky",
            platform: "bluesky",
            socialAccountId: "conn_bsky_northstar",
          },
        ],
      },
    },
    { abortSignal: AbortSignal.timeout(10_000) }
  )
  .withRawResponse();

// Read-your-writes consistency using the receipt stream + version cursor
const posts = await peal.posts.get("ws_northstar", {
  stream: receipt.stream,
  version: receipt.version,
});

// Verify an inbound Standard Webhooks delivery (HMAC-SHA256)
const event = await peal.webhooks.constructEvent(
  rawBody,
  request.headers,
  process.env.PEAL_WEBHOOK_SECRET ?? ""
);

console.log(rawResponse.status, Object.keys(posts?.posts ?? {}), event.type);
\`\`\`

## Python SDK (\`peal-social\`)

Hosted at \`peal-social/peal-python-sdk\` (Apache-2.0) with both synchronous (\`Peal\`) and asynchronous (\`AsyncPeal\`) clients, \`PEAL_API_KEY\` / \`PEAL_BASE_URL\` env fallbacks, TypedDict request params, Pydantic v1/v2 compatibility, \`Stream\` / \`AsyncStream\` SSE helpers, \`.with_raw_response\`, and stdlib Standard Webhooks verification:

\`\`\`bash
pip install peal-social
export PEAL_API_KEY="peal_sk_..."
\`\`\`

\`\`\`python
from peal_social import AsyncPeal, Peal, PealEnvironment

# Synchronous client (reads PEAL_API_KEY automatically)
client = Peal(environment=PealEnvironment.PRODUCTION, timeout=60.0)
raw = client.posts.with_raw_response.get("ws_northstar")
print(raw.headers, len(raw.data.posts) if raw.data else 0)

# Verify an inbound Standard Webhooks delivery (HMAC-SHA256)
event = client.webhooks.construct_event(raw_body, request.headers, webhook_secret)

# Asynchronous client for agent loops and SSE watches
async def propose_budget_bump() -> None:
    async_client = AsyncPeal()
    await async_client.ads.propose_change(
        input={
            "workspace_id": "ws_northstar",
            "proposal_id": "prop_meta_01",
            "ad_account_id": "ad_meta_northstar",
            "campaign_id": "cmp_meta_retarg",
            "linked_post_id": None,
            "network": "meta",
            "kind": "updateBudget",
            "field": "dailyBudgetUsd",
            "current_value": "$100/day",
            "proposed_value": "$120/day",
            "proposed_daily_budget_cents": 12000,
            "estimated_daily_spend_delta_cents": 2000,
            "target_ref": "adset_q4_retarg",
            "rationale": "7-day click ROAS reached 3.8x with zero frequency fatigue.",
        }
    )
\`\`\`

## Terminal CLI (\`@peal-social/cli\`)

Generated directly from \`PealApi\` (\`DomainCli.toCli\`) and speaking Effect RPC over \`/rpc\`:

\`\`\`bash
export PEAL_API_KEY="peal_sk_..."
export PEAL_API_URL="https://api.peal.social"

peal --help
peal workspace-posts get --key ws_northstar
peal workspace-connections get --key ws_northstar
\`\`\`

## OpenAPI 3.1 & Read-Your-Writes Consistency

- Every Peal server exposes its live specification at \`GET /openapi.json\` (Peal Cloud: \`https://api.peal.social/openapi.json\`).
- Command responses return a typed \`CommandReceipt\` (\`{ stream, version, commits, sig, reply }\`). Pass \`?stream=<stream>&version=<version>\` (and optional \`&sig=<sig>\`) on subsequent view reads (\`GET /v1/WorkspacePosts/{key}\`) for guaranteed read-your-writes consistency.
- All private view responses emit \`Cache-Control: private, no-store\`.
- Standard Webhooks \`connection.*\` and \`social_account.*\` events describe the same account lifecycle moment; an endpoint subscribed to both receives both deliveries.
- Pass optional \`X-PostHog-Session-Id\` (\`posthogSessionId\` in TypeScript / \`posthog_session_id\` in Python SDK constructors) to correlate API and browser traces.
`;
};

/**
 * Deterministically builds every code-derived documentation file from `@peal/server`,
 * `@peal/domain`, `@peal/shared`, and `packages/sdk/fern/openapi/openapi.json`.
 */
export const buildGeneratedDocs = (
  rootDir: string
): readonly GeneratedDoc[] => [
  {
    content: buildEnvironmentVariablesMdx(rootDir),
    relativePath: "packages/site/src/content/docs/environment-variables.mdx",
  },
  {
    content: buildMcpMdx(),
    relativePath: "packages/site/src/content/docs/mcp.mdx",
  },
  {
    content: buildSdkAndApiMdx(rootDir),
    relativePath: "packages/site/src/content/docs/sdk-and-api.mdx",
  },
  {
    content: buildSkillMd(rootDir),
    relativePath: "packages/skills/skills/peal/SKILL.md",
  },
];

/**
 * Checks whether all code-derived documentation files on disk match the current codebase.
 * Returns the list of drifted relative file paths (empty means zero drift).
 */
export const checkGeneratedDocs = (rootDir: string): readonly string[] => {
  const drifted: string[] = [];

  for (const doc of buildGeneratedDocs(rootDir)) {
    const absolutePath = path.join(rootDir, doc.relativePath);
    const current = readFileSync(absolutePath, "utf-8");

    if (current !== doc.content) {
      drifted.push(doc.relativePath);
    }
  }

  return drifted;
};

const runCli = (): void => {
  const rootDir = REPO_ROOT;
  const checkOnly = process.argv.includes("--check");

  if (checkOnly) {
    const drifted = checkGeneratedDocs(rootDir);

    if (drifted.length > 0) {
      process.stderr.write(
        `Documentation drift detected in ${String(drifted.length)} file(s):\n${drifted.map((file) => `  - ${file}`).join("\n")}\nRun \`bun run docs:generate\` to sync docs from code.\n`
      );
      process.exitCode = 1;

      return;
    }

    process.stdout.write(
      `All ${String(buildGeneratedDocs(rootDir).length)} code-derived docs are up to date with source code.\n`
    );

    return;
  }

  const docs = buildGeneratedDocs(rootDir);

  for (const doc of docs) {
    writeFileSync(path.join(rootDir, doc.relativePath), doc.content, "utf-8");
  }

  process.stdout.write(
    `Generated ${String(docs.length)} code-derived documentation files:\n${docs.map((doc) => `  - ${doc.relativePath}`).join("\n")}\n`
  );
};

if (import.meta.main) {
  runCli();
}
