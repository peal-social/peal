import * as Domain from "@alchemy.run/domain";
import { Access } from "./access/Access.model.ts";
import { Accounts } from "./accounts/Accounts.model.ts";
import { Ads } from "./ads/Ads.model.ts";
import { Analytics } from "./analytics/Analytics.model.ts";
import { Billing } from "./billing/Billing.model.ts";
import { Publishing } from "./publishing/Publishing.model.ts";
import { Reviews } from "./reviews/Reviews.model.ts";

/** Workspace membership, API keys, and OAuth/MCP client management API. */
export class AccessApi extends Domain.Api(
  "AccessApi",
  { model: Access },
  { description: "Workspaces, members, scoped API keys, and OAuth/MCP clients." },
) {}

/** Social channel accounts and client OAuth connect-link API. */
export class AccountsApi extends Domain.Api(
  "AccountsApi",
  { model: Accounts },
  { description: "Connected social accounts, token health, and client connect links." },
) {}

/** Flat USD billing tiers, 1-click self-serve cancel/card removal, and X link-post cost guardrail API. */
export class BillingApi extends Domain.Api(
  "BillingApi",
  { model: Billing },
  { description: "Flat USD plans, self-serve cancel, card removal, and X API guardrails." },
) {}

/** Media uploads, scheduled posts, per-channel queues, and Standard Webhooks API. */
export class PublishingApi extends Domain.Api(
  "PublishingApi",
  { model: Publishing },
  { description: "Zero-recompression media assets, multi-platform posts, queues, and webhooks." },
) {}

/** Zero-login weekly client review batch API (`/review/:token`). */
export class ReviewsApi extends Domain.Api(
  "ReviewsApi",
  { model: Reviews },
  { description: "Zero-login client review batches and immutable reviewer audit trail." },
) {}

/** Meta & Google Ads accounts and human-owner-approved Change Sheet API. */
export class AdsApi extends Domain.Api(
  "AdsApi",
  { model: Ads },
  {
    description:
      "Read-only-by-default ad accounts, spend caps, Change Sheets, and 1-click rollback.",
  },
) {}

/** Separate organic (Peal + Day-1 native) and paid ad campaign analytics API. */
export class AnalyticsApi extends Domain.Api(
  "AnalyticsApi",
  { model: Analytics },
  { description: "Day-1 organic and paid metrics kept strictly separate by attribution window." },
) {}
