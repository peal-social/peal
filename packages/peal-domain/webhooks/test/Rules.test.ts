import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { statusAfter } from "../src/Delivery/Attempt.ts";
import { areAllowed, isAllowedName } from "../src/Endpoint/Headers.ts";
import { wants } from "../src/Endpoint/Listing.ts";
import { rotated, SecretId, signingAt } from "../src/Endpoint/Secret.ts";
import { hostOf, originOf, parseUrl, Url } from "../src/Endpoint/Url.ts";
import { bodyOf } from "../src/Event/Body.ts";
import { Payload, Subscribable, SubscribableType } from "../src/Event/Catalogue.ts";
import { EventId } from "../src/Event/Event.id.ts";
import { sampleOf } from "../src/Event/Samples.ts";
import { maxAttempts, retryDelays } from "../src/Limits.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

describe("an endpoint's address", () => {
  it("is kept as given, without its fragment", () => {
    expect(parseUrl("https://receiver.example/hooks?token=synthetic#part")).toEqual({
      _tag: "Url",
      url: "https://receiver.example/hooks?token=synthetic",
    });
  });

  it("is HTTPS on the default port, without credentials, 2,048 characters at most", () => {
    expect(parseUrl("https://receiver.example:443/hooks")).toEqual({ _tag: "Url", url: "https://receiver.example/hooks" });
    expect(parseUrl("http://receiver.example/")).toEqual({ _tag: "Refused", problem: "notHttps" });
    expect(parseUrl("https://receiver.example:8443/")).toEqual({ _tag: "Refused", problem: "notHttps" });
    expect(parseUrl("https://synthetic@receiver.example/")).toEqual({ _tag: "Refused", problem: "credentials" });
    expect(parseUrl("receiver.example")).toEqual({ _tag: "Refused", problem: "malformed" });
    expect(parseUrl(`https://receiver.example/${"a".repeat(2030)}`)).toEqual({ _tag: "Refused", problem: "tooLong" });
  });

  it("names its host and origin only", () => {
    const url = Url.make("https://receiver.example/hooks?token=synthetic");
    expect(hostOf(url)).toBe("receiver.example");
    expect(originOf(url)).toBe("https://receiver.example");
  });
});

describe("an endpoint's headers", () => {
  it("never replace one of Peal's", () => {
    for (const name of ["Host", "content-type", "Content-Encoding", "Webhook-Signature", "User-Agent", "Cookie", "TE", "Transfer-Encoding", "Expect", "Accept-Encoding"]) {
      expect(isAllowedName(name)).toBe(false);
    }
    for (const name of ["X-Gateway-Token", "Authorization", "x-route"]) expect(isAllowedName(name)).toBe(true);
  });

  it("are tokens, five at most, each named once whatever its case", () => {
    expect(isAllowedName("Bad Name")).toBe(false);
    expect(isAllowedName("x".repeat(65))).toBe(false);
    expect(areAllowed(["a", "b", "c", "d", "e"])).toBe(true);
    expect(areAllowed(["a", "b", "c", "d", "e", "f"])).toBe(false);
    expect(areAllowed(["X-A", "x-a"])).toBe(false);
  });
});

describe("the signing secrets", () => {
  const first = SecretId.make("secret-1");
  const second = SecretId.make("secret-2");

  it("a rotated secret signs beside the new one for 24 hours, then no more", () => {
    const secret = rotated({ current: first, previous: null }, second, at("2026-11-30T09:00:00Z"));
    expect(signingAt(secret, at("2026-12-01T08:59:59Z"))).toEqual([second, first]);
    expect(signingAt(secret, at("2026-12-01T09:00:00Z"))).toEqual([second]);
  });
});

describe("the retry schedule", () => {
  it("makes 8 attempts over about a day", () => {
    expect(maxAttempts).toBe(8);
    const total = retryDelays.reduce((sum, delay) => Duration.sum(sum, delay), Duration.zero);
    expect(Duration.toHours(total)).toBeCloseTo(23.6, 1);
  });

  it("succeeds on any 2xx, fails at once on 410, and for good after the last attempt", () => {
    const now = at("2026-11-30T09:00:00Z");
    expect(statusAfter(1, now, { _tag: "Answered", status: 299, excerpt: null })._tag).toBe("Succeeded");
    expect(statusAfter(1, now, { _tag: "Answered", status: 410, excerpt: null })).toEqual({ _tag: "Failed", at: now, reason: "gone" });
    expect(statusAfter(1, now, { _tag: "Answered", status: 301, excerpt: null })).toEqual({
      _tag: "Pending",
      nextAttemptAt: at("2026-11-30T09:00:05Z"),
      retryInMillis: 5000,
    });
    expect(statusAfter(8, now, { _tag: "Unanswered", reason: "refused" })).toEqual({ _tag: "Failed", at: now, reason: "exhausted" });
  });
});

describe("the catalogue", () => {
  it("lists every subscribable type once, in the order of their schemas", () => {
    expect(Subscribable.map((schema) => schema.fields.type.literal)).toEqual(SubscribableType.literals);
  });

  it("keeps the names of the old catalogue, with `social_account.*` for what it called `channel.*`", () => {
    expect(SubscribableType.literals.filter((type) => type.startsWith("social_account."))).toEqual([
      "social_account.connected",
      "social_account.disconnected",
      "social_account.reconnect_needed",
      "social_account.disabled",
      "social_account.enabled",
      "social_account.expiring",
    ]);
    expect(SubscribableType.literals).toHaveLength(38);
  });

  it("has a sample of every type that decodes as its payload", () => {
    for (const type of SubscribableType.literals) {
      const sample = sampleOf(type, at("2026-11-30T09:00:00Z"));
      expect(sample.type).toBe(type);
      expect(Schema.is(Payload)(sample)).toBe(true);
    }
  });

  it("an endpoint hears what it subscribes to, about its social accounts, while enabled; never a test", () => {
    const enabled = { status: { _tag: "Enabled" as const }, eventTypes: ["post.failed" as const], socialAccountIds: [SocialAccountId.make("a-1")] };
    expect(wants(enabled, "post.failed", ["a-1", "a-2"])).toBe(true);
    expect(wants(enabled, "post.failed", null)).toBe(true);
    expect(wants(enabled, "post.failed", [])).toBe(false);
    expect(wants(enabled, "post.failed", ["a-2"])).toBe(false);
    expect(wants(enabled, "post.published", ["a-1"])).toBe(false);
    expect(wants(enabled, "webhook.test", null)).toBe(false);
    expect(wants({ ...enabled, status: { _tag: "Disabled", reason: "manual", at: at("2026-11-30T09:00:00Z") } }, "post.failed", null)).toBe(false);
  });
});

describe("a body", () => {
  it("is the same text every time, with the workspace in its data", () => {
    const event = {
      eventId: EventId.make("Post/post-1:7"),
      workspaceId: WorkspaceId.make("ws-1"),
      occurredAt: at("2026-11-30T09:00:00Z"),
      payload: sampleOf("post.unscheduled", at("2026-11-30T09:00:00Z")),
      sample: false,
    };
    expect(bodyOf(event)).toBe(
      '{"type":"post.unscheduled","data":{"workspaceId":"ws-1","postId":"00000000-0000-4000-8000-000000000001"},"id":"Post/post-1:7","timestamp":"2026-11-30T09:00:00.000Z","version":1,"workspaceExternalId":null}',
    );
    expect(bodyOf({ ...event, sample: true }).endsWith(',"sample":true}')).toBe(true);
    expect(bodyOf(event)).toBe(bodyOf(event));
  });
});
