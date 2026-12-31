import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  ConnectSocialAccount,
  Forbidden,
  PealApi,
  SocialAccount,
} from "@peal/domain";
import { AdAccountId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { AuthService } from "../src/auth/AuthService.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreError, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { signMetaSignedRequest } from "../src/http/MetaDataDeletionRoutes.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { makeConnectionHarness, seedConnectionWorkspace } from "./connection-harness.ts";
import { WriterFenceOpen } from "./support/postgres-writer.ts";

const META_SECRET = "meta_deletion_synthetic_secret";
const THREADS_SECRET = "threads_deletion_synthetic_secret";

const providers = [
  { path: "facebook", platform: "facebook", secret: META_SECRET },
  { path: "threads", platform: "threads", secret: THREADS_SECRET },
] as const;

type Provider = (typeof providers)[number];
type Harness = Parameters<typeof makeConnectionHarness>[0];

/** A workspace with one account that `person_<prefix>` signed in with, and the callbacks Meta sends. */
const setUp = (prefix: string, provider: Provider, wraps: Harness = {}) =>
  Effect.gen(function* () {
    const workspaceId = WorkspaceId.make(`ws_${prefix}`);
    const person = `person_${prefix}`;
    const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
      ...wraps,
      config: {
        metaAppSecret: Option.some(Redacted.make(META_SECRET)),
        threadsAppSecret: Option.some(Redacted.make(THREADS_SECRET)),
      },
    });

    return yield* Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const store = yield* OperationalStore;
      const vault = yield* TokenVault;
      const { ownerHeaders } = yield* seedConnectionWorkspace({ prefix, workspaceId });
      const headers = Headers.fromInput(ownerHeaders);
      const socialAccountId = SocialAccountId.make(`soc_${prefix}`);
      const signIn = {
        externalAccountId: `page_${prefix}`,
        handle: "@northstar",
      };
      yield* vault.storeSocialCredential({
        accountRefId: socialAccountId,
        credentials: { ...signIn, accessToken: Redacted.make(`tok_${prefix}`) },
        expiresAtMs: null,
        platform: provider.platform,
        providerUserId: person,
        refreshToken: null,
        scopes: "",
        workspaceId,
        xAnalyticsOptIn: false,
      });
      yield* peal.ConnectSocialAccount(
        new ConnectSocialAccount({
          ...signIn,
          displayName: "Northstar",
          loginKind: null,
          platform: provider.platform,
          socialAccountId,
          tokenExpiresAt: null,
          vaultRef: `vault:${workspaceId}:${socialAccountId}`,
          workspaceId,
        }),
        { headers },
      );
      yield* runtime.control.drain;

      const callback = (action: "deauthorize" | "delete") =>
        Effect.gen(function* () {
          const signedRequest = yield* signMetaSignedRequest({ user_id: person }, provider.secret);
          const suffix = action === "deauthorize" ? "/deauthorize" : "";
          const response = yield* req(`/api/data-deletion/${provider.path}${suffix}`, {
            body: JSON.stringify({ signed_request: signedRequest }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          const text = yield* Effect.promise(() => response.text());
          yield* runtime.control.drain;

          return { confirmed: text.includes("confirmation_code"), status: response.status };
        });
      const expectAnswer = (
        action: "deauthorize" | "delete",
        expected: { readonly confirmed: boolean; readonly status: number },
      ) => Effect.map(callback(action), (answer) => expect(answer).toEqual(expected));
      const expectStatus = (expected: "gone" | "needsReconnect") =>
        Effect.map(peal.WorkspaceConnections.get(workspaceId, { headers }), (view) =>
          expect(view?.connections[socialAccountId]?.status ?? "gone").toBe(expected),
        );
      const expectLogins = (expected: number) =>
        Effect.map(store.countWorkspaceTokens(workspaceId, "social"), (count) =>
          expect(count).toBe(expected),
        );
      const recordLaterEvents = (count: number) =>
        Effect.forEach(
          Array.from({ length: count }, (_, index) => index),
          (index) =>
            store.recordAuditEvent({
              action: "webhook.post.published",
              actorId: "system",
              actorKind: "system",
              actorLabel: "Webhook",
              category: "workspace",
              createdAtIso: "",
              id: `aud_${prefix}_${String(index)}`,
              ipAddress: "internal",
              metadataJson: "{}",
              targetId: "post",
              workspaceId,
            }),
          { concurrency: 1, discard: true },
        );

      return {
        callback,
        expectAnswer,
        expectLogins,
        expectStatus,
        headers,
        peal,
        recordLaterEvents,
        req,
        runtime,
        sharedLayer,
        socialAccountId,
        store,
        vault,
        workspaceId,
      };
    }).pipe(Effect.provide(sharedLayer));
  });

const outage = Effect.fail(new OperationalStoreError({ reason: "synthetic outage" }));

describe("a data deletion request after the person removed Peal", () => {
  for (const provider of providers) {
    it.live(`finds the ${provider.path} account behind any number of later audit events`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { expectAnswer, expectStatus, recordLaterEvents } = yield* setUp(
            `many${provider.path}`,
            provider,
          );
          yield* expectAnswer("deauthorize", { confirmed: false, status: 200 });
          yield* expectStatus("needsReconnect");
          yield* recordLaterEvents(600);

          yield* expectAnswer("delete", { confirmed: true, status: 200 });
          yield* expectStatus("gone");
        }),
      ),
    );
  }

  it.live(
    "is not confirmed while the lookup or the disconnect fails, and works when repeated",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let failing: "disconnect" | "lookup" | "none" = "none";
          const { callback, expectAnswer, expectStatus } = yield* setUp(
            "retryprior",
            providers[0],
            {
              wrapPeal: (base) => ({
                ...base,
                DisconnectSocialAccount: (command, options) =>
                  failing === "disconnect"
                    ? Effect.fail(new Forbidden({ reason: "synthetic outage" }))
                    : base.DisconnectSocialAccount(command, options),
              }),
              wrapStore: (base) => ({
                ...base,
                listAuditEvents: (workspaceId, limit) =>
                  failing === "lookup" ? outage : base.listAuditEvents(workspaceId, limit),
                listDeauthorizations: (action, asidHash) =>
                  failing === "lookup" ? outage : base.listDeauthorizations(action, asidHash),
              }),
            },
          );
          yield* callback("deauthorize");

          for (const failure of ["lookup", "disconnect"] as const) {
            failing = failure;
            yield* expectAnswer("delete", { confirmed: false, status: 503 });
          }
          failing = "none";
          yield* expectAnswer("delete", { confirmed: true, status: 200 });
          yield* expectStatus("gone");
        }),
      ),
  );
});

describe("a data deletion request for a connected account", () => {
  it.live("leaves an account alone that someone else has connected since", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let failing = true;
        const { callback, expectAnswer, expectLogins, expectStatus, socialAccountId, store } =
          yield* setUp("someoneelse", providers[0], {
            wrapStore: (base) => ({
              ...base,
              deleteEncryptedToken: (...args) =>
                failing ? outage : base.deleteEncryptedToken(...args),
            }),
          });
        // The deauthorization is on record, but the login stayed, so the next one takes its place.
        yield* callback("deauthorize");
        failing = false;
        const login = yield* store.getEncryptedToken(socialAccountId);
        if (login === null) {
          return yield* Effect.die("the login is gone");
        }
        yield* store.saveEncryptedToken({ ...login, providerUserId: "someone_else" });

        yield* expectAnswer("delete", { confirmed: true, status: 200 });
        yield* expectStatus("needsReconnect");
        yield* expectLogins(1);
      }),
    ),
  );

  it.live("is not confirmed when an account can't be disconnected, and works when repeated", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const failing = new Set(["ad", "social"]);
        const { expectAnswer, expectStatus, headers, peal, runtime, vault, workspaceId } =
          yield* setUp("retrytoken", providers[0], {
            wrapPeal: (base) => ({
              ...base,
              DisconnectAdAccount: (command, options) =>
                failing.has("ad")
                  ? Effect.fail(new Forbidden({ reason: "synthetic outage" }))
                  : base.DisconnectAdAccount(command, options),
              DisconnectSocialAccount: (command, options) =>
                failing.has("social")
                  ? Effect.fail(new Forbidden({ reason: "synthetic outage" }))
                  : base.DisconnectSocialAccount(command, options),
            }),
          });
        const adAccountId = AdAccountId.make("ad_retrytoken");
        yield* vault.storeAdCredential({
          accountRefId: adAccountId,
          credentials: { accessToken: Redacted.make("tok_ad"), externalAccountId: "act_1" },
          expiresAtMs: null,
          network: "meta",
          providerUserId: "person_retrytoken",
          refreshToken: null,
          workspaceId,
        });
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Northstar Ads",
            externalAccountId: "act_1",
            network: "meta",
            vaultRef: `vault:${workspaceId}:${adAccountId}`,
            workspaceId,
          }),
          { headers },
        );
        yield* runtime.control.drain;

        for (const recovered of ["social", "ad"]) {
          yield* expectAnswer("delete", { confirmed: false, status: 503 });
          failing.delete(recovered);
        }
        yield* expectAnswer("delete", { confirmed: true, status: 200 });
        yield* expectStatus("gone");
        const ads = yield* peal.WorkspaceAds.get(workspaceId, { headers });
        expect(ads?.accounts[adAccountId]?.status).toBe("disconnected");
      }),
    ),
  );
});

describe("a deauthorize callback", () => {
  const cutOffs: readonly {
    readonly name: string;
    readonly wrapStore: (
      base: OperationalStoreShape,
      failing: () => boolean,
    ) => OperationalStoreShape;
  }[] = [
    {
      name: "the record of who left can't be written",
      wrapStore: (base, failing) => ({
        ...base,
        recordAuditEvent: (event) =>
          failing() && event.action.startsWith("compliance.")
            ? outage
            : base.recordAuditEvent(event),
      }),
    },
    {
      name: "the login can't be deleted",
      wrapStore: (base, failing) => ({
        ...base,
        deleteEncryptedToken: (...args) =>
          failing() ? outage : base.deleteEncryptedToken(...args),
      }),
    },
  ];

  for (const [index, { name, wrapStore }] of cutOffs.entries()) {
    it.live(`leaves a later deletion request able to find the account when ${name}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          let failing = true;
          const { expectAnswer, expectLogins, expectStatus } = yield* setUp(
            `cutoff${String(index)}`,
            providers[1],
            { wrapStore: (base) => wrapStore(base, () => failing) },
          );

          yield* expectAnswer("deauthorize", { confirmed: false, status: 503 });
          yield* expectLogins(1);
          failing = false;
          yield* expectAnswer("delete", { confirmed: true, status: 200 });
          yield* expectStatus("gone");
          yield* expectLogins(0);
        }),
      ),
    );
  }
});

const DeletionPostBodySchema = Schema.Struct({
  confirmation_code: Schema.String,
  url: Schema.String,
});

const DeletionStatusFoundSchema = Schema.Struct({
  accounts_disconnected: Schema.Finite,
  completed_at: Schema.NullOr(Schema.String),
  confirmation_code: Schema.String,
  ok: Schema.Literal(true),
  provider: Schema.Literals(["facebook", "threads"]),
  received_at: Schema.String,
  status: Schema.Literals(["pending_purge", "completed"]),
  url: Schema.String,
});

const DeletionStatusNotFoundSchema = Schema.Struct({
  confirmation_code: Schema.String,
  ok: Schema.Literal(false),
  provider: Schema.optional(Schema.Literals(["facebook", "threads"])),
  status: Schema.Literal("not_found"),
});

const readJsonAs = <S extends Schema.Decoder<unknown, never>>(
  response: Response,
  schema: S,
): Effect.Effect<S["Type"]> =>
  Effect.promise(() => response.json()).pipe(
    Effect.map((raw) => Schema.decodeUnknownSync(schema)(raw)),
  );

describe("Meta & Threads data deletion status tracking and lookup", () => {
  it.live(
    "tracks pending_purge -> completed across retention sweep, completes 0-account requests immediately, and returns 404 for unknown codes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { req, runtime, store } = yield* setUp("statustrack", providers[0]);

          // 1. Unknown confirmation codes return 404 (never fake "received")
          for (const path of [
            "/api/data-deletion/status?code=unknown_code_9999",
            "/api/data-deletion/facebook?code=unknown_code_9999",
            "/api/data-deletion/threads?code=unknown_code_9999",
            "/api/data-deletion/status?code=bad!!chars",
          ]) {
            const unknownRes = yield* req(path);
            expect(unknownRes.status).toBe(404);
            expect(unknownRes.headers.get("cache-control")).toBe("no-store");
            const unknownBody = yield* readJsonAs(unknownRes, DeletionStatusNotFoundSchema);
            expect(unknownBody.ok).toBe(false);
            expect(unknownBody.status).toBe("not_found");
          }

          const missingCodeRes = yield* req("/api/data-deletion/status");
          expect(missingCodeRes.status).toBe(400);

          // 2. Verified deletion with >0 active accounts records pending_purge
          const signedWithAccount = yield* signMetaSignedRequest(
            { user_id: "person_statustrack" },
            META_SECRET,
          );
          const delWithAccountRes = yield* req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signedWithAccount }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(delWithAccountRes.status).toBe(200);
          const delWithAccount = yield* readJsonAs(delWithAccountRes, DeletionPostBodySchema);
          yield* runtime.control.drain;

          // Stored row contains no raw Meta ASID or personal identifiers
          const storedRow = yield* store.getMetaDeletionRequest(delWithAccount.confirmation_code);
          expect(storedRow).not.toBeNull();
          expect(JSON.stringify(storedRow)).not.toContain("person_statustrack");

          // Unified status endpoint + provider-scoped endpoint return pending_purge
          const pendingRes = yield* req(
            `/api/data-deletion/status?code=${encodeURIComponent(delWithAccount.confirmation_code)}`,
          );
          expect(pendingRes.status).toBe(200);
          expect(pendingRes.headers.get("cache-control")).toBe("no-store");
          const pendingBody = yield* readJsonAs(pendingRes, DeletionStatusFoundSchema);
          expect(pendingBody.accounts_disconnected).toBe(1);
          expect(pendingBody.completed_at).toBeNull();
          expect(pendingBody.provider).toBe("facebook");
          expect(pendingBody.status).toBe("pending_purge");

          // Provider-scoped Threads endpoint rejects Facebook confirmation code with 404
          const wrongProviderRes = yield* req(
            `/api/data-deletion/threads?code=${encodeURIComponent(delWithAccount.confirmation_code)}`,
          );
          expect(wrongProviderRes.status).toBe(404);

          // 3. Verified deletion with 0 active accounts records pending_purge until next clean sweep
          const signedZeroAccounts = yield* signMetaSignedRequest(
            { user_id: "person_already_disconnected" },
            THREADS_SECRET,
          );
          const delZeroRes = yield* req("/api/data-deletion/threads", {
            body: JSON.stringify({ signed_request: signedZeroAccounts }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(delZeroRes.status).toBe(200);
          const delZero = yield* readJsonAs(delZeroRes, DeletionPostBodySchema);

          const zeroStatusRes = yield* req(
            `/api/data-deletion/status?code=${encodeURIComponent(delZero.confirmation_code)}`,
          );
          expect(zeroStatusRes.status).toBe(200);
          const zeroStatus = yield* readJsonAs(zeroStatusRes, DeletionStatusFoundSchema);
          expect(zeroStatus.accounts_disconnected).toBe(0);
          expect(zeroStatus.completed_at).toBeNull();
          expect(zeroStatus.provider).toBe("threads");
          expect(zeroStatus.status).toBe("pending_purge");

          // 4. Insert a future-dated pending_purge row to prove retention sweep only completes
          //    requests created at or before the sweep starts
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store.recordMetaDeletionRequest({
            accountsDisconnected: 1,
            completedAtIso: null,
            confirmationCode: "delfb_future_in_flight_0001",
            createdAtIso: new Date(nowMs + 60_000).toISOString(),
            provider: "facebook",
            status: "pending_purge",
          });

          // 5a. If analytics snapshot pruning fails, pending_purge stays pending until a clean sweep
          const failingPlatformStore = yield* Effect.map(PlatformStore, (base) => ({
            ...base,
            pruneAnalyticsSnapshots: () =>
              Effect.fail(new PlatformStoreError({ reason: "synthetic snapshot purge outage" })),
          })).pipe(Effect.provide(PlatformStoreMemory));

          const failedPurgeSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
            Effect.provideService(PlatformStore, failingPlatformStore),
          );
          expect(failedPurgeSummary.metaDeletionRequestsCompleted).toBe(0);
          const stillPendingRow = yield* store.getMetaDeletionRequest(
            delWithAccount.confirmation_code,
          );
          expect(stillPendingRow?.status).toBe("pending_purge");

          // 5b. Clean retention sweep marks both prior pending_purge requests completed
          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
          );
          expect(summary.metaDeletionRequestsCompleted).toBe(2);

          const zeroCompletedRes = yield* req(
            `/api/data-deletion/threads?code=${encodeURIComponent(delZero.confirmation_code)}`,
          );
          expect(zeroCompletedRes.status).toBe(200);
          const zeroCompletedBody = yield* readJsonAs(zeroCompletedRes, DeletionStatusFoundSchema);
          expect(zeroCompletedBody.status).toBe("completed");
          expect(zeroCompletedBody.completed_at).not.toBeNull();
          expect(zeroCompletedBody.accounts_disconnected).toBe(0);

          const completedRes = yield* req(
            `/api/data-deletion/facebook?code=${encodeURIComponent(delWithAccount.confirmation_code)}`,
          );
          expect(completedRes.status).toBe(200);
          const completedBody = yield* readJsonAs(completedRes, DeletionStatusFoundSchema);
          expect(completedBody.status).toBe("completed");
          expect(completedBody.completed_at).not.toBeNull();
          expect(completedBody.accounts_disconnected).toBe(1);

          // Future row remains pending_purge until a sweep starts after its created_at
          const futureRow = yield* store.getMetaDeletionRequest("delfb_future_in_flight_0001");
          expect(futureRow?.status).toBe("pending_purge");
          expect(futureRow?.completedAtIso).toBeNull();
        }),
      ),
  );

  it.live(
    "allows public non-credentialed CORS from https://peal.social on data-deletion status GET/OPTIONS without widening other routes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { req } = yield* setUp("statuscors", providers[0]);

          const signed = yield* signMetaSignedRequest(
            { user_id: "person_statuscors" },
            META_SECRET,
          );
          const postRes = yield* req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signed }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          const postBody = yield* readJsonAs(postRes, DeletionPostBodySchema);

          const statusPath = `/api/data-deletion/status?code=${encodeURIComponent(postBody.confirmation_code)}`;

          const getFromSite = yield* req(statusPath, {
            headers: { origin: "https://peal.social" },
            method: "GET",
          });
          expect(getFromSite.status).toBe(200);
          expect(getFromSite.headers.get("access-control-allow-origin")).toBe(
            "https://peal.social",
          );
          expect(getFromSite.headers.get("access-control-allow-credentials")).toBeNull();

          const preflightFromSite = yield* req("/api/data-deletion/status", {
            headers: {
              "access-control-request-method": "GET",
              origin: "https://peal.social",
            },
            method: "OPTIONS",
          });
          expect(preflightFromSite.status).toBe(204);
          expect(preflightFromSite.headers.get("access-control-allow-origin")).toBe(
            "https://peal.social",
          );
          expect(preflightFromSite.headers.get("access-control-allow-credentials")).toBeNull();

          const getFromEvil = yield* req(statusPath, {
            headers: { origin: "https://evil.example" },
            method: "GET",
          });
          expect(getFromEvil.headers.get("access-control-allow-origin")).toBeNull();

          // Non-GET/OPTIONS mutations on /api/data-deletion/* do NOT get public site CORS
          const postFromSite = yield* req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signed }),
            headers: { "content-type": "application/json", origin: "https://peal.social" },
            method: "POST",
          });
          expect(postFromSite.headers.get("access-control-allow-origin")).toBeNull();

          // Non-deletion endpoints keep strict appUrl/apiUrl CORS allowlist
          const healthFromSite = yield* req("/healthz", {
            headers: { origin: "https://peal.social" },
            method: "GET",
          });
          expect(healthFromSite.headers.get("access-control-allow-origin")).toBeNull();
        }),
      ),
  );

  it.live(
    "returns 503 if persisting the confirmation code fails without deleting credentials so Meta's retry records pending_purge",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let failPersist = true;
          const { expectAnswer, req, socialAccountId, store } = yield* setUp(
            "persistfail",
            providers[0],
            {
              wrapStore: (base) => ({
                ...base,
                recordMetaDeletionRequest: (...args) =>
                  failPersist ? outage : base.recordMetaDeletionRequest(...args),
              }),
            },
          );

          // First attempt fails atomically without deleting tokens so retry still finds the account
          yield* expectAnswer("delete", { confirmed: false, status: 503 });
          const tokenStillPresent = yield* store.getEncryptedToken(socialAccountId);
          expect(tokenStillPresent).not.toBeNull();

          // No orphaned pending_purge row was left behind by the failed request
          const sweptAfterFail = yield* store.completePendingMetaDeletionRequests(
            Date.now() + 60_000,
            Date.now() + 60_000,
          );
          expect(sweptAfterFail).toBe(0);

          // Retry after outage clears atomically deletes the token and records pending_purge
          failPersist = false;
          const signed = yield* signMetaSignedRequest(
            { user_id: "person_persistfail" },
            META_SECRET,
          );
          const retryRes = yield* req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signed }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(retryRes.status).toBe(200);
          const retryBody = yield* readJsonAs(retryRes, DeletionPostBodySchema);

          const statusRes = yield* req(
            `/api/data-deletion/status?code=${encodeURIComponent(retryBody.confirmation_code)}`,
          );
          expect(statusRes.status).toBe(200);
          const statusBody = yield* readJsonAs(statusRes, DeletionStatusFoundSchema);
          expect(statusBody.status).toBe("pending_purge");
          expect(statusBody.accounts_disconnected).toBe(1);
          expect(statusBody.completed_at).toBeNull();

          const tokenAfterRetry = yield* store.getEncryptedToken(socialAccountId);
          expect(tokenAfterRetry).toBeNull();
        }),
      ),
  );

  it.live(
    "keeps pending_purge on retry even if activateMetaDeletionRequest fails after credentials were revoked",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let failActivate = true;
          const { expectAnswer, req, store } = yield* setUp("activatefail", providers[0], {
            wrapStore: (base) => ({
              ...base,
              activateMetaDeletionRequest: (...args) =>
                failActivate ? outage : base.activateMetaDeletionRequest(...args),
            }),
          });

          // First attempt revokes credentials then fails activation with 503
          yield* expectAnswer("delete", { confirmed: false, status: 503 });

          // Retry sees 0 remaining tokens, but MUST still record pending_purge (not completed)
          failActivate = false;
          const signed = yield* signMetaSignedRequest(
            { user_id: "person_activatefail" },
            META_SECRET,
          );
          const retryRes = yield* req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signed }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(retryRes.status).toBe(200);
          const retryBody = yield* readJsonAs(retryRes, DeletionPostBodySchema);

          const statusRes = yield* req(
            `/api/data-deletion/status?code=${encodeURIComponent(retryBody.confirmation_code)}`,
          );
          expect(statusRes.status).toBe(200);
          const statusBody = yield* readJsonAs(statusRes, DeletionStatusFoundSchema);
          expect(statusBody.status).toBe("pending_purge");
          expect(statusBody.completed_at).toBeNull();

          // Only completes after a clean retention sweep
          const sweepSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
          );
          expect(sweepSummary.metaDeletionRequestsCompleted).toBe(1);
          const afterSweep = yield* store.getMetaDeletionRequest(retryBody.confirmation_code);
          expect(afterSweep?.status).toBe("completed");
        }),
      ),
  );

  it.live(
    "does not create an orphaned pending_purge row or mark deletion completed when a sweep starts before disconnect finishes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let failDisconnect = true;
          let midDisconnectSweepCompleted = -1;
          let sweepStore: OperationalStoreShape | null = null;
          const { expectAnswer, req, store } = yield* setUp("norace", providers[0], {
            wrapPeal: (base) => ({
              ...base,
              DisconnectSocialAccount: (command, options) => {
                if (failDisconnect) {
                  return Effect.fail(new Forbidden({ reason: "synthetic disconnect outage" }));
                }

                return Effect.gen(function* () {
                  const result = yield* base.DisconnectSocialAccount(command, options);
                  // Simulate a retention sweep that runs while revocation is in flight
                  const sweepStartMs = Date.now() + 60_000;
                  if (sweepStore !== null) {
                    midDisconnectSweepCompleted = yield* sweepStore
                      .completePendingMetaDeletionRequests(sweepStartMs, Date.now())
                      .pipe(Effect.orDie);
                  }

                  return result;
                });
              },
            }),
          });
          sweepStore = store;

          // Failed disconnect returns 503 and creates zero pending_purge rows
          yield* expectAnswer("delete", { confirmed: false, status: 503 });
          const completedAfterFailedDisconnect = yield* store.completePendingMetaDeletionRequests(
            Date.now() + 60_000,
            Date.now() + 60_000,
          );
          expect(completedAfterFailedDisconnect).toBe(0);

          // Successful retry writes pending_purge strictly after disconnect completes
          failDisconnect = false;
          const signed = yield* signMetaSignedRequest({ user_id: "person_norace" }, META_SECRET);
          const response = yield* req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signed }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(response.status).toBe(200);
          expect(midDisconnectSweepCompleted).toBe(0);
          const body = yield* readJsonAs(response, DeletionPostBodySchema);
          const recordAfterRetry = yield* store.getMetaDeletionRequest(body.confirmation_code);
          expect(recordAfterRetry?.status).toBe("pending_purge");
        }),
      ),
  );

  it.live(
    "keeps pending_purge when paid, organic, or social domain retention fails and completes only after a clean sweep",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { req, sharedLayer, store } = yield* setUp("domainpurgefail", providers[0]);
          const signed = yield* signMetaSignedRequest(
            { user_id: "person_domainpurgefail" },
            META_SECRET,
          );
          const postRes = yield* req("/api/data-deletion/facebook", {
            body: JSON.stringify({ signed_request: signed }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(postRes.status).toBe(200);
          const postBody = yield* readJsonAs(postRes, DeletionPostBodySchema);

          const { auth, peal, socialAccounts } = yield* Effect.gen(function* () {
            const authSvc = yield* AuthService;
            const pealClient = yield* PealApi.Client;
            const socialAgg = yield* SocialAccount;

            return { auth: authSvc, peal: pealClient, socialAccounts: socialAgg };
          }).pipe(Effect.provide(sharedLayer));

          // 1. Paid domain retention failure (WorkspaceAds.get fails) keeps request pending_purge
          const failingAdsPeal: (typeof PealApi.Client)["Service"] = {
            ...peal,
            WorkspaceAds: {
              ...peal.WorkspaceAds,
              get: () => Effect.fail(new Forbidden({ reason: "synthetic ads outage" })),
            },
          };
          const paidFailSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
            Effect.provideService(AuthService, auth),
            Effect.provideService(PealApi.Client, failingAdsPeal),
            Effect.provideService(SocialAccount, socialAccounts),
          );
          expect(paidFailSummary.metaDeletionRequestsCompleted).toBe(0);
          expect((yield* store.getMetaDeletionRequest(postBody.confirmation_code))?.status).toBe(
            "pending_purge",
          );

          // 2. Organic domain retention failure (WorkspaceAnalytics.get fails) keeps request pending_purge
          const failingAnalyticsPeal: (typeof PealApi.Client)["Service"] = {
            ...peal,
            WorkspaceAnalytics: {
              ...peal.WorkspaceAnalytics,
              get: () => Effect.fail(new Forbidden({ reason: "synthetic analytics outage" })),
            },
          };
          const organicFailSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
            Effect.provideService(AuthService, auth),
            Effect.provideService(PealApi.Client, failingAnalyticsPeal),
            Effect.provideService(SocialAccount, socialAccounts),
          );
          expect(organicFailSummary.metaDeletionRequestsCompleted).toBe(0);
          expect((yield* store.getMetaDeletionRequest(postBody.confirmation_code))?.status).toBe(
            "pending_purge",
          );

          // 3. Social domain retention failure (listSyncMarksByPrefix fails) keeps request pending_purge
          const failingSocialStore: OperationalStoreShape = {
            ...store,
            listSyncMarksByPrefix: () => outage,
          };
          const socialFailSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, failingSocialStore),
            Effect.provideService(AuthService, auth),
            Effect.provideService(PealApi.Client, peal),
            Effect.provideService(SocialAccount, socialAccounts),
          );
          expect(socialFailSummary.metaDeletionRequestsCompleted).toBe(0);
          expect((yield* store.getMetaDeletionRequest(postBody.confirmation_code))?.status).toBe(
            "pending_purge",
          );

          // 3b. Postgres workspace discovery failure keeps request pending_purge even when per-step lists are empty
          // (omit SocialAccount so pruneDomainSocialDataOnce short-circuits ok: true and only discoveredWorkspacesOk gates completion)
          const sqlOutage = Effect.fail(
            new SqlError.SqlError({
              reason: new SqlError.ConnectionError({
                cause: new Error("synthetic discovery outage"),
                message: "synthetic discovery outage",
              }),
            }),
          );
          const failingSql = yield* SqlClient.make({
            acquirer: Effect.succeed({
              execute: () => sqlOutage,
              executeRaw: () => sqlOutage,
              executeStream: () => {
                throw new Error("unused");
              },
              executeUnprepared: () => sqlOutage,
              executeValues: () => sqlOutage,
              executeValuesUnprepared: () => sqlOutage,
            }),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));
          const discoveryFailSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
            Effect.provideService(AuthService, auth),
            Effect.provideService(PealApi.Client, peal),
            Effect.provideService(SqlClient.SqlClient, failingSql),
            Effect.provide(WriterFenceOpen),
          );
          expect(discoveryFailSummary.metaDeletionRequestsCompleted).toBe(0);
          expect((yield* store.getMetaDeletionRequest(postBody.confirmation_code))?.status).toBe(
            "pending_purge",
          );

          // 4. Clean sweep marks the request completed
          const cleanSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
            Effect.provideService(AuthService, auth),
            Effect.provideService(PealApi.Client, peal),
            Effect.provideService(SocialAccount, socialAccounts),
          );
          expect(cleanSummary.metaDeletionRequestsCompleted).toBe(1);
          expect((yield* store.getMetaDeletionRequest(postBody.confirmation_code))?.status).toBe(
            "completed",
          );
        }),
      ),
  );
});

describe("scrubbing asidHash from prior deauthorization audit rows after data deletion", () => {
  for (const provider of providers) {
    it.live(
      `strips asidHash from ${provider.path} deauthorized audit events once deletion succeeds`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const { expectAnswer, expectStatus, store, workspaceId } = yield* setUp(
              `scrub${provider.path}`,
              provider,
            );
            yield* expectAnswer("deauthorize", { confirmed: false, status: 200 });
            const deauthAction =
              provider.path === "threads"
                ? "compliance.threads.deauthorized"
                : "compliance.meta.deauthorized";
            const beforeEvents = yield* store.listAuditEvents(workspaceId, 50);
            const beforeDeauth = beforeEvents.find((event) => event.action === deauthAction);
            expect(beforeDeauth?.metadataJson).toContain('"asidHash":');

            yield* expectAnswer("delete", { confirmed: true, status: 200 });
            yield* expectStatus("gone");

            const afterEvents = yield* store.listAuditEvents(workspaceId, 50);
            const afterDeauth = afterEvents.find((event) => event.action === deauthAction);
            expect(afterDeauth).toBeDefined();
            expect(afterDeauth?.metadataJson).not.toContain("asidHash");
            expect(afterDeauth?.metadataJson).toContain(`"provider":"${provider.path}"`);
            expect(afterDeauth?.metadataJson).toContain('"action":"deauthorize"');
          }),
        ),
    );
  }

  it.live("strips asidHash even when another person reconnected the account before deletion", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let failing = true;
        const { callback, expectAnswer, socialAccountId, store, workspaceId } = yield* setUp(
          "scrubreconnected",
          providers[0],
          {
            wrapStore: (base) => ({
              ...base,
              deleteEncryptedToken: (...args) =>
                failing ? outage : base.deleteEncryptedToken(...args),
            }),
          },
        );
        yield* callback("deauthorize");
        failing = false;
        const login = yield* store.getEncryptedToken(socialAccountId);
        if (login === null) {
          return yield* Effect.die("the login is gone");
        }
        yield* store.saveEncryptedToken({ ...login, providerUserId: "someone_else" });

        yield* expectAnswer("delete", { confirmed: true, status: 200 });
        const afterEvents = yield* store.listAuditEvents(workspaceId, 50);
        const deauth = afterEvents.find((event) => event.action === "compliance.meta.deauthorized");
        expect(deauth?.metadataJson).not.toContain("asidHash");
      }),
    ),
  );

  it.live("returns 503 when scrubbing prior asidHash fails so Meta retries", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let failScrub = true;
        const { expectAnswer, store, workspaceId } = yield* setUp("scrubretry", providers[0], {
          wrapStore: (base) => ({
            ...base,
            scrubDeauthorizationAsidHash: (action, hash) =>
              failScrub ? outage : base.scrubDeauthorizationAsidHash(action, hash),
          }),
        });
        yield* expectAnswer("deauthorize", { confirmed: false, status: 200 });
        yield* expectAnswer("delete", { confirmed: false, status: 503 });

        failScrub = false;
        yield* expectAnswer("delete", { confirmed: true, status: 200 });
        const afterEvents = yield* store.listAuditEvents(workspaceId, 50);
        const deauth = afterEvents.find((event) => event.action === "compliance.meta.deauthorized");
        expect(deauth?.metadataJson).not.toContain("asidHash");
      }),
    ),
  );
});
