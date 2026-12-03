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
import type { NetworkAccountId } from "peal-domain-ads/Network";
import { Gate, Lost, NotTaken } from "peal-domain-ads/Placement/Gate";
import { randomUuid } from "../RandomIds.ts";

// The ads' gate on Effect Cluster: one instance per ad account at its
// network (`meta:<id>`), taking one call at a time, in the order they
// arrive, whichever runner places, pauses or reads. As the social accounts'
// gate does, the call never travels: a caller asks the account's instance
// for a turn (`Hold`, a call id and nothing else), runs the call while the
// instance holds it, and lets go when it ends. No amount, audience or
// token lands in a message.

/** The longest one call may hold its account's turn: past it the turn ends and the call is lost. */
export const maxHold = Duration.minutes(5);

/** How long an instance waits idle before its runner stops it. */
export const maxIdleTime = Duration.minutes(10);

/** How many calls may wait for one account's turn before more are not taken. */
export const mailboxCapacity = 64;

/** Ask for an account's turn: `held` once it is the caller's, held until let go or `maxHold`. Volatile. Persisted contract by name. */
export const Hold = Rpc.make("Hold", {
  payload: { callId: Schema.String },
  success: Schema.Literal("held"),
  stream: true,
});

/** The entity, in the pool's own shard group. Persisted contract by name: `AdGate`. */
export const AdGate = Entity.make("AdGate", [Hold]).annotate(
  ClusterSchema.ShardGroup,
  () =>
    (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[
      "CLUSTER_SHARD_GROUPS"
    ] ?? "default",
);

/** An instance's handlers: a turn is `held`, then held until let go or `maxHold`. */
export const holding = AdGate.of({
  Hold: () =>
    Stream.concat(
      Stream.make("held" as const),
      maxHold.pipe(Effect.sleep, Stream.fromEffect, Stream.drain),
    ),
});

/** One call at a time, idle after ten minutes, a defect answered to its caller. */
export const gateOptions = {
  maxIdleTime,
  concurrency: 1,
  mailboxCapacity,
  disableFatalDefects: true,
} as const;

/** The entity's Layer on a cluster that has `Sharding` (a test's `TestRunner`, a runner). */
export const AdGateEntity = AdGate.toLayer(holding, gateOptions);

/** A client to one account's instance. */
export type GateClient = (account: string) => {
  readonly Hold: (payload: { readonly callId: string }) => Stream.Stream<"held", unknown>;
};

/** A turn not given is asked again four times, from 100 ms doubling, before the call is not taken. */
const retries = { schedule: Schedule.exponential("100 millis", 2), times: 4 } as const;

class NoTurn extends Schema.TaggedError<NoTurn>()("NoTurn", {}) {}

/**
 * The ads model's `Gate` over the entity: a turn never given is
 * `NotTaken` (nothing sent: a write is refused for now and tried again); a
 * turn that ends while the call runs stops it, `Lost` (it may have reached
 * the network: the call is looked up, never sent again as it was).
 */
export const adGateOver = (clientOf: Effect.Effect<GateClient>): Gate["Service"] =>
  Gate.of({
    serial: (account: NetworkAccountId, call) =>
      Effect.gen(function* () {
        const client = yield* clientOf;
        const callId = yield* randomUuid;
        const turn = Effect.gen(function* () {
          const scope = yield* Scope.make();
          const given = yield* Deferred.make<void>();
          const holder = yield* client(account)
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
          Effect.catchTag("NoTurn", () => Effect.fail(NotTaken.make())),
        );
        const ended = Fiber.await(held.holder).pipe(Effect.andThen(Effect.fail(Lost.make())));
        return yield* Effect.raceFirst(call, ended).pipe(
          Effect.ensuring(Scope.close(held.scope, Exit.void)),
        );
      }),
  });

const hostable = (entity: typeof AdGate): HostedEntity["entity"] =>
  entity as unknown as HostedEntity["entity"];

/** No instance to ask: every call is not taken, so nothing is ever sent. */
const unhosted = Gate.of({ serial: () => Effect.fail(NotTaken.make()) });

/**
 * The gate as a runner of the pool runs it: the entity hosted on the
 * runner beside the models, and each call reaching its account's instance
 * through Effect Cluster, wherever its shard is, so two runners never call
 * one ad account at once. Built anywhere else (the Api's container, which
 * places nothing, or a plan of the stack), every call is not taken.
 */
export const AdGateLive = Layer.effect(
  Gate,
  Effect.gen(function* () {
    const runner = yield* Effect.serviceOption(RunnerHost);
    if (Option.isNone(runner)) return unhosted;
    const joined = yield* Deferred.make<Sharding.Sharding["Service"]>();
    const hosted: HostedEntity = {
      kind: "entity",
      entity: hostable(AdGate),
      instance: Effect.succeed(holding),
      context: Context.empty(),
      options: gateOptions,
    };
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
        Effect.provideService(AdGate.client, Sharding.Sharding, sharding),
      ),
      adGateOver,
    );
  }),
);
