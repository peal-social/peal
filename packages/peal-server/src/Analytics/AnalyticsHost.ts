import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { Analytics, AnalyticsHandlers } from "peal-domain-analytics/Analytics.model";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { grants } from "peal-domain-analytics/Permissions";
import { MemorySnapshots, type Snapshots } from "peal-domain-analytics/Snapshots";
import { PlatformCallsLive } from "../Platforms/Calls.ts";
import { CountingLive } from "./CountingLive.ts";
import { DrizzleReadClaims, DrizzleSnapshots } from "./DrizzleStores.ts";
import { fakeMetrics } from "./FakeMetrics.ts";
import { LikesLive } from "./LikesLive.ts";
import { MemoryReadClaims, type ReadClaims } from "./ReadClaims.ts";
import { ReaderLive } from "./ReaderLive.ts";
import { UsageLive } from "./UsageLive.ts";

/** The analytics model with its policies, projections and queries; its ports come from `hostAnalytics`. */
export const analyticsModel = Analytics.layer(AnalyticsHandlers);

/** The Apis analytics' routes serve: members read through `analytics`; `analytics-internal` is in process only. */
export const analyticsServedApis = [AnalyticsApi] as const;

/** Every role reads its workspace's analytics (`analytics:read`), for the server's role table. */
export const analyticsGrants = grants;

/** What analytics keeps: the `Snapshots` store and the billed reads' claims. */
export type AnalyticsStores = Snapshots | ReadClaims;

/** Analytics' stores in memory, fresh each time they are built. */
export const MemoryAnalyticsStores = Layer.mergeAll(MemorySnapshots, MemoryReadClaims);

/** Analytics' stores on Postgres, in the `analytics` schema (the migrations must have run: `DrizzleStores` runs them first). */
export const DrizzleAnalyticsStores = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.mergeAll(DrizzleSnapshots(url), DrizzleReadClaims(url));

/**
 * The platforms' metrics readers: the fake platform's for every platform
 * when `PEAL_FAKE_PLATFORM=on` (never on a server that reaches people's
 * accounts), and otherwise none, so every read is `unsupported` until the
 * real readers are ported.
 */
export const MetricsFromConfig = Layer.unwrap(
  Effect.map(Config.String("PEAL_FAKE_PLATFORM").pipe(Config.withDefault("off")), (fake) =>
    fakeMetrics(fake === "on"),
  ),
).pipe(Layer.orDie);

/**
 * Hosts analytics over what the server already has:
 *
 * - `shared`: the platform its objects live on, its stores
 *   ({@link AnalyticsStores}), and the metrics readers
 *   (`MetricsFromConfig`, or `fakeMetrics` in tests);
 * - `member`: the `Session` middleware its member Api runs (members only
 *   read: no `Audited` command);
 * - `others`: what its ports reach beyond it, from `hostPeal`'s `clients`:
 *   the social accounts' gate (`Gate`), their internal client (`Access`)
 *   and token vault (`TokenVault`), and billing's internal client
 *   (`ClaimUsage`, `ReturnUsage` and the payer).
 *
 * It answers the model's host, its in-process clients, and publishing's
 * `Likes` port over its internal client, which replaces `NoLikes`.
 */
export const hostAnalytics = <S, ES, RS, M, EM, RM, O, EO, RO>(
  shared: Layer.Layer<S, ES, RS>,
  member: Layer.Layer<M, EM, RM>,
  others: Layer.Layer<O, EO, RO>,
) => {
  const ports = Layer.mergeAll(
    ReaderLive.pipe(Layer.provide(PlatformCallsLive)),
    UsageLive,
    CountingLive,
  ).pipe(Layer.provide(others), Layer.provide(shared));
  const analytics = member.pipe(
    Layer.provideMerge(analyticsModel),
    Layer.provide(ports),
    Layer.provide(others),
    Layer.provide(shared),
  );
  const internalClient = AnalyticsInternalApi.layerClientInProcess.pipe(Layer.provide(analytics));
  const clients = Layer.mergeAll(
    internalClient,
    AnalyticsApi.layerClientInProcess.pipe(Layer.provide(analytics)),
  );
  const likes = LikesLive.pipe(Layer.provide(internalClient));
  return { analytics, clients, likes };
};
