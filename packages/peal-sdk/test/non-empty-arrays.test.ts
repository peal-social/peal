import { describe, expect, it } from "vitest";

import type {
  NewConnectLink,
  NewWebhook,
  WebhookEventName,
} from "../src/index.ts";

// A list the API takes with one entry at least is typed as an array of any
// length, so a caller passes one entry, three or a variable.
// `peal-sdk:typecheck` holds this file to it.

type Accepts<T, V> = [V] extends [T] ? true : false;

const oneEventType = {
  url: "https://example.com/peal",
  eventTypes: ["post.published"],
} satisfies NewWebhook;

const threeEventTypes = {
  url: "https://example.com/peal",
  eventTypes: ["post.published", "post.failed", "media.ready"],
} satisfies NewWebhook;

const anyNumberOfEventTypes: Accepts<
  NewWebhook["eventTypes"],
  WebhookEventName[]
> = true;

const refusesUnknownEventType: Accepts<
  NewWebhook["eventTypes"],
  ["post.synthetic"]
> = false;

const onePlatform = { platforms: ["mastodon"] } satisfies NewConnectLink;

describe("a list of one entry at least", () => {
  it("takes one entry, three or an array of any length", () => {
    expect(oneEventType.eventTypes).toHaveLength(1);
    expect(threeEventTypes.eventTypes).toHaveLength(3);
    expect(onePlatform.platforms).toHaveLength(1);
    expect(anyNumberOfEventTypes).toBe(true);
  });

  it("takes only the event types the API knows", () => {
    expect(refusesUnknownEventType).toBe(false);
  });
});
