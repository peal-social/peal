import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { IncomingAutomationEvent } from "peal-domain-automations/Engine";
import type { FactRecord } from "peal-domain-automations/Evaluator";

/** Bridge forwarding non-PII domain announcement events into the automations dispatcher. */
export class AutomationsEventBridge extends Context.Service<
  AutomationsEventBridge,
  {
    readonly dispatch: (event: IncomingAutomationEvent) => Effect.Effect<void>;
  }
>()("Peal/Automations/EventBridge") {}

/** No-op bridge for isolated tests that do not host automations. */
export const NoopAutomationsEventBridge = Layer.succeed(
  AutomationsEventBridge,
  AutomationsEventBridge.of({ dispatch: () => Effect.void }),
);

/**
 * Deferred slot allowing models hosted before `Automations` (such as Webhooks,
 * Publishing, Inbox, SocialAccounts, and Ads) to forward events into the
 * automations engine once it is up, without circular Layer dependencies.
 */
export const automationsEventSlot = () => {
  class Slot extends Context.Service<
    Slot,
    {
      readonly impl: Deferred.Deferred<(event: IncomingAutomationEvent) => Effect.Effect<void>>;
    }
  >()("Peal/Automations/EventBridgeSlot") {}
  const slot = Layer.effect(
    Slot,
    Effect.map(
      Deferred.make<(event: IncomingAutomationEvent) => Effect.Effect<void>>(),
      (impl) => ({ impl }),
    ),
  );
  const layer = Layer.effect(
    AutomationsEventBridge,
    Effect.map(Slot, ({ impl }) =>
      AutomationsEventBridge.of({
        dispatch: (event) => Deferred.await(impl).pipe(Effect.flatMap((fn) => fn(event))),
      }),
    ),
  ).pipe(Layer.provide(slot));
  const fill = <E, R>(live: Layer.Layer<AutomationsEventBridge, E, R>): Layer.Layer<never, E, R> =>
    Layer.effectDiscard(
      Effect.gen(function* () {
        const { impl } = yield* Slot;
        const bridge = yield* AutomationsEventBridge;
        yield* Deferred.succeed(impl, bridge.dispatch);
      }),
    ).pipe(Layer.provide(Layer.merge(slot, live)));
  return { layer, fill };
};

/** Maps a webhook catalogue payload `{ type, data }` to dotted fact objects for condition evaluation. */
export const factsFromAnnouncement = (type: string, data: FactRecord) => {
  if (type.startsWith("post.")) {
    return {
      post: {
        id: data["postId"] ?? null,
        platform: data["platform"] ?? null,
        socialAccountId: data["socialAccountId"] ?? null,
        targetId: data["targetId"] ?? null,
        reason: data["reason"] ?? null,
        permalink: data["permalink"] ?? null,
        round: data["round"] ?? null,
      },
      event: data,
    };
  }
  if (type.startsWith("social_account.")) {
    return {
      social_account: {
        id: data["socialAccountId"] ?? null,
        platform: data["platform"] ?? null,
      },
      event: data,
    };
  }
  if (type.startsWith("comment.")) {
    return {
      comment: {
        id: data["commentId"] ?? null,
        threadId: data["threadId"] ?? null,
        postId: data["postId"] ?? null,
        socialAccountId: data["socialAccountId"] ?? null,
      },
      event: data,
    };
  }
  if (type.startsWith("message.")) {
    return {
      message: {
        id: data["messageId"] ?? null,
        conversationId: data["conversationId"] ?? null,
        socialAccountId: data["socialAccountId"] ?? null,
      },
      event: data,
    };
  }
  if (type.startsWith("review.")) {
    return {
      review: {
        id: data["reviewId"] ?? null,
        threadId: data["threadId"] ?? null,
        socialAccountId: data["socialAccountId"] ?? null,
      },
      event: data,
    };
  }
  if (type.startsWith("boost.")) {
    return {
      boost: {
        id: data["boostId"] ?? null,
        postId: data["postId"] ?? null,
        adAccountId: data["adAccountId"] ?? null,
        committed: data["committed"] ?? null,
        currency: data["currency"] ?? null,
        state: data["state"] ?? null,
        reason: data["reason"] ?? null,
      },
      event: data,
    };
  }
  return { event: data };
};
