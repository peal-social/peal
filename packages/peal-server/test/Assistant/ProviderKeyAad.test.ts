import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FakeMakers } from "../../src/Assistant/Makers.ts";
import { KeyRows, ProviderKeys } from "../../src/Assistant/ProviderKeys.ts";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { browser, openWorkspace } from "../accounts.ts";
import { ports } from "../support.ts";

// Regression tests for finding C-15: POST /api/assistant/provider-keys must
// normalize provider addresses with addressOf(provider, address) before
// sealing so the AEAD AAD matches what Setup stores and Rounds / Making /
// GeneratorsLive pass to ProviderKeys.open. Synthetic ids, URLs and keys only.

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({ PEAL_TEST_ROUTES: "on", AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
);

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    Layer.merge(outsideInMemory(), FakeMakers),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(ports([])),
    Layer.provideMerge(host.clients),
    Layer.provideMerge(host.serving),
    Layer.provideMerge(MemoryStores),
    Layer.provide(settings),
  );
};

const post = <T>(path: string, body: T, headers: Record<string, string>) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders({ ...headers, "content-type": "application/json" }),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({
        status: response.status,
        body: JSON.parse(text || "null"),
      })),
    ),
    Effect.orDie,
  );

describe("assistant provider key AEAD address normalization", () => {
  it.live(
    "sealing with null or omitted address uses the provider home URL and opens cleanly through Setup and Making",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-aad-default");
        const owner = yield* openWorkspace(workspaceId, "aad-default-owner");
        const headers = browser(owner, workspaceId);
        const assistant = yield* AssistantApi.Client;
        const keys = yield* ProviderKeys;

        // 1. Explicit null address -> normalized to https://api.openai.com/v1.
        const sealedNull = yield* post(
          "/api/assistant/provider-keys",
          { provider: "openai", address: null, key: "sk-synthetic-default-null" },
          headers,
        );
        assert.strictEqual(sealedNull.status, 200);
        const genNull: number = sealedNull.body.keyGeneration;

        const connected = yield* assistant
          .ConnectProvider(
            { workspaceId, provider: "openai", address: null, keyGeneration: genNull },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        assert.strictEqual(connected.reply.connections["openai"], "https://api.openai.com/v1");

        const openedNull = yield* keys.open(
          workspaceId,
          "openai",
          "https://api.openai.com/v1",
          genNull,
        );
        assert.strictEqual(
          Option.map(openedNull, Redacted.value).pipe(Option.getOrUndefined),
          "sk-synthetic-default-null",
        );

        yield* assistant
          .ChooseModel(
            { workspaceId, use: "image", provider: "openai", model: "image-model-1" },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // End-to-end call through Making opens the key with Setup's stored address.
        const image = yield* post(
          "/api/assistant/images",
          { requestId: "aad-default-image-1", prompt: "A lighthouse", aspect: "square" },
          headers,
        );
        assert.strictEqual(image.status, 200);

        // 2. Omitted address key -> also normalized to https://api.openai.com/v1.
        const sealedOmitted = yield* post(
          "/api/assistant/provider-keys",
          { provider: "openai", key: "sk-synthetic-default-omitted" },
          headers,
        );
        assert.strictEqual(sealedOmitted.status, 200);
        const genOmitted: number = sealedOmitted.body.keyGeneration;
        assert.strictEqual(genOmitted, genNull + 1);

        yield* assistant
          .ConnectProvider(
            { workspaceId, provider: "openai", address: null, keyGeneration: genOmitted },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const openedOmitted = yield* keys.open(
          workspaceId,
          "openai",
          "https://api.openai.com/v1",
          genOmitted,
        );
        assert.strictEqual(
          Option.map(openedOmitted, Redacted.value).pipe(Option.getOrUndefined),
          "sk-synthetic-default-omitted",
        );
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "sealing with a trailing-slash custom address normalizes the AAD to match Setup and handles address updates",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-aad-slash");
        const owner = yield* openWorkspace(workspaceId, "aad-slash-owner");
        const headers = browser(owner, workspaceId);
        const assistant = yield* AssistantApi.Client;
        const keys = yield* ProviderKeys;

        const sealed = yield* post(
          "/api/assistant/provider-keys",
          {
            provider: "openai",
            address: "https://example.test/v1/",
            key: "sk-synthetic-slash-1",
          },
          headers,
        );
        assert.strictEqual(sealed.status, 200);
        const gen1: number = sealed.body.keyGeneration;

        const connected = yield* assistant
          .ConnectProvider(
            {
              workspaceId,
              provider: "openai",
              address: "https://example.test/v1/",
              keyGeneration: gen1,
            },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        assert.strictEqual(connected.reply.connections["openai"], "https://example.test/v1");

        const opened = yield* keys.open(workspaceId, "openai", "https://example.test/v1", gen1);
        assert.strictEqual(
          Option.map(opened, Redacted.value).pipe(Option.getOrUndefined),
          "sk-synthetic-slash-1",
        );

        // AEAD binding still rejects opening under a different address.
        const wrongAddress = yield* keys.open(
          workspaceId,
          "openai",
          "https://other.example.test/v1",
          gen1,
        );
        assert.isTrue(Option.isNone(wrongAddress));

        yield* assistant
          .ChooseModel(
            { workspaceId, use: "image", provider: "openai", model: "image-model-1" },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const image1 = yield* post(
          "/api/assistant/images",
          { requestId: "aad-slash-image-1", prompt: "A lighthouse", aspect: "square" },
          headers,
        );
        assert.strictEqual(image1.status, 200);

        // Saving again with the same normalized address and no new key keeps gen1 readable.
        yield* assistant
          .ConnectProvider(
            {
              workspaceId,
              provider: "openai",
              address: "https://example.test/v1///",
              keyGeneration: null,
            },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // Rotating to a new address with a trailing slash seals and opens under the new normalized URL.
        const rotated = yield* post(
          "/api/assistant/provider-keys",
          {
            provider: "openai",
            address: "https://rotated.example.test/v1/",
            key: "sk-synthetic-slash-2",
          },
          headers,
        );
        assert.strictEqual(rotated.status, 200);
        const gen2: number = rotated.body.keyGeneration;
        assert.strictEqual(gen2, gen1 + 1);

        const reconnected = yield* assistant
          .ConnectProvider(
            {
              workspaceId,
              provider: "openai",
              address: "https://rotated.example.test/v1/",
              keyGeneration: gen2,
            },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        assert.strictEqual(
          reconnected.reply.connections["openai"],
          "https://rotated.example.test/v1",
        );

        const openedRotated = yield* keys.open(
          workspaceId,
          "openai",
          "https://rotated.example.test/v1",
          gen2,
        );
        assert.strictEqual(
          Option.map(openedRotated, Redacted.value).pipe(Option.getOrUndefined),
          "sk-synthetic-slash-2",
        );
        // Old generation cannot be opened under the new address.
        const openedOldGen = yield* keys.open(
          workspaceId,
          "openai",
          "https://rotated.example.test/v1",
          gen1,
        );
        assert.isTrue(Option.isNone(openedOldGen));

        const image2 = yield* post(
          "/api/assistant/images",
          { requestId: "aad-slash-image-2", prompt: "A lighthouse", aspect: "square" },
          headers,
        );
        assert.strictEqual(image2.status, 200);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live("rejects invalid addresses with HTTP 400 before sealing any key row", () =>
    Effect.gen(function* () {
      const workspaceId = WorkspaceId.make("ws-aad-invalid");
      const owner = yield* openWorkspace(workspaceId, "aad-invalid-owner");
      const headers = browser(owner, workspaceId);
      const rows = yield* KeyRows;

      const missing = yield* post(
        "/api/assistant/provider-keys",
        { provider: "openai-compatible", address: null, key: "sk-synthetic-invalid" },
        headers,
      );
      assert.deepStrictEqual(missing, {
        status: 400,
        body: { _tag: "AddressRejected", problem: "missing" },
      });
      const missingRow = yield* rows.latest(workspaceId, "openai-compatible");
      assert.isTrue(Option.isNone(missingRow));

      const port = yield* post(
        "/api/assistant/provider-keys",
        {
          provider: "openai",
          address: "https://example.test:8443/v1",
          key: "sk-synthetic-invalid",
        },
        headers,
      );
      assert.deepStrictEqual(port, {
        status: 400,
        body: { _tag: "AddressRejected", problem: "port" },
      });

      const privateHost = yield* post(
        "/api/assistant/provider-keys",
        { provider: "openai", address: "http://10.0.0.1/v1", key: "sk-synthetic-invalid" },
        headers,
      );
      assert.deepStrictEqual(privateHost, {
        status: 400,
        body: { _tag: "AddressRefused", reason: "notPublic" },
      });

      const malformed = yield* post(
        "/api/assistant/provider-keys",
        { provider: "openai", address: "not-a-url", key: "sk-synthetic-invalid" },
        headers,
      );
      assert.deepStrictEqual(malformed, {
        status: 400,
        body: { _tag: "AddressRefused", reason: "unknownHost" },
      });

      const openaiRow = yield* rows.latest(workspaceId, "openai");
      assert.isTrue(Option.isNone(openaiRow));
    }).pipe(Effect.provide(served())),
  );
});
