import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { SecretId } from "peal-domain-webhooks/Endpoint/Secret";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import {
  deterministicEventUuid,
  posthogSessionHeader,
} from "../src/ProductAnalytics/Correlation.ts";
import {
  eventForNotice,
  eventForSettledRound,
  eventsForAuditedCommand,
  eventsForWebhookFact,
} from "../src/ProductAnalytics/DomainEvents.ts";
import { PostHogProductAnalytics } from "../src/ProductAnalytics/PostHogProductAnalytics.ts";
import { workspaceSubject } from "../src/ProductAnalytics/ProductEvent.ts";
import { browser, signUp } from "./accounts.ts";
import { type Answer, fakeHttp, type Received } from "./fakeHttp.ts";
import { ports } from "./support.ts";

const consentedSessionId = "0194b8c0-aaaa-7bbb-8ccc-0123456789de";

const fakePostHog = (request: Received): Answer => {
  if (request.path === "/i/v1/analytics/events") {
    const batch = (request.body as { batch: ReadonlyArray<{ uuid: string }> }).batch;
    return {
      status: 200,
      body: { results: Object.fromEntries(batch.map(({ uuid }) => [uuid, { result: "ok" }])) },
    };
  }
  return { status: 404, body: { detail: "not found" } };
};

interface CapturedPostHogEvent {
  readonly event: string;
  readonly distinct_id: string;
  readonly uuid?: string;
  readonly properties: Schema.JsonObject;
}

const capturedEvents = (received: ReadonlyArray<Received>) =>
  received
    .filter((request) => request.path === "/i/v1/analytics/events")
    .flatMap((request) => (request.body as { batch: ReadonlyArray<CapturedPostHogEvent> }).batch);

describe("Domain product analytics instrumentation", () => {
  it("maps audited member commands, rejections, and billing limits with deterministic deduplication", () => {
    const wsId = "ws_synthetic_01";
    const usrId = "usr_synthetic_01";

    const created = eventsForAuditedCommand({
      action: "access.createWorkspace",
      succeeded: true,
      reason: null,
      workspaceId: wsId,
      actorKind: "user",
      userId: usrId,
      surface: "web",
      sessionId: consentedSessionId,
      commandId: "cmd-ws-1",
      eventId: "entry-1",
    });
    assert.strictEqual(created.events.length, 1);
    assert.strictEqual(created.events[0]?.name, "workspace_created");
    assert.strictEqual(created.events[0]?.distinctId, usrId);
    assert.strictEqual(created.events[0]?.sessionId, consentedSessionId);
    assert.strictEqual(created.groups.length, 1);
    assert.strictEqual(created.groups[0]?.groupType, "workspace");
    assert.strictEqual(created.groups[0]?.groupKey, wsId);

    // Billing limit rejection emits both domain_command_rejected and billing_limit_reached.
    const rejected = eventsForAuditedCommand({
      action: "socialAccounts.connectAccount",
      succeeded: false,
      reason: "NoPlace",
      workspaceId: wsId,
      actorKind: "api_key",
      userId: undefined,
      surface: "api",
      sessionId: undefined,
      commandId: "cmd-limit-1",
      eventId: "entry-2",
    });
    assert.deepStrictEqual(
      rejected.events.map((e) => e.name),
      ["domain_command_rejected", "billing_limit_reached"],
    );
    assert.strictEqual(rejected.events[0]?.distinctId, workspaceSubject(wsId));
    assert.strictEqual(rejected.events[0]?.properties["reason"], "NoPlace");

    // Actual MemberApi action names map to canonical lifecycle events (not generic domain_command_executed).
    const lifecycleCases = [
      ["access.invite", "member_invited"],
      ["access.createKey", "api_key_created"],
      ["access.revokeKey", "api_key_revoked"],
      ["publishing.sendPost", "post_created"],
      ["assistant.requestGeneration", "assistant_generation_completed"],
    ] as const;
    for (const [action, expected] of lifecycleCases) {
      const result = eventsForAuditedCommand({
        action,
        succeeded: true,
        reason: null,
        workspaceId: wsId,
        actorKind: "user",
        userId: usrId,
        surface: "web",
        sessionId: undefined,
        commandId: `cmd-${action}`,
        eventId: `entry-${action}`,
      });
      assert.strictEqual(result.events[0]?.name, expected, action);
    }
  });

  it("maps cross-domain webhook facts, settled rounds, and notices without leaking free text", () => {
    const wsId = "ws_synthetic_02";
    const connected = eventsForWebhookFact({
      eventId: "sa:1",
      workspaceId: wsId,
      type: "social_account.connected",
      data: { platform: "bluesky", reconnected: false, handle: "@should.never.appear" },
    });
    assert.strictEqual(connected.length, 1);
    assert.strictEqual(connected[0]?.name, "social_account_connected");
    assert.strictEqual(connected[0]?.properties["platform"], "bluesky");
    assert.strictEqual("handle" in (connected[0]?.properties ?? {}), false);

    const mediaReady = eventsForWebhookFact({
      eventId: "med:1",
      workspaceId: wsId,
      type: "media.ready",
      data: { contentType: "image/png" },
    });
    assert.strictEqual(mediaReady[0]?.name, "media_uploaded");
    assert.strictEqual(mediaReady[0]?.properties["media_kind"], "image");

    const inboxReply = eventsForWebhookFact({
      // Real Meta/Instagram delivery keys exceed 120 chars and include `#`; hashed into uuid, never sent raw.
      eventId: `Inbox/MessageDelivery/acc_synthetic_01/${"aWdfZAG06synthetic".repeat(8)}#2/end/1`,
      workspaceId: wsId,
      type: "message.sent",
      data: {},
    });
    assert.strictEqual(inboxReply.length, 1);
    assert.strictEqual(inboxReply[0]?.name, "inbox_reply_sent");
    assert.strictEqual(inboxReply[0]?.properties["kind"], "message_sent");

    const notice = eventForNotice({
      noticeId: "billing:AllowanceReached:evt-1:ws_synthetic_02",
      workspaceId: wsId,
      kind: {
        _tag: "AllowanceReached",
        meter: "posts",
        allowed: 100,
        resetsAt: "2026-12-01T00:00:00Z" as never,
      },
    });
    assert.isTrue(Option.isSome(notice));
    if (Option.isSome(notice)) {
      assert.strictEqual(notice.value.name, "billing_limit_reached");
      assert.strictEqual(notice.value.properties["meter"], "posts");
      assert.strictEqual(notice.value.properties["allowed"], 100);
    }

    const failedRound = eventForSettledRound(
      {
        eventId: "pub:99",
        workspaceId: WorkspaceId.make(wsId),
        postId: PostId.make("post_synthetic_99"),
        targetId: "tgt_synthetic_99" as never,
        socialAccountId: "sa_synthetic_99" as never,
        occurredAt: "2026-12-06T00:00:00Z" as never,
        parts: { count: 1, live: 0 },
        round: 1,
        settlement: { _tag: "Failed", reason: "tokenExpired", code: null },
      },
      "linkedin",
    );
    assert.isTrue(Option.isSome(failedRound));
    if (Option.isSome(failedRound)) {
      assert.strictEqual(failedRound.value.name, "post_publish_failed");
      assert.strictEqual(failedRound.value.properties["platform"], "linkedin");
      assert.strictEqual(failedRound.value.properties["reason"], "tokenExpired");
    }
  });

  it.live(
    "emits correlated PostHog events end-to-end across sign-up, workspace creation, webhooks, and publishing with consented $session_id",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const captured: Array<CapturedPostHogEvent> = [];

        const liveAnalytics = PostHogProductAnalytics({
          key: Redacted.make("phc_synthetic"),
          host: api.url,
          environment: "test",
          service: "peal-api",
          excluded: new Set(),
          erasure: Option.none(),
        }).pipe(Layer.provide(FetchHttpClient.layer));

        const host = pealInMemory({ productAnalytics: liveAnalytics });
        const served = servePeal(host).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
              }),
            ),
          ),
        );

        let userId = "";
        const workspaceId = WorkspaceId.make("ws-pa-domain-e2e");

        yield* Effect.gen(function* () {
          const owner = yield* signUp("owner-pa-domain");
          userId = owner.userId;

          const consentedHeaders = Headers.fromInput({
            ...browser(owner),
            [posthogSessionHeader]: consentedSessionId,
          });
          const access = yield* AccessApi.Client;
          yield* access
            .CreateWorkspace(
              {
                workspaceId,
                name: "Synthetic Workspace Name Must Never Leak",
                slug: Slug.make("ws-pa-domain-e2e"),
              },
              { headers: consentedHeaders, consistency: "strong" },
            )
            .pipe(Effect.orDie);

          const wsHeaders = Headers.fromInput({
            ...browser(owner, workspaceId),
            [posthogSessionHeader]: consentedSessionId,
          });

          const webhooks = yield* WebhooksApi.Client;
          yield* webhooks
            .CreateEndpoint(
              {
                endpointId: EndpointId.make("ep-pa-domain-1"),
                workspaceId,
                url: "https://receiver.fake.invalid/synthetic-secret?token=abc",
                description: "Secret label",
                eventTypes: ["post.published"],
                socialAccountIds: [],
                enabled: true,
                secretId: SecretId.make("sec-pa-domain-1"),
                headers: null,
              },
              { headers: wsHeaders, consistency: "strong" },
            )
            .pipe(Effect.orDie);

          // Trigger a deterministic domain rejection (creating a post with duplicate id later, or duplicate endpoint).
          const rejected = yield* webhooks
            .CreateEndpoint(
              {
                endpointId: EndpointId.make("ep-pa-domain-1"),
                workspaceId,
                url: "https://receiver.fake.invalid/synthetic-secret?token=abc",
                description: "Duplicate endpoint",
                eventTypes: ["post.published"],
                socialAccountIds: [],
                enabled: true,
                secretId: SecretId.make("sec-pa-domain-2"),
                headers: null,
              },
              { headers: wsHeaders },
            )
            .pipe(Effect.exit);
          assert.strictEqual(rejected._tag, "Failure");

          // Verify PublishingApi command is also audited and captured.
          const publishing = yield* PublishingApi.Client;
          const postId = PostId.make("post-pa-domain-1");
          yield* publishing
            .CreatePost(
              {
                workspaceId,
                postId,
                content: {
                  parts: [
                    {
                      text: "Private draft content must never reach PostHog",
                      media: [],
                      delaySeconds: 0,
                    },
                  ],
                },
                targets: [],
              },
              { headers: wsHeaders, consistency: "strong" },
            )
            .pipe(Effect.orDie);

          // Allow async NewAccounts fork (`user_signed_up`) to enqueue before scope closes.
          yield* Effect.sleep("50 millis");
        }).pipe(Effect.provide(served));

        // Scope closed: PostHogProductAnalytics flushed all queued batches to fakePostHog!
        captured.push(...capturedEvents(api.received));
        const names = captured.map((e) => e["event"]);

        assert.include(names, "user_signed_up");
        assert.include(names, "workspace_created");
        assert.include(names, "$groupidentify");
        assert.include(names, "webhook_endpoint_created");
        assert.include(names, "domain_command_rejected");
        assert.include(names, "post_created");

        // Verify exact correlation spine on workspace_created.
        const wsCreated = captured.find((e) => e.event === "workspace_created");
        assert.isDefined(wsCreated);
        assert.strictEqual(wsCreated.distinct_id, userId);
        const wsProps = wsCreated.properties;
        assert.strictEqual(wsProps["$session_id"], consentedSessionId);
        assert.strictEqual(wsProps["workspace_id"], workspaceId);
        assert.strictEqual(wsProps["billing_account_id"], workspaceId);
        assert.strictEqual(wsProps["surface"], "web");
        assert.strictEqual(wsProps["$geoip_disable"], true);

        // Verify user_signed_up uses deterministic UUID and carries surface.
        const signedUp = captured.find((e) => e.event === "user_signed_up");
        assert.isDefined(signedUp);
        assert.strictEqual(signedUp.distinct_id, userId);
        assert.strictEqual(signedUp.properties["surface"], "web");
        const expectedUuid = yield* deterministicEventUuid(`signup:${userId}`);
        assert.strictEqual(signedUp.uuid, expectedUuid);

        // Zero PII / user content anywhere across all captured PostHog payloads!
        const serialized = JSON.stringify(captured);
        assert.isFalse(serialized.includes("Synthetic Workspace Name Must Never Leak"));
        assert.isFalse(serialized.includes("Private draft content must never reach PostHog"));
        assert.isFalse(serialized.includes("receiver.fake.invalid"));
        assert.isFalse(serialized.includes("token=abc"));
        assert.isFalse(serialized.includes("Secret label"));
      }),
  );
});
