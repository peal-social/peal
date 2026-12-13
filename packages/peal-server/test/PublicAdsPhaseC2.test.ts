import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId, networkOf } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { sha256Hex } from "../src/Ads/AudienceHashing.ts";
import { vaultKeyOf } from "../src/Ads/ConnectionTokens.ts";
import { FakeNetwork } from "../src/Ads/FakeNetwork.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

const served = () => {
  const stores = MemoryStores;
  const outside = outsideInMemory();
  const host = hostPeal(
    Domain.InMemory,
    stores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outside,
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, stores, outside, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const setupWorkspace = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(`ads-c2-${name}`);
    const workspaceId = WorkspaceId.make(`ws-ads-c2-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic C2 workspace", slug: slugOf(`ads-c2-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const apiKey = yield* secretOf(owner, workspaceId, [
      "ads:read",
      "ads:manage",
      "ads:spend",
      "webhooks:read",
    ]);
    const readKey = yield* secretOf(owner, workspaceId, ["ads:read", "webhooks:read"]);

    return {
      owner,
      workspaceId,
      ownerBrowser: { ...browser(owner, workspaceId), origin },
      key: { authorization: `Bearer ${apiKey}` },
      readKey: { authorization: `Bearer ${readKey}` },
    };
  });

const connectAccount = (options: {
  readonly workspaceId: WorkspaceId;
  readonly networkAccountId: NetworkAccountId;
  readonly connectedBy: UserId;
}) =>
  Effect.gen(function* () {
    const adsInternal = yield* AdsInternalApi.Client;
    const vault = yield* TokenVault;
    const adAccountId = adAccountIdOf(options.workspaceId, options.networkAccountId);
    const connectionId = ConnectionId.make(
      `conn-${options.workspaceId}-${options.networkAccountId.replace(":", "-")}`,
    );
    const network = networkOf(options.networkAccountId);
    yield* vault
      .save(
        vaultKeyOf(connectionId),
        network === "meta" ? "facebook" : "youtube",
        { accessToken: "synthetic-ads-token", refreshToken: null },
        "signIn",
      )
      .pipe(Effect.orDie);
    yield* adsInternal
      .RecordSignIn(
        { connectionId, workspaceId: options.workspaceId, network, userId: options.connectedBy },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* adsInternal
      .ConnectAdAccount(
        {
          adAccountId,
          connectionId,
          connectedBy: options.connectedBy,
          name: "Synthetic Meta C2",
          currency: Currency.make("EUR"),
          timeZone: TimeZone.make("Europe/Paris"),
          status: "active",
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const index = yield* AccountIndex;
    yield* index.reaching(options.networkAccountId).pipe(
      Effect.repeat({
        schedule: Schedule.spaced("20 millis"),
        until: (rows) => rows.some((r) => r.adAccountId === adAccountId),
        times: 100,
      }),
      Effect.orDie,
    );

    return adAccountId;
  });

const futureIso = (days: number) =>
  DateTime.formatIso(DateTime.add(DateTime.nowUnsafe(), { days }));

describe("Phase C2 — Lead Gen, Messaging/Call Ads, Tracking Tags & Conversions API", () => {
  it.live(
    "manages lead forms, test leads, CRM status updates, and exposes lead.received webhook",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, key, readKey } = yield* setupWorkspace("leads");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:8001"),
          connectedBy: owner.userId,
        });

        // Webhook catalogue exposes lead.received.
        const eventTypes = yield* call("GET", "/api/v1/webhooks/event-types", readKey);
        assert.strictEqual(eventTypes.status, 200);
        assert.isTrue(eventTypes.body.items.some((e: any) => e.type === "lead.received"));

        // Create & read lead form.
        const form = yield* call("POST", "/api/v1/ads/lead-forms", key, {
          adAccountId,
          pageId: "page-synthetic-1",
          name: "Synthetic Demo Form",
          privacyPolicyUrl: "https://example.invalid/privacy",
          questions: [
            { key: "email", type: "EMAIL" },
            { key: "full_name", type: "FULL_NAME" },
          ],
        });
        assert.strictEqual(form.status, 200, JSON.stringify(form.body));
        const formId: string = form.body.id;

        const fetched = yield* call(
          "GET",
          `/api/v1/ads/lead-forms/${formId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(fetched.status, 200);
        assert.strictEqual(fetched.body.name, "Synthetic Demo Form");

        // Create test lead (also publishes PII-free lead.received webhook).
        const lead = yield* call("POST", `/api/v1/ads/lead-forms/${formId}/test-leads`, key, {
          adAccountId,
          fields: [{ name: "email", values: ["synthetic-lead@example.invalid"] }],
        });
        assert.strictEqual(lead.status, 200, JSON.stringify(lead.body));
        assert.strictEqual(lead.body.isTest, true);
        const leadId: string = lead.body.id;

        // Update workspace CRM status & notes without storing PII.
        const patched = yield* call("PATCH", `/api/v1/ads/leads/${leadId}`, key, {
          adAccountId,
          formId,
          status: "qualified",
          notes: "Follow up next week",
        });
        assert.strictEqual(patched.status, 200);
        assert.strictEqual(patched.body.status, "qualified");

        const formLeads = yield* call(
          "GET",
          `/api/v1/ads/lead-forms/${formId}/leads?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(formLeads.status, 200);
        assert.strictEqual(formLeads.body.items.length, 1);
        assert.strictEqual(formLeads.body.items[0].status, "qualified");

        // Delete test lead & form.
        assert.strictEqual(
          (yield* call(
            "DELETE",
            `/api/v1/ads/lead-forms/${formId}/test-leads/${leadId}?adAccountId=${encodeURIComponent(adAccountId)}`,
            key,
          )).status,
          204,
        );
        assert.strictEqual(
          (yield* call(
            "DELETE",
            `/api/v1/ads/lead-forms/${formId}?adAccountId=${encodeURIComponent(adAccountId)}`,
            key,
          )).status,
          204,
        );
      }).pipe(Effect.provide(served())),
  );

  it.live("creates Click-to-Message and Click-to-Call ads under Ceiling invariants", () =>
    Effect.gen(function* () {
      const { owner, workspaceId, ownerBrowser, key } = yield* setupWorkspace("messaging");
      const adAccountId = yield* connectAccount({
        workspaceId,
        networkAccountId: NetworkAccountId.make("meta:8002"),
        connectedBy: owner.userId,
      });
      yield* call(
        "PUT",
        `/api/v1/ads/accounts/${encodeURIComponent(adAccountId)}/spending`,
        ownerBrowser,
        { ceiling: { amount: 10_000, currency: "EUR" } },
      );

      // Click-to-WhatsApp messaging ad (defaults to PAUSED).
      const msgAd = yield* call("POST", "/api/v1/ads/messaging", key, {
        adAccountId,
        name: "Synthetic WhatsApp Launch",
        channel: "whatsapp",
        whatsappPhoneNumber: "+33600000000",
        budget: { type: "lifetime", amount: 4_000 },
        currency: "EUR",
        endsAt: futureIso(5),
        targeting: { countries: ["US"], ageMin: 21, ageMax: 60 },
        creative: { headline: "Chat with us", primaryText: "Fast answers on WhatsApp" },
      });
      assert.strictEqual(msgAd.status, 200, JSON.stringify(msgAd.body));
      assert.strictEqual(msgAd.body.status, "paused");
      assert.strictEqual(msgAd.body.committed, 4_000);

      // Click-to-Call ad with activate: true.
      const callAd = yield* call("POST", "/api/v1/ads/call", key, {
        adAccountId,
        name: "Synthetic Call Campaign",
        phoneNumber: "+15550101234",
        budget: { type: "lifetime", amount: 5_000 },
        currency: "EUR",
        endsAt: futureIso(5),
        targeting: { countries: ["US"], ageMin: 21, ageMax: 60 },
        creative: { headline: "Call our desk", primaryText: "Speak with a specialist" },
        activate: true,
      });
      assert.strictEqual(callAd.status, 200, JSON.stringify(callAd.body));
      assert.strictEqual(callAd.body.status, "active");

      // Exceeding remaining ceiling (4_000 + 5_000 + 2_000 > 10_000) is refused!
      const over = yield* call("POST", "/api/v1/ads/call", key, {
        adAccountId,
        name: "Over Ceiling Call",
        phoneNumber: "+15550101234",
        budget: { type: "lifetime", amount: 2_000 },
        currency: "EUR",
        endsAt: futureIso(5),
        targeting: { countries: ["US"], ageMin: 21, ageMax: 60 },
        creative: { headline: "Blocked" },
      });
      assert.strictEqual(over.status, 409, JSON.stringify(over.body));
      assert.strictEqual(over.body._tag, "CeilingExceeded");
    }).pipe(Effect.provide(served())),
  );

  it.live(
    "manages tracking tags and forwards deduplicated, SHA-256 hashed server-side conversion events",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, key, readKey } = yield* setupWorkspace("events");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:8003"),
          connectedBy: owner.userId,
        });

        // Create, update, list tracking tags under social account.
        const tag = yield* call(
          "POST",
          "/api/v1/social-accounts/sa-synthetic-1/tracking-tags",
          key,
          {
            adAccountId,
            name: "Synthetic Web Pixel",
          },
        );
        assert.strictEqual(tag.status, 200, JSON.stringify(tag.body));
        const tagId: string = tag.body.id;

        const patchedTag = yield* call(
          "PATCH",
          `/api/v1/social-accounts/sa-synthetic-1/tracking-tags/${tagId}`,
          key,
          { adAccountId, name: "Synthetic Web Pixel v2", automaticMatchingEnabled: true },
        );
        assert.strictEqual(patchedTag.status, 200);
        assert.strictEqual(patchedTag.body.name, "Synthetic Web Pixel v2");

        // Assign tracking tag to an ad and read back.
        const assigned = yield* call("PATCH", "/api/v1/ads/ad-synthetic-9/tracking-tags", key, {
          adAccountId,
          tagIds: [tagId],
        });
        assert.strictEqual(assigned.status, 200);
        assert.deepStrictEqual(assigned.body.tagIds, [tagId]);

        const fetchedTags = yield* call(
          "GET",
          `/api/v1/ads/ad-synthetic-9/tracking-tags?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(fetchedTags.status, 200);
        assert.deepStrictEqual(fetchedTags.body.tagIds, [tagId]);

        // Forward server-side conversion events with raw PII + duplicate eventId in batch.
        const nowIso = DateTime.formatIso(DateTime.nowUnsafe());
        const sent = yield* call("POST", "/api/v1/events", key, {
          adAccountId,
          tagId,
          testEventCode: "TEST_SYNTHETIC_42",
          events: [
            {
              eventId: "evt-purchase-1",
              eventName: "Purchase",
              eventTime: nowIso,
              value: 49.99,
              currency: "EUR",
              userData: {
                email: "Buyer.Synthetic@Example.Invalid",
                phone: "+33 6 99 88 77 66",
                clickId: "fb.1.1700000000.synthetic",
                clientIpAddress: "203.0.113.10",
                clientUserAgent: "SyntheticAgent/1.0",
              },
            },
            {
              // Duplicate eventId within same batch must be deduplicated!
              eventId: "evt-purchase-1",
              eventName: "Purchase",
              eventTime: nowIso,
              value: 49.99,
              currency: "EUR",
              userData: { email: "Buyer.Synthetic@Example.Invalid" },
            },
          ],
        });
        assert.strictEqual(sent.status, 200, JSON.stringify(sent.body));
        assert.strictEqual(sent.body.forwardedCount, 1);
        assert.strictEqual(sent.body.deduplicatedCount, 1);
        assert.strictEqual(sent.body.hashedServerSide, true);
        assert.strictEqual(sent.body.testMode, true);
        assert.isTrue(sent.body.eventMatchQualityScore >= 8);

        // Verify FakeNetwork ONLY received SHA-256 hashes and ZERO raw PII!
        const fake = yield* FakeNetwork;
        const delivered = yield* fake.conversionEvents(tagId);
        assert.strictEqual(delivered.length, 1);
        const expectedEmailHash = yield* sha256Hex("buyer.synthetic@example.invalid");
        assert.strictEqual(delivered[0]!.userData.emailHash, expectedEmailHash);
        const expectedPhoneHash = yield* sha256Hex("33699887766");
        assert.strictEqual(delivered[0]!.userData.phoneHash, expectedPhoneHash);
        assert.isFalse(JSON.stringify(delivered).includes("example.invalid"));

        // Replaying the same eventId in a second call must deduplicate completely!
        const replay = yield* call("POST", "/api/v1/events", key, {
          adAccountId,
          tagId,
          events: [
            {
              eventId: "evt-purchase-1",
              eventName: "Purchase",
              eventTime: nowIso,
              userData: { email: "buyer.synthetic@example.invalid" },
            },
          ],
        });
        assert.strictEqual(replay.status, 200);
        assert.strictEqual(replay.body.forwardedCount, 0);
        assert.strictEqual(replay.body.deduplicatedCount, 1);

        // Diagnostics, stats, and events on the tracking tag.
        const diag = yield* call(
          "GET",
          `/api/v1/social-accounts/sa-synthetic-1/tracking-tags/${tagId}/diagnostics?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(diag.status, 200);
        assert.strictEqual(diag.body.checks[0].result, "passed");

        const stats = yield* call(
          "GET",
          `/api/v1/social-accounts/sa-synthetic-1/tracking-tags/${tagId}/stats?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(stats.status, 200);
        assert.strictEqual(stats.body.stats[0].event, "Purchase");
        assert.strictEqual(stats.body.stats[0].count, 1);

        const tagEvents = yield* call(
          "GET",
          `/api/v1/social-accounts/sa-synthetic-1/tracking-tags/${tagId}/events?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(tagEvents.status, 200);
        assert.strictEqual(tagEvents.body.events[0].eventName, "Purchase");

        // A batch the ad network did not take is not counted as sent: sent again, it is forwarded.
        const later = {
          adAccountId,
          tagId,
          events: [
            {
              eventId: "evt-purchase-2",
              eventName: "Purchase",
              eventTime: nowIso,
              userData: { email: "buyer.synthetic@example.invalid" },
            },
          ],
        };
        yield* fake.next({ op: "create" }, { _tag: "unavailable" });
        const refused = yield* call("POST", "/api/v1/events", key, later);
        assert.strictEqual(refused.status, 503, JSON.stringify(refused.body));
        const resent = yield* call("POST", "/api/v1/events", key, later);
        assert.strictEqual(resent.status, 200, JSON.stringify(resent.body));
        assert.strictEqual(resent.body.forwardedCount, 1);
        assert.strictEqual(resent.body.deduplicatedCount, 0);
        assert.strictEqual((yield* fake.conversionEvents(tagId)).length, 2);
      }).pipe(Effect.provide(served())),
  );
});
