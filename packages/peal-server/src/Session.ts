import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session, Unauthorized } from "peal-domain-shared/Session.middleware";

/** The header the spike reads who is asking from: the actor as JSON. */
export const actorHeader = "x-peal-actor";

/** Who the headers say is asking, if anyone. */
export const actorFrom = (headers: Headers.Headers): Option.Option<Actor> =>
  Option.flatMap(Headers.get(headers, actorHeader), Schema.decodeUnknownOption(Schema.fromJsonString(Actor)));

/**
 * The {@link Session} middleware, spike only: whoever the header says. In
 * Peal this is Better Auth's session or an API key, then the workspace
 * access middleware that turns a member's role into permissions.
 */
export const SessionLive = Layer.succeed(Session, (effect, { headers }) =>
  Option.match(actorFrom(headers), {
    onNone: () => Effect.fail(new Unauthorized()),
    onSome: (actor) => Effect.provideService(effect, CurrentActor, actor),
  }),
);

/** The header {@link SessionLive} reads, for `actor`. */
export const headersFor = (actor: Actor): Headers.Input => ({
  [actorHeader]: Schema.encodeSync(Schema.fromJsonString(Actor))(actor),
});

/** Client side: send `actor` with every call. */
export const actingAs = (actor: Actor) =>
  RpcMiddleware.layerClient(Session, ({ request, next }) =>
    next({ ...request, headers: Headers.setAll(request.headers, headersFor(actor)) }),
  );
