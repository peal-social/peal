import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { AdNetworkSchema } from "./ad-network.ts";
import { docsLink } from "./docs-link.ts";
import {
  AdAccountNotFound,
  BoostsRunning,
  CeilingEmpty,
  commandHeaders,
  CurrencyMismatch,
  HeldElsewhere,
  InvalidCursor,
  SpendingUnavailable,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageOf, pageQuery } from "./Page.ts";

// A workspace's ad accounts, their monthly spending ceilings, and what ad
// networks this server offers (`/api/v1/ads`). Connecting an ad account goes
// through the network's sign-in in the web app.

export const maxAdAccountPageSize = 200;
export const defaultAdAccountPageSize = 50;
/** The largest monetary amount accepted or returned, in minor units of the account's currency. */
export const maxAdMoneyAmount = 1_000_000_000_000;

/** What this server offers of one ad network. */
export const AdNetworkModeSchema = Schema.Literals(["off", "read", "spend"]).annotate({
  identifier: "AdNetworkMode",
  description:
    "`off`: disabled on this server; `read`: accounts connect and campaigns and insights are read without spending; `spend`: boosting is enabled on accounts whose owner allowed spending.",
});
export type AdNetworkMode = typeof AdNetworkModeSchema.Type;

/** One ad network and what this server offers of it. */
export const AdNetworkOfferSchema = Schema.Struct({
  network: AdNetworkSchema,
  mode: AdNetworkModeSchema,
  /** Whether the network can ever spend (Google Ads is read only). */
  spends: Schema.Boolean,
}).annotate({
  identifier: "AdNetworkOffer",
  description: "One ad network and what this server offers of it.",
});
export type AdNetworkOffer = typeof AdNetworkOfferSchema.Type;

export const AdNetworkListSchema = Schema.Struct({
  items: Schema.Array(AdNetworkOfferSchema),
}).annotate({
  identifier: "AdNetworkList",
  description: "Every ad network Peal supports and its mode on this server.",
});
export type AdNetworkList = typeof AdNetworkListSchema.Type;

/** An ISO 4217 currency code in capitals (`EUR`, `USD`). */
export const AdCurrencySchema = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)).annotate({
  description: "An ISO 4217 currency code in capitals (`EUR`, `USD`).",
});

/** An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). */
export const AdAmountSchema = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: maxAdMoneyAmount }),
).annotate({
  description:
    "An integer amount in the currency's minor units (cents for EUR and USD, yen for JPY). Never a fractional value.",
});

/** Money in minor units of one ISO 4217 currency. */
export const AdMoneySchema = Schema.Struct({
  amount: AdAmountSchema,
  currency: AdCurrencySchema,
}).annotate({
  identifier: "AdMoney",
  description:
    "An integer amount in the minor units of its ISO 4217 currency. Amounts of different currencies are never added, compared or converted.",
});
export type AdMoney = typeof AdMoneySchema.Type;

/** Whether the ad network lets an ad account run ads. */
export const AdAccountStatusSchema = Schema.Literals([
  "active",
  "inGracePeriod",
  "unsettled",
  "pendingReview",
  "disabled",
  "closed",
  "unknown",
]).annotate({
  identifier: "AdAccountStatus",
  description:
    "The account's standing at its ad network: only an `active` account can run new boosts.",
});
export type AdAccountStatus = typeof AdAccountStatusSchema.Type;

/** Where a boost's ceiling commitment stands. */
export const AdCommitmentStandingSchema = Schema.Literals(["open", "paused", "closed"]).annotate({
  identifier: "AdCommitmentStanding",
  description:
    "`open` while the boost is requested, active or unconfirmed; `paused` while paused; `closed` once completed, stopped or failed.",
});
export type AdCommitmentStanding = typeof AdCommitmentStandingSchema.Type;

/** What one boost commits against the ad account's monthly ceiling. */
export const AdCommitmentSchema = Schema.Struct({
  boostId: Schema.String.annotate({ description: "The boost holding this commitment." }),
  months: Schema.Array(
    Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}$/u)).annotate({
      description: "A calendar month (`YYYY-MM`) in the ad account's time zone.",
    }),
  ).annotate({ description: "Every calendar month of the account's time zone the run touches." }),
  committed: AdAmountSchema,
  standing: AdCommitmentStandingSchema,
}).annotate({
  identifier: "AdCommitment",
  description: "What one boost commits against an ad account's monthly spending ceiling.",
});
export type AdCommitment = typeof AdCommitmentSchema.Type;

/** Spending authorization and commitments on one ad account for this workspace. */
export const AdAccountSpendingSchema = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description:
      "Whether an owner of this workspace has allowed the account to spend through Peal.",
  }),
  ceiling: Schema.NullOr(AdMoneySchema).annotate({
    description:
      "The monthly spending ceiling in minor units of the account's currency; null while spending is off or held by another workspace.",
  }),
  authorizedBy: Schema.NullOr(Schema.String).annotate({
    description:
      "The user id of the owner who last set the ceiling; null while spending is off or held by another workspace.",
  }),
  commitments: Schema.Array(AdCommitmentSchema).annotate({
    description:
      "Boost commitments counted against the monthly ceiling; empty while spending is off or held by another workspace.",
  }),
}).annotate({
  identifier: "AdAccountSpending",
  description:
    "An ad account's monthly spending ceiling and its boost commitments, when this workspace holds its spending.",
});
export type AdAccountSpending = typeof AdAccountSpendingSchema.Type;

const adAccountBaseFields = {
  id: Schema.String.annotate({
    description: "The workspace's ad account id (`<network>:<networkAccountId>@<workspaceId>`).",
  }),
  network: AdNetworkSchema,
  networkAccountId: Schema.String.annotate({
    description: "The account's id at its ad network (`<network>:<id>`).",
  }),
  name: Schema.String.annotate({ description: "The account's name as its ad network gave it." }),
  currency: AdCurrencySchema,
  timeZone: Schema.String.annotate({
    description: "The account's IANA time zone, used for monthly ceilings and daily insights.",
  }),
  status: AdAccountStatusSchema,
};

/** One connected ad account on the list. */
export const AdAccountSchema = Schema.Struct({
  ...adAccountBaseFields,
  spendCap: Schema.NullOr(AdAmountSchema).annotate({
    description:
      "The account-level spend cap set at the network, in minor units; null when none or not read yet.",
  }),
  amountSpent: Schema.NullOr(AdAmountSchema).annotate({
    description:
      "What the account spent against its network spend cap on the last read, in minor units; null when not reported or not read yet.",
  }),
  readAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When Peal last read the account from its network; null until the first read.",
  }),
}).annotate({
  identifier: "AdAccount",
  description: "A connected ad account with the network's last reported spend cap and read time.",
});
export type AdAccount = typeof AdAccountSchema.Type;

export const AdAccountPageSchema = pageOf(AdAccountSchema, "AdAccountPage");

/** One connected ad account with its spending ceiling and commitments. */
export const AdAccountDetailsSchema = Schema.Struct({
  ...adAccountBaseFields,
  spending: AdAccountSpendingSchema,
}).annotate({
  identifier: "AdAccountDetails",
  description: "A connected ad account with its Peal spending authorization and commitments.",
});
export type AdAccountDetails = typeof AdAccountDetailsSchema.Type;

/** Request body to allow spending on an ad account or change its monthly ceiling. */
export const AllowSpendingSchema = Schema.Struct({
  ceiling: AdMoneySchema,
}).annotate({
  identifier: "AllowSpending",
  description:
    "The monthly spending ceiling to authorize on the ad account, in integer minor units of the account's own currency. Must be greater than zero.",
});
export type AllowSpendingRequest = typeof AllowSpendingSchema.Type;

const adAccountIdParam = {
  adAccountId: Schema.String.annotate({
    description: "The connected ad account id (`<network>:<id>@<workspaceId>`).",
  }),
};

const adsDocs = OpenApi.annotations({
  externalDocs: docsLink("/developers/ads#api", "Ads"),
});

export class AdsGroup extends HttpApiGroup.make("ads")
  .add(
    HttpApiEndpoint.get("listNetworks", "/networks", {
      headers: workspaceHeaders,
      success: AdNetworkListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the ad networks",
        description:
          "Lists every ad network Peal supports and what this server offers of each: `off`, `read` (accounts connect and numbers are read) or `spend` (boosts too), and whether the network can ever spend. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listAccounts", "/accounts", {
      headers: workspaceHeaders,
      query: pageQuery(maxAdAccountPageSize),
      success: AdAccountPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the ad accounts",
        description: `Lists the workspace's connected ad accounts, by id, ${defaultAdAccountPageSize} a page unless \`limit\` says otherwise, with each account's network, currency, time zone, status and last read spend cap. Needs ads:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getAccount", "/accounts/:adAccountId", {
      headers: workspaceHeaders,
      params: adAccountIdParam,
      success: AdAccountDetailsSchema,
      error: [...workspaceErrors, AdAccountNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get an ad account",
        description:
          "Answers one connected ad account: its network, name, currency, time zone, status and its monthly spending ceiling and commitments when this workspace holds its spending. Needs ads:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("disconnectAccount", "/accounts/:adAccountId", {
      headers: commandHeaders,
      params: adAccountIdParam,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AdAccountNotFound, BoostsRunning],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Disconnect an ad account",
        description:
          "Disconnects an ad account from the workspace. Refused while any boost of the workspace on it is requested, active, unconfirmed or paused. Stops spending if this workspace held it; records of money committed stay. Needs ads:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("allowSpending", "/accounts/:adAccountId/spending", {
      headers: commandHeaders,
      params: adAccountIdParam,
      payload: AllowSpendingSchema,
      success: AdAccountSpendingSchema,
      error: [
        ...workspaceErrors,
        AdAccountNotFound,
        SpendingUnavailable,
        CurrencyMismatch,
        CeilingEmpty,
        HeldElsewhere,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Allow spending or change the monthly ceiling",
        description:
          "Allows an ad account to spend through Peal up to a monthly ceiling in integer minor units of its own currency, or changes that ceiling (lowering is always allowed). Owners only (ads:authorize), in their own session.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("stopSpending", "/accounts/:adAccountId/spending", {
      headers: commandHeaders,
      params: adAccountIdParam,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AdAccountNotFound, BoostsRunning],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Stop spending on an ad account",
        description:
          "Stops an ad account spending through Peal. Refused while a boost on it is requested, active or unconfirmed. Stopping what is already stopped changes nothing. Owners only (ads:authorize), in their own session.",
      }),
    ),
  )
  .annotateMerge(adsDocs)
  .prefix("/api/v1/ads") {}
