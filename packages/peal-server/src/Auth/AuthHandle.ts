import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Auth } from "./Auth.ts";

/**
 * Better Auth, for what is built before it and only reaches it later: the
 * access model's invitation emails read the inviter's name and the
 * invitee's language from it, while Better Auth itself asks the access
 * model who is a member. `AuthLive` completes the handle once built;
 * `auth` waits for it.
 */
export class AuthHandle extends Context.Service<
  AuthHandle,
  {
    readonly auth: Effect.Effect<Context.Service.Shape<typeof Auth>>;
    readonly complete: (auth: Context.Service.Shape<typeof Auth>) => Effect.Effect<void>;
  }
>()("Peal/Auth/AuthHandle") {}

export const AuthHandleLive = Layer.effect(
  AuthHandle,
  Effect.gen(function* () {
    const deferred = yield* Deferred.make<Context.Service.Shape<typeof Auth>>();

    return {
      auth: Deferred.await(deferred),
      complete: (auth) => Deferred.succeed(deferred, auth).pipe(Effect.asVoid),
    };
  }),
);
