import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { pealMcpExpose } from "@peal/domain";
import type { MediaType, SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type { FormatLimits } from "@peal/shared/PostText";
import { platformRules } from "@peal/shared/PostText";
import { planRateCard, xApiCostCents } from "@peal/shared/Pricing";
import type { ApiScope } from "@peal/shared/Roles";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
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
    "PEAL_POSTGRES_MAX_CONNECTIONS",
    {
      defaultDisplay: "`24`",
      purpose:
        "Most connections the server opens to PostgreSQL, at least `2`. Lower it when your PostgreSQL allows fewer, and leave some for backups and your own tools.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_POSTGRES_MIN_CONNECTIONS",
    {
      defaultDisplay: "`8`",
      purpose:
        "Connections the server keeps open to PostgreSQL while it is idle, never more than `PEAL_POSTGRES_MAX_CONNECTIONS`.",
      requiredDisplay: "No",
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
        "PostHog REST API base URL used for GDPR person bulk deletion when a workspace or personal account is deleted (automatically derived from `POSTHOG_HOST` when unset).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "PostHog personal API key used to delete a person, their events and recordings when a workspace or personal account is deleted (redacted). Needs write access to persons.",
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
        "PostHog project ID targeted when a workspace or personal account is deleted.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_PUBLIC_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Public PostHog browser token. When set, the web app asks each signed-in user for consent and loads PostHog only after they accept.",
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
        "Stripe secret key for USD plans (`$29 / $49 / $99`), extra Scale accounts, 1-click cancel, and card removal (redacted).",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
  [
    "STRIPE_BILLING_PORTAL_CONFIGURATION",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Stripe Billing Portal Configuration ID (`bpc_...`) for invoices, payment methods and cancellation. Also used for plan switching when no `STRIPE_PORTAL_SWITCH_*` is set.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "STRIPE_PORTAL_SWITCH_AGENCY",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Stripe Billing Portal Configuration ID (`bpc_...`) used when a subscriber switches to the Agency plan. It must list the Agency price, allow a quantity of 1, and use the `always_invoice` proration behavior, so an upgrade is paid when it starts.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "STRIPE_PORTAL_SWITCH_PRO",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Stripe Billing Portal Configuration ID (`bpc_...`) used when a subscriber switches to the Pro plan. It must list the Pro price, allow a quantity of 1, and use the `always_invoice` proration behavior, so an upgrade is paid when it starts.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "STRIPE_PORTAL_SWITCH_SCALE",
    {
      defaultDisplay: "—",
      purpose:
        "Optional Stripe Billing Portal Configuration ID (`bpc_...`) used when a subscriber switches to the Scale plan. It must list the Scale price, allow quantity changes, and use the `always_invoice` proration behavior, so an upgrade is paid when it starts.",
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
      purpose:
        "Stripe recurring USD Price ID for the Scale plan. It must be a graduated tiered price: `$99/mo` flat for up to 100 units, then `$1` per unit. Peal sets the subscription quantity to the connected account count, and never raises it on a flat price.",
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
    "THREADS_LOCATION_TAGGING_ENABLED",
    {
      defaultDisplay: "`false`",
      purpose:
        "Requests Threads' `threads_location_tagging` permission so people can add a place to a Threads post. Turn it on once your Meta app has that permission: until then, Threads refuses every search for a place.",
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
    "TIKTOK_REDIRECT_URI",
    {
      defaultDisplay: "—",
      purpose:
        "The redirect URI TikTok approved your app with, when it isn't `/api/oauth/social/tiktok/callback` on `PEAL_API_URL`. Peal also answers at `/connect/tiktok/callback`.",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_ADS_CONSUMER_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "BYO approved X Ads OAuth 1.0a Consumer Key (active unless `X_ADS_ENABLED=false`; note OAuth 1.0a retires `2027-03-31`).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_ADS_CONSUMER_SECRET",
    {
      defaultDisplay: "—",
      purpose:
        "BYO approved X Ads OAuth 1.0a Consumer Secret (redacted; active unless `X_ADS_ENABLED=false`).",
      requiredDisplay: "No",
      section: "socialAndAds",
    },
  ],
  [
    "X_ADS_ENABLED",
    {
      defaultDisplay: "`true`",
      purpose:
        "Feature gate for X Ads REST v12 integration (enabled by default; requires `X_ADS_CONSUMER_KEY` and `X_ADS_CONSUMER_SECRET`; set `false` to disable).",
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
  [
    "YOUTUBE_FIRST_COMMENT_ENABLED",
    {
      defaultDisplay: "`false`",
      purpose:
        "Requests Google's `youtube.force-ssl` permission so Peal can post first comments on YouTube. Turn it on once Google has approved that scope for your OAuth app.",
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
        "Container image that `docker-compose.yaml` runs for the `peal` service. `./update.sh` checks the newest one and saves its digest here.",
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
    "PEAL_BACKUP_ENCRYPTION_KEY",
    {
      defaultDisplay: "— (backups off)",
      purpose:
        "Secret (>= 32 chars, for example `openssl rand -hex 32`) that turns on PostgreSQL backups for a stage in `packages/stacks/src/app.stack.ts` and encrypts them before upload to a dedicated EU R2 bucket. Must differ from `PEAL_ENCRYPTION_KEY` and `PEAL_POSTGRES_PASSWORD`. Keep a copy outside the server: without it, backups cannot be restored.",
    },
  ],
  [
    "PEAL_BACKUP_IMAGE",
    {
      defaultDisplay: "— (built on the server)",
      purpose:
        "Published image of the PostgreSQL backup container in `packages/stacks/src/app.stack.ts`, as an immutable `@sha256:` digest built from the same commit as `PEAL_SERVER_IMAGE`. `deploy.yml` sets it. Without it, the Docker host builds the image during the deploy.",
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
      defaultDisplay: "—",
      purpose:
        "PostgreSQL 18 password provisioned by `packages/stacks/src/app.stack.ts`. Required (>= 16 chars) in every stage, together with `BETTER_AUTH_SECRET` and `PEAL_ENCRYPTION_KEY`, because every stage is published through a Cloudflare Tunnel.",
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
        ...tsSdkSource.matchAll(/readEnv\("(?<varName>[A-Z][A-Z0-9_]+)"\)/gu),
      ].map((match) => match.groups?.["varName"] ?? ""),
      ...[
        ...pySdkSource.matchAll(
          /os\.environ\.get\("(?<varName>[A-Z][A-Z0-9_]+)"/gu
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
title: Environment variables
seoTitle: Self-hosting environment variables and defaults
description: Reference for every Peal server, Docker Compose, OAuth, S3 media storage, CLI, and SDK environment variable, with defaults and requirements.
sources: []
---

{/* GENERATED BY packages/utils/src/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate */}

Put these in the \`.env\` file next to \`docker-compose.yaml\`, then run \`docker compose up -d\` to apply them. A new server needs only the ones from the [install guide](/docs/self-hosting). Add the rest when you need what they do.

Never commit this file to Git. It contains the keys to your connected accounts.

## Core

${renderEnvTable(vars, "core", "Required")}

## Sign-in

Let people sign in with GitHub or Google. Skip this section if you use email.

${renderEnvTable(vars, "oauth", "Required")}

## Social and ad networks

Set only the networks you use. [How to get these keys](/docs/self-hosting/platform-apps)

${renderEnvTable(vars, "socialAndAds", "Required")}

## Media storage

You need these to upload images, videos, and PDFs. [Set up storage](/docs/self-hosting/operate#store-media)

${renderEnvTable(vars, "storage", "Needed for uploads")}

## Email, billing, and monitoring

Email is needed for email sign-in and invitations. Billing and monitoring are optional, and Peal sends no usage data without them.

${renderEnvTable(vars, "integrations", "Required")}

## Docker Compose

${renderSimpleEnvTable(composeOnlyVars, composeEnvCatalog)}

## CLI and SDKs

Set these where you run the CLI or your own code, not on the Peal server.

${renderSimpleEnvTable(clientVars, clientEnvCatalog)}

## Peal Cloud deployment

These are used only to deploy Peal Cloud itself. You can ignore them when you self-host with Docker Compose.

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

/** How many endpoints each SDK group has in the exported OpenAPI file. */
const countEndpointsByGroup = (
  rootDir: string
): ReadonlyMap<string, number> => {
  const spec = Schema.decodeSync(OpenApiSummarySchema)(
    readFileSync(
      path.join(rootDir, "packages/sdk/fern/openapi/openapi.json"),
      "utf-8"
    )
  );

  const counts = new Map<string, number>();

  for (const item of Object.values(spec.paths)) {
    for (const op of [item.get, item.post, item.put, item.patch, item.delete]) {
      const group = op?.["x-fern-sdk-group-name"];

      if (group !== undefined) {
        counts.set(group, (counts.get(group) ?? 0) + 1);
      }
    }
  }

  return counts;
};

const buildSkillMd = (rootDir: string): string => {
  const { adsTools, publishingTools, reads, total } = formatMcpGroups();

  const endpointCount = [...countEndpointsByGroup(rootDir).values()].reduce(
    (sum, count) => sum + count,
    0
  );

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
5. **No X posts on the Free plan (Peal Cloud):** \`Peal_SchedulePost_send\` accepts the post, but it fails when it is due. Before targeting X, read \`Peal_WorkspaceEntitlements_get\`: if \`billingEnabled\` is \`true\`, \`tier\` is \`free\`, and \`xBillingMode\` is not \`byoApp\`, leave X out and tell the user to upgrade or add their own X app in Settings → Billing.
6. **TikTok delivery:** Prefer Draft / Inbox mode when human sound/caption polish is desired; Direct Posts are verified publicly live 5 minutes after publishing.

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

const DOCS_DIR = "packages/site/src/content/docs";

/** Lays a table out the way the formatter does, so generated regions stay byte-stable. */
const renderTable = (
  header: readonly string[],
  rows: readonly (readonly string[])[]
): string => {
  const widths = header.map((cell, column) =>
    Math.max(3, cell.length, ...rows.map((row) => (row[column] ?? "").length))
  );

  const line = (cells: readonly string[]): string =>
    `| ${widths.map((width, column) => (cells[column] ?? "").padEnd(width)).join(" | ")} |`;

  return [
    line(header),
    `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`,
    ...rows.map((row) => line(row)),
  ].join("\n");
};

const formatCount = (value: number): string =>
  String(value).replaceAll(/\B(?=(?:\d{3})+$)/gu, ",");

const yesNo = (value: boolean): string => (value ? "Yes" : "No");

const formatLimit = (value: number | null): string =>
  value === null ? "Unlimited" : formatCount(value);

const buildPlansRegion = (): string => {
  const plans = [
    planRateCard.free,
    planRateCard.pro,
    planRateCard.agency,
    planRateCard.scale,
  ];

  const row = (
    label: string,
    pick: (plan: (typeof plans)[number]) => string
  ): readonly string[] => [label, ...plans.map((plan) => pick(plan))];

  return renderTable(
    ["What you get", "Free", "Pro", "Agency", "Scale"],
    [
      row(
        "Price per month",
        (plan) => `$${String(plan.monthlyPriceUsdCents / 100)}`
      ),
      row("Connected social accounts", (plan) =>
        plan.extraSocialAccountUsdCents === null
          ? formatLimit(plan.includedSocialAccounts)
          : `${formatLimit(plan.includedSocialAccounts)}, then $${String(plan.extraSocialAccountUsdCents / 100)} each`
      ),
      row("X posts per month", (plan) =>
        formatLimit(plan.includedMonthlyStandardXPosts)
      ),
      row("See ad results", () => "Yes"),
      row("Change ads from Peal", () => "Yes"),
      row("Client connect links", () => "Yes"),
      row("API, CLI, and MCP server", (plan) => yesNo(plan.mcpAndApiIncluded)),
      row("Teammates", () => "Unlimited"),
    ]
  );
};

const platformLabels: Readonly<Record<SocialPlatform, string>> = {
  bluesky: "Bluesky",
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  threads: "Threads",
  tiktok: "TikTok",
  x: "X",
  youtube: "YouTube",
};

const allMediaTypes: readonly MediaType[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "application/pdf",
];

const formatLabels: Readonly<Record<MediaType, string>> = {
  "application/pdf": "PDF",
  "image/gif": "GIF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
  "video/mp4": "MP4",
  "video/quicktime": "MOV",
};

const formatBytes = (bytes: number): string => {
  // Bluesky states its image limit in decimal megabytes; every other limit is binary.
  const base = bytes % (1024 * 1024) === 0 ? 1024 : 1000;
  const megabytes = bytes / (base * base);

  if (megabytes < 1) {
    return `${String(Math.round(bytes / base))} KB`;
  }

  return megabytes >= 1024
    ? `${String(megabytes / 1024)} GB`
    : `${String(megabytes)} MB`;
};

const formatDuration = (milliseconds: number): string => {
  const seconds = milliseconds / 1000;

  if (seconds < 60 || seconds % 60 !== 0) {
    return `${String(seconds)} seconds`;
  }

  const minutes = seconds / 60;

  return minutes >= 120
    ? `${String(minutes / 60)} hours`
    : `${String(minutes)} minutes`;
};

const describeText = (platform: SocialPlatform): string => {
  const [limit] = platformRules[platform].textLimits;

  if (limit === undefined) {
    return "No limit";
  }

  const unit = limit.unit === "utf8Bytes" ? "bytes" : "characters";

  return `${formatCount(limit.maximum)} ${unit}`;
};

const describeFollowUp = (platform: SocialPlatform): string => {
  // Threads has no follow-up field in the composer, but its adapter posts extra parts as replies.
  if (platform === "threads") {
    return "Reply chain";
  }

  if (platform === "youtube") {
    return "First comment (pending Google approval on Peal Cloud)";
  }

  const { followUps } = platformRules[platform];

  if (followUps === undefined) {
    return "None";
  }

  return followUps.kind === "thread"
    ? `Thread, up to ${String(followUps.maximum + 1)} posts`
    : "First comment";
};

const describeMaxMedia = (platform: SocialPlatform): string => {
  const { maxMedia } = platformRules[platform];

  return maxMedia === undefined ? "Set by the network" : String(maxMedia);
};

const describeFormat = (type: MediaType, limits: FormatLimits): string => {
  const parts: string[] = [];

  if (limits.maxByteSize !== undefined) {
    parts.push(`up to ${formatBytes(limits.maxByteSize)}`);
  }

  if (limits.maxDurationMs !== undefined) {
    parts.push(
      limits.minDurationMs === undefined || limits.minDurationMs < 1000
        ? `up to ${formatDuration(limits.maxDurationMs)}`
        : `${formatDuration(limits.minDurationMs)} to ${formatDuration(limits.maxDurationMs)}`
    );
  }

  if (limits.maxPixels !== undefined) {
    parts.push(`up to ${(limits.maxPixels / 1_000_000).toFixed(1)} megapixels`);
  }

  return parts.length === 0
    ? `${formatLabels[type]}: no extra limit`
    : `${formatLabels[type]}: ${parts.join(", ")}`;
};

/** Groups formats that share the same limits, such as "MP4, MOV: up to 100 MB". */
const describeFormats = (
  platform: SocialPlatform,
  prefix: "application/" | "image/" | "video/"
): readonly string[] => {
  const formats = platformRules[platform].media?.formats ?? {};
  const byLimits = new Map<string, string[]>();

  for (const type of allMediaTypes) {
    const limits = formats[type];

    if (limits === undefined || !type.startsWith(prefix)) {
      continue;
    }

    const [label = "", ...rest] = describeFormat(type, limits).split(": ");
    const key = rest.join(": ");

    byLimits.set(key, [...(byLimits.get(key) ?? []), label]);
  }

  return [...byLimits.entries()].map(
    ([limits, labels]) => `${labels.join(", ")}: ${limits}`
  );
};

const buildPlatformMatrixRegion = (): string =>
  renderTable(
    ["Network", "Text", "Files per post", "Needs media", "Follow-up"],
    allSocialPlatforms.map((platform) => [
      `[${platformLabels[platform]}](/docs/platforms/${platform})`,
      describeText(platform),
      describeMaxMedia(platform),
      yesNo(platformRules[platform].mediaRequired),
      describeFollowUp(platform),
    ])
  );

const describeFilesPerPost = (platform: SocialPlatform): string => {
  const { maxMedia, media } = platformRules[platform];
  const maxVideos = media?.maxVideos;

  return maxVideos === undefined || maxMedia === maxVideos
    ? describeMaxMedia(platform)
    : `${describeMaxMedia(platform)}, or ${String(maxVideos)} video`;
};

const buildPlatformLimitsRegion = (platform: SocialPlatform): string => {
  const rules = platformRules[platform];

  const rows: (readonly [string, string])[] = [
    ["Text", describeText(platform)],
    ["Files per post", describeFilesPerPost(platform)],
    ["Text-only posts", yesNo(!rules.mediaRequired)],
  ];

  for (const [label, prefix] of [
    ["Images", "image/"],
    ["Video", "video/"],
    ["Documents", "application/"],
  ] as const) {
    const formats = describeFormats(platform, prefix);

    if (formats.length > 0) {
      rows.push([label, formats.join("; ")]);
    }
  }

  const altTextLength = rules.media?.maxAltTextLength;

  if (altTextLength !== undefined) {
    rows.push(["Alt text", `${formatCount(altTextLength)} characters`]);
  }

  for (const [label, limit] of [
    ["Hashtags", rules.maxHashtags],
    ["Mentions", rules.maxMentions],
    ["Links", rules.maxLinks],
  ] as const) {
    if (limit !== undefined) {
      rows.push([label, `Up to ${String(limit)}`]);
    }
  }

  rows.push(["Follow-up", describeFollowUp(platform)]);

  return renderTable(["Rule", "Limit"], rows);
};

type McpToolId = (typeof pealMcpExpose)[number];

/** What each tool does in plain words, with the scope its domain command or view checks. */
const mcpToolInfo: Readonly<
  Record<McpToolId, { readonly does: string; readonly scope: ApiScope }>
> = {
  CancelPost: {
    does: "Cancels a post that hasn't been published",
    scope: "workspace:write",
  },
  ConfigureQueueSlots: {
    does: "Replaces the weekly queue slots",
    scope: "workspace:write",
  },
  CreatePost: { does: "Saves a new draft", scope: "workspace:write" },
  CreateReviewBatch: {
    does: "Shares posts with a client for review",
    scope: "workspace:write",
  },
  MarkMediaReady: {
    does: "Confirms that a file has been uploaded",
    scope: "workspace:write",
  },
  ProposeAdChange: {
    does: "Proposes an ad change for an owner to approve",
    scope: "ads:propose",
  },
  ReserveMediaUpload: {
    does: "Registers a file before it's uploaded",
    scope: "workspace:write",
  },
  SchedulePost: {
    does: "Schedules a post for a set time",
    scope: "workspace:publish",
  },
  SubmitPostForReview: {
    does: "Sends a draft to an owner or approver",
    scope: "workspace:write",
  },
  UpdatePost: {
    does: "Changes a post's text, media, or targets",
    scope: "workspace:write",
  },
  "WorkspaceAds.get": {
    does: "Reads ad accounts, their spending limits, and proposals",
    scope: "ads:read",
  },
  "WorkspaceAnalytics.get": {
    does: "Reads post and ad results together",
    scope: "ads:read",
  },
  "WorkspaceConnections.get": {
    does: "Lists connected social accounts",
    scope: "workspace:read",
  },
  "WorkspaceEntitlements.get": {
    does: "Reads the plan's limits and what's been used",
    scope: "workspace:read",
  },
  "WorkspaceMembers.get": {
    does: "Lists teammates and their roles",
    scope: "workspace:read",
  },
  "WorkspaceOrganicAnalytics.get": {
    does: "Reads post results",
    scope: "workspace:read",
  },
  "WorkspacePosts.get": {
    does: "Lists posts with their status",
    scope: "workspace:read",
  },
  "WorkspaceReviews.get": {
    does: "Lists review batches and how many posts are decided",
    scope: "workspace:read",
  },
};

const renderToolSection = (
  title: string,
  keep: (tool: McpToolId) => boolean
): string =>
  [
    `## ${title}`,
    "",
    renderTable(
      ["Tool", "What it does", "Scope"],
      pealMcpExpose
        .filter((tool) => keep(tool))
        .map((tool) => [
          `\`${mcpToolNameOf(tool)}\``,
          mcpToolInfo[tool].does,
          `\`${mcpToolInfo[tool].scope}\``,
        ])
    ),
  ].join("\n");

const buildMcpToolsRegion = (): string => {
  // Throws if a human-only command ever reaches the agent surface.
  formatMcpGroups();

  return [
    renderToolSection("Read", (tool) => tool.endsWith(".get")),
    renderToolSection(
      "Write",
      (tool) => !tool.endsWith(".get") && tool !== "ProposeAdChange"
    ),
    renderToolSection("Ads", (tool) => tool === "ProposeAdChange"),
  ].join("\n\n");
};

/** When each webhook event is sent. */
const webhookEventSummaries: ReadonlyMap<string, string> = new Map([
  ["post.scheduled", "A post gets a publishing time"],
  ["post.published", "A post is live on every network"],
  ["post.failed", "Publishing ended and at least one network failed"],
  [
    "post.unconfirmed",
    "A network didn't confirm. Check there before posting again.",
  ],
  ["post.partial", "A post is live on some networks and failed on others"],
  ["post.finished", "Publishing ended, whatever the result"],
  ["review.batch_created", "Someone creates a client review link"],
  [
    "review.decision_recorded",
    "A reviewer approves a post or asks for changes",
  ],
  ["social_account.connected", "An account is connected or reconnected"],
  ["social_account.disconnected", "An account is disconnected"],
  [
    "social_account.reconnect_required",
    "An account's access has expired or will soon",
  ],
  ["connection.connected", "Same as `social_account.connected`"],
  ["connection.revoked", "Same as `social_account.disconnected`"],
  ["connection.reauth_required", "Same as `social_account.reconnect_required`"],
  ["media.ready", "An uploaded file is ready to use in a post"],
  ["ad_change.proposed", "A person or an agent proposes an ad change"],
  [
    "ad_change.updated",
    "A proposal's status changes. Sent along with the events below.",
  ],
  ["ad_change.approved", "An owner approves a proposal"],
  ["ad_change.verified", "The ad network confirms the change"],
  ["ad_change.failed", "The change couldn't be made"],
  ["ad_change.rejected", "An owner rejects a proposal"],
  ["ad_change.rolled_back", "A change is undone"],
  ["analytics.synced", "New post or ad results are ready to fetch"],
]);

const buildWebhookEventsRegion = (): string =>
  renderTable(
    ["Event", "Sent when"],
    SubscribableEventType.literals.map((event) => {
      const summary = webhookEventSummaries.get(event);

      if (summary === undefined) {
        throw new Error(
          `Add ${event} to webhookEventSummaries in generate-docs.ts`
        );
      }

      return [`\`${event}\``, summary];
    })
  );

/** One plain sentence per SDK namespace, in the order the API reference uses. */
const apiGroups: readonly (readonly [
  group: string,
  slug: string,
  summary: string,
])[] = [
  ["posts", "posts", "Create, check, schedule, and retry posts"],
  ["media", "media", "Upload images, videos, and PDFs"],
  ["queues", "queues", "Read and set weekly queue slots"],
  ["reviews", "reviews", "Share posts for client approval"],
  ["connections", "connections", "See connected accounts"],
  ["profiles", "profiles", "Group accounts by customer"],
  ["connectSessions", "connect-sessions", "Let customers connect accounts"],
  ["analytics", "analytics", "Read or sync results"],
  ["ads", "ads", "Read ad accounts and propose changes"],
  ["webhooks", "webhooks", "List, test, and replay webhooks"],
  ["workspaces", "workspaces", "Members, roles, and API keys"],
  ["billing", "billing", "Plan limits and usage"],
  ["capabilities", "capabilities", "See which networks are switched on"],
];

const buildApiGroupsRegion = (rootDir: string): string => {
  const counts = countEndpointsByGroup(rootDir);

  for (const group of counts.keys()) {
    if (!apiGroups.some(([known]) => known === group)) {
      throw new Error(`Add ${group} to apiGroups in generate-docs.ts`);
    }
  }

  return renderTable(
    ["SDK group", "Use it to", "Endpoints"],
    apiGroups.map(([group, slug, summary]) => [
      `[\`${group}\`](/docs/api-reference#${slug})`,
      summary,
      String(counts.get(group) ?? 0),
    ])
  );
};

/**
 * Pages are written by hand. Facts that live in code sit between
 * `generated:<name>` markers, and only that part is rewritten.
 */
const buildRegionDocs = (rootDir: string): readonly GeneratedDoc[] => {
  const regions: readonly (readonly [
    file: string,
    name: string,
    content: string,
  ])[] = [
    ["plans-and-limits.mdx", "plans", buildPlansRegion()],
    ["platforms.mdx", "platform-matrix", buildPlatformMatrixRegion()],
    ["agents/tools.mdx", "mcp-tools", buildMcpToolsRegion()],
    ["sdk-and-api.mdx", "api-groups", buildApiGroupsRegion(rootDir)],
    ["developers/webhooks.mdx", "webhook-events", buildWebhookEventsRegion()],
    ...allSocialPlatforms.map(
      (platform) =>
        [
          `platforms/${platform}.mdx`,
          `limits:${platform}`,
          buildPlatformLimitsRegion(platform),
        ] as const
    ),
  ];

  return regions.map(([file, name, content]) => {
    const relativePath = `${DOCS_DIR}/${file}`;
    const current = readFileSync(path.join(rootDir, relativePath), "utf-8");
    const open = `{/* generated:${name} */}`;
    const close = `{/* end generated:${name} */}`;
    const start = current.indexOf(open);
    const end = current.indexOf(close);

    if (start === -1 || end < start) {
      throw new Error(`${relativePath} is missing its ${name} markers`);
    }

    return {
      content: `${current.slice(0, start)}${open}\n\n${content}\n\n${current.slice(end)}`,
      relativePath,
    };
  });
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
    content: buildSkillMd(rootDir),
    relativePath: "packages/skills/skills/peal/SKILL.md",
  },
  ...buildRegionDocs(rootDir),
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
