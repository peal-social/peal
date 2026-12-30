import { OrganicPostMetricSnapshot, PaidAdDailyMetric } from "@peal/shared/Analytics";
import {
  emptyOrganicProgress,
  emptyPaidProgress,
  finishOrganicTimeSeries,
  finishPaidTimeSeries,
  readOrganicSnapshots,
  readPaidRows,
  shiftCalendarDay,
} from "@peal/shared/AnalyticsTimeSeries";
import type { OrganicTimeSeries, PaidTimeSeries } from "@peal/shared/AnalyticsTimeSeries";
import type { CalendarDay } from "@peal/shared/CalendarDay";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Schema from "effect/Schema";
import type {
  AnalyticsSnapshotRecord,
  AnalyticsTimeSeriesCursor,
  PlatformStoreError,
  PlatformStoreShape,
} from "../db/PlatformStore.ts";

/** Rows held at once. A busy workspace stores tens of thousands of them in 90 days. */
const PAGE_ROWS = 2000;

const decodeOrganicPost = Schema.decodeOption(Schema.fromJsonString(OrganicPostMetricSnapshot));
const decodePaidRow = Schema.decodeOption(Schema.fromJsonString(PaidAdDailyMetric));

type TimeSeriesRequest = Omit<
  Parameters<PlatformStoreShape["listAnalyticsTimeSeries"]>[0],
  "cursor" | "limit"
>;

/** Folds the stored days into one value, page by page, oldest first. */
const foldTimeSeries = <State>(
  store: PlatformStoreShape,
  {
    initial,
    read,
    request,
  }: {
    readonly initial: State;
    readonly read: (state: State, rows: readonly AnalyticsSnapshotRecord[]) => State;
    readonly request: TimeSeriesRequest;
  },
): Effect.Effect<State, PlatformStoreError> =>
  Effect.gen(function* () {
    let state = initial;
    let cursor: AnalyticsTimeSeriesCursor | null | undefined;
    while (cursor !== null) {
      const page = yield* store.listAnalyticsTimeSeries({
        ...request,
        ...(cursor !== undefined ? { cursor } : {}),
        limit: PAGE_ROWS,
      });
      state = read(state, page.items);
      cursor = page.nextCursor;
    }

    return state;
  });

/** What organic posts gained each day. Also reads the day before `from`, to start its first day. */
export const readOrganicTimeSeries = (
  store: PlatformStoreShape,
  {
    from,
    origin,
    platform,
    to,
    workspaceId,
  }: {
    readonly from: CalendarDay;
    readonly origin: "all" | "native" | "peal";
    readonly platform: string | undefined;
    readonly to: CalendarDay;
    readonly workspaceId: string;
  },
): Effect.Effect<OrganicTimeSeries, PlatformStoreError> =>
  foldTimeSeries(store, {
    initial: emptyOrganicProgress,
    read: (progress, rows) =>
      readOrganicSnapshots(progress, {
        from,
        snapshots: pipe(
          rows,
          Array.map((row) => decodeOrganicPost(row.payloadJson)),
          Array.getSomes,
        ),
      }),
    request: {
      from: shiftCalendarDay(from, -1),
      ...(platform !== undefined ? { platformOrNetwork: platform } : {}),
      scope: "organic_post",
      to,
      workspaceId,
    },
  }).pipe(
    Effect.map(finishOrganicTimeSeries),
    Effect.map(({ points, youtubePoints }) => {
      const isAsked = (point: { readonly origin: "native" | "peal" }) =>
        origin === "all" || point.origin === origin;

      return { points: points.filter(isAsked), youtubePoints: youtubePoints.filter(isAsked) };
    }),
  );

/** What ads did each day, one series per currency. The caller has checked `ads:read`. */
export const readPaidTimeSeries = (
  store: PlatformStoreShape,
  {
    adAccountId,
    from,
    network,
    to,
    workspaceId,
  }: {
    readonly adAccountId: string | undefined;
    readonly from: CalendarDay;
    readonly network: string | undefined;
    readonly to: CalendarDay;
    readonly workspaceId: string;
  },
): Effect.Effect<PaidTimeSeries, PlatformStoreError> =>
  foldTimeSeries(store, {
    initial: emptyPaidProgress,
    read: (progress, rows) =>
      readPaidRows(
        progress,
        pipe(
          rows,
          Array.map((row) => decodePaidRow(row.payloadJson)),
          Array.getSomes,
        ),
      ),
    request: {
      ...(adAccountId !== undefined ? { adAccountId } : {}),
      from,
      ...(network !== undefined ? { platformOrNetwork: network } : {}),
      scope: "paid_ad",
      to,
      workspaceId,
    },
  }).pipe(Effect.map(finishPaidTimeSeries));
