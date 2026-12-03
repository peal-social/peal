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
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// The public Ads API (`/api/v1/ads/*`) through HTTP alone, over fresh
// in-memory models per test (Meta in `spend` mode, Google in `read` mode).

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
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
  readonly headers: Readonly<Record<string, string>>;
  readonly body: any;
}

const call = (
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: unknown,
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

const allAdsPermissions = ["ads:read", "ads:manage", "ads:spend"];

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
    const adAccountId = adAccountIdOf(options.workspaceId, options.networkAccountId);
    const connectionId = ConnectionId.make(
      `conn-${options.workspaceId}-${options.networkAccountId.replace(":", "-")}`,
    );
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
        assert.deepStrictEqual(networks.body.items, [
          { network: "meta", mode: "spend", spends: true },
          { network: "google", mode: "read", spends: false },
        ]);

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
