import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Struct from "effect/Struct";

/** How long a call waits for the same call of the other request, which may be held by a lock. */
const PARTNER_WAIT = "25 millis";

/**
 * Lines two requests up at every call they make, so a check of one always runs before the write of
 * the other. A race that needs luck in production then happens each time.
 */
export const makeRendezvous = () => {
  let isActive = false;
  const waiting = new Map<string, Deferred.Deferred<void>>();

  const meet = (call: string): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (!isActive) {
        return Effect.void;
      }
      const partner = waiting.get(call);
      if (partner !== undefined) {
        waiting.delete(call);

        return Deferred.succeed(partner, undefined).pipe(Effect.asVoid);
      }
      const arrival = Deferred.makeUnsafe<void>();
      waiting.set(call, arrival);

      return Deferred.await(arrival).pipe(
        Effect.timeoutOption(PARTNER_WAIT),
        Effect.asVoid,
        Effect.ensuring(
          Effect.sync(() => {
            if (waiting.get(call) === arrival) {
              waiting.delete(call);
            }
          }),
        ),
      );
    });

  /** `service`, where each effect it answers with first waits for the other request. */
  const lineUp = <S extends object>(name: string, service: S): S =>
    new Proxy(service, {
      get: (target, property) => {
        const method = Struct.keys(target).find((key) => key === property);
        if (method === undefined) {
          return undefined;
        }
        const member = target[method];
        const call = `${name}.${String(method)}`;
        if (Effect.isEffect(member)) {
          return Effect.andThen(meet(call), member);
        }
        if (!Predicate.isFunction(member)) {
          return member;
        }

        return (...args: readonly unknown[]) => {
          const answer: unknown = member.apply(target, args);

          return Effect.isEffect(answer) ? Effect.andThen(meet(call), answer) : answer;
        };
      },
    });

  return {
    lineUp,
    meet,
    /** Runs `effect` with every call lined up. */
    whileActive: <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.suspend(() => {
        isActive = true;

        return effect;
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            isActive = false;
          }),
        ),
      ),
  };
};
