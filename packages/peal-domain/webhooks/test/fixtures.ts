import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { Delivery } from "../src/Delivery/Delivery.aggregate.ts";
import { deliveryIdOf } from "../src/Delivery/Delivery.id.ts";
import { MemoryDeliveryIndex } from "../src/Delivery/DeliveryIndex.ts";
import { EndpointCreated } from "../src/Endpoint/CreateEndpoint.command.ts";
import { Endpoint } from "../src/Endpoint/Endpoint.aggregate.ts";
import { EndpointId } from "../src/Endpoint/Endpoint.id.ts";
import { EndpointListed } from "../src/Endpoint/EndpointListed.event.ts";
import { HeaderSetId } from "../src/Endpoint/Headers.ts";
import type { Listing } from "../src/Endpoint/Listing.ts";
import { Roster } from "../src/Endpoint/Roster.aggregate.ts";
import { SecretId } from "../src/Endpoint/Secret.ts";
import { Url } from "../src/Endpoint/Url.ts";
import type { SubscribableType, Told } from "../src/Event/Catalogue.ts";
import { Event } from "../src/Event/Event.aggregate.ts";
import { EventId } from "../src/Event/Event.id.ts";
import { PublishEvent } from "../src/Event/PublishEvent.command.ts";
import { Receivers } from "../src/Receivers.external.ts";
import { Secrets } from "../src/Secrets.external.ts";
import { Webhooks, WebhooksHandlers } from "../src/Webhooks.model.ts";

// Synthetic ids, addresses and handles only: no secret ever reaches the model.

/** What the endpoints' trouble told the members, in order: read it right after a story, emptied by none. */
export const told: Array<Fact> = [];

export const story = Story.make(Webhooks, {
  layer: WebhooksHandlers.pipe(
    Layer.provide(MemoryDeliveryIndex),
    Layer.provide(
      Layer.succeed(
        Announcements,
        Announcements.of({ announce: (fact) => Effect.sync(() => void told.push(fact)) }),
      ),
    ),
  ),
  stub: [Receivers, Secrets],
});

export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const roster = Roster.ref(ws);

export const ep1 = EndpointId.make("ep-1");
export const ep2 = EndpointId.make("ep-2");
export const endpoint1 = Endpoint.ref(ep1);
export const endpoint2 = Endpoint.ref(ep2);

export const url1 = Url.make("https://receiver.example/hooks?token=synthetic");
export const url2 = Url.make("https://other.example/hooks");
export const secret1 = SecretId.make("secret-1");
export const secret2 = SecretId.make("secret-2");
export const secret3 = SecretId.make("secret-3");
export const headers1 = HeaderSetId.make("headers-1");

export const mastodon = SocialAccountId.make("social-account-mastodon");
export const bluesky = SocialAccountId.make("social-account-bluesky");
export const postId = PostId.make("post-1");

export const at = (iso: string) => DateTime.makeUnsafe(iso);
export const t0 = "2026-11-30T09:00:00.000Z";

export const manager = ["webhooks:read", "webhooks:manage"];
export const reader = ["webhooks:read"];
export const as = (permissions: ReadonlyArray<string>, workspaceId: string = ws) =>
  Story.provide(CurrentActor, member(workspaceId, permissions));

/** An endpoint as it is listed, enabled, hearing posts published and failed. */
export const listing = (overrides: Partial<Listing> = {}): Listing => ({
  endpointId: ep1,
  url: url1,
  description: "Synthetic receiver",
  eventTypes: ["post.published", "post.failed"],
  socialAccountIds: [],
  headerNames: [],
  status: { _tag: "Enabled" },
  createdAt: at(t0),
  updatedAt: at(t0),
  ...overrides,
});

/** An endpoint created, and the roster listing it: what `Registration` records. */
export const registered = (
  l: Listing = listing(),
  headers: { setId: HeaderSetId; names: ReadonlyArray<string>; origin: string } | null = null,
) =>
  [
    Story.given(
      Endpoint.ref(l.endpointId),
      EndpointCreated.make({
        workspaceId: ws,
        listing: l,
        secret: { current: secret1, previous: null },
        headers,
      }),
    ),
    Story.given(roster, EndpointListed.make({ endpointId: l.endpointId, listing: l })),
  ] as const;

export const evt1 = EventId.make("Post/post-1:7");
export const event1 = Event.ref(evt1);
export const delivery1 = Delivery.ref(deliveryIdOf(evt1, ep1));
export const deliveryId1 = deliveryIdOf(evt1, ep1);

/** A post published on Mastodon, as publishing's policy would tell it. */
export const published: Told = {
  type: "post.published",
  data: {
    postId,
    socialAccountId: mastodon,
    platform: "mastodon",
    targetId: PostTargetId.make("target-1"),
    parts: { count: 1, live: 1 },
    round: 1,
    permalink: "https://social.example/@peal/1",
    publishedAt: at(t0),
  },
};

export const publish = (
  payload: Told = published,
  socialAccountIds: ReadonlyArray<SocialAccountId> | null = [mastodon],
  eventId = evt1,
) =>
  PublishEvent.make({
    eventId,
    workspaceId: ws,
    occurredAt: at(t0),
    resourceId: postId,
    socialAccountIds,
    payload,
  });

export const types = (...list: ReadonlyArray<SubscribableType>) => list;
