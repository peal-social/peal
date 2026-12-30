import { calendarDayOf } from "@peal/shared/CalendarDay";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Subscription } from "effect/ui";
import type { RemoteResult } from "../api/PealBackendClient.ts";
import { fetchAnalyticsTimeSeriesRemote } from "../api/PealBackendClient.ts";
import type { TrendRequest } from "../state/AnalyticsTrend.ts";
import { TrendOutcome, trendStartOf } from "../state/AnalyticsTrend.ts";
import { activeWorkspaceOf } from "./AppHelpers.ts";
import type { AppModel } from "./handlers/shared.ts";
import { AppMessage, isLiveMutating } from "./handlers/shared.ts";

/** The chart on the page that is open, or `null` when it has none or draws sample data. */
export const trendRequestOf = (model: AppModel): TrendRequest | null => {
  const workspace = activeWorkspaceOf(model.snapshot);
  const isOnAds = model.route._tag === "Ads" && model.adsTab === "overview";
  if (
    (!isOnAds && model.route._tag !== "Analytics") ||
    !isLiveMutating(model) ||
    model.authStatus !== "authenticated" ||
    workspace.sampleDataActive ||
    workspace.id.length === 0
  ) {
    return null;
  }

  return {
    attempt: model.trendAttempt,
    range: model.chartRange,
    scope: isOnAds ? "paid" : "organic",
    workspaceId: workspace.id,
  };
};

const outcomeOf = (
  result: RemoteResult<{ readonly data: Parameters<typeof TrendOutcome.Loaded>[0]["series"] }>,
): TrendOutcome => {
  if (result.ok) {
    return TrendOutcome.Loaded({ series: result.data.data });
  }

  return result.status === 403 ? TrendOutcome.Forbidden() : TrendOutcome.Failed();
};

const loadTrend = (request: TrendRequest) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const to = calendarDayOf(now);
    const result = yield* Effect.promise(() =>
      fetchAnalyticsTimeSeriesRemote(request.workspaceId, {
        from: trendStartOf(request.range, to),
        scope: request.scope,
        to,
      }),
    );

    return AppMessage.ResolvedAnalyticsTrend({ outcome: outcomeOf(result), request });
  });

/** Loads the open chart's numbers. Another page, range or workspace drops an answer on its way. */
export const analyticsTrendSubscription = (model: AppModel) => {
  const request = trendRequestOf(model);

  return (
    request !== null &&
    Subscription.make(
      "analyticsTrend",
      [request.workspaceId, request.scope, request.range, String(request.attempt)],
      () => Stream.fromEffect(loadTrend(request)),
    )
  );
};
