import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { MemoryAuthMail } from "../src/Auth/AuthMail.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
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

const post = (path: string, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
  ).pipe(Effect.orDie);

describe("the test routes", () => {
  it.live("answer nothing while they are off", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* post("/test/workspace", {
          name: "n8n",
          slug: "n8n-test",
          workspaceId: "ws_00000000000000000000000000000000",
        })).status,
        404,
      );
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
