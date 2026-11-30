import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Authenticator } from "./Authenticator.ts";

/** What the session reads of an Api: its commands' RPCs, and every RPC it serves. */
export interface ServedApi {
  readonly commands: ReadonlyArray<{ readonly rpc: unknown }>;
  readonly group: { readonly requests: ReadonlyMap<string, unknown> };
}

/**
 * The {@link Session} middleware over Better Auth: the {@link Authenticator}'s
 * verdict on every call, as the {@link CurrentActor}. A call is a read when
 * it is one of the `apis`' views or queries; anything else (a command, or a
 * call of an Api not listed) is judged as a change: a cookie then needs a
 * trusted origin and a session read fresh.
 */
export const SessionLive = (apis: ReadonlyArray<ServedApi>) =>
  Layer.effect(
    Session,
    Effect.gen(function* () {
      const authenticator = yield* Authenticator;
      const commands = new Set<unknown>(apis.flatMap((api) => api.commands.map((command) => command.rpc)));
      const reads = new Set<unknown>(
        apis.flatMap((api) => [...api.group.requests.values()].filter((rpc) => !commands.has(rpc))),
      );
      return (effect, { headers, rpc }) =>
        Effect.flatMap(authenticator.authenticate(headers, { write: !reads.has(rpc) }), (actor) =>
          Effect.provideService(effect, CurrentActor, actor),
        );
    }),
  );

