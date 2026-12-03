import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

/**
 * The person a copy of their data is made for, as the models' member Apis
 * read them: the headers of their own session (its cookie), naming a
 * workspace or none. Each read is judged by the session as any of theirs
 * is, so a copy holds what they may read, and nothing more.
 */
export class AsPerson extends Context.Service<
  AsPerson,
  { readonly headers: (workspaceId?: string) => Readonly<Record<string, string>> }
>()("Peal/Auth/AsPerson") {}

/** The person behind a session's cookie. */
export const asPerson = (cookie: string) =>
  Layer.succeed(
    AsPerson,
    AsPerson.of({
      headers: (workspaceId) =>
        workspaceId === undefined ? { cookie } : { cookie, [workspaceHeader]: workspaceId },
    }),
  );

/**
 * One workspace's part of a copy, or none when the model refuses the read
 * (a role that may not read it): logged without anything of the person,
 * and the rest of the copy goes on.
 */
export const orNothing =
  (model: string) =>
  <A, E, R>(
    read: Effect.Effect<ReadonlyArray<A>, E, R>,
  ): Effect.Effect<ReadonlyArray<A>, never, R> =>
    read.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          `A copy of a person's data left out part of ${model}: the read failed`,
          cause,
        ).pipe(Effect.as<ReadonlyArray<A>>([])),
      ),
    );
