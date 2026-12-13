import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { Objects, Order } from "peal-domain-ads/Boost/BoostState";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { NetworkUnavailable } from "peal-domain-ads/Placement/NetworkErrors";

/** The post a boost's ad shows, as its platform names it. */
export interface Promoted {
  readonly platform: "facebook" | "instagram";
  /** The platform's id of the post's first part (a Page post's `<page>_<post>`, an Instagram media's id). */
  readonly platformPostId: string;
  /** The account's id at the platform: the Page, or the Instagram professional account. */
  readonly platformAccountId: string;
}

/**
 * What a network's adapter makes a boost's objects from: the order as it
 * was asked (budget, run, targeting, who benefits and who pays for an
 * audience in the EU), the objects made so far, and the post the ad shows.
 * Read from the ads model's `Placing` view when an object is made, never
 * carried in the saga's history. `post` is null when publishing no longer
 * says what it is: the ad is then refused, nothing sent.
 */
export interface Placed {
  readonly order: Order;
  readonly objects: Objects;
  /** Peal boosts no special ad category: the order holds none but `none`. */
  readonly specialAdCategory: "none";
  readonly post: Promoted | null;
}

/**
 * The post a boost promotes, as publishing and the social accounts have it
 * now (the server implements it over their in-process clients and the
 * token vault, `PromotedPostsLive`). Null when the post is not one an ad
 * can name.
 */
export class PromotedPosts extends Context.Service<
  PromotedPosts,
  { readonly of: (order: Order) => Effect.Effect<Promoted | null, NetworkUnavailable> }
>()("Peal/Ads/PromotedPosts") {}

/** No publishing to ask: every ad is refused, nothing sent (a host without publishing, the fake network's tests). */
export const NoPromotedPosts = Layer.succeed(
  PromotedPosts,
  PromotedPosts.of({ of: () => Effect.succeed(null) }),
);

type Internal = typeof AdsInternalApi.Client.Service;

/**
 * The port that gives a network's adapter the `Placing` view's content for
 * a boost. It is part of what hosts the ads model, so the model's client
 * cannot be built before it: it waits for the client, which
 * {@link fillPlacings} hands it once the model is up, in the same build
 * (the publishing host's `OutgoingReader` pattern). A boost the view does
 * not hold yet (a lagging read) is unavailable for now: the placement
 * tries again, nothing sent.
 */
export class Placings extends Context.Service<
  Placings,
  {
    readonly of: (boostId: BoostId) => Effect.Effect<Placed, NetworkUnavailable>;
    readonly fill: (internal: Internal) => Effect.Effect<void>;
  }
>()("Peal/Ads/Placings") {}

const notYet = NetworkUnavailable.make({ code: "boostNotReadable", retryAfterMillis: null });

/** An empty port: one per build, as Layers are shared by reference. */
export const PlacingsSlot = Layer.effect(
  Placings,
  Effect.gen(function* () {
    const promoted = yield* PromotedPosts;
    const client = yield* Deferred.make<Internal>();

    return Placings.of({
      of: (boostId) =>
        Effect.gen(function* () {
          const internal = yield* Deferred.await(client);
          const state = yield* internal.Placing.get(boostId, { atLeast: [] }).pipe(
            Effect.mapError(() => notYet),
          );
          if (state === null || state._tag !== "Asked") return yield* notYet;
          const post = yield* promoted.of(state.order);

          const placed: Placed = {
            order: state.order,
            objects: state.objects,
            specialAdCategory: "none",
            post,
          };
          return placed;
        }),
      fill: (internal) => Deferred.succeed(client, internal).pipe(Effect.asVoid),
    });
  }),
);

/** Hands the port the ads model's internal client. */
export const fillPlacings = Layer.effectDiscard(
  Effect.gen(function* () {
    const placings = yield* Placings;
    const ads = yield* AdsInternalApi.Client;
    yield* placings.fill(ads);
  }),
);
