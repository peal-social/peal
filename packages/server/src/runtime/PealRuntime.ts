import * as Domain from "@alchemy.run/domain";
import * as DomainInMemory from "@alchemy.run/domain/InMemory";
import {
  AdExecutionError,
  AdExecutor,
  Peal,
  PealApi,
  PealHandlers,
  PublishDispatcher,
  ReconnectAlerts,
  Session,
  SocialAccount,
  Workspace,
  domainModels,
} from "@peal/domain";
import type { ToldWebhookEvent } from "@peal/shared/WebhookEvents";
import * as Clock from "effect/Clock";
import type * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { REQUIRED_AUTH_TABLES } from "../auth/EnterpriseAuth.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore, REQUIRED_OPERATIONAL_RELATIONS } from "../db/OperationalStore.ts";
import { bindDomainSyncServices } from "../http/DomainSync.ts";
import { AlertedAccount } from "../mail/AlertedAccount.ts";
import { Mailer } from "../mail/Mailer.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { redactTelemetryText } from "../telemetry/Observability.ts";
import { annotatePostHogSession } from "../telemetry/PostHogService.ts";
import { CommandGuardLive } from "./CommandGuard.ts";
import { CommittedDomain, CommittedDomainLive } from "./CommittedDomain.ts";
import {
  PostgresDomainPlatformLayer,
  REQUIRED_DOMAIN_RELATIONS,
} from "./PostgresClusterRuntime.ts";
import { StoredPostsLive } from "./StoredPosts.ts";

export interface RecordedPublishDispatch {
  readonly event?: ToldWebhookEvent;
  readonly eventIdentity?: string;
  readonly eventType?: string;
  readonly externalPostId?: string;
  readonly kind:
    | "cancelScheduledPublish"
    | "emitWebhook"
    | "emitWorkspaceEvent"
    | "enqueueLiveVerification"
    | "enqueueScheduledPublish";
  readonly occurredAt?: DateTime.Utc;
  readonly platform?: string;
  readonly postId: string;
  readonly retryTargetIds?: readonly string[];
  readonly round?: number;
  readonly socialAccountId?: string;
  readonly subjectId?: string;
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
          ...(args.eventIdentity !== undefined ? { eventIdentity: args.eventIdentity } : {}),
          eventType: args.eventType,
          kind: "emitWebhook",
          postId: args.postId,
          workspaceId: args.workspaceId,
        };
        yield* Ref.update(dispatchesRef, (items) => [...items, entry]);

        return { queued: true };
      }),
      emitWorkspaceEvent: Effect.fn(function* (args) {
        const entry: RecordedPublishDispatch = {
          event: args.event,
          eventIdentity: args.eventIdentity,
          eventType: args.event.type,
          kind: "emitWorkspaceEvent",
          occurredAt: args.occurredAt,
          postId: args.subjectId,
          subjectId: args.subjectId,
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
          ...(args.eventIdentity !== undefined ? { eventIdentity: args.eventIdentity } : {}),
          kind: "enqueueScheduledPublish",
          postId: args.postId,
          ...(args.retryTargetIds !== undefined ? { retryTargetIds: args.retryTargetIds } : {}),
          ...(args.round !== undefined ? { round: args.round } : {}),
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
export const makeAdExecutorMemory = (options?: {
  /** The live daily budget every campaign reports. Defaults to 10,000 minor units. */
  readonly currentDailyBudgetCents?: number;
  /** The proposed value of a change the network never answers, so its outcome stays unknown. */
  readonly unansweredValue?: string;
}) => {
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

        if (args.proposedValue === options?.unansweredValue) {
          return yield* new AdExecutionError({ reason: "The ad network did not answer." });
        }

        return {
          liveVerifiedValue: args.proposedValue,
          previousValueSnapshot: `prev:${args.field}`,
        };
      }),
      readCampaignBudget: (args) =>
        Effect.succeed({
          active: false,
          budgetRef: args.targetRef,
          dailyBudgetCents: options?.currentDailyBudgetCents ?? 10_000,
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

/** Tells `ReconnectAlerts`, which is built before the domain, what people call the account. */
const NamedReconnectAlertsLive = Layer.effect(
  ReconnectAlerts,
  Effect.gen(function* () {
    const alerts = yield* ReconnectAlerts;
    const accounts = yield* SocialAccount;
    const workspaces = yield* Workspace;

    return ReconnectAlerts.of({
      notifyReconnectRequired: Effect.fn(function* (args) {
        const fallback = yield* AlertedAccount;
        const [account, workspace] = yield* Effect.all(
          [
            accounts.get(args.socialAccountId).pipe(Effect.catchDefect(() => Effect.succeed(null))),
            workspaces.get(args.workspaceId).pipe(Effect.catchDefect(() => Effect.succeed(null))),
          ],
          { concurrency: 2 },
        );

        return yield* alerts.notifyReconnectRequired(args).pipe(
          Effect.provideService(AlertedAccount, {
            handle: account?._tag === "Connected" ? account.handle : fallback.handle,
            workspaceName: workspace?._tag === "Active" ? workspace.name : fallback.workspaceName,
          }),
        );
      }),
    });
  }),
);

/**
 * Unified hosted `Peal` domain model layer + in-process `PealApi.Client`.
 * Keeps `Model.Internals` in context via `provideMerge` so `toHttpApi`, `toMcp`,
 * RPC HTTP (`/rpc`), and direct `PealApi.Client` calls all share ONE hosted model instance.
 */
export const PealModelLayer = Layer.mergeAll(
  CommandGuardLive,
  CommittedDomainLive,
  StoredPostsLive,
).pipe(Layer.provideMerge(Peal.layer(PealHandlers.pipe(Layer.provide(NamedReconnectAlertsLive)))));

const BindDomainSyncClientLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const maybeSession = yield* Effect.serviceOption(Session);
    const peal = yield* PealApi.Client;
    const committed = yield* CommittedDomain;
    if (Option.isNone(maybeSession)) {
      return;
    }

    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);

    bindDomainSyncServices(maybeSession.value, {
      committed,
      config: Option.getOrUndefined(maybeConfig),
      mailer: Option.getOrUndefined(maybeMailer),
      peal,
      publicHttp: Option.getOrUndefined(maybePublicHttp),
      store: Option.getOrUndefined(maybeStore),
      vault: Option.getOrUndefined(maybeVault),
    });
  }),
);

export const PealDomainLayer = BindDomainSyncClientLayer.pipe(
  Layer.provideMerge(PealApi.layerClientInProcess),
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

/** Single-node PostgreSQL 18 Effect Cluster runtime hosting the unified `Peal` domain model. */
export const PealRuntimePostgres = PealDomainLayer.pipe(Layer.provide(PostgresDomainPlatformLayer));

export interface HealthStatus {
  readonly models: readonly string[];
  readonly ok: true;
  readonly posthogSessionId?: string;
  readonly timestampMs: number;
}

/**
 * Lightweight zero-DB liveness probe recording `x-posthog-session-id` onto the active Effect span.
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

export type ReadinessCheckState = "ok" | "error";

export type ReadinessMode = "memory" | "postgres";

export interface ReadinessSchemaChecks {
  readonly auth: ReadinessCheckState;
  readonly domain: ReadinessCheckState;
  readonly operational: ReadinessCheckState;
}

export interface ReadinessChecks {
  readonly database: ReadinessCheckState;
  readonly schema: ReadinessCheckState;
  readonly schemas: ReadinessSchemaChecks;
}

export interface ReadinessStatus {
  readonly checks: ReadinessChecks;
  readonly mode: ReadinessMode;
  readonly ok: boolean;
  readonly posthogSessionId?: string;
  readonly timestampMs: number;
}

export interface ReadinessCheckInput {
  readonly databaseConfigured: boolean;
  readonly headers: Headers.Headers;
  readonly sql?: SqlClient | undefined;
  readonly timeout?: Duration.Input | undefined;
}

export const DEFAULT_READINESS_TIMEOUT = Duration.seconds(3);

const SchemaRelationRowSchema = Schema.Struct({
  name: Schema.String,
});

const ALL_REQUIRED_RELATIONS: readonly string[] = [
  ...REQUIRED_OPERATIONAL_RELATIONS,
  ...REQUIRED_AUTH_TABLES,
  ...REQUIRED_DOMAIN_RELATIONS,
];

const allSchemasError: ReadinessSchemaChecks = {
  auth: "error",
  domain: "error",
  operational: "error",
};

const allSchemasOk: ReadinessSchemaChecks = {
  auth: "ok",
  domain: "ok",
  operational: "ok",
};

const databaseErrorChecks: ReadinessChecks = {
  database: "error",
  schema: "error",
  schemas: allSchemasError,
};

/**
 * The messages of an error and of the errors that caused it, without their stacks: the redaction
 * drops what follows a stack, and the driver's own reason comes last.
 */
const errorMessages = (error: Error): string => {
  const messages = new Set<string>();
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    // A host with several addresses fails with an error that has a code and no message.
    messages.add(current.message || ("code" in current ? String(current.code) : current.name));
  }

  return [...messages].join(": ");
};

const warnNotReady = (reason: string) =>
  Effect.logWarning("Readiness check failed").pipe(
    Effect.annotateLogs({ reason: redactTelemetryText(reason) }),
  );

const probePostgresReadiness = (
  sql: SqlClient,
  timeout: Duration.Input,
): Effect.Effect<ReadinessChecks> =>
  Effect.gen(function* () {
    const relationsQuery = SqlSchema.findAll({
      Request: Schema.Void,
      Result: SchemaRelationRowSchema,
      execute: () => sql`
        SELECT relname::text AS name
        FROM pg_catalog.pg_class
        WHERE relkind IN ('r', 'p', 'i', 'I')
          AND relnamespace <> 'pg_catalog'::regnamespace
          AND pg_catalog.pg_table_is_visible(oid)
          AND ${sql.in("relname", ALL_REQUIRED_RELATIONS)}
      `,
    });

    const rows = yield* relationsQuery(undefined);
    const present = new Set(rows.map((row) => row.name));
    const operational: ReadinessCheckState = REQUIRED_OPERATIONAL_RELATIONS.every((name) =>
      present.has(name),
    )
      ? "ok"
      : "error";
    const auth: ReadinessCheckState = REQUIRED_AUTH_TABLES.every((name) => present.has(name))
      ? "ok"
      : "error";
    const domain: ReadinessCheckState = REQUIRED_DOMAIN_RELATIONS.every((name) => present.has(name))
      ? "ok"
      : "error";
    const schema: ReadinessCheckState =
      operational === "ok" && auth === "ok" && domain === "ok" ? "ok" : "error";

    if (schema === "error") {
      const missing = ALL_REQUIRED_RELATIONS.filter((name) => !present.has(name));
      yield* warnNotReady(`Missing tables or indexes: ${missing.join(", ")}`);
    }

    return {
      database: "ok" as const,
      schema,
      schemas: {
        auth,
        domain,
        operational,
      },
    };
  }).pipe(
    Effect.timeout(timeout),
    Effect.catch((error) =>
      warnNotReady(errorMessages(error)).pipe(Effect.as(databaseErrorChecks)),
    ),
    // The probes run every few seconds. A failure is told by the warning and the request's span.
    Effect.withTracerEnabled(false),
  );

/**
 * Live readiness probe verifying PostgreSQL connectivity and side-effect-free presence of
 * operational, auth, and domain schemas in a single `pg_catalog.pg_class` query (or immediate
 * readiness in in-memory mode). Never leaks raw SQL errors, credentials, or stack traces in its
 * response payload.
 */
export const handleReadinessCheck = (input: ReadinessCheckInput): Effect.Effect<ReadinessStatus> =>
  Effect.gen(function* () {
    const posthogSessionId = yield* annotatePostHogSession(input.headers);
    const timestampMs = yield* Clock.currentTimeMillis;
    const timeout = input.timeout ?? DEFAULT_READINESS_TIMEOUT;

    if (input.sql !== undefined) {
      const checks = yield* probePostgresReadiness(input.sql, timeout);
      const ok = checks.database === "ok" && checks.schema === "ok";

      return {
        checks,
        mode: "postgres",
        ok,
        ...(posthogSessionId !== undefined ? { posthogSessionId } : {}),
        timestampMs,
      };
    }

    if (input.databaseConfigured) {
      return {
        checks: databaseErrorChecks,
        mode: "postgres",
        ok: false,
        ...(posthogSessionId !== undefined ? { posthogSessionId } : {}),
        timestampMs,
      };
    }

    return {
      checks: {
        database: "ok",
        schema: "ok",
        schemas: allSchemasOk,
      },
      mode: "memory",
      ok: true,
      ...(posthogSessionId !== undefined ? { posthogSessionId } : {}),
      timestampMs,
    };
  });
