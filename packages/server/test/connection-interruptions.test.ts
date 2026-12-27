import { describe, expect, it } from "@effect/vitest";
import { Forbidden, PealApi, WorkspaceListFull } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  CONNECT_SESSION_CLAIM_MS,
  OperationalStore,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { CommittedDomain } from "../src/runtime/CommittedDomain.ts";
import type { HiddenLoginSighting } from "../src/workers/HiddenLogins.ts";
import {
  HIDDEN_LOGIN_GRACE_MS,
  HiddenLoginSightings,
  removeHiddenLoginsOnce,
} from "../src/workers/HiddenLogins.ts";
import {
  X_CALLBACK,
  blueskyIdentityReply,
  createSocialSession,
  fakeMetaAds,
  fakeX,
  finishOAuthFlow,
  jsonReply,
  makeConnectionHarness,
  metaConfig,
  seedConnectionWorkspace,
  seedXAccount,
  startOAuthFlow,
  xConfig,
} from "./connection-harness.ts";

/** Pauses the first credential write until `resume`, and tells when it was reached. */
const pauseFirstWrite = () => {
  const reached = Deferred.makeUnsafe<void>();
  const resume = Deferred.makeUnsafe<void>();
  const wrapStore = (base: OperationalStoreShape): OperationalStoreShape => ({
    ...base,
    connectEncryptedToken: (record, maxAccounts) =>
      Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(Deferred.await(resume)),
        Effect.andThen(base.connectEncryptedToken(record, maxAccounts)),
      ),
  });

  return { reached, resume, wrapStore };
};

const flows = [
  {
    accountKind: "social",
    callback: X_CALLBACK,
    config: xConfig,
    createSession: createSocialSession,
    onOutbound: fakeX(),
    startPath: "social/x/start",
  },
  {
    accountKind: "ad",
    callback: "/api/oauth/ads/meta/callback",
    config: metaConfig,
    createSession: (
      request: Parameters<typeof createSocialSession>[0],
      headers: Readonly<Record<string, string>>,
    ) =>
      Effect.gen(function* () {
        const response = yield* request("/v1/ads/connections/sessions", {
          body: JSON.stringify({
            network: "meta",
            redirectUrl: "https://customer.example/callback",
          }),
          headers,
          method: "POST",
        });
        expect(response.status).toBe(200);
        const raw = yield* Effect.promise(() => response.json());

        return Schema.decodeUnknownSync(
          Schema.Struct({ data: Schema.Struct({ id: Schema.String }) }),
        )(raw).data.id;
      }),
    onOutbound: fakeMetaAds,
    startPath: "ads/meta/start",
  },
] as const;

describe("a connect session whose callback is cut short", () => {
  for (const flow of flows) {
    const { accountKind, callback, config, createSession, onOutbound, startPath } = flow;

    it.live(`still connects the ${accountKind} account when the customer closes the tab`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const prefix = `closedtab${accountKind}`;
          const workspaceId = WorkspaceId.make(`ws_${prefix}`);
          const { reached, resume, wrapStore } = pauseFirstWrite();
          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
            config,
            onOutbound,
            wrapStore,
          });

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const { ownerHeaders } = yield* seedConnectionWorkspace({ prefix, workspaceId });
            yield* runtime.control.drain;
            const sessionId = yield* createSession(req, ownerHeaders);
            const started = yield* startOAuthFlow(
              req,
              `/api/public/connect/${sessionId}/${startPath}`,
            );

            // Leaving this scope aborts the request, as closing the tab does.
            const testScope = yield* Effect.scope;
            const request = yield* Effect.scoped(
              Effect.gen(function* () {
                const signal = yield* Effect.abortSignal;
                const fiber = yield* req(`${callback}?code=closed&state=${started.state}`, {
                  headers: { cookie: started.cookie },
                  signal,
                }).pipe(Effect.forkIn(testScope));
                yield* Deferred.await(reached);

                return fiber;
              }),
            );
            yield* Deferred.succeed(resume, undefined);
            yield* Fiber.await(request);

            const connected = yield* store.countWorkspaceTokens(workspaceId, accountKind);
            expect(connected).toBe(1);
            const page = yield* req(`/api/public/connect/${sessionId}`);
            expect(page.status).toBe(404);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    );

    it.live(`can be used again after connecting the ${accountKind} account crashed`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const prefix = `crash${accountKind}`;
          const workspaceId = WorkspaceId.make(`ws_${prefix}`);
          let crashed = false;
          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
            config,
            onOutbound,
            wrapStore: (base) => ({
              ...base,
              connectEncryptedToken: (record, maxAccounts) =>
                Effect.suspend(() => {
                  if (crashed) {
                    return base.connectEncryptedToken(record, maxAccounts);
                  }
                  crashed = true;

                  return Effect.die("synthetic crash");
                }),
            }),
          });

          yield* Effect.gen(function* () {
            const { ownerHeaders } = yield* seedConnectionWorkspace({ prefix, workspaceId });
            yield* runtime.control.drain;
            const sessionId = yield* createSession(req, ownerHeaders);
            const path = `/api/public/connect/${sessionId}/${startPath}`;
            const first = yield* startOAuthFlow(req, path);
            const second = yield* startOAuthFlow(req, path);

            const failed = yield* req(`${callback}?code=crash&state=${first.state}`, {
              headers: { cookie: first.cookie },
            });
            expect(failed.status).toBe(500);

            const query = yield* finishOAuthFlow(
              req,
              { callbackPath: callback, code: "crash" },
              second,
            );
            expect(query.get("oauth_error")).toBeNull();
            expect(query.get("accountId")).not.toBeNull();
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    );
  }

  it.effect("is handed over once a claim left by a stopped server has lapsed", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const nowMs = yield* Clock.currentTimeMillis;
      yield* store.saveVisitorToken({
        expiresAtMs: nowMs + 3_600_000,
        kind: "connect",
        metadataJson: "{}",
        resourceId: "cs_lapsed",
        revoked: false,
        tokenHash: "hash_lapsed",
        workspaceId: "ws_lapsed",
      });
      const first = yield* store.claimConnectSession("hash_lapsed");
      expect(first).toBe(nowMs);

      yield* TestClock.adjust(CONNECT_SESSION_CLAIM_MS - 1);
      const whileHeld = yield* store.claimConnectSession("hash_lapsed");
      expect(whileHeld).toBeNull();

      yield* TestClock.adjust(1);
      const second = yield* store.claimConnectSession("hash_lapsed");
      expect(second).toBe(nowMs + CONNECT_SESSION_CLAIM_MS);

      // The caller whose claim lapsed cannot give away the new one.
      yield* store.releaseConnectSession("hash_lapsed", nowMs);
      const afterStaleRelease = yield* store.claimConnectSession("hash_lapsed");
      expect(afterStaleRelease).toBeNull();
      yield* store.releaseConnectSession("hash_lapsed", nowMs + CONNECT_SESSION_CLAIM_MS);
      const afterRelease = yield* store.claimConnectSession("hash_lapsed");
      expect(afterRelease).not.toBeNull();
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );
});

describe("a Bluesky connection whose request is cut short", () => {
  const account = {
    did: "did:plc:cutshort",
    handle: "cutshort.bsky.social",
    pds: "https://bsky.social",
  };
  const fakeBluesky = (request: HttpClientRequest.HttpClientRequest) =>
    request.url === "https://bsky.social/xrpc/com.atproto.server.createSession"
      ? jsonReply({
          accessJwt: "bsky_access",
          did: account.did,
          handle: account.handle,
          refreshJwt: "bsky_refresh",
        })
      : (blueskyIdentityReply(request, [account]) ?? jsonReply({}, 404));

  for (const route of ["app", "api"] as const) {
    it.live(`still connects the account through the ${route} route`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const prefix = `bskycut${route}`;
          const workspaceId = WorkspaceId.make(`ws_${prefix}`);
          const written = Deferred.makeUnsafe<void>();
          const resume = Deferred.makeUnsafe<void>();
          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
            onOutbound: fakeBluesky,
            wrapStore: (base) => ({
              ...base,
              connectEncryptedToken: (record, maxAccounts) =>
                base
                  .connectEncryptedToken(record, maxAccounts)
                  .pipe(
                    Effect.tap(() =>
                      Deferred.succeed(written, undefined).pipe(
                        Effect.andThen(Deferred.await(resume)),
                      ),
                    ),
                  ),
            }),
          });

          yield* Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const store = yield* OperationalStore;
            const { apiHeaders, ownerHeaders } = yield* seedConnectionWorkspace({
              prefix,
              workspaceId,
            });
            yield* runtime.control.drain;

            // Leaving this scope aborts the request, as closing the tab does.
            const testScope = yield* Effect.scope;
            const request = yield* Effect.scoped(
              Effect.gen(function* () {
                const signal = yield* Effect.abortSignal;
                const fiber = yield* req(
                  route === "app"
                    ? `/api/oauth/${workspaceId}/social/bluesky/connect`
                    : "/v1/connections/bluesky/app-password",
                  {
                    body: JSON.stringify({
                      appPassword: "synthetic-app-password",
                      identifier: account.handle,
                    }),
                    headers: route === "app" ? ownerHeaders : apiHeaders,
                    method: "POST",
                    signal,
                  },
                ).pipe(Effect.forkIn(testScope));
                yield* Deferred.await(written);

                return fiber;
              }),
            );
            yield* Deferred.succeed(resume, undefined);
            yield* Fiber.await(request);
            yield* runtime.control.drain;

            const [login] = yield* store.listWorkspaceTokens(workspaceId, "social");
            const view = yield* peal.WorkspaceConnections.get(workspaceId, {
              headers: Headers.fromInput(ownerHeaders),
            });
            expect(login).toBeDefined();
            expect(Object.keys(view?.connections ?? {})).toEqual([login?.accountRefId ?? "none"]);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    );
  }
});

describe("a login whose account was never connected", () => {
  const logins = [
    { kind: "social", platform: "x" },
    { kind: "ad", platform: "meta" },
  ] as const;

  const setUp = (prefix: string) =>
    Effect.gen(function* () {
      const workspaceId = WorkspaceId.make(`ws_${prefix}`);
      const { runtime, sharedLayer } = yield* makeConnectionHarness({ config: xConfig });
      const store = yield* OperationalStore.pipe(Effect.provide(sharedLayer));
      const saveLogin = (
        accountRefId: string,
        accountKind: "ad" | "social",
        platform: string,
        accessTokenCiphertext = `cipher_${accountRefId}`,
      ) =>
        store.saveEncryptedToken({
          accessTokenCiphertext,
          accountKind,
          accountRefId,
          expiresAtMs: null,
          externalAccountId: `ext_${accountRefId}`,
          handle: accountRefId,
          loginCustomerId: null,
          platform,
          refreshTokenCiphertext: null,
          scopes: "",
          serviceUrl: null,
          workspaceId,
          xAnalyticsOptIn: false,
        });
      // Each step of the clock is one look of the worker.
      const seen = new Map<string, HiddenLoginSighting>();
      const lookAt = (nowMs: number) =>
        TestClock.setTime(nowMs).pipe(
          Effect.andThen(removeHiddenLoginsOnce),
          Effect.provideService(HiddenLoginSightings, seen),
          Effect.provide([sharedLayer, TestClock.layer()]),
        );

      yield* seedConnectionWorkspace({ prefix, workspaceId }).pipe(Effect.provide(sharedLayer));
      yield* seedXAccount({
        accountId: `soc_real_${prefix}`,
        oauthClientId: null,
        prefix,
        workspaceId,
      }).pipe(Effect.provide(sharedLayer));

      const expectRemoved = (nowMs: number, expected: number) =>
        Effect.map(lookAt(nowMs), (removed) => expect(removed).toBe(expected));
      const expectKept = (accountRefId: string) =>
        Effect.map(store.getEncryptedToken(accountRefId), (login) => expect(login).not.toBeNull());

      return { expectKept, expectRemoved, runtime, saveLogin, sharedLayer, store, workspaceId };
    });

  for (const { kind, platform } of logins) {
    it.live(`is removed for ${kind} accounts, and the connected account stays`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const prefix = `hidden${kind}`;
          const { expectKept, expectRemoved, runtime, saveLogin, store, workspaceId } =
            yield* setUp(prefix);
          yield* saveLogin(`hidden_${kind}`, kind, platform);
          yield* runtime.control.drain;

          // A connection may be between its two writes, so the first look removes nothing.
          yield* expectRemoved(0, 0);
          yield* expectRemoved(HIDDEN_LOGIN_GRACE_MS - 1, 0);
          yield* expectKept(`hidden_${kind}`);

          yield* expectRemoved(HIDDEN_LOGIN_GRACE_MS, 1);
          const left = yield* store.listWorkspaceTokens(workspaceId);
          expect(left.map((token) => token.accountRefId)).toEqual([`soc_real_${prefix}`]);
        }),
      ),
    );
  }

  it.live("stays while the account is being connected again", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { expectKept, expectRemoved, saveLogin } = yield* setUp("hiddenretry");
        yield* saveLogin("soc_retry", "social", "x");
        yield* expectRemoved(0, 0);
        yield* saveLogin("soc_retry", "social", "x", "cipher_second_sign_in");

        yield* expectRemoved(HIDDEN_LOGIN_GRACE_MS, 0);
        yield* expectKept("soc_retry");
      }),
    ),
  );

  it.live("stays when nothing says whether the account exists", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { expectKept, saveLogin, sharedLayer } = yield* setUp("hiddenoutage");
        yield* saveLogin("soc_unknown", "social", "x");
        const seen = new Map<string, HiddenLoginSighting>([
          ["soc_unknown", { accessTokenCiphertext: "cipher_soc_unknown", sinceMs: 0 }],
        ]);
        const removed = yield* Effect.gen(function* () {
          const committed = yield* CommittedDomain;

          return yield* removeHiddenLoginsOnce.pipe(
            Effect.provideService(CommittedDomain, {
              ...committed,
              socialAccount: () => Effect.die("synthetic outage"),
            }),
          );
        }).pipe(Effect.provideService(HiddenLoginSightings, seen), Effect.provide(sharedLayer));

        expect(removed).toBe(0);
        yield* expectKept("soc_unknown");
      }),
    ),
  );
});

describe("undoing a connection that failed", () => {
  /** Gives every sign-in its own token, always for the same X account. */
  const oneAccountX = (request: HttpClientRequest.HttpClientRequest) =>
    request.url === "https://api.x.com/2/users/me"
      ? jsonReply({ data: { id: "42", name: "Northstar", username: "northstar" } })
      : fakeX()(request);

  it.live("keeps the credential that a second connection of the account wrote meanwhile", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_undo_overlap");
        let calls = 0;
        const firstReached = Deferred.makeUnsafe<void>();
        const secondDone = Deferred.makeUnsafe<void>();
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: oneAccountX,
          wrapPeal: (base) => ({
            ...base,
            ConnectSocialAccount: (command, options) => {
              calls += 1;

              return calls === 1
                ? Deferred.succeed(firstReached, undefined).pipe(
                    Effect.andThen(Deferred.await(secondDone)),
                    Effect.andThen(Effect.fail(new Forbidden({ reason: "synthetic failure" }))),
                  )
                : base.ConnectSocialAccount(command, options);
            },
          }),
        });

        yield* Effect.gen(function* () {
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "undooverlap",
            workspaceId,
          });
          yield* runtime.control.drain;
          const path = `/api/oauth/${workspaceId}/social/x/start`;
          const first = yield* startOAuthFlow(req, path, ownerHeaders);
          const second = yield* startOAuthFlow(req, path, ownerHeaders);

          const firstResult = yield* finishOAuthFlow(
            req,
            { callbackPath: X_CALLBACK, code: "first" },
            first,
          ).pipe(Effect.forkScoped);
          yield* Deferred.await(firstReached);
          const secondQuery = yield* finishOAuthFlow(
            req,
            { callbackPath: X_CALLBACK, code: "second" },
            second,
          );
          yield* Deferred.succeed(secondDone, undefined);
          const firstQuery = yield* Fiber.join(firstResult);

          expect(firstQuery.get("oauth_error")).toBe("connect_failed");
          expect(secondQuery.get("connected")).toBe("x");
          const vault = yield* TokenVault;
          const credential = yield* vault.getSocialCredential(secondQuery.get("accountId") ?? "");
          expect(Redacted.value(credential.credentials.accessToken)).toBe("tok_second");
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("removes the credential of a new account that nobody else connected", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_undo_alone");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: fakeX(),
          wrapPeal: (base) => ({
            ...base,
            ConnectSocialAccount: () => Effect.fail(new Forbidden({ reason: "synthetic failure" })),
          }),
        });

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "undoalone",
            workspaceId,
          });
          yield* runtime.control.drain;
          const started = yield* startOAuthFlow(
            req,
            `/api/oauth/${workspaceId}/social/x/start`,
            ownerHeaders,
          );
          const query = yield* finishOAuthFlow(
            req,
            { callbackPath: X_CALLBACK, code: "alone" },
            started,
          );

          expect(query.get("oauth_error")).toBe("connect_failed");
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(0);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  for (const { code, failure } of [
    { code: "connect_failed", failure: new Forbidden({ reason: "synthetic failure" }) },
    {
      code: "ad_account_limit_reached",
      failure: new WorkspaceListFull({ reason: "synthetic failure" }),
    },
  ]) {
    it.live(
      `revokes the token of a new TikTok ad account that nobody else connected: ${code}`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const workspaceId = WorkspaceId.make("ws_undo_tiktok");
            const revoked: string[] = [];
            const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
              config: {
                tiktokAdsAppId: Option.some("tt_undo_app"),
                tiktokAdsAppSecret: Option.some(Redacted.make("tt_undo_secret")),
              },
              onOutbound: (request) => {
                const { pathname } = new URL(request.url);
                if (pathname.endsWith("/oauth2/access_token/")) {
                  return jsonReply({
                    code: 0,
                    data: { access_token: "tt_undo_token", advertiser_ids: ["7001"] },
                  });
                }
                if (pathname.endsWith("/oauth2/revoke_token/")) {
                  revoked.push(request.headers["access-token"] ?? "");

                  return jsonReply({ code: 0 });
                }

                return jsonReply({
                  code: 0,
                  data: { list: [{ advertiser_id: "7001", currency: "USD", name: "Northstar" }] },
                });
              },
              wrapPeal: (base) => ({
                ...base,
                ConnectAdAccount: () => Effect.fail(failure),
              }),
            });

            yield* Effect.gen(function* () {
              const store = yield* OperationalStore;
              const { ownerHeaders } = yield* seedConnectionWorkspace({
                prefix: "undotiktok",
                workspaceId,
              });
              yield* runtime.control.drain;
              const started = yield* startOAuthFlow(
                req,
                `/api/oauth/${workspaceId}/ads/tiktok/start`,
                ownerHeaders,
              );
              const query = yield* finishOAuthFlow(
                req,
                {
                  callbackPath: "/api/oauth/ads/tiktok/callback",
                  code: "unused",
                  query: { auth_code: "undo" },
                },
                started,
              );

              expect(query.get("oauth_error")).toBe(code);
              const connected = yield* store.countWorkspaceTokens(workspaceId, "ad");
              expect(connected).toBe(0);
              expect(revoked).toEqual(["tt_undo_token"]);
            }).pipe(Effect.provide(sharedLayer));
          }),
        ),
    );
  }
});
