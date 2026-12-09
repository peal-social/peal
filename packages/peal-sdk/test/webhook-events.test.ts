import { describe, expect, it } from "vitest";

import type {
  AnyWebhookEvent,
  PostPublishedWebhookEvent,
  WebhookEvent,
  WebhookEventOf,
} from "../src/index.ts";

// An event is typed by its `type`, so a test of it narrows `data`, and a
// type this SDK does not list is read through `AnyWebhookEvent`.
// `peal-sdk:typecheck` holds this file to it: each `@ts-expect-error` is a
// read the types refuse, and each constant's type says what they accept.
// The narrowing is written with `if`, the same narrowing a `switch` on
// `type` gives, since the repository's lint wants a `switch` over a union to
// list every case.

type Accepts<T, V> = [V] extends [T] ? true : false;

/** What a receiver reads from an event, narrowed on its type. */
const summaryOf = (event: WebhookEvent): string => {
  if (event.type === "post.published") {
    const permalink: string | null = event.data.permalink;
    const live: number = event.data.parts.live;
    // @ts-expect-error a post.published event has no contentType
    const contentType: unknown = event.data.contentType;

    return `${event.type} ${permalink ?? "none"} ${live} ${String(contentType)}`;
  }

  if (event.type === "media.ready") {
    const contentType: string = event.data.contentType;
    // @ts-expect-error a known event's data is not loose
    const nope: unknown = event.data.nope;

    return `${event.type} ${contentType} ${String(nope)}`;
  }

  if (event.type === "webhook.test") {
    const endpointId: string = event.data.endpointId;

    return `${event.type} ${endpointId}`;
  }

  if (event.type === "boost.started") {
    const kind: "total" | "daily" = event.data.budget.kind;

    return `${event.type} ${kind}`;
  }

  const other: AnyWebhookEvent = event;

  return other.type;
};

/** The same with every type of a narrower union handled: what is left still reads as the loose view. */
const narrowSummaryOf = (
  event: WebhookEventOf<"post.published" | "media.ready">
): string => {
  if (event.type === "post.published") {
    return event.data.postId;
  }

  if (event.type === "media.ready") {
    return event.data.mediaId;
  }

  const other: AnyWebhookEvent = event;

  return other.type;
};

/** Any event, as the loose view reads it. */
const typeOf = (event: WebhookEvent): string => {
  const all: AnyWebhookEvent = event;

  return all.type;
};

const everyEventFitsTheLooseView: Accepts<AnyWebhookEvent, WebhookEvent> = true;

const aLaterOptionalFieldFits: Accepts<
  AnyWebhookEvent,
  PostPublishedWebhookEvent & {
    data: { readonly addedLater?: string };
  }
> = true;

const pickedByType: Accepts<
  PostPublishedWebhookEvent,
  WebhookEventOf<"post.published">
> = true;

const refusesAnUnknownType: Accepts<WebhookEvent["type"], "post.made_up"> =
  false;

const published = {
  data: {
    parts: { count: 1, live: 1 },
    permalink: "https://social.example/@synthetic/1",
    platform: "mastodon",
    postId: "post_synthetic",
    publishedAt: "2026-12-08T12:00:00.000Z",
    round: 1,
    socialAccountId: "social_account_synthetic",
    targetId: "target_synthetic",
    workspaceId: "ws_synthetic",
  },
  id: "evt_synthetic_1",
  timestamp: "2026-12-08T12:00:00.000Z",
  type: "post.published",
  version: 1,
  workspaceExternalId: null,
} satisfies PostPublishedWebhookEvent;

describe("a webhook event's type", () => {
  it("narrows its data, and leaves the loose view for any other", () => {
    expect(everyEventFitsTheLooseView).toBe(true);
    expect(aLaterOptionalFieldFits).toBe(true);
    expect(pickedByType).toBe(true);
    expect(refusesAnUnknownType).toBe(false);
    expect(summaryOf(published)).toBe(
      "post.published https://social.example/@synthetic/1 1 undefined"
    );
    expect(narrowSummaryOf(published)).toBe("post_synthetic");
    expect(typeOf(published)).toBe("post.published");
  });
});
