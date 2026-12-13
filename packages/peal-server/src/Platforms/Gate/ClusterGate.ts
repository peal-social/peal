import type { HostedEntity } from "@alchemy.run/effect-cluster";
import { RunnerHost } from "@alchemy.run/effect-cluster/Host";
import { ClusterSchema, Entity, Sharding } from "effect/cluster";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Rpc } from "effect/rpc";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { randomUuid } from "../../RandomIds.ts";

/** How long a turn-gate entity waits idle before its runner stops it. */
export const maxIdleTime = Duration.minutes(10);

/** Ask for an account's turn: `held` once it is the caller's, held until let go or `maxHold`. Volatile. Persisted contract by name. */
export const Hold = Rpc.make("Hold", {
  payload: { callId: Schema.String },
  success: Schema.Literal("held"),
  stream: true,
});

/** A client to one account's turn-gate entity instance. */
export type GateClient = (accountId: string) => {
  readonly Hold: (payload: { readonly callId: string }) => Stream.Stream<"held", unknown>;
};

const retries = { schedule: Schedule.exponential("100 millis", 2), times: 4 } as const;

class NoTurn extends Schema.TaggedError<NoTurn, { readonly brand: unique symbol }>()(
  "NoTurn",
  {},
) {}

export interface SerialGateService<Id extends string, ENotTaken, ELost> {
  readonly serial: <A, E, R>(
    accountId: Id,
    call: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | ENotTaken | ELost, R>;
}

/**
 * Builds an Effect Cluster turn-gate entity and live runner layer: one instance
 * per account id taking one call at a time in arrival order, without sending
 * tokens or payloads across cluster messages.
 */
export const makeClusterGate = <Name extends string, Id extends string, ENotTaken, ELost>(config: {
  readonly name: Name;
  readonly maxHold: Duration.Duration;
  readonly mailboxCapacity: number;
  readonly notTaken: () => ENotTaken;
  readonly lost: () => ELost;
}) => {
  const shardGroup = () =>
    (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[
      "CLUSTER_SHARD_GROUPS"
    ] ?? "default";

  const entity = Entity.make(config.name, [Hold]).annotate(ClusterSchema.ShardGroup, shardGroup);

  const hostedEntity: HostedEntity["entity"] = Entity.make(
    config.name as string,
    [Hold] as ReadonlyArray<Rpc.Any>,
  ).annotate(ClusterSchema.ShardGroup, shardGroup);

  const holding = entity.of({
    Hold: () =>
      Stream.concat(
        Stream.make("held" as const),
        config.maxHold.pipe(Effect.sleep, Stream.fromEffect, Stream.drain),
      ),
  });

  const gateOptions = {
    maxIdleTime,
    concurrency: 1,
    mailboxCapacity: config.mailboxCapacity,
    disableFatalDefects: true,
  } as const;

  const entityLayer = entity.toLayer(holding, gateOptions);

  const gateOver = (
    clientOf: Effect.Effect<GateClient>,
  ): SerialGateService<Id, ENotTaken, ELost> => ({
    serial: (accountId, call) =>
      Effect.gen(function* () {
        const client = yield* clientOf;
        const callId = yield* randomUuid;
        const turn = Effect.gen(function* () {
          const scope = yield* Scope.make();
          const given = yield* Deferred.make<void>();
          const holder = yield* client(accountId)
            .Hold({ callId })
            .pipe(
              Stream.runForEach(() => Deferred.succeed(given, undefined)),
              Effect.forkIn(scope),
            );
          const taken = yield* Effect.raceFirst(
            Deferred.await(given).pipe(Effect.as(true)),
            Fiber.await(holder).pipe(Effect.as(false)),
          );
          if (!taken) {
            yield* Scope.close(scope, Exit.void);
            return yield* NoTurn.make();
          }

          return { holder, scope };
        });
        const held = yield* turn.pipe(
          Effect.retry(retries),
          Effect.catchTag("NoTurn", () => Effect.fail(config.notTaken())),
        );
        const ended = Fiber.await(held.holder).pipe(Effect.andThen(Effect.fail(config.lost())));
        return yield* Effect.raceFirst(call, ended).pipe(
          Effect.ensuring(Scope.close(held.scope, Exit.void)),
        );
      }),
  });

  const unhosted: SerialGateService<Id, ENotTaken, ELost> = {
    serial: () => Effect.fail(config.notTaken()),
  };

  const live = <I, S extends SerialGateService<Id, ENotTaken, ELost>>(
    service: Context.Key<I, S>,
    wrap: (impl: SerialGateService<Id, ENotTaken, ELost>) => S,
  ): Layer.Layer<I> =>
    Layer.effect(
      service,
      Effect.gen(function* () {
        const runner = yield* Effect.serviceOption(RunnerHost);
        if (Option.isNone(runner)) return wrap(unhosted);
        const joined = yield* Deferred.make<Sharding.Sharding["Service"]>();
        const hosted: HostedEntity = {
          kind: "entity",
          entity: hostedEntity,
          instance: Effect.succeed(holding),
          context: Context.empty(),
          options: gateOptions,
        };
        yield* runner.value.host(
          hosted,
          Layer.effectDiscard(
            Effect.gen(function* () {
              const sharding = yield* Sharding.Sharding;
              yield* Deferred.succeed(joined, sharding);
            }),
          ),
        );

        return entity.client.pipe(
          Effect.provideServiceEffect(Sharding.Sharding, Deferred.await(joined)),
          gateOver,
          wrap,
        );
      }),
    );

  return { entity, holding, gateOptions, entityLayer, gateOver, live };
};
