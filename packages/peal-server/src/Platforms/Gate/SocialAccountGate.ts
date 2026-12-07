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
import { Gate, Lost, NotTaken } from "peal-domain-social-accounts/Gate";
import { randomUuid } from "../../RandomIds.ts";

// The social accounts' gate on Effect Cluster: one instance per social
// account, which takes one call at a time, in the order they arrive. The
// call itself never travels: a caller asks the account's instance for a
// turn (`Hold`, its payload a call id and nothing else), runs the call
// itself while the instance holds it, and lets go when the call ends. So
// no post, reply or message text, and no token, ever lands in a message,
// and every model's platform calls share the account's one queue,
// whichever port makes them.

/**
 * How long an instance waits idle before the runner stops it: ten minutes,
 * never shorter (the runner's `maxResidentEntities` must exceed the
 * accounts called in that time).
 */
const maxIdleTime = Duration.minutes(10);

/**
 * Ask for an account's turn. The instance answers `held` once the turn is
 * the caller's, then holds it until the caller lets go (it interrupts the
 * stream) or `maxHold` passes (the stream ends). Volatile, never persisted:
 * a turn is worth nothing after its caller is gone. Persisted contract by
 * name.
 */
const Hold = Rpc.make("Hold", {
  payload: { callId: Schema.String },
  success: Schema.Literal("held"),
  stream: true,
});

/** A client to one account's instance. */
export type GateClient = (accountId: string) => {
  readonly Hold: (payload: { readonly callId: string }) => Stream.Stream<"held", unknown>;
};

/**
 * A turn asked for and not given is asked again four times, from 100 ms
 * doubling, before the call is reported not taken: a full mailbox, a
 * shard moving between runners, a runner not reached.
 */
const retries = { schedule: Schedule.exponential("100 millis", 2), times: 4 } as const;

/** One try at an account's turn that ended before the turn was given. */
class NoTurn extends Schema.TaggedError<NoTurn>()("NoTurn", {}) {}

/**
 * Builds a per-account serialized Effect Cluster gate entity, its runner
 * entity layer, a `gateOver` adapter over any `GateClient`, and its hosted
 * live layer (`RunnerHost` -> cluster sharding, else `NotTaken`).
 */
export const makeClusterGate = <
  const Name extends string,
  Id extends string,
  GateId,
  NotTakenError,
  LostError,
>(config: {
  readonly name: Name;
  readonly maxHold: Duration.Duration;
  readonly mailboxCapacity: number;
  readonly service: Context.Service<
    GateId,
    {
      readonly serial: <A, E, R>(
        accountId: Id,
        call: Effect.Effect<A, E, R>,
      ) => Effect.Effect<A, E | NotTakenError | LostError, R>;
    }
  >;
  readonly makeNotTaken: () => NotTakenError;
  readonly makeLost: () => LostError;
}) => {
  const entity = Entity.make(config.name, [Hold]).annotate(
    ClusterSchema.ShardGroup,
    () =>
      (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[
        "CLUSTER_SHARD_GROUPS"
      ] ?? "default",
  );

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

  const over = (clientOf: Effect.Effect<GateClient>) =>
    config.service.of({
      serial: (accountId: Id, call) =>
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
            Effect.catchTag("NoTurn", () => Effect.fail(config.makeNotTaken())),
          );
          const ended = Fiber.await(held.holder).pipe(
            Effect.andThen(Effect.fail(config.makeLost())),
          );
          return yield* Effect.raceFirst(call, ended).pipe(
            Effect.ensuring(Scope.close(held.scope, Exit.void)),
          );
        }),
    });

  const unhosted = config.service.of({
    serial: () => Effect.fail(config.makeNotTaken()),
  });

  const liveLayer = Layer.effect(
    config.service,
    Effect.gen(function* () {
      const runner = yield* Effect.serviceOption(RunnerHost);
      if (Option.isNone(runner)) return unhosted;
      const joined = yield* Deferred.make<Sharding.Sharding["Service"]>();
      const hosted: HostedEntity = {
        kind: "entity",
        entity: entity as unknown as HostedEntity["entity"],
        instance: Effect.succeed(holding),
        context: Context.empty(),
        options: gateOptions,
      };
      // The runner launches this beside the entity once it joined the cluster.
      yield* runner.value.host(
        hosted,
        Layer.effectDiscard(
          Effect.gen(function* () {
            yield* Deferred.succeed(joined, yield* Sharding.Sharding);
          }),
        ),
      );
      return joined.pipe(
        Deferred.await,
        Effect.flatMap((sharding) =>
          Effect.provideService(entity.client, Sharding.Sharding, sharding),
        ),
        over,
      );
    }),
  );

  return { entity, entityLayer, over, liveLayer };
};

const socialAccountGate = makeClusterGate({
  name: "SocialAccountGate",
  maxHold: Duration.minutes(15),
  mailboxCapacity: 256,
  service: Gate,
  makeNotTaken: () => NotTaken.make(),
  makeLost: () => Lost.make(),
});

/**
 * The entity, in the pool's own shard group as the runners register
 * their entities (`CLUSTER_SHARD_GROUPS`), as Alchemy's object host
 * places its own. Persisted contract by name: `SocialAccountGate`.
 */
export const SocialAccountGate = socialAccountGate.entity;

/** The entity's Layer on a cluster that has `Sharding` (a test's `TestRunner`, a runner). */
export const SocialAccountGateEntity = socialAccountGate.entityLayer;

/**
 * The domain's `Gate` over the entity: `serial` asks the account's
 * instance for a turn, runs the call once it is given, and lets go when
 * the call ends, whichever way. A turn never given (after the retries) is
 * `NotTaken`: the call never ran, nothing was sent. A turn that ends while
 * the call runs (its runner stopped, `maxHold` passed, the connection to
 * the instance broke) stops the call, which is `Lost`: it may have reached
 * the platform.
 */
export const gateOver: (clientOf: Effect.Effect<GateClient>) => Gate["Service"] =
  socialAccountGate.over;

/**
 * The gate as a runner of the pool runs it: the entity hosted on the
 * runner beside the models (through Alchemy's `RunnerHost`, as its object
 * host hosts the models' entity), and `serial` reaching each account's
 * instance through Effect Cluster, wherever its shard is. Built anywhere
 * else (the Api's container, which never calls a platform, or a plan of
 * the stack), no instance is reachable and every call is not taken.
 */
export const SocialAccountGateLive = socialAccountGate.liveLayer;
