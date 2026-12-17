import * as DomainDurableObjects from "@alchemy.run/domain/DurableObjects";
import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import type { Platform } from "@alchemy.run/domain/Platform";
import * as ObjectHost from "@alchemy.run/effect-cluster/ObjectHost";
import { PgClient } from "@effect/sql-pg";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { makeInputGate } from "alchemy/Workers/InputGate";
import type { Namespace, ObjectImpl, ObjectStateShape, Stub } from "alchemy/Workers/ObjectHost";
import { ObjectState } from "alchemy/Workers/ObjectHost";
import { storageCallbacks } from "alchemy/Workers/StorageCallbacks";
import * as Clock from "effect/Clock";
import * as ClusterWorkflowEngine from "effect/cluster/ClusterWorkflowEngine";
import * as SingleRunner from "effect/cluster/SingleRunner";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { WorkflowEngine } from "effect/workflow";

const MAX_CACHED_INSTANCES = 1024;
const AlarmRowSchema = Schema.Struct({ object: Schema.String });

const escapeLikePattern = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

const makeObjectRuntimeContext = (id: string) => ({
  Type: "Peal.PostgresClusterObject",
  env: {},
  get: <T>() => Effect.succeed<T | undefined>(undefined),
  id,
  set: (key: string) => Effect.succeed(key),
});

export class ClusterObjectNotFoundError extends Schema.TaggedError<
  ClusterObjectNotFoundError,
  { readonly brand: unique symbol }
>()("ClusterObjectNotFoundError", {
  classKey: Schema.String,
}) {}

interface AlarmCallbackRef {
  fire: Effect.Effect<void>;
}

interface RunningObjectInstance {
  readonly call: (method: string, args: readonly unknown[]) => Effect.Effect<unknown>;
}

const isCallableMethod = (
  value: unknown,
): value is (...args: readonly unknown[]) => Effect.Effect<unknown> => typeof value === "function";

const isPropertyKeyString = Schema.is(Schema.String);

/**
 * Single-node PostgreSQL 18 Effect Cluster platform for `@alchemy.run/domain`:
 * - `PgClient.layer` shared across domain object storage, Effect Cluster sharding, and `OperationalStorePostgres`
 * - `ObjectHost.migrate` + `ObjectHost.objectStorage` persisting every aggregate, view, policy, projection, and stream durably in `alchemy_domain_objects` with `pg_advisory_xact_lock`
 * - `SingleRunner.layer({ runnerStorage: "sql" })` + `ClusterWorkflowEngine.layer` wrapped with `DomainCluster.sagaEngine` for durable sagas
 * - Zero external orchestrator required — ideal for 2-container `docker-compose.yaml` (`peal` + `postgres:18`) and Cloudflare EU Container deployments.
 */
export const PostgresDomainPlatformLayer: Layer.Layer<
  Platform | WorkflowEngine.WorkflowEngine | SecureRandom.SecureRandom,
  never,
  SqlClient
> = Layer.mergeAll(
  Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const runtimeScope = yield* Scope.Scope;
      yield* ObjectHost.migrate(sql);

      const classes = new Map<string, ObjectImpl>();
      const instances = new Map<string, RunningObjectInstance>();
      const inFlight = new Map<
        string,
        Deferred.Deferred<RunningObjectInstance, ClusterObjectNotFoundError>
      >();

      const listPendingAlarmsForClass = SqlSchema.findAll({
        Request: Schema.String,
        Result: AlarmRowSchema,
        execute: (prefix) => {
          const escapedPrefix = `${escapeLikePattern(prefix)}/%`;
          return sql`
            SELECT DISTINCT object
            FROM alchemy_domain_objects
            WHERE key = '~alarm' AND object LIKE ${escapedPrefix} ESCAPE '\\'
          `;
        },
      });

      const cacheInstance = (fullId: string, instance: RunningObjectInstance): void => {
        if (instances.has(fullId)) {
          instances.delete(fullId);
        } else if (instances.size >= MAX_CACHED_INSTANCES) {
          const oldestKey = instances.keys().next().value;
          if (oldestKey !== undefined) {
            instances.delete(oldestKey);
          }
        }

        instances.set(fullId, instance);
      };

      // Background tasks (alarms and waitUntil) are dispatched by a top-level fiber
      // created outside any SQL transaction so they never inherit an ended SqlClient transaction.
      const backgroundQueue = yield* Queue.unbounded<Effect.Effect<void>>();
      yield* Effect.forever(
        Effect.flatMap(Queue.take(backgroundQueue), (task) =>
          Effect.forkIn(
            task.pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Postgres cluster background task failed", cause),
              ),
            ),
            runtimeScope,
          ),
        ),
      ).pipe(Effect.forkIn(runtimeScope));

      const createInstanceInner = (
        classKey: string,
        fullId: string,
      ): Effect.Effect<RunningObjectInstance, ClusterObjectNotFoundError> =>
        Effect.gen(function* () {
          const impl = classes.get(classKey);

          if (impl === undefined) {
            return yield* new ClusterObjectNotFoundError({ classKey });
          }

          const gate = yield* makeInputGate;
          const storage = ObjectHost.objectStorage(sql, fullId, gate);
          let alarmSeq = 0;

          const scheduleAlarm = (at: number, fire: Effect.Effect<void>) =>
            Effect.gen(function* () {
              yield* storage.put("~alarm", at);
              alarmSeq += 1;
              const currentSeq = alarmSeq;

              yield* Queue.offer(
                backgroundQueue,
                Effect.gen(function* () {
                  const now = yield* Clock.currentTimeMillis;
                  const delayMs = Math.max(0, at - now);

                  if (delayMs > 0) {
                    yield* Effect.sleep(Duration.millis(delayMs));
                  }

                  if (currentSeq !== alarmSeq) {
                    return;
                  }

                  yield* gate.call(
                    Effect.gen(function* () {
                      const storedAt = yield* storage.get<number>("~alarm");

                      if (storedAt !== undefined && storedAt <= at) {
                        yield* storage.delete("~alarm");
                      }

                      yield* fire;
                    }),
                  );
                }).pipe(
                  Effect.catchCause((cause) =>
                    Effect.logWarning(`Postgres object alarm failed for ${fullId}`, cause),
                  ),
                ),
              );
            });

          const callbacksRef: AlarmCallbackRef = { fire: Effect.void };
          const callbacks = storageCallbacks(storage, {
            get: storage.get<number>("~alarm").pipe(Effect.map((at) => at ?? null)),
            set: (at) => scheduleAlarm(at, callbacksRef.fire),
          });
          callbacksRef.fire = callbacks.fire;

          const state: ObjectStateShape = {
            exclusive: (effect) => gate.exclusive(effect),
            storage,
            waitUntil: (effect) => Effect.asVoid(Queue.offer(backgroundQueue, effect)),
          };

          const record = yield* impl.pipe(
            Effect.provideService(ObjectState, state),
            Effect.provideService(RuntimeContext, makeObjectRuntimeContext(fullId)),
            Effect.provide(callbacks.callbacks),
            Effect.provideService(Scope.Scope, runtimeScope),
          );

          const pendingAlarm = yield* storage.get<number>("~alarm");
          if (pendingAlarm !== undefined) {
            yield* scheduleAlarm(pendingAlarm, callbacks.fire);
          }

          const running: RunningObjectInstance = {
            call: (method, args) =>
              gate.call(
                Effect.suspend(() => {
                  const fn = record[method];

                  if (!isCallableMethod(fn)) {
                    return Effect.die(new Error(`${fullId} has no method "${method}"`));
                  }

                  return fn(...args);
                }),
              ),
          };

          cacheInstance(fullId, running);

          return running;
        });

      const getOrCreateInstance = (
        classKey: string,
        key: string,
      ): Effect.Effect<RunningObjectInstance, ClusterObjectNotFoundError> =>
        Effect.gen(function* () {
          const fullId = `${classKey}/${key}`;
          const existing = instances.get(fullId);

          if (existing !== undefined) {
            // Refresh LRU recency
            cacheInstance(fullId, existing);

            return existing;
          }

          // Deduplicate concurrent instantiations per fullId so two requests never spin up
          // competing InputGate instances for the same aggregate/view.
          const pending = inFlight.get(fullId);
          if (pending !== undefined) {
            return yield* Deferred.await(pending);
          }

          const deferred = yield* Deferred.make<
            RunningObjectInstance,
            ClusterObjectNotFoundError
          >();
          inFlight.set(fullId, deferred);

          return yield* createInstanceInner(classKey, fullId).pipe(
            Effect.onExit((exit) => {
              inFlight.delete(fullId);
              return Deferred.done(deferred, exit);
            }),
          );
        });

      const makeNamespaceFor = (classKey: string): Namespace => ({
        getByName: (key: string): Stub =>
          new Proxy<Stub>(
            {},
            {
              get: (_target, prop) => {
                if (!isPropertyKeyString(prop)) {
                  return undefined;
                }

                return (...args: readonly unknown[]) =>
                  Effect.flatMap(getOrCreateInstance(classKey, key), (instance) =>
                    instance.call(prop, args),
                  );
              },
            },
          ),
      });

      const host: DomainDurableObjects.Host = {
        claimKey: DomainDurableObjects.runtimeClaim("Peal.PostgresCluster"),
        declare: ({ modelName }, cls, impl) =>
          Effect.gen(function* () {
            const classKey = DomainDurableObjects.className(modelName, cls);
            classes.set(classKey, impl);

            // Re-arm any durable alarms persisted before process restart for this class.
            yield* Queue.offer(
              backgroundQueue,
              Effect.gen(function* () {
                const rows = yield* listPendingAlarmsForClass(classKey).pipe(
                  Effect.orElseSucceed(() => []),
                );
                const prefix = `${classKey}/`;

                for (const row of rows) {
                  if (row.object.startsWith(prefix)) {
                    const objectKey = row.object.slice(prefix.length);
                    yield* getOrCreateInstance(classKey, objectKey).pipe(Effect.ignore);
                  }
                }
              }),
            );

            return makeNamespaceFor(classKey);
          }),
        lookup: ({ modelName }, cls) =>
          makeNamespaceFor(DomainDurableObjects.className(modelName, cls)),
      };

      return DomainDurableObjects.makePlatform(host).pipe(
        Layer.provideMerge(SecureRandom.layerWebCrypto),
      );
    }),
  ),
  Layer.effect(
    WorkflowEngine.WorkflowEngine,
    Effect.map(WorkflowEngine.WorkflowEngine, DomainCluster.sagaEngine),
  ).pipe(
    Layer.provide(ClusterWorkflowEngine.layer),
    Layer.provide(
      SingleRunner.layer({ runnerStorage: "sql" }).pipe(
        Layer.provide(Digest.layerWebCrypto),
        Layer.orDie,
      ),
    ),
  ),
);

/**
 * Opens a shared PostgreSQL 18 `SqlClient` pool for both `OperationalStorePostgres`
 * and `makePostgresDomainPlatformLayer`.
 */
export const makePostgresSqlLayer = (databaseUrl: Redacted.Redacted<string>, maxConnections = 12) =>
  PgClient.layer({
    maxConnections,
    url: databaseUrl,
  });
