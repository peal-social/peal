import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, ConnectSocialAccount, Forbidden, PealApi } from "@peal/domain";
import { AdAccountId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import { signMetaSignedRequest } from "../src/http/MetaDataDeletionRoutes.ts";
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

  it.live(
    "looks up matching tokens in a single store query instead of scanning every workspace",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let listDistinctCalls = 0;
          let listMetaComplianceCalls = 0;
          let listWorkspaceCalls = 0;
          const { expectAnswer, expectLogins, expectStatus, vault } = yield* setUp(
            "indexedlookup",
            providers[0],
            {
              wrapStore: (base) => ({
                ...base,
                listDistinctTokenWorkspaces: Effect.suspend(() => {
                  listDistinctCalls += 1;

                  return base.listDistinctTokenWorkspaces;
                }),
                listMetaComplianceTokens: (provider, userId) => {
                  listMetaComplianceCalls += 1;

                  return base.listMetaComplianceTokens(provider, userId);
                },
                listWorkspaceTokens: (workspaceId, accountKind) => {
                  listWorkspaceCalls += 1;

                  return base.listWorkspaceTokens(workspaceId, accountKind);
                },
              }),
            },
          );

          for (let index = 0; index < 19; index += 1) {
            yield* vault.storeSocialCredential({
              accountRefId: SocialAccountId.make(`soc_other_${String(index)}`),
              credentials: {
                accessToken: Redacted.make(`tok_other_${String(index)}`),
                externalAccountId: `page_other_${String(index)}`,
                handle: `@other_${String(index)}`,
              },
              expiresAtMs: null,
              platform: "facebook",
              providerUserId: `other_person_${String(index)}`,
              refreshToken: null,
              scopes: "",
              workspaceId: WorkspaceId.make(`ws_other_${String(index)}`),
              xAnalyticsOptIn: false,
            });
          }

          listDistinctCalls = 0;
          listMetaComplianceCalls = 0;
          listWorkspaceCalls = 0;

          yield* expectAnswer("delete", { confirmed: true, status: 200 });
          yield* expectStatus("gone");
          yield* expectLogins(0);
          expect({
            listDistinctCalls,
            listMetaComplianceCalls,
            listWorkspaceCalls,
          }).toEqual({
            listDistinctCalls: 0,
            listMetaComplianceCalls: 1,
            listWorkspaceCalls: 0,
          });
        }),
      ),
  );

  it.live(
    "matches legacy Threads tokens without providerUserId while rejecting mismatched providerUserId and Facebook externalAccountId fallbacks",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { store } = yield* setUp("safeguards", providers[0]);
          const targetUser = "meta_user_safeguard_1";

          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "tok_fb_null",
            accountKind: "social",
            accountRefId: "soc_fb_null_uid",
            expiresAtMs: null,
            externalAccountId: targetUser,
            handle: "@fb_null",
            loginCustomerId: null,
            platform: "facebook",
            providerUserId: null,
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId: "ws_safeguard_1",
            xAnalyticsOptIn: false,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "tok_ig_match",
            accountKind: "social",
            accountRefId: "soc_ig_match_uid",
            expiresAtMs: null,
            externalAccountId: "ig_ext_1",
            handle: "@ig_match",
            loginCustomerId: null,
            platform: "instagram",
            providerUserId: targetUser,
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId: "ws_safeguard_2",
            xAnalyticsOptIn: false,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "tok_ad_match",
            accountKind: "ad",
            accountRefId: "ad_meta_match_uid",
            expiresAtMs: null,
            externalAccountId: "act_ext_1",
            handle: "Meta Ad Account",
            loginCustomerId: null,
            platform: "meta",
            providerUserId: targetUser,
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId: "ws_safeguard_3",
            xAnalyticsOptIn: false,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "tok_th_legacy_null",
            accountKind: "social",
            accountRefId: "soc_th_legacy_null",
            expiresAtMs: null,
            externalAccountId: targetUser,
            handle: "@th_legacy_null",
            loginCustomerId: null,
            platform: "threads",
            providerUserId: null,
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId: "ws_safeguard_4",
            xAnalyticsOptIn: false,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "tok_th_legacy_blank",
            accountKind: "social",
            accountRefId: "soc_th_legacy_blank",
            expiresAtMs: null,
            externalAccountId: targetUser,
            handle: "@th_legacy_blank",
            loginCustomerId: null,
            platform: "threads",
            providerUserId: "  ",
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId: "ws_safeguard_5",
            xAnalyticsOptIn: false,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "tok_th_other_uid",
            accountKind: "social",
            accountRefId: "soc_th_other_uid",
            expiresAtMs: null,
            externalAccountId: targetUser,
            handle: "@th_other",
            loginCustomerId: null,
            platform: "threads",
            providerUserId: "different_user_id",
            refreshTokenCiphertext: null,
            scopes: "",
            serviceUrl: null,
            workspaceId: "ws_safeguard_6",
            xAnalyticsOptIn: false,
          });

          const fbMatches = yield* store.listMetaComplianceTokens("facebook", targetUser);
          expect(fbMatches.map((row) => row.accountRefId).toSorted()).toEqual([
            "ad_meta_match_uid",
            "soc_ig_match_uid",
          ]);

          const threadsMatches = yield* store.listMetaComplianceTokens("threads", targetUser);
          expect(threadsMatches.map((row) => row.accountRefId).toSorted()).toEqual([
            "soc_th_legacy_blank",
            "soc_th_legacy_null",
          ]);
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
