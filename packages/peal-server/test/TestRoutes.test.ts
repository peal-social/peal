import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { MemoryAuthMail } from "../src/Auth/AuthMail.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { origin, signUp } from "./accounts.ts";
import { unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// The test routes the end-to-end run reaches in place of a database and a
// bucket (`TestRoutes.ts`): an account made staff, its sessions aged, a
// file sent to the in-memory bucket and read back from a browser's page.
// Synthetic accounts and files only.

const served = (testRoutes: "on" | "off") => {
  const mail = MemoryAuthMail;
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, {
      secret: inMemorySecret,
      mail,
      requireEmailVerification: false,
      rateLimit: false,
    }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]), mail)),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ PEAL_TEST_ROUTES: testRoutes })),
    ),
  );
};

const Session = Schema.Struct({
  session: Schema.Struct({ createdAt: Schema.String }),
  user: Schema.Struct({ role: Schema.NullishOr(Schema.String) }),
});

/** The session a cookie names, as Better Auth answers it, read afresh. */
const sessionOf = (cookie: string) =>
  Effect.gen(function* () {
    const response = yield* HttpClient.execute(
      HttpClientRequest.get("/api/auth/get-session?disableCookieCache=true").pipe(
        HttpClientRequest.setHeaders({ cookie, origin }),
      ),
    );
    return yield* Schema.decodeUnknownEffect(Session)(yield* response.json);
  }).pipe(Effect.orDie);

const post = (path: string, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
  ).pipe(Effect.orDie);

describe("the test routes", () => {
  it.live(
    "make an account staff, and move its sessions' sign-in back",
    () =>
      Effect.gen(function* () {
        const name = `staff-${unique()}`;
        const person = yield* signUp(name);
        const before = yield* sessionOf(person.cookie);
        assert.notStrictEqual(before.user.role, "admin");

        assert.strictEqual(
          (yield* post("/test/staff", { email: `${name}@example.test`, role: "admin,legal" }))
            .status,
          204,
        );
        assert.strictEqual((yield* sessionOf(person.cookie)).user.role, "admin,legal");

        assert.strictEqual(
          (yield* post("/test/sessions/age", { email: `${name}@example.test`, hours: 48 })).status,
          204,
        );
        const aged = yield* sessionOf(person.cookie);
        const moved = Date.parse(before.session.createdAt) - Date.parse(aged.session.createdAt);
        assert.strictEqual(moved, 48 * 3_600_000);

        // An address nobody signed up with is refused.
        assert.strictEqual(
          (yield* post("/test/staff", { email: "nobody@example.test", role: "admin" })).status,
          400,
        );
      }).pipe(Effect.provide(served("on"))),
    30_000,
  );

  it.live("keep a file the in-memory bucket takes, and answer it to a page of another origin", () =>
    Effect.gen(function* () {
      const key = `media/ws_synthetic/${unique()}.txt`;
      const put = yield* HttpClient.execute(
        HttpClientRequest.put(`/test/bucket/${key}`).pipe(
          HttpClientRequest.setHeaders({ "content-type": "text/plain", "if-none-match": "*" }),
          HttpClientRequest.bodyText("synthetic bytes", "text/plain"),
        ),
      );
      assert.strictEqual(put.status, 200);
      assert.strictEqual(put.headers["access-control-allow-origin"], "*");

      const got = yield* HttpClient.execute(HttpClientRequest.get(`/test/bucket/${key}?until=0`));
      assert.strictEqual(got.status, 200);
      assert.strictEqual(yield* got.text, "synthetic bytes");
      assert.strictEqual(got.headers["access-control-allow-origin"], "*");

      const preflight = yield* HttpClient.execute(HttpClientRequest.options(`/test/bucket/${key}`));
      assert.strictEqual(preflight.status, 204);
      assert.include(preflight.headers["access-control-allow-headers"] ?? "", "if-none-match");

      const missing = yield* HttpClient.execute(
        HttpClientRequest.get(`/test/bucket/media/none-${unique()}`),
      );
      assert.strictEqual(missing.status, 404);
    }).pipe(Effect.orDie, Effect.provide(served("on"))),
  );

  it.live("answer nothing while they are off", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* post("/test/staff", { email: "someone@example.test", role: "admin" })).status,
        404,
      );
      assert.strictEqual(
        (yield* post("/test/sessions/age", { email: "someone@example.test", hours: 1 })).status,
        404,
      );
      const got = yield* HttpClient.execute(HttpClientRequest.get("/test/bucket/media/any")).pipe(
        Effect.orDie,
      );
      assert.strictEqual(got.status, 404);
    }).pipe(Effect.provide(served("off"))),
  );
});
