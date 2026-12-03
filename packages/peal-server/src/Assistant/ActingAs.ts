import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Actor, system } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";

/**
 * The header an in-process call names its actor with: the server, having
 * judged who asks (the route's member, or the member a generation was
 * asked by, read again), calls another model's Api as them. Only the
 * clients the assistant builds over {@link ActingSession} read it, in
 * process; no route serves it.
 */
const actingHeader = "peal-acting-as";

const decodeActor = Schema.decodeUnknownOption(Schema.fromJsonString(Actor));

/** The headers of a call made as `actor`. */
export const actingAs = (actor: Actor): Effect.Effect<Readonly<Record<string, string>>> =>
  Schema.encodeEffect(Actor)(actor).pipe(
    Effect.map((encoded) => ({ [actingHeader]: JSON.stringify(encoded) })),
    Effect.orDie,
  );

/**
 * A `Session` that trusts the actor a call names in {@link actingAs}'s
 * header; a call that names none acts as nobody (`System`), whom every
 * member's permission refuses.
 */
export const ActingSession = Layer.succeed(Session, (effect, { headers }) =>
  Effect.provideService(
    effect,
    CurrentActor,
    Option.getOrElse(decodeActor(headers[actingHeader] ?? ""), () => system("assistant-unnamed")),
  ),
);
