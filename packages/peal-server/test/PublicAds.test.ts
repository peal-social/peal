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
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId, networkOf } from "peal-domain-ads/Network";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { monthOf } from "peal-domain-billing/Period/Period.id";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { vaultKeyOf } from "../src/Ads/ConnectionTokens.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// The public Ads API (`/api/v1/ads/*`) through HTTP alone, over fresh
// in-memory models per test (Meta in `spend` mode, Google in `read` mode).

const served = (extraConfig: Record<string, string> = {}) => {
  const stores = MemoryStores;
  const host = hostPeal(
    Domain.InMemory,
    stores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, stores, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
          ...extraConfig,
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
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
      headers: response.headers,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const allAdsPermissions = [
  "ads:read",
  "ads:manage",
  "ads:spend",
  "social-accounts:read",
  "social-accounts:connect",
  "post:read",
  "post:create",
  "post:schedule",
];

const openAdsWorkspace = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(`ads-${name}`);
    const workspaceId = WorkspaceId.make(`ws-ads-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic ads workspace", slug: slugOf(`ads-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const apiKey = yield* secretOf(owner, workspaceId, allAdsPermissions);

    return {
      owner,
      workspaceId,
      ownerBrowser: { ...browser(owner, workspaceId), origin },
      key: { authorization: `Bearer ${apiKey}` },
    };
  });

const connectAdAccount = (options: {
  readonly workspaceId: WorkspaceId;
  readonly networkAccountId: NetworkAccountId;
  readonly connectedBy: UserId;
  readonly name?: string;
  readonly currency?: string;
  readonly timeZone?: string;
  readonly status?: "active" | "disabled";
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
        {
          connectionId,
          workspaceId: options.workspaceId,
          network,
          userId: options.connectedBy,
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* adsInternal
      .ConnectAdAccount(
        {
          adAccountId,
          connectionId,
          connectedBy: options.connectedBy,
          name: options.name ?? "Synthetic ad account",
          currency: Currency.make(options.currency ?? "EUR"),
          timeZone: TimeZone.make(options.timeZone ?? "Europe/Paris"),
          status: options.status ?? "active",
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);

    return adAccountId;
  });

/** Connects a fake social account and publishes one feed post on it. */
const publishPost = (options: {
  readonly name: string;
  readonly workspaceId: WorkspaceId;
  readonly key: Record<string, string>;
  readonly platform?: "facebook" | "mastodon";
}) =>
  Effect.gen(function* () {
    const platform = options.platform ?? "facebook";
    const connected = yield* call(
      "POST",
      "/test/connect",
      { ...options.key, "peal-workspace": options.workspaceId, origin },
      {
        workspaceId: options.workspaceId,
        platform,
        platformAccountId: `fake-${platform}-${options.name}`,
        handle: `@${options.name}`,
      },
    );
    assert.strictEqual(connected.status, 200, JSON.stringify(connected.body));
    const socialAccountId: string = connected.body.socialAccountId;
    yield* until(
      call("GET", `/api/v1/social-accounts/${socialAccountId}`, options.key),
      (read) => read.body?.status === "active",
    );
    const created = yield* call("POST", "/api/v1/posts", options.key, {
      content: { parts: [{ text: `Synthetic post for ${options.name}` }] },
      targets: [{ socialAccountId }],
      schedule: { type: "now" },
    });
    assert.strictEqual(created.status, 200, JSON.stringify(created.body));
    const finished = yield* until(
      call("GET", `/api/v1/posts/${created.body.id}`, options.key),
      (read) => read.body?.status === "finished",
    );

    assert.strictEqual(finished.body.result, "published");
    return {
      socialAccountId,
      postId: finished.body.id as string,
      targetId: finished.body.targets[0].id as string,
    };
  });

describe("the public Ads API — accounts, ceilings and networks", () => {
  it.live(
    "lists offered networks, lists/reads ad accounts with pagination, and enforces workspace isolation",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, key } = yield* openAdsWorkspace("list");
        const metaId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:1001"),
          connectedBy: owner.userId,
          name: "Synthetic Meta Account",
          currency: "EUR",
        });
        const googleId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("google:2002"),
          connectedBy: owner.userId,
          name: "Synthetic Google Account",
          currency: "USD",
          timeZone: "America/New_York",
        });

        const networks = yield* call("GET", "/api/v1/ads/networks", key);
        assert.strictEqual(networks.status, 200, JSON.stringify(networks.body));
        assert.deepStrictEqual(
          networks.body.items
            .slice(0, 2)
            .map((item: { network: string; mode: string; spends: boolean }) => ({
              network: item.network,
              mode: item.mode,
              spends: item.spends,
            })),
          [
            { network: "meta", mode: "spend", spends: true },
            { network: "google", mode: "read", spends: true },
          ],
        );
        assert.strictEqual(networks.body.items[0].capabilities.messagingAds, true);
        assert.strictEqual(networks.body.items[1].capabilities.keywords, true);

        // Wait for AccountLedger projection to index both accounts.
        const firstPage = yield* until(
          call("GET", "/api/v1/ads/accounts?limit=1", key),
          (res) =>
            res.status === 200 && res.body?.items?.length === 1 && res.body?.nextCursor !== null,
        );
        assert.isString(firstPage.body.nextCursor);
        const secondPage = yield* call(
          "GET",
          `/api/v1/ads/accounts?limit=1&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
          key,
        );
        assert.strictEqual(secondPage.status, 200, JSON.stringify(secondPage.body));
        assert.strictEqual(secondPage.body.items.length, 1);
        assert.isNull(secondPage.body.nextCursor);
        const ids = [
          firstPage.body.items[0].id as string,
          secondPage.body.items[0].id as string,
        ].toSorted((a, b) => a.localeCompare(b));
        assert.deepStrictEqual(
          ids,
          [googleId, metaId].toSorted((a, b) => a.localeCompare(b)),
        );

        const badCursor = yield* call("GET", "/api/v1/ads/accounts?cursor=!!!not-base64!!!", key);
        assert.strictEqual(badCursor.status, 400);
        assert.deepInclude(badCursor.body, { code: "invalid_cursor" });

        const details = yield* call(
          "GET",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`,
          key,
        );
        assert.strictEqual(details.status, 200, JSON.stringify(details.body));
        assert.deepStrictEqual(details.body, {
          id: metaId,
          network: "meta",
          networkAccountId: "meta:1001",
          name: "Synthetic Meta Account",
          currency: "EUR",
          timeZone: "Europe/Paris",
          status: "active",
          spending: {
            enabled: false,
            ceiling: null,
            authorizedBy: null,
            commitments: [],
          },
        });

        // Malformed id and another workspace's account both answer 404 ad_account_not_found.
        const missing = yield* call("GET", "/api/v1/ads/accounts/not-an-account", key);
        assert.strictEqual(missing.status, 404);
        assert.deepInclude(missing.body, { code: "ad_account_not_found" });

        const other = yield* openAdsWorkspace("outsider");
        const foreign = yield* call(
          "GET",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`,
          other.key,
        );
        assert.strictEqual(foreign.status, 404);
        assert.deepInclude(foreign.body, { code: "ad_account_not_found" });
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "authorizes and revokes monthly spending ceilings in person only, checks currency/empty/read-only/held-elsewhere, and disconnects",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key } = yield* openAdsWorkspace("spending");
        const metaId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:3001"),
          connectedBy: owner.userId,
          currency: "EUR",
        });
        const googleId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("google:3002"),
          connectedBy: owner.userId,
          currency: "EUR",
        });

        // API keys can never authorize spending: ads:authorize is person-only.
        const byKey = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          key,
          { ceiling: { amount: 5000, currency: "EUR" } },
        );
        assert.strictEqual(byKey.status, 403, JSON.stringify(byKey.body));
        assert.deepInclude(byKey.body, { code: "forbidden" });

        // Currency mismatch -> 422 currency_mismatch.
        const wrongCurrency = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 5000, currency: "USD" } },
        );
        assert.strictEqual(wrongCurrency.status, 422, JSON.stringify(wrongCurrency.body));
        assert.deepInclude(wrongCurrency.body, {
          code: "currency_mismatch",
          expected: "EUR",
          given: "USD",
        });

        // Zero ceiling -> 422 ceiling_empty.
        const zeroCeiling = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 0, currency: "EUR" } },
        );
        assert.strictEqual(zeroCeiling.status, 422, JSON.stringify(zeroCeiling.body));
        assert.deepInclude(zeroCeiling.body, { code: "ceiling_empty" });

        // Read-only network (Google Ads) -> 409 spending_unavailable.
        const onGoogle = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(googleId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 5000, currency: "EUR" } },
        );
        assert.strictEqual(onGoogle.status, 409, JSON.stringify(onGoogle.body));
        assert.deepInclude(onGoogle.body, { code: "spending_unavailable", network: "google" });

        // Owner in person sets a 50.00 EUR (5000 minor units) ceiling.
        const allowed = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          { ...ownerBrowser, "idempotency-key": "synthetic-allow-5000" },
          { ceiling: { amount: 5000, currency: "EUR" } },
        );
        assert.strictEqual(allowed.status, 200, JSON.stringify(allowed.body));
        assert.deepStrictEqual(allowed.body, {
          enabled: true,
          ceiling: { amount: 5000, currency: "EUR" },
          authorizedBy: owner.userId,
          commitments: [],
        });

        // Account details now show spending enabled with the authorized ceiling.
        const details = yield* call(
          "GET",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`,
          key,
        );
        assert.strictEqual(details.status, 200);
        assert.deepStrictEqual(details.body.spending, allowed.body);

        // Another workspace connecting the same network account is refused with 409 held_elsewhere.
        const second = yield* openAdsWorkspace("second");
        const sameMetaInSecond = yield* connectAdAccount({
          workspaceId: second.workspaceId,
          networkAccountId: NetworkAccountId.make("meta:3001"),
          connectedBy: second.owner.userId,
          currency: "EUR",
        });
        const conflict = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(sameMetaInSecond)}/spending`,
          second.ownerBrowser,
          { ceiling: { amount: 2500, currency: "EUR" } },
        );
        assert.strictEqual(conflict.status, 409, JSON.stringify(conflict.body));
        assert.deepInclude(conflict.body, { code: "held_elsewhere" });

        // Lowering the ceiling is always allowed.
        const lowered = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 2500, currency: "EUR" } },
        );
        assert.strictEqual(lowered.status, 200);
        assert.deepStrictEqual(lowered.body.ceiling, { amount: 2500, currency: "EUR" });

        // Stop spending -> 204, then details show spending disabled.
        const stopped = yield* call(
          "DELETE",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
        );
        assert.strictEqual(stopped.status, 204);
        const afterStop = yield* call(
          "GET",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`,
          key,
        );
        assert.strictEqual(afterStop.body.spending.enabled, false);
        assert.isNull(afterStop.body.spending.ceiling);

        // Disconnect via API key with ads:manage -> 204, then 404 on read.
        const disconnected = yield* call(
          "DELETE",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`,
          key,
        );
        assert.strictEqual(disconnected.status, 204);
        const gone = yield* call("GET", `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`, key);
        assert.strictEqual(gone.status, 404);
        assert.deepInclude(gone.body, { code: "ad_account_not_found" });
      }).pipe(Effect.provide(served())),
    60_000,
  );
});

describe("the public Ads API — boosts CRUD and validateOnly dry-run", () => {
  it.live(
    "validates plan, ceiling, and post eligibility with validateOnly: true without committing spend",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key } = yield* openAdsWorkspace("dryrun");
        const metaId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:4001"),
          connectedBy: owner.userId,
          currency: "EUR",
        });
        const disabledMetaId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:4002"),
          connectedBy: owner.userId,
          currency: "EUR",
          status: "disabled",
        });
        const fbPost = yield* publishPost({ name: "dryrun-fb", workspaceId, key });
        const mastodonPost = yield* publishPost({
          name: "dryrun-masto",
          workspaceId,
          key,
          platform: "mastodon",
        });
        const now = yield* DateTime.now;
        const endsAt = DateTime.formatIso(DateTime.add(now, { days: 3 }));
        const basePayload = {
          adAccountId: metaId,
          postId: fbPost.postId,
          targetId: fbPost.targetId,
          budget: { type: "lifetime", amount: 2000 },
          currency: "EUR",
          endsAt,
          targeting: { countries: ["FR"], ageMin: 21, ageMax: 55 },
          beneficiary: "Synthetic Studio",
          payer: "Synthetic Studio",
          validateOnly: true,
        };

        // Spending not allowed yet -> 409 spending_off.
        const off = yield* call("POST", "/api/v1/ads/boost", key, basePayload);
        assert.strictEqual(off.status, 409, JSON.stringify(off.body));
        assert.deepInclude(off.body, { code: "spending_off" });

        // Disabled account -> 409 account_unusable.
        const unusable = yield* call("POST", "/api/v1/ads/boost", key, {
          ...basePayload,
          adAccountId: disabledMetaId,
        });
        assert.strictEqual(unusable.status, 409, JSON.stringify(unusable.body));
        assert.deepInclude(unusable.body, { code: "account_unusable", status: "disabled" });

        // Authorize a 30.00 EUR (3000 cents) monthly ceiling.
        const allowed = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 3000, currency: "EUR" } },
        );
        assert.strictEqual(allowed.status, 200);

        // Missing EU DSA beneficiary/payer -> 422 invalid_boost.
        const missingDsa = yield* call("POST", "/api/v1/ads/boost", key, {
          ...basePayload,
          beneficiary: null,
          payer: null,
        });
        assert.strictEqual(missingDsa.status, 422, JSON.stringify(missingDsa.body));
        assert.deepInclude(missingDsa.body, {
          code: "invalid_boost",
          violations: ["beneficiaryRequired"],
        });

        // Exceeds ceiling (4000 > 3000) -> 409 ceiling_exceeded.
        const tooMuch = yield* call("POST", "/api/v1/ads/boost", key, {
          ...basePayload,
          budget: { type: "lifetime", amount: 4000 },
        });
        assert.strictEqual(tooMuch.status, 409, JSON.stringify(tooMuch.body));
        assert.deepInclude(tooMuch.body, {
          code: "ceiling_exceeded",
          committed: 0,
          requested: 4000,
        });
        assert.deepStrictEqual(tooMuch.body.ceiling, { amount: 3000, currency: "EUR" });

        // Non-promotable platform (Mastodon) -> 422 post_not_promotable.
        const wrongPlatform = yield* call("POST", "/api/v1/ads/boost", key, {
          ...basePayload,
          postId: mastodonPost.postId,
          targetId: mastodonPost.targetId,
        });
        assert.strictEqual(wrongPlatform.status, 422, JSON.stringify(wrongPlatform.body));
        assert.deepInclude(wrongPlatform.body, {
          code: "post_not_promotable",
          reason: "platform",
        });

        // Valid dry-run succeeds with committed amount and months, committing ZERO spend.
        const dryRun = yield* call("POST", "/api/v1/ads/boost", key, basePayload);
        assert.strictEqual(dryRun.status, 200, JSON.stringify(dryRun.body));
        assert.strictEqual(dryRun.body.dryRun, true);
        assert.isNull(dryRun.body.boost);
        assert.strictEqual(dryRun.body.committed, 2000);
        assert.strictEqual(dryRun.body.currency, "EUR");
        assert.isAbove(dryRun.body.months.length, 0);

        // Verify zero commitments and zero boosts were persisted.
        const accountAfter = yield* call(
          "GET",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`,
          key,
        );
        assert.deepStrictEqual(accountAfter.body.spending.commitments, []);
        const boostsAfter = yield* call("GET", "/api/v1/ads/boosts", key);
        assert.deepStrictEqual(boostsAfter.body.items, []);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "boosts a published post idempotently, pauses, resumes, blocks revocation while running, and stops",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key } = yield* openAdsWorkspace("lifecycle");
        const metaId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:5001"),
          connectedBy: owner.userId,
          currency: "EUR",
        });
        // Wait for AccountLedger to index the connection before Placement reaches the network.
        yield* until(
          call("GET", "/api/v1/ads/accounts", key),
          (res) =>
            res.status === 200 &&
            (res.body?.items ?? []).some((item: { id: string }) => item.id === metaId),
        );
        const fbPost = yield* publishPost({ name: "lifecycle-fb", workspaceId, key });
        const allowed = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 5000, currency: "EUR" } },
        );
        assert.strictEqual(allowed.status, 200);

        const now = yield* DateTime.now;
        const endsAt = DateTime.formatIso(DateTime.add(now, { days: 3 }));
        const payload = {
          adAccountId: metaId,
          postId: fbPost.postId,
          targetId: fbPost.targetId,
          budget: { type: "lifetime", amount: 2000 },
          currency: "EUR",
          endsAt,
          targeting: { countries: ["FR"], ageMin: 21, ageMax: 55 },
          beneficiary: "Synthetic Studio",
          payer: "Synthetic Studio",
        };

        // Narrow key with only ads:spend still receives the full boost response.
        const spendOnlySecret = yield* secretOf(owner, workspaceId, ["ads:spend"]);
        const spendOnlyKey = { authorization: `Bearer ${spendOnlySecret}` };

        const created = yield* call(
          "POST",
          "/api/v1/ads/boost",
          { ...spendOnlyKey, "idempotency-key": "synthetic-boost-key" },
          payload,
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        assert.strictEqual(created.body.dryRun, false);
        assert.strictEqual(created.body.committed, 2000);
        const boostId: string = created.body.boost.id;

        // Same Idempotency-Key + same body returns the same boost without double-committing.
        const retried = yield* call(
          "POST",
          "/api/v1/ads/boost",
          { ...spendOnlyKey, "idempotency-key": "synthetic-boost-key" },
          payload,
        );
        assert.strictEqual(retried.status, 200, JSON.stringify(retried.body));
        assert.strictEqual(retried.body.boost.id, boostId);

        // Same Idempotency-Key + different body -> 409 idempotency_key_reused.
        const reused = yield* call(
          "POST",
          "/api/v1/ads/boost",
          { ...spendOnlyKey, "idempotency-key": "synthetic-boost-key" },
          { ...payload, budget: { type: "lifetime", amount: 2500 } },
        );
        assert.strictEqual(reused.status, 409, JSON.stringify(reused.body));
        assert.deepInclude(reused.body, { code: "idempotency_key_reused" });

        // Caller-supplied boostId reused for a different boost -> 409 boost_exists.
        const explicitConflict = yield* call("POST", "/api/v1/ads/boost", key, {
          ...payload,
          boostId,
          budget: { type: "lifetime", amount: 2500 },
        });
        assert.strictEqual(explicitConflict.status, 409, JSON.stringify(explicitConflict.body));
        assert.deepInclude(explicitConflict.body, { code: "boost_exists", boostId });

        // Narrow key cannot list boosts without ads:read.
        const forbiddenList = yield* call("GET", "/api/v1/ads/boosts", spendOnlyKey);
        assert.strictEqual(forbiddenList.status, 403);
        assert.deepInclude(forbiddenList.body, { code: "forbidden", permission: "ads:read" });

        // Placement saga activates the boost on FakeNetwork.
        const active = yield* until(
          call("GET", `/api/v1/ads/boosts/${boostId}`, key),
          (res) => res.status === 200 && res.body?.status === "active",
        );
        assert.isNotNull(active.body.objects.campaignId);
        assert.isNotNull(active.body.objects.adSetId);
        assert.isNotNull(active.body.objects.adId);

        // List boosts filtered by adAccountId and postId.
        const listed = yield* until(
          call(
            "GET",
            `/api/v1/ads/boosts?adAccountId=${encodeURIComponent(metaId)}&postId=${encodeURIComponent(fbPost.postId)}`,
            key,
          ),
          (res) => res.status === 200 && res.body?.items?.length === 1,
        );
        assert.strictEqual(listed.body.items[0].id, boostId);

        // While active, stopping spending and disconnecting are both refused (409 boosts_running).
        const stopSpendingRefused = yield* call(
          "DELETE",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
        );
        assert.strictEqual(stopSpendingRefused.status, 409);
        assert.deepInclude(stopSpendingRefused.body, { code: "boosts_running" });

        const disconnectRefused = yield* call(
          "DELETE",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}`,
          key,
        );
        assert.strictEqual(disconnectRefused.status, 409);
        assert.deepInclude(disconnectRefused.body, { code: "boosts_running" });

        // Pause -> waits for network confirmation -> paused (commitment kept whole).
        const pauseAsked = yield* call("POST", `/api/v1/ads/boosts/${boostId}/pause`, key);
        assert.strictEqual(pauseAsked.status, 200, JSON.stringify(pauseAsked.body));
        const paused = yield* until(
          call("GET", `/api/v1/ads/boosts/${boostId}`, key),
          (res) => res.status === 200 && res.body?.status === "paused",
        );
        assert.strictEqual(paused.body.committed, 2000);

        // Resume -> re-checks ceiling -> active.
        const resumeAsked = yield* call("POST", `/api/v1/ads/boosts/${boostId}/resume`, key);
        assert.strictEqual(resumeAsked.status, 200, JSON.stringify(resumeAsked.body));
        yield* until(
          call("GET", `/api/v1/ads/boosts/${boostId}`, key),
          (res) => res.status === 200 && res.body?.status === "active",
        );

        // Stop -> network confirms campaign paused -> stopped.
        const stopAsked = yield* call("POST", `/api/v1/ads/boosts/${boostId}/stop`, key);
        assert.strictEqual(stopAsked.status, 200, JSON.stringify(stopAsked.body));
        const stopped = yield* until(
          call("GET", `/api/v1/ads/boosts/${boostId}`, key),
          (res) => res.status === 200 && res.body?.status === "stopped",
        );
        assert.strictEqual(stopped.body.status, "stopped");

        // Unknown boost -> 404 boost_not_found.
        const missingBoost = yield* call("GET", "/api/v1/ads/boosts/nonexistent-boost", key);
        assert.strictEqual(missingBoost.status, 404);
        assert.deepInclude(missingBoost.body, { code: "boost_not_found" });
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "surfaces 402 managed_ads_limit_reached on both validateOnly and live boost when the managedAds meter is paused",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key } = yield* openAdsWorkspace("metered");
        const metaId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:6001"),
          connectedBy: owner.userId,
          currency: "EUR",
        });
        const fbPost = yield* publishPost({ name: "metered-fb", workspaceId, key });
        const allowed = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 5000, currency: "EUR" } },
        );
        assert.strictEqual(allowed.status, 200);

        // Exhaust the 500 managedAds included without a payment method.
        const billing = yield* BillingInternalApi.Client;
        const billingNow = yield* DateTime.now;
        const month = monthOf(billingNow);
        yield* billing
          .ClaimUsage({
            workspaceId,
            customerId: workspaceId,
            month,
            meter: "managedAds",
            units: 500,
          })
          .pipe(Effect.orDie);

        const boostNow = yield* DateTime.now;
        const endsAt = DateTime.formatIso(DateTime.add(boostNow, { days: 3 }));
        const payload = {
          adAccountId: metaId,
          postId: fbPost.postId,
          targetId: fbPost.targetId,
          budget: { type: "lifetime", amount: 1000 },
          currency: "EUR",
          endsAt,
          targeting: { countries: ["FR"], ageMin: 21, ageMax: 55 },
          beneficiary: "Synthetic Studio",
          payer: "Synthetic Studio",
        };

        const dryRunRefused = yield* call("POST", "/api/v1/ads/boost", key, {
          ...payload,
          validateOnly: true,
        });
        assert.strictEqual(dryRunRefused.status, 402, JSON.stringify(dryRunRefused.body));
        assert.deepInclude(dryRunRefused.body, {
          code: "managed_ads_limit_reached",
          reason: "paymentMethodRequired",
        });
        assert.isString(dryRunRefused.body.resetsAt);

        const liveRefused = yield* call("POST", "/api/v1/ads/boost", key, payload);
        assert.strictEqual(liveRefused.status, 402, JSON.stringify(liveRefused.body));
        assert.deepInclude(liveRefused.body, {
          code: "managed_ads_limit_reached",
          reason: "paymentMethodRequired",
        });
        assert.isString(liveRefused.body.resetsAt);
      }).pipe(Effect.provide(served({ STRIPE_SECRET_KEY: "sk_test_synthetic_ads_metering" }))),
    60_000,
  );

  it.live(
    "lists campaigns with pagination and reads account, campaign, and post insights with range checks and workspace isolation",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId, ownerBrowser, key } = yield* openAdsWorkspace("insights-a");
        const other = yield* openAdsWorkspace("insights-b");

        const metaId = yield* connectAdAccount({
          workspaceId,
          networkAccountId: NetworkAccountId.make("meta:7001"),
          connectedBy: owner.userId,
          currency: "EUR",
          name: "Synthetic Insights Account",
        });
        yield* until(
          call("GET", "/api/v1/ads/accounts", key),
          (res) => res.status === 200 && res.body.items.length === 1,
        );

        // Empty campaigns before any sync snapshot is saved.
        const emptyCampaigns = yield* call(
          "GET",
          `/api/v1/ads/campaigns?adAccountId=${encodeURIComponent(metaId)}`,
          key,
        );
        assert.strictEqual(emptyCampaigns.status, 200, JSON.stringify(emptyCampaigns.body));
        assert.deepStrictEqual(emptyCampaigns.body, { items: [], nextCursor: null });

        // Seed 3 campaigns and daily insights into the shared Insights store.
        const insights = yield* Insights;
        yield* insights.schedule(workspaceId, metaId, new Date("2099-01-01T00:00:00Z"));
        yield* insights.save(
          workspaceId,
          metaId,
          {
            complete: true,
            campaigns: [
              { campaignId: "cmp-01", name: "Launch", status: "active" },
              { campaignId: "cmp-02", name: "Retargeting", status: "paused" },
              { campaignId: "cmp-03", name: "Winter Sale", status: "completed" },
            ],
            days: [
              {
                objectId: "cmp-01",
                day: "2026-11-01",
                spend: 1200,
                impressions: 3000,
                reach: 2400,
                clicks: 90,
                results: 12,
              },
              {
                objectId: "cmp-02",
                day: "2026-11-01",
                spend: 2500,
                impressions: 5000,
                reach: 4100,
                clicks: 150,
                results: 30,
              },
              {
                objectId: "cmp-01",
                day: "2026-11-03",
                spend: 800,
                impressions: 2000,
                reach: 1800,
                clicks: 60,
                results: null,
              },
            ],
          },
          new Date("2026-12-01T00:00:00Z"),
        );

        // Campaigns pagination: 2 per page then remainder.
        const page1 = yield* call(
          "GET",
          `/api/v1/ads/campaigns?adAccountId=${encodeURIComponent(metaId)}&limit=2`,
          key,
        );
        assert.strictEqual(page1.status, 200, JSON.stringify(page1.body));
        assert.deepStrictEqual(page1.body.items, [
          { id: "cmp-01", name: "Launch", status: "active" },
          { id: "cmp-02", name: "Retargeting", status: "paused" },
        ]);
        assert.isString(page1.body.nextCursor);

        const page2 = yield* call(
          "GET",
          `/api/v1/ads/campaigns?adAccountId=${encodeURIComponent(metaId)}&limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
          key,
        );
        assert.strictEqual(page2.status, 200, JSON.stringify(page2.body));
        assert.deepStrictEqual(page2.body, {
          items: [{ id: "cmp-03", name: "Winter Sale", status: "completed" }],
          nextCursor: null,
        });

        // Malformed cursor -> 400 invalid_cursor.
        const badCursor = yield* call(
          "GET",
          `/api/v1/ads/campaigns?adAccountId=${encodeURIComponent(metaId)}&cursor=!!!not-base64!!!`,
          key,
        );
        assert.strictEqual(badCursor.status, 400);
        assert.deepInclude(badCursor.body, { code: "invalid_cursor" });

        // Account insights: chronological days (omitting 2026-11-02) and summed totals.
        const accountInsights = yield* call(
          "GET",
          `/api/v1/ads/insights/accounts?adAccountId=${encodeURIComponent(metaId)}&since=2026-11-01&until=2026-11-05`,
          key,
        );
        assert.strictEqual(accountInsights.status, 200, JSON.stringify(accountInsights.body));
        assert.deepStrictEqual(accountInsights.body, {
          adAccountId: metaId,
          currency: "EUR",
          since: "2026-11-01",
          until: "2026-11-05",
          days: [
            { day: "2026-11-01", spend: 3700, impressions: 8000, clicks: 240, results: 42 },
            { day: "2026-11-03", spend: 800, impressions: 2000, clicks: 60, results: null },
          ],
          totals: { spend: 4500, impressions: 10000, clicks: 300, results: 42 },
        });

        // Campaign insights: sorted by spend descending (cmp-02 spent 2500 > cmp-01 spent 2000).
        const campaignInsights = yield* call(
          "GET",
          `/api/v1/ads/insights/campaigns?adAccountId=${encodeURIComponent(metaId)}&since=2026-11-01&until=2026-11-05`,
          key,
        );
        assert.strictEqual(campaignInsights.status, 200, JSON.stringify(campaignInsights.body));
        assert.deepStrictEqual(campaignInsights.body, {
          adAccountId: metaId,
          currency: "EUR",
          since: "2026-11-01",
          until: "2026-11-05",
          campaigns: [
            {
              campaignId: "cmp-02",
              name: "Retargeting",
              status: "paused",
              spend: 2500,
              impressions: 5000,
              clicks: 150,
              results: 30,
            },
            {
              campaignId: "cmp-01",
              name: "Launch",
              status: "active",
              spend: 2000,
              impressions: 5000,
              clicks: 150,
              results: 12,
            },
          ],
        });

        // Invalid ranges: inverted or > 396 days -> 400 invalid_date_range.
        const invertedRange = yield* call(
          "GET",
          `/api/v1/ads/insights/accounts?adAccountId=${encodeURIComponent(metaId)}&since=2026-11-10&until=2026-11-01`,
          key,
        );
        assert.strictEqual(invertedRange.status, 400);
        assert.deepInclude(invertedRange.body, { code: "invalid_date_range" });

        const tooWideRange = yield* call(
          "GET",
          `/api/v1/ads/insights/campaigns?adAccountId=${encodeURIComponent(metaId)}&since=2025-01-01&until=2026-11-01`,
          key,
        );
        assert.strictEqual(tooWideRange.status, 400);
        assert.deepInclude(tooWideRange.body, { code: "invalid_date_range" });

        // Foreign workspace gets 404 ad_account_not_found on campaigns and insights.
        for (const path of [
          `/api/v1/ads/campaigns?adAccountId=${encodeURIComponent(metaId)}`,
          `/api/v1/ads/insights/accounts?adAccountId=${encodeURIComponent(metaId)}&since=2026-11-01&until=2026-11-05`,
          `/api/v1/ads/insights/campaigns?adAccountId=${encodeURIComponent(metaId)}&since=2026-11-01&until=2026-11-05`,
        ]) {
          const foreign = yield* call("GET", path, other.key);
          assert.strictEqual(foreign.status, 404, path);
          assert.deepInclude(foreign.body, { code: "ad_account_not_found" });
        }

        // Post insights: publish + boost a post, wait for campaignId, save its insights, read back.
        const fbPost = yield* publishPost({ name: "insights-fb", workspaceId, key });
        const emptyPostInsights = yield* call(
          "GET",
          `/api/v1/ads/insights/posts?postId=${encodeURIComponent(fbPost.postId)}`,
          key,
        );
        assert.strictEqual(emptyPostInsights.status, 200);
        assert.deepStrictEqual(emptyPostInsights.body, { postId: fbPost.postId, boosts: [] });

        const allowed = yield* call(
          "PUT",
          `/api/v1/ads/accounts/${encodeURIComponent(metaId)}/spending`,
          ownerBrowser,
          { ceiling: { amount: 20_000, currency: "EUR" } },
        );
        assert.strictEqual(allowed.status, 200);

        const now = yield* DateTime.now;
        const endsAt = DateTime.formatIso(DateTime.add(now, { days: 4 }));
        const boosted = yield* call("POST", "/api/v1/ads/boost", key, {
          adAccountId: metaId,
          postId: fbPost.postId,
          targetId: fbPost.targetId,
          budget: { type: "lifetime", amount: 1500 },
          currency: "EUR",
          endsAt,
          targeting: { countries: ["FR"], ageMin: 21, ageMax: 55 },
          beneficiary: "Synthetic Studio",
          payer: "Synthetic Studio",
        });
        assert.strictEqual(boosted.status, 200, JSON.stringify(boosted.body));
        const boostId: string = boosted.body.boost.id;

        const active = yield* until(
          call("GET", `/api/v1/ads/boosts/${encodeURIComponent(boostId)}`, key),
          (res) => res.status === 200 && res.body.status === "active",
        );
        const boostCampaignId: string = active.body.objects.campaignId;
        assert.isString(boostCampaignId);

        yield* insights.schedule(workspaceId, metaId, new Date("2099-01-01T00:00:00Z"));
        yield* insights.save(
          workspaceId,
          metaId,
          {
            complete: false,
            campaigns: [{ campaignId: boostCampaignId, name: "Boosted post", status: "active" }],
            days: [
              {
                objectId: boostCampaignId,
                day: "2026-11-04",
                spend: 650,
                impressions: 1800,
                reach: 1500,
                clicks: 54,
                results: 9,
              },
              {
                objectId: boostCampaignId,
                day: "2026-11-05",
                spend: 450,
                impressions: 1200,
                reach: 1000,
                clicks: 36,
                results: 6,
              },
            ],
          },
          new Date("2026-12-01T00:00:00Z"),
        );

        const postInsights = yield* until(
          call(
            "GET",
            `/api/v1/ads/insights/posts?postId=${encodeURIComponent(fbPost.postId)}`,
            key,
          ),
          (res) =>
            res.status === 200 &&
            res.body.boosts.length === 1 &&
            res.body.boosts[0]?.status === "active",
        );
        assert.strictEqual(postInsights.status, 200, JSON.stringify(postInsights.body));
        assert.deepStrictEqual(postInsights.body, {
          postId: fbPost.postId,
          boosts: [
            {
              boostId,
              adAccountId: metaId,
              status: "active",
              currency: "EUR",
              campaignId: boostCampaignId,
              spend: 1100,
              impressions: 3000,
              clicks: 90,
              results: 15,
            },
          ],
        });

        // Another workspace querying the same postId sees no boosts.
        const foreignPostInsights = yield* call(
          "GET",
          `/api/v1/ads/insights/posts?postId=${encodeURIComponent(fbPost.postId)}`,
          other.key,
        );
        assert.strictEqual(foreignPostInsights.status, 200);
        assert.deepStrictEqual(foreignPostInsights.body, { postId: fbPost.postId, boosts: [] });
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
