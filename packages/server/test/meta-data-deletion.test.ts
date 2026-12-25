import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, ConnectSocialAccount, Forbidden, PealApi } from "@peal/domain";
import { AdAccountId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreError, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { signMetaSignedRequest } from "../src/http/MetaDataDeletionRoutes.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { makeConnectionHarness, seedConnectionWorkspace } from "./connection-harness.ts";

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
          const res = yield* req(`/api/data-deletion/${provider.path}${suffix}`, {
            body: JSON.stringify({ signed_request: signedRequest }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          const text = yield* Effect.promise(() => res.text());
          yield* runtime.control.drain;

          return { confirmed: text.includes("confirmation_code"), status: res.status };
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
  res: Response,
  schema: S,
): Effect.Effect<S["Type"]> =>
  Effect.promise(() => res.json()).pipe(Effect.map((raw) => Schema.decodeUnknownSync(schema)(raw)));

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

          // 3. Verified deletion with 0 active accounts records completed immediately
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
          expect(zeroStatus.completed_at).not.toBeNull();
          expect(zeroStatus.provider).toBe("threads");
          expect(zeroStatus.status).toBe("completed");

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

          // 5b. Clean retention sweep marks prior pending_purge request completed
          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, store),
          );
          expect(summary.metaDeletionRequestsCompleted).toBe(1);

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

  it.live("returns 503 if persisting the confirmation code fails so Meta retries", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { expectAnswer } = yield* setUp("persistfail", providers[0], {
          wrapStore: (base) => ({
            ...base,
            recordMetaDeletionRequest: () => outage,
          }),
        });

        yield* expectAnswer("delete", { confirmed: false, status: 503 });
      }),
    ),
  );
});
