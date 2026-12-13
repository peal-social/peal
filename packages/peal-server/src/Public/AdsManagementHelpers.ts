import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import {
  type AdEntityStatus,
  type AdTargetingSpec,
  type AdTreeMetrics,
} from "peal-contract/AdsSchemas";
import {
  AccountUnusable,
  AdAccountNotFound,
  AdNetworkRefused,
  AdNetworkUnavailable,
  AdObjectNotFound,
  AdOperationUnsupported,
  AdReconnectNeeded,
  Forbidden,
  HeldElsewhere,
  ManagedAdsLimitReached,
  SpendingOff,
  SpendingUnavailable,
} from "peal-contract/Errors";
import { type AdAccountId, networkAccountOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import type { Targeting } from "peal-domain-ads/Boost/Targeting";
import { networkOf, traits } from "peal-domain-ads/Network";
import { manageAds, readAds, spendAds } from "peal-domain-ads/Permissions";
import type { Lost, NotTaken } from "peal-domain-ads/Placement/Gate";
import type {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { Actor } from "peal-domain-shared/Actor";
import type { Permission } from "peal-domain-shared/Permission";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ManagedAds } from "../Ads/ManagedAds.ts";
import type { NetworkManagementAdapter } from "../Ads/ManagementTypes.ts";
import type { NetworkAdapter, Reach } from "../Ads/NetworkAdapter.ts";
import type { AdsAnswers } from "./Answering.ts";
import { answer, atSurface } from "./Domain.ts";

export type MappedNetworkError =
  | AdObjectNotFound
  | AdNetworkRefused
  | AdNetworkUnavailable
  | AdReconnectNeeded
  | AdOperationUnsupported;

type RawNetworkError =
  | NetworkRefused
  | NetworkUnavailable
  | TokenRejected
  | OutcomeUnknown
  | NotTaken
  | Lost;

/** Checks the caller holds at least one of the required permissions in `workspaceId`. */
export const requirePermission = (
  actor: Actor,
  workspaceId: WorkspaceId,
  allowed: ReadonlyArray<Permission>,
  options: { readonly forbidImpersonation?: boolean } = {},
): Effect.Effect<void, Forbidden> => {
  const forbiddenImpersonation =
    options.forbidImpersonation === true &&
    actor._tag === "Member" &&
    actor.via?._tag === "Session" &&
    actor.via.impersonatedBy !== undefined;
  if (
    actor._tag !== "Member" ||
    actor.workspaceId !== workspaceId ||
    forbiddenImpersonation ||
    !allowed.some((permission) => actor.permissions.includes(permission))
  ) {
    return Effect.fail(
      Forbidden.make({
        reason: "missingPermission",
        permission: allowed[0] ?? readAds,
      }),
    );
  }
  return Effect.void;
};

export const canReadAds = [readAds, manageAds, spendAds] as const;
export const canPauseOrDeleteAds = [spendAds, manageAds] as const;
export const canSpendAds = [spendAds] as const;

/** Maps network/gate failures into coded contract errors (never raw network messages). */
export const mapNetworkError =
  (adAccountId: AdAccountId, objectKind?: string, objectId?: string) =>
  (error: RawNetworkError): MappedNetworkError =>
    Match.value(error).pipe(
      Match.withReturnType<MappedNetworkError>(),
      Match.tag("Lost", "OutcomeUnknown", () =>
        AdNetworkUnavailable.make({ networkCode: "outcome_unknown" }),
      ),
      Match.tagsExhaustive({
        TokenRejected: () => AdReconnectNeeded.make({ adAccountId }),
        NetworkUnavailable: (unavail) =>
          AdNetworkUnavailable.make({
            ...(unavail.code === null ? {} : { networkCode: unavail.code }),
            ...(unavail.retryAfterMillis === null
              ? {}
              : { retryAfterSeconds: Math.max(1, Math.ceil(unavail.retryAfterMillis / 1000)) }),
          }),
        NotTaken: () => AdNetworkUnavailable.make({ networkCode: "gate_busy" }),
        NetworkRefused: (refused) => {
          if (refused.code === "objectNotFound") {
            return AdObjectNotFound.make({
              ...(objectKind === undefined ? {} : { objectKind }),
              ...(objectId === undefined ? {} : { objectId }),
            });
          }
          return AdNetworkRefused.make({
            kind: refused.kind,
            ...(refused.code === null ? {} : { networkCode: refused.code }),
          });
        },
      }),
    );

/** Resolves a management method on an adapter or fails with `AdOperationUnsupported`. */
export const requireManagementOp = <K extends keyof NetworkManagementAdapter>(
  adapter: NetworkAdapter,
  operation: K,
): Effect.Effect<NonNullable<NetworkManagementAdapter[K]>, AdOperationUnsupported> => {
  const fn = adapter.management?.[operation];
  if (fn === undefined) {
    return Effect.fail(
      AdOperationUnsupported.make({
        network: adapter.network,
        operation: String(operation),
      }),
    );
  }
  return Effect.succeed(fn);
};

/** Converts an `AdTargetingSpec` into the core domain `Targeting` for ceiling/plan validation. */
export const domainTargetingOf = (spec: AdTargetingSpec): Targeting =>
  ({
    countries: spec.countries,
    ageMin: spec.ageMin ?? 18,
    ageMax: spec.ageMax ?? 65,
  }) as Targeting;

/** Default targeting used when a campaign-level creation does not specify targeting yet. */
export const fallbackTargeting: Targeting = {
  countries: ["US"],
  ageMin: 18,
  ageMax: 65,
} as Targeting;

/**
 * Verifies that an ad account is connected, active, spending-enabled by an owner
 * of `workspaceId`, offered in `spend` mode on this server, and that billing's
 * `managedAds` meter is not paused. Used before activating any object (`status: "active"`).
 */
export const verifyActivationAllowed = Effect.fn(function* (options: {
  readonly adAccountId: AdAccountId;
  readonly workspaceId: WorkspaceId;
  readonly headers: Parameters<typeof atSurface>[1];
  readonly answers: AdsAnswers["Service"];
  readonly managed: ManagedAds["Service"];
}) {
  const asCaller = { headers: atSurface("api", options.headers) };
  const account = yield* options.answers.Account.get(options.adAccountId, asCaller).pipe(
    answer({ AdAccountNotFound }),
  );
  if (account === null || account._tag !== "Connected") {
    return yield* AdAccountNotFound.make({ adAccountId: options.adAccountId });
  }
  const networkAccountId = networkAccountOf(options.adAccountId);
  const network = networkOf(networkAccountId);
  const offers = yield* options.answers.Networks({}, asCaller).pipe(answer({}));
  const offer = offers.find((each) => each.network === network);
  if (!traits[network].spends || offer?.mode !== "spend") {
    return yield* SpendingUnavailable.make({ network });
  }
  if (account.status !== "active") {
    return yield* AccountUnusable.make({ status: account.status });
  }
  const ceiling = yield* options.answers.Spending.get(networkAccountId, asCaller).pipe(
    Effect.catchTag("MissingPermission", () => Effect.succeed(null)),
    answer({}),
  );
  if (ceiling === null || ceiling.spending._tag !== "On") {
    return yield* SpendingOff.make({});
  }
  if (ceiling.spending.workspaceId !== options.workspaceId) {
    return yield* HeldElsewhere.make({});
  }
  const { paused } = yield* options.managed.allowance(options.workspaceId);
  if (paused !== null) {
    return yield* ManagedAdsLimitReached.make({
      reason: paused.reason,
      resetsAt: paused.resetsAt,
    });
  }

  return account;
});

/**
 * Settles an `OutcomeUnknown` / `Lost` activation call by probing `adapter.isRunning`.
 * Returns `"active"` when confirmed running, `"paused"` when confirmed not running,
 * or `"unconfirmed"` when the network cannot say (preserving ceiling commitments).
 */
export const settleActivationOutcome = (
  adapter: NetworkAdapter,
  reach: Reach,
  objectId: string,
): Effect.Effect<AdEntityStatus> =>
  adapter.isRunning({ ...reach, objectId }).pipe(
    Effect.map((looked): AdEntityStatus => {
      if (looked._tag !== "Found") return "unconfirmed";
      return looked.running ? "active" : "paused";
    }),
    Effect.orElseSucceed((): AdEntityStatus => "unconfirmed"),
  );

/** Builds derived KPI metrics (`ctr`, `cpc`, `cpm`) from integer minor-unit totals. */
export const treeMetricsOf = (raw: {
  readonly spend: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly results: number | null;
}): AdTreeMetrics => ({
  spend: raw.spend,
  impressions: raw.impressions,
  clicks: raw.clicks,
  results: raw.results,
  ctr: raw.impressions > 0 ? Number(((raw.clicks / raw.impressions) * 100).toFixed(4)) : null,
  cpc: raw.clicks > 0 ? Math.round(raw.spend / raw.clicks) : null,
  cpm: raw.impressions > 0 ? Math.round((raw.spend * 1000) / raw.impressions) : null,
});

export const emptyTreeMetrics: AdTreeMetrics = {
  spend: 0,
  impressions: 0,
  clicks: 0,
  results: null,
  ctr: null,
  cpc: null,
  cpm: null,
};

export const sumTreeMetrics = (items: ReadonlyArray<AdTreeMetrics>): AdTreeMetrics => {
  let spend = 0;
  let impressions = 0;
  let clicks = 0;
  let results: number | null = null;
  for (const item of items) {
    spend += item.spend;
    impressions += item.impressions;
    clicks += item.clicks;
    if (item.results !== null) results = (results ?? 0) + item.results;
  }
  return treeMetricsOf({ spend, impressions, clicks, results });
};

/** Default 30-day window end date when a budgeted campaign creation omits `endsAt`. */
export const defaultEndDate = (now: DateTime.Utc): DateTime.Utc => DateTime.add(now, { days: 30 });
