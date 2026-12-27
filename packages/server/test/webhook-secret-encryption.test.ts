import * as DomainInMemory from "@alchemy.run/domain/InMemory";
import * as PgClient from "@effect/sql-pg/PgClient";
import { describe, expect, it } from "@effect/vitest";
import {
  CurrentActor,
  isRedactedWebhookSecret,
  LEGACY_REDACTED_WEBHOOK_SECRET,
  Peal,
  PealApi,
  PealHandlers,
  RegisterWebhookEndpoint,
  RevokeWebhookEndpoint,
  ScrubWebhookEndpointSecret,
  WebhookEndpoint,
  WebhookEndpointState,
  WorkspaceWebhooks,
} from "@peal/domain";
import { PostId, UserId, WebhookEndpointId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { signStandardWebhook } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { decryptSecret, encryptSecret } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { makeTestServerConfig, ServerConfig } from "../src/config/ServerConfig.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { syncDomainCommandPayload } from "../src/http/DomainSync.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { CommittedDomain } from "../src/runtime/CommittedDomain.ts";
import { makeAdExecutorMemory, makePublishDispatcherMemory } from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { scrubLegacyWebhookSecretsOnce } from "../src/workers/DomainWebhookRetention.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { enqueueWorkspaceWebhookEvent } from "../src/workers/WebhookEmitter.ts";
import { startMemoryServer } from "./support/memory-server.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const encodePersistedWebhookState = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(WebhookEndpointState)),
);

const isWebhookEndpointState = Schema.is(WebhookEndpointState);

const TEST_ENCRYPTION_KEY = Redacted.value(makeTestServerConfig().encryptionKey);

const startOwnerWorkspace = () =>
  Effect.gen(function* () {
    const server = yield* startMemoryServer();
    const wsId = WorkspaceId.make("ws_wh_enc");
    const ownerId = "usr_wh_enc_owner";

    yield* server.signIn("person_tok", ownerId);
    yield* server.createWorkspace("person_tok", {
      id: wsId,
      name: "WebhookEncryption",
      ownerId,
    });
    yield* server.signIn("owner_tok", ownerId, { id: wsId, role: "owner" });

    return { ownerId, server, wsId };
  });

const readAggregateSnapshotJson = (
  server: Effect.Success<ReturnType<typeof startMemoryServer>>,
  endpointId: string,
) =>
  Effect.gen(function* () {
    const client = server.internals.commands.get("RegisterWebhookEndpoint");
    if (client === undefined) {
      return yield* Effect.die("RegisterWebhookEndpoint command client missing");
    }
    const state = yield* client.get(WebhookEndpointId.make(endpointId));
    if (!isWebhookEndpointState(state)) {
      return yield* Effect.die("Unexpected WebhookEndpoint state shape");
    }

    return encodePersistedWebhookState(state);
  });

const readViewSnapshotJson = (
  server: Effect.Success<ReturnType<typeof startMemoryServer>>,
  workspaceId: string,
) =>
  Effect.gen(function* () {
    const view = server.internals.views.get(WorkspaceWebhooks.viewName);
    if (view === undefined) {
      return yield* Effect.die("WorkspaceWebhooks view missing");
    }
    const read = yield* view.read(workspaceId);

    return encodeJson(read);
  });

describe("Webhook signing secret encryption before domain persistence", () => {
  it.live(
    "never writes plaintext signing secrets into domain storage via REST /v1 and encrypts with AES-256-GCM in peal_webhook_endpoints",
    () =>
      Effect.gen(function* () {
        const { server, wsId } = yield* startOwnerWorkspace();
        const plaintextSecret = `whsec_${btoa("synthetic_rest_webhook_key_32b!")}`;

        const response = yield* server.send("owner_tok", "RegisterWebhookEndpoint", {
          endpointId: "wh_rest_enc_1",
          events: ["post.published", "post.failed"],
          secret: plaintextSecret,
          url: "https://hooks.rest-enc.example/peal",
          workspaceId: wsId,
        });
        expect(response.status).toBe(200);
        yield* server.runtime.control.drain;

        // 1. Domain aggregate state & WorkspaceWebhooks view NEVER contain the plaintext secret
        const aggregateState = yield* readAggregateSnapshotJson(server, "wh_rest_enc_1");
        expect(aggregateState).not.toContain(plaintextSecret);
        expect(aggregateState).not.toContain("whsec_");
        expect(aggregateState).toMatch(/"secret":"redacted:[0-9a-f]{64}"/u);

        const viewState = yield* readViewSnapshotJson(server, wsId);
        expect(viewState).not.toContain(plaintextSecret);
        expect(viewState).not.toContain("whsec_");
        expect(viewState).toContain("https://hooks.rest-enc.example/peal");

        // 2. Operational store holds AES-256-GCM ciphertext (`v1:...`) that decrypts to original secret
        const active = yield* server.store.listActiveWebhookEndpoints(wsId);
        const stored = active.find((row) => row.id === "wh_rest_enc_1");
        expect(stored).toBeDefined();
        expect(stored?.secretCiphertext.startsWith("v1:")).toBe(true);
        expect(stored?.secretCiphertext).not.toContain(plaintextSecret);

        const decrypted = yield* decryptSecret(TEST_ENCRYPTION_KEY, stored?.secretCiphertext ?? "");
        expect(decrypted).toBe(plaintextSecret);

        // 3. A spurious RevokeWebhookEndpoint sync while the aggregate is still Active must not revoke
        const client = server.internals.commands.get("RegisterWebhookEndpoint");
        if (client === undefined) {
          return yield* Effect.die("RegisterWebhookEndpoint command client missing");
        }
        yield* syncDomainCommandPayload({
          commandName: "RevokeWebhookEndpoint",
          payload: { endpointId: "wh_rest_enc_1", workspaceId: wsId },
          version: 99,
        }).pipe(
          Effect.provideService(AuthService, server.auth),
          Effect.provideService(ServerConfig, makeTestServerConfig()),
          Effect.provideService(OperationalStore, server.store),
          Effect.provideService(PealApi.Client, server.peal),
          Effect.provideService(CommittedDomain, {
            adAccount: () => Effect.die("unused"),
            adChangeProposal: () => Effect.die("unused"),
            apiKey: () => Effect.die("unused"),
            connectLink: () => Effect.die("unused"),
            mediaAsset: () => Effect.die("unused"),
            post: () => Effect.die("unused"),
            reviewBatch: () => Effect.die("unused"),
            socialAccount: () => Effect.die("unused"),
            webhookEndpoint: (id) =>
              client
                .get(id)
                .pipe(
                  Effect.filterOrElse(isWebhookEndpointState, () =>
                    Effect.die("Unexpected WebhookEndpoint state"),
                  ),
                ),
            workspace: () => Effect.die("unused"),
          }),
        );
        const stillActive = yield* server.store.listActiveWebhookEndpoints(wsId);
        expect(stillActive.some((row) => row.id === "wh_rest_enc_1")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.live(
    "never writes plaintext signing secrets into domain storage via /rpc and delivers valid Standard Webhooks HMAC signatures",
    () =>
      Effect.gen(function* () {
        const { server, wsId } = yield* startOwnerWorkspace();
        const plaintextSecret = `whsec_${btoa("synthetic_rpc_webhook_key_32by!")}`;

        const rpcRes = yield* server.rpc("owner_tok", [
          {
            _tag: "Request",
            headers: [],
            id: "rpc_reg_wh_1",
            payload: {
              input: {
                endpointId: "wh_rpc_enc_1",
                events: ["post.published"],
                secret: plaintextSecret,
                url: "https://hooks.rpc-enc.example/peal",
                workspaceId: wsId,
              },
              options: { consistency: "strong" },
            },
            tag: "RegisterWebhookEndpoint",
          },
        ]);
        expect(rpcRes.status).toBe(200);
        yield* server.runtime.control.drain;

        const aggregateState = yield* readAggregateSnapshotJson(server, "wh_rpc_enc_1");
        expect(aggregateState).not.toContain(plaintextSecret);
        expect(aggregateState).not.toContain("whsec_");
        expect(aggregateState).toMatch(/"secret":"redacted:[0-9a-f]{64}"/u);

        // Enqueue and deliver a real webhook event and verify Standard Webhooks HMAC signature
        const delivered: Array<{
          readonly body: string;
          readonly headers: Record<string, string>;
          readonly url: string;
        }> = [];
        const fakeHttp = PublicHttpFake((request) => {
          const headers: Record<string, string> = {};
          for (const [key, value] of Object.entries(request.headers)) {
            headers[key.toLowerCase()] = value;
          }
          const body =
            request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
          delivered.push({ body, headers, url: request.url });
          return { body: '{"ok":true}', status: 200 };
        });

        const enqueued = yield* enqueueWorkspaceWebhookEvent({
          event: {
            data: {
              postId: PostId.make("post_wh_hmac_1"),
            },
            type: "post.published",
          },
          eventIdentity: "evt_hmac_1",
          occurredAt: DateTime.makeUnsafe("2026-12-25T12:00:00Z"),
          subjectId: "post_wh_hmac_1",
          workspaceId: wsId,
        }).pipe(Effect.provideService(OperationalStore, server.store));
        expect(enqueued.queued).toBe(true);

        const deliverySummary = yield* runWebhookDeliveryOnce().pipe(
          Effect.provideService(OperationalStore, server.store),
          Effect.provideService(ServerConfig, makeTestServerConfig()),
          Effect.provide(fakeHttp),
        );
        expect(deliverySummary.delivered).toBe(1);
        expect(delivered.length).toBe(1);

        const deliveredRequest = delivered[0];
        expect(deliveredRequest).toBeDefined();
        const expectedSignature = yield* signStandardWebhook({
          body: deliveredRequest?.body ?? "",
          eventId: deliveredRequest?.headers["webhook-id"] ?? "",
          secret: plaintextSecret,
          timestampSeconds: Number(deliveredRequest?.headers["webhook-timestamp"] ?? "0"),
        });
        expect(deliveredRequest?.headers["webhook-signature"]).toBe(expectedSignature);
      }).pipe(Effect.scoped),
  );

  it.live(
    "preserves commandId idempotent replay, rejects different secrets with CommandIdReused, and supports max-length 256-char secrets",
    () =>
      Effect.gen(function* () {
        const { server, wsId } = yield* startOwnerWorkspace();
        const maxLengthSecret = `whsec_${"x".repeat(250)}`;
        expect(maxLengthSecret.length).toBe(256);

        const first = yield* server.send(
          "owner_tok",
          "RegisterWebhookEndpoint",
          {
            endpointId: "wh_replay_256",
            events: ["post.published"],
            secret: maxLengthSecret,
            url: "https://hooks.replay.example/peal",
            workspaceId: wsId,
          },
          "cmd_wh_replay_1",
        );
        expect(first.status).toBe(200);

        // Same commandId + same plaintext secret -> idempotent replay returns original receipt
        const replaySame = yield* server.send(
          "owner_tok",
          "RegisterWebhookEndpoint",
          {
            endpointId: "wh_replay_256",
            events: ["post.published"],
            secret: maxLengthSecret,
            url: "https://hooks.replay.example/peal",
            workspaceId: wsId,
          },
          "cmd_wh_replay_1",
        );
        expect(replaySame).toEqual(first);

        // Same commandId + different secret -> rejected with CommandIdReused (422)
        const replayDifferent = yield* server.send(
          "owner_tok",
          "RegisterWebhookEndpoint",
          {
            endpointId: "wh_replay_256",
            events: ["post.published"],
            secret: `whsec_${"y".repeat(250)}`,
            url: "https://hooks.replay.example/peal",
            workspaceId: wsId,
          },
          "cmd_wh_replay_1",
        );
        expect(replayDifferent.status).toBe(422);
        expect(replayDifferent.text).toContain("CommandIdReused");

        // Decrypted secret matches full 256-char secret while domain holds only 73-char digest
        const active = yield* server.store.listActiveWebhookEndpoints(wsId);
        const stored = active.find((row) => row.id === "wh_replay_256");
        expect(stored).toBeDefined();
        const decrypted = yield* decryptSecret(TEST_ENCRYPTION_KEY, stored?.secretCiphertext ?? "");
        expect(decrypted).toBe(maxLengthSecret);

        const aggregateState = yield* readAggregateSnapshotJson(server, "wh_replay_256");
        expect(aggregateState).not.toContain(maxLengthSecret);
        expect(aggregateState).toMatch(/"secret":"redacted:[0-9a-f]{64}"/u);

        // Revoking and replaying original commandId keeps endpoint revoked
        const revokeRes = yield* server.send("owner_tok", "RevokeWebhookEndpoint", {
          endpointId: "wh_replay_256",
          workspaceId: wsId,
        });
        expect(revokeRes.status).toBe(200);
        const replayAfterRevoke = yield* server.send(
          "owner_tok",
          "RegisterWebhookEndpoint",
          {
            endpointId: "wh_replay_256",
            events: ["post.published"],
            secret: maxLengthSecret,
            url: "https://hooks.replay.example/peal",
            workspaceId: wsId,
          },
          "cmd_wh_replay_1",
        );
        expect(replayAfterRevoke).toEqual(first);
        const activeAfterRevoke = yield* server.store.listActiveWebhookEndpoints(wsId);
        expect(activeAfterRevoke.some((row) => row.id === "wh_replay_256")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.live(
    "scrubs legacy plaintext secrets from WebhookEndpoint aggregate and WorkspaceWebhooks view via ScrubWebhookEndpointSecret",
    () =>
      Effect.gen(function* () {
        // Run directly on raw Peal.layer (bypassing CommandGuard) to simulate legacy pre-fix rows
        const inMemory = DomainInMemory.make();
        const wsId = WorkspaceId.make("ws_legacy_scrub");
        const ownerId = UserId.make("usr_legacy_owner");
        const activeHookId = WebhookEndpointId.make("wh_legacy_active");
        const revokedHookId = WebhookEndpointId.make("wh_legacy_revoked");
        const legacySecretA = "whsec_legacy_plaintext_secret_alpha_1234";
        const legacySecretB = "whsec_legacy_plaintext_secret_beta_5678";

        const coreInfra = Layer.mergeAll(
          AuthServiceMemory,
          MailerMemory,
          MediaStorageMemory,
          PostHogServiceMemory,
          Layer.succeed(ServerConfig, makeTestServerConfig()),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          makePaymentProviderMemory().layer,
          makePublishDispatcherMemory().layer,
          makeAdExecutorMemory().layer,
        ).pipe(Layer.provide(coreInfra));
        const rawLayer = Peal.layer(PealHandlers).pipe(
          Layer.provide(externals),
          Layer.provide(inMemory.layer),
        );

        const ownerActor = {
          _tag: "Member" as const,
          email: "owner@legacy.example",
          role: "owner" as const,
          userId: ownerId,
          via: { _tag: "Session" as const, secondFactor: true },
          workspaceId: wsId,
        };

        yield* Effect.gen(function* () {
          const webhookEndpoints = yield* WebhookEndpoint;
          const workspaceWebhooks = yield* WorkspaceWebhooks;

          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: activeHookId,
              events: ["post.published"],
              secret: Redacted.make(legacySecretA),
              url: "https://hooks.legacy-a.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: revokedHookId,
              events: ["post.failed"],
              secret: Redacted.make(legacySecretB),
              url: "https://hooks.legacy-b.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RevokeWebhookEndpoint({
              endpointId: revokedHookId,
              workspaceId: wsId,
            }),
          );
          yield* inMemory.control.drain;

          // Confirm legacy plaintext secret is present before rewrite
          const beforeActive = yield* webhookEndpoints.get(activeHookId);
          expect(beforeActive._tag).toBe("Active");
          if (beforeActive._tag === "Active") {
            expect(Redacted.value(beforeActive.secret)).toBe(legacySecretA);
          }

          // Run ScrubWebhookEndpointSecret on both active and revoked legacy endpoints
          const receiptA = yield* webhookEndpoints.rewrite(
            activeHookId,
            new ScrubWebhookEndpointSecret(),
          );
          const receiptB = yield* webhookEndpoints.rewrite(
            revokedHookId,
            new ScrubWebhookEndpointSecret(),
          );
          yield* inMemory.control.drain;

          expect(receiptA.changed).toBe(1);
          expect(receiptB.changed).toBe(1);

          const afterActive = yield* webhookEndpoints.get(activeHookId);
          expect(afterActive._tag).toBe("Active");
          if (afterActive._tag === "Active") {
            expect(Redacted.value(afterActive.secret)).toBe(LEGACY_REDACTED_WEBHOOK_SECRET);
            expect(isRedactedWebhookSecret(Redacted.value(afterActive.secret))).toBe(true);
          }

          // Active endpoint remains listed in WorkspaceWebhooks; revoked stays absent
          const viewOption = yield* workspaceWebhooks.get(wsId);
          const view = Option.getOrUndefined(viewOption);
          expect(view?.endpoints[activeHookId]?.url).toBe("https://hooks.legacy-a.example/peal");
          expect(view?.endpoints[revokedHookId]).toBeUndefined();

          // Re-running is a zero-change no-op
          const secondA = yield* webhookEndpoints.rewrite(
            activeHookId,
            new ScrubWebhookEndpointSecret(),
          );
          const secondB = yield* webhookEndpoints.rewrite(
            revokedHookId,
            new ScrubWebhookEndpointSecret(),
          );
          expect(secondA.changed).toBe(0);
          expect(secondB.changed).toBe(0);
        }).pipe(Effect.provideService(CurrentActor, ownerActor), Effect.provide(rawLayer));
      }).pipe(Effect.scoped),
  );

  it.live(
    "scrubLegacyWebhookSecretsOnce skips active endpoints without a decryptable encrypted copy, scrubs verified active and revoked endpoints, and skips invalid IDs",
    () =>
      Effect.gen(function* () {
        // Without SqlClient / WebhookEndpoint in context, returns 0 cleanly
        const withoutServices = yield* scrubLegacyWebhookSecretsOnce();
        expect(withoutServices).toBe(0);

        const inMemory = DomainInMemory.make();
        const wsId = WorkspaceId.make("ws_worker_scrub");
        const ownerId = UserId.make("usr_worker_scrub_owner");
        const verifiedActiveHookId = WebhookEndpointId.make("wh_worker_legacy_1");
        const missingRowActiveHookId = WebhookEndpointId.make("wh_worker_missing_row");
        const corruptCipherActiveHookId = WebhookEndpointId.make("wh_worker_corrupt_ct");
        const blankCopyActiveHookId = WebhookEndpointId.make("wh_worker_blank_copy");
        const revokedHookId = WebhookEndpointId.make("wh_worker_revoked_1");
        const cleanHookId = WebhookEndpointId.make("wh_worker_clean_1");

        const validCiphertext = yield* encryptSecret(
          TEST_ENCRYPTION_KEY,
          "whsec_worker_legacy_plain_123456",
        );
        const wrongKeyCiphertext = yield* encryptSecret(
          "different_wrong_master_encryption_key_32b",
          "whsec_worker_corrupt_plain_123456",
        );

        const blankCiphertext = yield* encryptSecret(TEST_ENCRYPTION_KEY, " ");

        const coreInfra = Layer.mergeAll(
          AuthServiceMemory,
          MailerMemory,
          MediaStorageMemory,
          PostHogServiceMemory,
          Layer.succeed(ServerConfig, makeTestServerConfig()),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          makePaymentProviderMemory().layer,
          makePublishDispatcherMemory().layer,
          makeAdExecutorMemory().layer,
        ).pipe(Layer.provide(coreInfra));
        const rawLayer = Peal.layer(PealHandlers).pipe(
          Layer.provide(externals),
          Layer.provide(inMemory.layer),
        );

        const unsupportedError = new SqlError.SqlError({
          reason: new SqlError.UnknownError({
            cause: new Error("Unsupported"),
            message: "Unsupported",
          }),
        });
        const unsupported = Effect.fail(unsupportedError);
        const legacyIdRows = [
          { endpoint_id: "invalid id with spaces!" },
          { endpoint_id: verifiedActiveHookId },
          { endpoint_id: missingRowActiveHookId },
          { endpoint_id: corruptCipherActiveHookId },
          { endpoint_id: blankCopyActiveHookId },
          { endpoint_id: revokedHookId },
          { endpoint_id: cleanHookId },
        ];
        const ciphertextById = new Map<string, string>([
          [verifiedActiveHookId, validCiphertext],
          [corruptCipherActiveHookId, wrongKeyCiphertext],
          [blankCopyActiveHookId, blankCiphertext],
          [cleanHookId, validCiphertext],
        ]);
        const queryRows = (sqlText: string, params: ReadonlyArray<unknown>) => {
          if (sqlText.includes("peal_webhook_endpoints")) {
            const endpointId = Predicate.isString(params[0]) ? params[0] : "";
            const workspaceId = Predicate.isString(params[1]) ? params[1] : "";
            const ct = workspaceId === wsId ? ciphertextById.get(endpointId) : undefined;
            return Effect.succeed(ct !== undefined ? [{ secret_ciphertext: ct }] : []);
          }
          return Effect.succeed(legacyIdRows);
        };
        const connection: Connection = {
          execute: (sqlText, params) => queryRows(sqlText, params),
          executeRaw: (sqlText, params) => queryRows(sqlText, params),
          executeStream: () => Stream.fail(unsupportedError),
          executeUnprepared: () => unsupported,
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };
        const fakeSqlLayer = Layer.effect(
          SqlClient.SqlClient,
          SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer)),
        );

        const ownerActor = {
          _tag: "Member" as const,
          email: "owner@worker-scrub.example",
          role: "owner" as const,
          userId: ownerId,
          via: { _tag: "Session" as const, secondFactor: true },
          workspaceId: wsId,
        };

        yield* Effect.gen(function* () {
          const webhookEndpoints = yield* WebhookEndpoint;

          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: verifiedActiveHookId,
              events: ["post.published"],
              secret: Redacted.make("whsec_worker_legacy_plain_123456"),
              url: "https://hooks.worker-legacy.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: missingRowActiveHookId,
              events: ["post.published"],
              secret: Redacted.make("whsec_worker_missing_row_123456"),
              url: "https://hooks.worker-missing.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: corruptCipherActiveHookId,
              events: ["post.published"],
              secret: Redacted.make("whsec_worker_corrupt_plain_123456"),
              url: "https://hooks.worker-corrupt.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: blankCopyActiveHookId,
              events: ["post.published"],
              secret: Redacted.make("whsec_worker_blank_plain_123456"),
              url: "https://hooks.worker-blank.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: revokedHookId,
              events: ["post.published"],
              secret: Redacted.make("whsec_worker_revoked_plain_123456"),
              url: "https://hooks.worker-revoked.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RevokeWebhookEndpoint({
              endpointId: revokedHookId,
              workspaceId: wsId,
            }),
          );
          yield* webhookEndpoints.send(
            new RegisterWebhookEndpoint({
              endpointId: cleanHookId,
              events: ["post.published"],
              secret: Redacted.make(LEGACY_REDACTED_WEBHOOK_SECRET),
              url: "https://hooks.worker-clean.example/peal",
              workspaceId: wsId,
            }),
          );
          yield* inMemory.control.drain;

          // Without ServerConfig, active endpoints fail closed while revoked endpoint still scrubs (1)
          const withoutConfig = yield* scrubLegacyWebhookSecretsOnce();
          expect(withoutConfig).toBe(1);
          const beforeConfigActive = yield* webhookEndpoints.get(verifiedActiveHookId);
          expect(beforeConfigActive._tag).toBe("Active");
          if (beforeConfigActive._tag === "Active") {
            expect(Redacted.value(beforeConfigActive.secret)).toBe(
              "whsec_worker_legacy_plain_123456",
            );
          }

          // With ServerConfig, only verifiedActiveHookId changes (1); missing/corrupt active rows are preserved
          const scrubbed = yield* scrubLegacyWebhookSecretsOnce().pipe(
            Effect.provideService(ServerConfig, makeTestServerConfig()),
          );
          expect(scrubbed).toBe(1);

          const afterVerified = yield* webhookEndpoints.get(verifiedActiveHookId);
          expect(afterVerified._tag).toBe("Active");
          if (afterVerified._tag === "Active") {
            expect(Redacted.value(afterVerified.secret)).toBe(LEGACY_REDACTED_WEBHOOK_SECRET);
          }

          const afterMissing = yield* webhookEndpoints.get(missingRowActiveHookId);
          expect(afterMissing._tag).toBe("Active");
          if (afterMissing._tag === "Active") {
            expect(Redacted.value(afterMissing.secret)).toBe("whsec_worker_missing_row_123456");
          }

          const afterCorrupt = yield* webhookEndpoints.get(corruptCipherActiveHookId);
          expect(afterCorrupt._tag).toBe("Active");
          if (afterCorrupt._tag === "Active") {
            expect(Redacted.value(afterCorrupt.secret)).toBe("whsec_worker_corrupt_plain_123456");
          }

          // An encrypted copy that holds nothing can't replace the secret.
          const afterBlank = yield* webhookEndpoints.get(blankCopyActiveHookId);
          expect(afterBlank._tag === "Active" && Redacted.value(afterBlank.secret)).toBe(
            "whsec_worker_blank_plain_123456",
          );

          // Re-running counts 0 because verified active + revoked endpoints are already redacted and unverified ones stay skipped
          const secondRun = yield* scrubLegacyWebhookSecretsOnce().pipe(
            Effect.provideService(ServerConfig, makeTestServerConfig()),
          );
          expect(secondRun).toBe(0);
        }).pipe(
          Effect.provideService(CurrentActor, ownerActor),
          Effect.provide([rawLayer, fakeSqlLayer]),
        );
      }).pipe(Effect.scoped),
  );
});
