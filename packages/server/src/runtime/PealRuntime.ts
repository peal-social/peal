import * as Domain from "@alchemy.run/domain";
import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import * as DomainInMemory from "@alchemy.run/domain/InMemory";
import {
  AdExecutor,
  Peal,
  PealApi,
  PealHandlers,
  PublishDispatcher,
  domainModels,
} from "@peal/domain";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { annotatePostHogSession } from "../telemetry/PostHogService.ts";
import { PostgresDomainPlatformLayer } from "./PostgresClusterRuntime.ts";

export interface RecordedPublishDispatch {
  readonly eventType?: string;
  readonly externalPostId?: string;
  readonly kind:
    | "cancelScheduledPublish"
    | "emitWebhook"
    | "enqueueLiveVerification"
    | "enqueueScheduledPublish";
  readonly platform?: string;
  readonly postId: string;
  readonly socialAccountId?: string;
  readonly targetId?: string;
  readonly workspaceId: string;
}

/**
 * Default in-memory `PublishDispatcher` ExternalSystem layer for tests and local dev.
 */
export const makePublishDispatcherMemory = () => {
  const dispatchesRef = Ref.makeUnsafe<readonly RecordedPublishDispatch[]>([]);

  const layer = PublishDispatcher.toLayer(
    Effect.succeed({
      cancelScheduledPublish: Effect.fn(function* (args) {
        const entry: RecordedPublishDispatch = {
          kind: "cancelScheduledPublish",
          postId: args.postId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(dispatchesRef, (items) => [...items, entry]);

        return { cancelled: true };
      }),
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
          ...(args.externalPostId !== undefined && args.externalPostId !== null
            ? { externalPostId: args.externalPostId }
            : {}),
          kind: "enqueueLiveVerification",
          ...(args.platform !== undefined ? { platform: args.platform } : {}),
          postId: args.postId,
          ...(args.socialAccountId !== undefined ? { socialAccountId: args.socialAccountId } : {}),
          targetId: args.targetId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(dispatchesRef, (items) => [...items, entry]);

        return { queued: true };
      }),
      enqueueScheduledPublish: Effect.fn(function* (args) {
        const entry: RecordedPublishDispatch = {
          kind: "enqueueScheduledPublish",
          postId: args.postId,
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
 * Default in-memory `AdExecutor` ExternalSystem layer for tests and local dev.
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
 * Unified hosted `Peal` domain model layer + in-process `PealApi.Client`.
 * Keeps `Model.Internals` in context via `provideMerge` so `toHttpApi`, `toMcp`,
 * RPC HTTP (`/rpc`), and direct `PealApi.Client` calls all share ONE hosted model instance.
 */
export const PealModelLayer = Peal.layer(PealHandlers);

export const PealDomainLayer = PealApi.layerClientInProcess.pipe(
  Layer.provideMerge(PealModelLayer),
);

/** In-memory runtime hosting the unified `Peal` domain model for local dev and single-process apps. */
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

/** Production Effect Cluster runtime hosting the unified `Peal` domain model. */
export const PealRuntimeCluster = PealDomainLayer.pipe(
  Layer.provide(DomainCluster.layerEntities()),
);

/** Single-node PostgreSQL 18 Effect Cluster runtime hosting the unified `Peal` domain model. */
export const PealRuntimePostgres = PealDomainLayer.pipe(Layer.provide(PostgresDomainPlatformLayer));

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
