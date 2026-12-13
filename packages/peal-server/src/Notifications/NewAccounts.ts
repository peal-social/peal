import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { startWelcomeCommandId } from "peal-domain-notifications/Welcome/StartWelcome.command";
import { UserId } from "peal-domain-shared/User.id";
import { makeEvent } from "../ProductAnalytics/Catalogue.ts";
import { emitProductEvents } from "../ProductAnalytics/DomainEvents.ts";
import { ProductAnalytics } from "../ProductAnalytics/ProductAnalytics.ts";

type Internal = typeof NotificationsInternalApi.Client.Service;

/**
 * Starts a new account's welcome: `StartWelcome` on the notifications
 * model's internal Api, as the system, with the command id
 * `welcome:<userId>`, so an account told twice is welcomed once.
 */
export const startWelcome = Effect.fn("Notifications.startWelcome")(function* (userId: string) {
  const notifications = yield* NotificationsInternalApi.Client;
  yield* notifications
    .StartWelcome({ userId: UserId.make(userId) }, { commandId: startWelcomeCommandId(userId) })
    .pipe(Effect.orDie);
  yield* emitProductEvents([
    makeEvent(
      "user_signed_up",
      { distinctId: userId, eventId: `signup:${userId}`, surface: "web" },
      {},
    ),
  ]);
});

/**
 * What sign-in calls when Better Auth makes an account, whatever the way
 * of signing up. Better Auth is built before the notifications model,
 * which asks it who people are, so the hook waits for the model's client,
 * which {@link fillNewAccounts} hands it once the model is up. `created`
 * never fails: a welcome that cannot start is logged, and the sign-up goes
 * on.
 */
export class NewAccounts extends Context.Service<
  NewAccounts,
  {
    readonly created: (userId: string) => Effect.Effect<void>;
    readonly fill: (client: Internal) => Effect.Effect<void>;
  }
>()("Peal/Notifications/NewAccounts") {}

/** An empty hook: one per build, as Layers are shared by reference. */
export const NewAccountsSlot = Layer.effect(
  NewAccounts,
  Effect.gen(function* () {
    const client = yield* Deferred.make<Internal>();
    const analytics = yield* Effect.serviceOption(ProductAnalytics);

    return NewAccounts.of({
      created: (userId) =>
        Deferred.await(client).pipe(
          Effect.flatMap((notifications) => {
            const started = startWelcome(userId).pipe(
              Effect.provideService(NotificationsInternalApi.Client, notifications),
            );
            return Option.isSome(analytics)
              ? started.pipe(Effect.provideService(ProductAnalytics, analytics.value))
              : started;
          }),
          Effect.catchCause((cause) =>
            Effect.logWarning("A new account's welcome did not start", cause),
          ),
        ),
      fill: (notifications) => Deferred.succeed(client, notifications).pipe(Effect.asVoid),
    });
  }),
);

/** Hands the hook the notifications model's internal client. */
export const fillNewAccounts = Layer.effectDiscard(
  Effect.gen(function* () {
    const hook = yield* NewAccounts;
    const notifications = yield* NotificationsInternalApi.Client;
    yield* hook.fill(notifications);
  }),
);
