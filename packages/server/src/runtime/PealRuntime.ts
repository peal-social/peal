import * as Domain from "@alchemy.run/domain";
import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import * as DomainInMemory from "@alchemy.run/domain/InMemory";
import {
  Access,
  AccessApi,
  AccessHandlers,
  Accounts,
  AccountsApi,
  AccountsHandlers,
  AdExecutor,
  Ads,
  AdsApi,
  AdsHandlers,
  Analytics,
  AnalyticsApi,
  AnalyticsHandlers,
  Billing,
  BillingApi,
  BillingHandlers,
  PublishDispatcher,
  Publishing,
  PublishingApi,
  PublishingHandlers,
  Reviews,
  ReviewsApi,
  ReviewsHandlers,
  domainModels,
} from "@peal/domain";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { annotatePostHogSession } from "../telemetry/PostHogService.ts";

export interface RecordedPublishDispatch {
  readonly eventType?: string;
  readonly kind: "emitWebhook" | "enqueueLiveVerification";
  readonly postId: string;
  readonly targetId?: string;
  readonly workspaceId: string;
}

/**
 * Default in-memory `PublishDispatcher` ExternalSystem layer (upgraded by Phase 4 adapters & webhook worker).
 */
export const makePublishDispatcherMemory = () => {
  const dispatchesRef = Ref.makeUnsafe<readonly RecordedPublishDispatch[]>([]);

  const layer = PublishDispatcher.toLayer(
    Effect.succeed({
      emitWebhook: Effect.fn(function* (args) {
        const entry: RecordedPublishDispatch = {
          eventType: args.eventType,
          kind: "emitWebhook",
          postId: args.postId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(dispatchesRef, (items) => [...items, entry]);

        return { queued: true };
      }),
      enqueueLiveVerification: Effect.fn(function* (args) {
        const entry: RecordedPublishDispatch = {
          kind: "enqueueLiveVerification",
          postId: args.postId,
          targetId: args.targetId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(dispatchesRef, (items) => [...items, entry]);

        return { queued: true };
      }),
    }),
  );

  return {
    getDispatches: () => Ref.get(dispatchesRef),
    layer,
  };
};

export interface RecordedAdExecution {
  readonly adAccountId: string;
  readonly field: string;
  readonly kind: "applyAndVerify" | "rollbackChange";
  readonly network: string;
  readonly proposalId: string;
  readonly value: string;
}

/**
 * Default in-memory `AdExecutor` ExternalSystem layer (upgraded by Phase 4 Meta & Google Ads adapters).
 */
export const makeAdExecutorMemory = () => {
  const executionsRef = Ref.makeUnsafe<readonly RecordedAdExecution[]>([]);

  const layer = AdExecutor.toLayer(
    Effect.succeed({
      applyAndVerify: Effect.fn(function* (args) {
        const entry: RecordedAdExecution = {
          adAccountId: args.adAccountId,
          field: args.field,
          kind: "applyAndVerify",
          network: args.network,
          proposalId: args.proposalId,
          value: args.proposedValue,
        };
        yield* Ref.update(executionsRef, (items) => [...items, entry]);

        return {
          liveVerifiedValue: args.proposedValue,
          previousValueSnapshot: `prev:${args.field}`,
        };
      }),
      rollbackChange: Effect.fn(function* (args) {
        const entry: RecordedAdExecution = {
          adAccountId: args.adAccountId,
          field: args.field,
          kind: "rollbackChange",
          network: args.network,
          proposalId: args.proposalId,
          value: args.previousValueSnapshot,
        };
        yield* Ref.update(executionsRef, (items) => [...items, entry]);

        return { reverted: true };
      }),
    }),
  );

  return {
    getExecutions: () => Ref.get(executionsRef),
    layer,
  };
};

/**
 * Builds all 7 Peal V2 domain API clients (`AccessApi.Client` .. `AnalyticsApi.Client`)
 * over a single shared `@alchemy.run/domain` `Platform`.
 *
 * Each model gets its own isolated `Model.Internals` fed directly into its matching `Api.layerClientInProcess`,
 * so all 7 bounded contexts coexist cleanly in one process without colliding on `Model.Internals`.
 */
export const PealDomainLayer = Layer.mergeAll(
  AccessApi.layerClientInProcess.pipe(Layer.provide(Access.layer(AccessHandlers))),
  AccountsApi.layerClientInProcess.pipe(Layer.provide(Accounts.layer(AccountsHandlers))),
  BillingApi.layerClientInProcess.pipe(Layer.provide(Billing.layer(BillingHandlers))),
  PublishingApi.layerClientInProcess.pipe(Layer.provide(Publishing.layer(PublishingHandlers))),
  ReviewsApi.layerClientInProcess.pipe(Layer.provide(Reviews.layer(ReviewsHandlers))),
  AdsApi.layerClientInProcess.pipe(Layer.provide(Ads.layer(AdsHandlers))),
  AnalyticsApi.layerClientInProcess.pipe(Layer.provide(Analytics.layer(AnalyticsHandlers))),
);

/** In-memory runtime hosting all 7 domain models for local development and single-process apps. */
export const PealRuntimeMemory = PealDomainLayer.pipe(Layer.provide(Domain.InMemory));

/**
 * Deterministic in-memory runtime exposing `control.drain` so tests can flush
 * every queued view update and policy delivery without timers or sleeps.
 */
export const makePealRuntimeInMemory = (options?: DomainInMemory.Options) => {
  const inMemory = DomainInMemory.make(options);

  return {
    control: inMemory.control,
    layer: PealDomainLayer.pipe(Layer.provide(inMemory.layer)),
  };
};

/** Production Effect Cluster runtime hosting all 7 domain models via `@alchemy.run/domain/EffectCluster`. */
export const PealRuntimeCluster = PealDomainLayer.pipe(
  Layer.provide(DomainCluster.layerEntities()),
);

export interface HealthStatus {
  readonly models: readonly string[];
  readonly ok: true;
  readonly posthogSessionId?: string;
  readonly timestampMs: number;
}

/**
 * Health & trace-correlation probe recording `x-posthog-session-id` onto the active Effect span.
 */
export const handleHealthCheck = (headers: Headers.Headers): Effect.Effect<HealthStatus> =>
  Effect.gen(function* () {
    const posthogSessionId = yield* annotatePostHogSession(headers);
    const timestampMs = yield* Clock.currentTimeMillis;

    return {
      models: domainModels,
      ok: true,
      ...(posthogSessionId !== undefined ? { posthogSessionId } : {}),
      timestampMs,
    };
  });
