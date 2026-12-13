import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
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
    const owner = yield* signUp(`ads-c1-${name}`);
    const workspaceId = WorkspaceId.make(`ws-ads-c1-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic C1 workspace", slug: slugOf(`ads-c1-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const apiKey = yield* secretOf(owner, workspaceId, ["ads:read", "ads:manage", "ads:spend"]);
    const readKey = yield* secretOf(owner, workspaceId, ["ads:read"]);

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
          name: "Synthetic Meta C1",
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

describe("Phase C1 — Targeting Discovery & Custom/Saved Audiences", () => {
  it.live(
    "discovers interests, searches/browses targeting, and estimates reach & bid pricing",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, readKey } = yield* setupWorkspace("targeting");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:7001"),
          connectedBy: owner.userId,
        });

        const interests = yield* call(
          "GET",
          `/api/v1/ads/interests?adAccountId=${encodeURIComponent(adAccountId)}&q=software`,
          readKey,
        );
        assert.strictEqual(interests.status, 200, JSON.stringify(interests.body));
        assert.strictEqual(interests.body.items.length, 1);
        assert.strictEqual(interests.body.items[0].type, "interest");

        const search = yield* call(
          "GET",
          `/api/v1/ads/targeting/search?adAccountId=${encodeURIComponent(adAccountId)}&q=chief&type=jobTitle`,
          readKey,
        );
        assert.strictEqual(search.status, 200);
        assert.strictEqual(search.body.items[0].name, "Chief Technology Officer");

        const browse = yield* call(
          "GET",
          `/api/v1/ads/targeting/browse?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(browse.status, 200);
        assert.isTrue(browse.body.items.length >= 2);

        const reach = yield* call("POST", "/api/v1/ads/targeting/reach-estimate", readKey, {
          adAccountId,
          targeting: { countries: ["FR", "DE"], ageMin: 25, ageMax: 55 },
        });
        assert.strictEqual(reach.status, 200, JSON.stringify(reach.body));
        assert.strictEqual(reach.body.estimateReady, true);
        assert.strictEqual(reach.body.usersLowerBound, 500_000);

        const bid = yield* call("POST", "/api/v1/ads/targeting/bid-pricing", readKey, {
          adAccountId,
          targeting: { countries: ["FR"], ageMin: 25, ageMax: 55 },
          optimizationGoal: "linkClicks",
        });
        assert.strictEqual(bid.status, 200, JSON.stringify(bid.body));
        assert.strictEqual(bid.body.currency, "EUR");
        assert.strictEqual(bid.body.suggestedBidMedian, 90);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "enforces compliance declarations, SHA-256 hashes user PII server-side, and manages custom & saved audiences",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, key, readKey } = yield* setupWorkspace("audiences");
        const adAccountId = yield* connectAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:7002"),
          connectedBy: owner.userId,
        });

        // Customer-list creation without compliance declaration must be refused!
        const missingCompliance = yield* call("POST", "/api/v1/ads/audiences", key, {
          adAccountId,
          name: "Unverified Customer List",
          subtype: "custom",
        });
        assert.strictEqual(missingCompliance.status, 422, JSON.stringify(missingCompliance.body));
        assert.strictEqual(missingCompliance.body.networkCode, "audience_compliance_required");

        // Compliant customer-list audience creation succeeds.
        const created = yield* call("POST", "/api/v1/ads/audiences", key, {
          adAccountId,
          name: "Synthetic Newsletter Buyers",
          description: "Opted-in buyers",
          subtype: "custom",
          customerFileSource: "USER_PROVIDED_ONLY",
          consentConfirmed: true,
        });
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        const audienceId: string = created.body.id;

        // Upload users with raw email/phone: must be normalized & SHA-256 hashed before reaching adapter!
        const rawEmail = "Synthetic.Alice@Example.Invalid";
        const upload = yield* call("POST", `/api/v1/ads/audiences/${audienceId}/users`, key, {
          adAccountId,
          customerFileSource: "USER_PROVIDED_ONLY",
          consentConfirmed: true,
          users: [{ email: rawEmail, phone: "+1 (555) 010-9999", country: "US" }, { email: "   " }],
        });
        assert.strictEqual(upload.status, 200, JSON.stringify(upload.body));
        assert.strictEqual(upload.body.receivedCount, 1);
        assert.strictEqual(upload.body.invalidCount, 1);
        assert.strictEqual(upload.body.hashedServerSide, true);

        // Verify FakeNetwork ONLY received SHA-256 hashes and ZERO raw PII!
        const fake = yield* FakeNetwork;
        const storedAtNetwork = yield* fake.audienceUsers(audienceId);
        assert.strictEqual(storedAtNetwork.length, 1);
        const expectedEmailHash = yield* sha256Hex("synthetic.alice@example.invalid");
        assert.strictEqual(storedAtNetwork[0]!.emailHash, expectedEmailHash);
        const expectedPhoneHash = yield* sha256Hex("15550109999");
        assert.strictEqual(storedAtNetwork[0]!.phoneHash, expectedPhoneHash);
        assert.isFalse(JSON.stringify(storedAtNetwork).includes("example.invalid"));
        assert.isFalse(JSON.stringify(storedAtNetwork).includes("555"));

        // Remove user by raw email (hashed server-side before removal).
        const removed = yield* call("DELETE", `/api/v1/ads/audiences/${audienceId}/users`, key, {
          adAccountId,
          customerFileSource: "USER_PROVIDED_ONLY",
          consentConfirmed: true,
          users: [{ email: "synthetic.alice@example.invalid" }],
        });
        assert.strictEqual(removed.status, 200, JSON.stringify(removed.body));
        assert.strictEqual((yield* fake.audienceUsers(audienceId)).length, 0);

        // Company audience upload (LinkedIn B2B surface).
        const companies = yield* call(
          "POST",
          `/api/v1/ads/audiences/${audienceId}/companies`,
          key,
          {
            adAccountId,
            consentConfirmed: true,
            companies: [{ companyName: "Synthetic Corp", companyDomain: "synthetic.invalid" }],
          },
        );
        assert.strictEqual(companies.status, 200, JSON.stringify(companies.body));
        assert.strictEqual(companies.body.receivedCount, 1);

        // Update, get, list, saved-audiences, and delete.
        const updated = yield* call("PUT", `/api/v1/ads/audiences/${audienceId}`, key, {
          adAccountId,
          name: "Synthetic Newsletter Buyers v2",
        });
        assert.strictEqual(updated.status, 200);
        assert.strictEqual(updated.body.name, "Synthetic Newsletter Buyers v2");

        const fetched = yield* call(
          "GET",
          `/api/v1/ads/audiences/${audienceId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(fetched.status, 200);
        assert.strictEqual(fetched.body.name, "Synthetic Newsletter Buyers v2");

        const listed = yield* call(
          "GET",
          `/api/v1/ads/audiences?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(listed.status, 200);
        assert.strictEqual(listed.body.items.length, 1);

        const saved = yield* call(
          "GET",
          `/api/v1/ads/saved-audiences?adAccountId=${encodeURIComponent(adAccountId)}`,
          readKey,
        );
        assert.strictEqual(saved.status, 200);
        assert.deepStrictEqual(saved.body.items, []);

        const deleted = yield* call(
          "DELETE",
          `/api/v1/ads/audiences/${audienceId}?adAccountId=${encodeURIComponent(adAccountId)}`,
          key,
        );
        assert.strictEqual(deleted.status, 204);
      }).pipe(Effect.provide(served())),
  );
});
