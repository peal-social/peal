import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { ports } from "../support.ts";
import { ready, startStripeMock } from "./support.ts";

// The contract functions' routes anyone reaches, over every model in
// memory, on a server that does not bill and on one that bills against the
// payment mock. Synthetic names and addresses only.

const mock = startStripeMock();
afterAll(() => mock.stop());
beforeAll(async () => {
  if (mock.url !== "") await ready(mock.url);
}, 60_000);

const served = (settings: Record<string, string>) => {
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
        ConfigProvider.fromUnknown({ INDEX_DATABASE_URL: "postgres://unused", ...settings }),
      ),
    ),
  );
};

const Answer = Schema.Struct({ status: Schema.Finite, body: Schema.Unknown });

const call = <T = undefined>(method: "GET" | "POST", path: string, body?: T) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(
      HttpClientRequest.setHeaders({ "x-forwarded-for": "192.0.2.10" }),
    );
    const request =
      body === undefined
        ? base
        : HttpClientRequest.bodyText(base, JSON.stringify(body), "application/json");
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    const parsed: unknown = text === "" ? null : JSON.parse(text);
    return Schema.decodeSync(Answer)({ status: response.status, body: parsed });
  }).pipe(Effect.orDie);

const form = {
  kind: "cancellation",
  name: "Sam Synthetic",
  email: "sam@example.com",
  contract: null,
  desiredOn: null,
  locale: "en",
};

describe("the contract functions on a server that does not bill", () => {
  it.live("say so, and take no request", () =>
    Effect.gen(function* () {
      const status = yield* call("GET", "/api/contract-functions");
      assert.deepStrictEqual(status, {
        status: 200,
        body: { enabled: false },
      });
      const submitted = yield* call("POST", "/api/contract-requests", form);
      assert.deepStrictEqual(submitted, {
        status: 409,
        body: { _tag: "BillingOff" },
      });
    }).pipe(Effect.provide(served({}))),
  );
});

describe.skipIf(mock.url === "")("the contract functions on a server that bills", () => {
  const billing = { STRIPE_SECRET_KEY: "sk_test_syntheticcontracts", STRIPE_API_URL: mock.url };

  it.live(
    "take a request, answer when it came and nothing else, and five an hour from one address",
    () =>
      Effect.gen(function* () {
        const status = yield* call("GET", "/api/contract-functions");
        assert.deepStrictEqual(status, {
          status: 200,
          body: { enabled: true },
        });
        const sent = yield* call("POST", "/api/contract-requests", form);
        assert.strictEqual(sent.status, 201);
        assert.deepStrictEqual(
          Object.keys(
            Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(sent.body),
          ),
          ["receivedAt"],
        );
        assert.strictEqual(
          (yield* call("POST", "/api/contract-requests", { ...form, email: "not an address" }))
            .status,
          400,
        );
        assert.strictEqual(
          (yield* call("POST", "/api/contract-requests", {
            ...form,
            contract: "https://example.com",
          })).status,
          400,
        );
        const tooFar = yield* call("POST", "/api/contract-requests", {
          ...form,
          desiredOn: "2099-01-01",
        });
        assert.deepStrictEqual(tooFar, {
          status: 400,
          body: { _tag: "DesiredDayTooFar", horizonDays: 400 },
        });
        assert.strictEqual((yield* call("POST", "/api/contract-requests", form)).status, 201);
        // The sixth of the hour, the refused ones counted.
        const rateLimited = yield* call("POST", "/api/contract-requests", form);
        assert.deepStrictEqual(rateLimited, {
          status: 429,
          body: { _tag: "TooManyRequests" },
        });
      }).pipe(Effect.provide(served(billing))),
  );

  it.live("a link that names no request opens nothing, without saying why", () =>
    Effect.gen(function* () {
      const notFound = { status: 404, body: { _tag: "ContractRequestNotFound" } };
      const preview = yield* call("POST", "/api/contract-requests/preview", {
        token: "req.forged",
      });
      assert.deepStrictEqual(preview, notFound);
      const status = yield* call("POST", "/api/contract-requests/status", { token: "" });
      assert.deepStrictEqual(status, notFound);
      const confirm = yield* call("POST", "/api/contract-requests/confirm", {
        token: "req.forged",
        workspaceId: "ws-synthetic",
      });
      assert.deepStrictEqual(confirm, notFound);
    }).pipe(Effect.provide(served(billing))),
  );
});
