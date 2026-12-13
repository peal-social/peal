import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { RateWindows, windowOf } from "../src/Public/RateLimit.ts";
import { browser, signUp } from "./accounts.ts";
import { code1 } from "./fixtures.ts";
import { unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// The server's health on the staff console: ready or not, the cluster and
// the crons, and publishing's posts due across every workspace, for staff
// only. Synthetic accounts only.

const options = { secret: inMemorySecret, requireEmailVerification: false, rateLimit: false };

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, options),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([code1]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string>) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(
        Effect.orElseSucceed(response.json, () => null),
        (body) => ({ status: response.status, body: body as any }),
      ),
    ),
  );

const staffMember = Effect.gen(function* () {
  const desk = yield* signUp(`staff-${unique()}`);
  const auth = yield* Auth;
  const instance = yield* auth.auth;
  const context = yield* Effect.promise(() => instance.$context);
  yield* Effect.promise(() => context.internalAdapter.updateUser(desk.userId, { role: "admin" }));

  return desk;
}).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

describe("the server's health, for staff", () => {
  it.live(
    "staff read whether it is ready, its cluster and crons, and the posts due; anyone else is refused",
    () =>
      Effect.gen(function* () {
        const desk = yield* staffMember;
        const { origin: _, ...reading } = browser(desk);

        const health = yield* call(HttpClientRequest.get("/staff/health"), reading);
        assert.strictEqual(health.status, 200);
        assert.strictEqual(health.body.ready, true);
        assert.strictEqual(health.body.cluster.clustered, false);
        assert.deepInclude(health.body.crons, { name: "inboxMessages", cron: "* * * * *" });
        // The accounts to connect again, counted across workspaces: none here.
        assert.deepStrictEqual(health.body.reconnecting, { total: 0, accounts: [] });

        const due = yield* call(
          HttpClientRequest.query("/staff/publishing/Due").pipe(
            HttpClientRequest.bodyJsonUnsafe({ input: {} }),
          ),
          reading,
        );
        assert.strictEqual(due.status, 200);
        assert.isTrue(Predicate.isNumber(due.body.soon.total));
        assert.isTrue(Predicate.isNumber(due.body.overdue.total));

        const someone = yield* signUp(`someone-${unique()}`);
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/staff/health"), browser(someone))).status,
          403,
        );
        assert.strictEqual((yield* call(HttpClientRequest.get("/staff/health"), {})).status, 401);
        const refused = yield* call(
          HttpClientRequest.query("/staff/publishing/Due").pipe(
            HttpClientRequest.bodyJsonUnsafe({ input: {} }),
          ),
          browser(someone),
        );
        assert.strictEqual(refused.status, 403);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "staff read the API's rate limits and the busiest callers of the last minutes; anyone else is refused",
    () =>
      Effect.gen(function* () {
        const desk = yield* staffMember;
        const { origin: _, ...reading } = browser(desk);
        const windows = yield* RateWindows;
        const keyId = `key_synthetic_${unique()}`;
        const now = windowOf(Date.now());
        for (let i = 0; i < 3; i++) yield* windows.take(`key:${keyId}`, now);

        const limits = yield* call(HttpClientRequest.get("/staff/rate-limits"), reading);
        assert.strictEqual(limits.status, 200);
        assert.strictEqual(limits.body.perMinute, 600);
        assert.strictEqual(limits.body.withoutPaymentMethod, 60);
        assert.deepInclude(limits.body.callers, {
          kind: "key",
          keyId,
          clientId: null,
          userId: null,
          minute: now.toISOString(),
          count: 3,
          overLimit: false,
        });

        const someone = yield* signUp(`someone-${unique()}`);
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/staff/rate-limits"), browser(someone))).status,
          403,
        );

        // A workspace's own limit, set with a reason; then the server's again.
        const put = <T>(body: T, headers: Record<string, string>) =>
          call(
            HttpClientRequest.put("/staff/rate-limits/ws-synthetic-busy").pipe(
              HttpClientRequest.bodyJsonUnsafe(body),
            ),
            headers,
          );
        assert.strictEqual((yield* put({ requestsPerMinute: 2_000 }, browser(desk))).status, 400);
        assert.strictEqual(
          (yield* put(
            { requestsPerMinute: 2_000, reason: "A partner's bulk import" },
            browser(someone),
          )).status,
          403,
        );
        const set = yield* put(
          { requestsPerMinute: 2_000, reason: "A partner's bulk import" },
          browser(desk),
        );
        assert.deepStrictEqual(
          [set.status, set.body],
          [200, { workspaceId: "ws-synthetic-busy", requestsPerMinute: 2_000 }],
        );
        const listed = yield* call(HttpClientRequest.get("/staff/rate-limits"), reading);
        assert.deepInclude(listed.body.workspaces[0], {
          workspaceId: "ws-synthetic-busy",
          perMinute: 2_000,
          reason: "A partner's bulk import",
          setBy: desk.userId,
        });
        assert.strictEqual(
          (yield* put({ requestsPerMinute: null, reason: "Import done" }, browser(desk))).status,
          200,
        );
        assert.deepStrictEqual(
          (yield* call(HttpClientRequest.get("/staff/rate-limits"), reading)).body.workspaces,
          [],
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "answers the same staff routes at their public /api/staff/* address with query strings kept",
    () =>
      Effect.gen(function* () {
        const desk = yield* staffMember;
        const { origin: _, ...reading } = browser(desk);
        const someoneName = `someone-${unique()}`;
        const someone = yield* signUp(someoneName);

        const health = yield* call(HttpClientRequest.get("/api/staff/health"), reading);
        assert.strictEqual(health.status, 200);
        assert.strictEqual(health.body.ready, true);

        const limits = yield* call(HttpClientRequest.get("/api/staff/rate-limits"), reading);
        assert.strictEqual(limits.status, 200);
        assert.strictEqual(limits.body.perMinute, 600);

        const users = yield* call(
          HttpClientRequest.get(`/api/staff/users?query=${encodeURIComponent(someoneName)}`),
          reading,
        );
        assert.strictEqual(users.status, 200);
        assert.isTrue(
          users.body.items.some(
            (item: { readonly userId: string }) => item.userId === someone.userId,
          ),
        );

        const due = yield* call(
          HttpClientRequest.query("/api/staff/publishing/Due").pipe(
            HttpClientRequest.bodyJsonUnsafe({ input: {} }),
          ),
          reading,
        );
        assert.strictEqual(due.status, 200);
        assert.isTrue(Predicate.isNumber(due.body.soon.total));

        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/staff/health"), browser(someone))).status,
          403,
        );
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/staff/health"), {})).status,
          401,
        );
      }).pipe(Effect.provide(served())),
  );
});
