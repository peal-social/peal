import { describe, expect, it } from "@effect/vitest";
import { PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Redacted from "effect/Redacted";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import {
  X_CALLBACK,
  blueskyIdentityReply,
  createSocialSession,
  decodeRequestBody,
  fakeMetaAds,
  fakeX,
  fakeXAds,
  finishOAuthFlow,
  jsonReply,
  makeConnectionHarness,
  metaConfig,
  seedConnectionWorkspace,
  startOAuthFlow,
  xAdsConfig,
  xConfig,
} from "./connection-harness.ts";

/** Holds every caller until `parties` of them have arrived, so their next steps overlap. */
const makeBarrier = (parties: number) => {
  const gate = Deferred.makeUnsafe<void>();
  let arrived = 0;

  return Effect.suspend(() => {
    arrived += 1;

    return arrived >= parties ? Deferred.succeed(gate, undefined) : Deferred.await(gate);
  });
};

const seedFillerAccounts = (workspaceId: WorkspaceId, count: number) =>
  Effect.gen(function* () {
    const vault = yield* TokenVault;
    for (let index = 0; index < count; index += 1) {
      yield* vault.storeSocialCredential({
        accountRefId: `soc_filler_${workspaceId}_${String(index)}`,
        credentials: {
          accessToken: Redacted.make("filler"),
          externalAccountId: `filler_${String(index)}`,
          handle: `@filler${String(index)}`,
        },
        expiresAtMs: null,
        platform: "linkedin",
        refreshToken: null,
        scopes: "w_member_social",
        workspaceId,
        xAnalyticsOptIn: false,
      });
    }
  });

describe("account limit", () => {
  it.live("holds when several OAuth connections finish at the same time", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_limit_oauth");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: fakeX(makeBarrier(3)),
        });

        yield* Effect.gen(function* () {
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "limitoauth",
            workspaceId,
          });
          yield* seedFillerAccounts(workspaceId, 2);
          yield* runtime.control.drain;

          const flows = yield* Effect.forEach(
            ["alpha", "beta", "gamma"],
            (code) =>
              startOAuthFlow(req, `/api/oauth/${workspaceId}/social/x/start`, ownerHeaders).pipe(
                Effect.map((started) => ({ code, started })),
              ),
            { concurrency: 1 },
          );
          const results = yield* Effect.forEach(
            flows,
            ({ code, started }) =>
              finishOAuthFlow(req, { callbackPath: X_CALLBACK, code }, started),
            { concurrency: "unbounded" },
          );

          expect(
            results.map((query) => query.get("oauth_error") ?? "connected").toSorted(),
          ).toEqual(["connected", "plan_limit_reached", "plan_limit_reached"]);
          const store = yield* OperationalStore;
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(3);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("holds when several Bluesky app passwords are submitted at the same time", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_limit_bsky");
        const names = ["ada", "bea", "cleo"];
        const accounts = names.map((name) => ({
          did: `did:plc:${name}`,
          handle: `${name}.bsky.social`,
          pds: "https://bsky.social",
        }));
        const barrier = makeBarrier(3);
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          onOutbound: (request) => {
            const identity = blueskyIdentityReply(request, accounts);
            if (identity !== null) {
              return identity;
            }
            const account = accounts.find(({ handle }) =>
              decodeRequestBody(request).includes(handle),
            );

            return account === undefined
              ? jsonReply({}, 404)
              : barrier.pipe(
                  Effect.as(
                    jsonReply({
                      accessJwt: `jwt_${account.did}`,
                      did: account.did,
                      handle: account.handle,
                      refreshJwt: `refresh_${account.did}`,
                    }),
                  ),
                );
          },
        });

        yield* Effect.gen(function* () {
          const { apiHeaders } = yield* seedConnectionWorkspace({
            prefix: "limitbsky",
            workspaceId,
          });
          yield* seedFillerAccounts(workspaceId, 2);
          yield* runtime.control.drain;

          const statuses = yield* Effect.forEach(
            accounts,
            ({ handle }) =>
              req("/v1/connections/bluesky/app-password", {
                body: JSON.stringify({ appPassword: "app-pass-valid", identifier: handle }),
                headers: apiHeaders,
                method: "POST",
              }).pipe(Effect.map((res) => res.status)),
            { concurrency: "unbounded" },
          );

          expect(statuses.toSorted((left, right) => left - right)).toEqual([200, 403, 403]);
          const store = yield* OperationalStore;
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(3);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("keeps one row when the same account is connected twice at the same time", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_same_account");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: fakeX(makeBarrier(2)),
        });

        yield* Effect.gen(function* () {
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "sameaccount",
            workspaceId,
          });
          yield* runtime.control.drain;

          const path = `/api/oauth/${workspaceId}/social/x/start`;
          const flows = [
            yield* startOAuthFlow(req, path, ownerHeaders),
            yield* startOAuthFlow(req, path, ownerHeaders),
          ];
          const results = yield* Effect.forEach(
            flows,
            (started) => finishOAuthFlow(req, { callbackPath: X_CALLBACK, code: "twin" }, started),
            { concurrency: "unbounded" },
          );

          const accountIds = new Set(results.map((query) => query.get("accountId")));
          expect(accountIds.size).toBe(1);
          const store = yield* OperationalStore;
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(1);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});

describe("a plan that can't be read", () => {
  /** The store of a workspace whose plan stops being readable while `outage.active` is set. */
  const planOutage = () => {
    const outage = { active: false };
    const wrapStore = (base: OperationalStoreShape): OperationalStoreShape => ({
      ...base,
      getWorkspaceBilling: (workspaceId) =>
        outage.active
          ? Effect.fail(new OperationalStoreError({ reason: "SqlError: SELECT tier" }))
          : base.getWorkspaceBilling(workspaceId),
    });

    return { outage, wrapStore };
  };

  it.live("isn't taken for the Free plan when an OAuth connection finishes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_plan_oauth");
        const { outage, wrapStore } = planOutage();
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: fakeX(),
          wrapStore,
        });

        yield* Effect.gen(function* () {
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "planoauth",
            tier: "pro",
            workspaceId,
          });
          yield* seedFillerAccounts(workspaceId, 3);
          yield* runtime.control.drain;
          const connect = (duringOutage: boolean) =>
            Effect.gen(function* () {
              const started = yield* startOAuthFlow(
                req,
                `/api/oauth/${workspaceId}/social/x/start`,
                ownerHeaders,
              );
              outage.active = duringOutage;
              const query = yield* finishOAuthFlow(
                req,
                { callbackPath: X_CALLBACK, code: "delta" },
                started,
              );
              outage.active = false;

              return query.get("oauth_error") ?? "connected";
            });

          const whileUnread = yield* connect(true);
          expect(whileUnread).toBe("temporarily_unavailable");
          const onceRead = yield* connect(false);
          expect(onceRead).toBe("connected");
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("answers a Bluesky app password and a connect link with a retryable error", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_plan_bsky");
        const account = {
          did: "did:plc:dora",
          handle: "dora.bsky.social",
          pds: "https://bsky.social",
        };
        const { outage, wrapStore } = planOutage();
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: (request) =>
            blueskyIdentityReply(request, [account]) ??
            jsonReply({
              accessJwt: "jwt_dora",
              did: account.did,
              handle: account.handle,
              refreshJwt: "refresh_dora",
            }),
          wrapStore,
        });

        yield* Effect.gen(function* () {
          const { apiHeaders } = yield* seedConnectionWorkspace({
            prefix: "planbsky",
            tier: "pro",
            workspaceId,
          });
          yield* seedFillerAccounts(workspaceId, 3);
          yield* runtime.control.drain;
          const sessionId = yield* createSocialSession(req, apiHeaders);
          const connectBluesky = req("/v1/connections/bluesky/app-password", {
            body: JSON.stringify({ appPassword: "app-pass-valid", identifier: account.handle }),
            headers: apiHeaders,
            method: "POST",
          });

          outage.active = true;
          const answers = [
            yield* connectBluesky,
            yield* req(`/api/public/connect/${sessionId}/social/x/start`, {
              body: "{}",
              headers: { "content-type": "application/json" },
              method: "POST",
            }),
          ];
          for (const answer of answers) {
            expect(answer.status).toBe(503);
            const text = yield* Effect.promise(() => answer.text());
            expect(text).not.toContain("SELECT");
          }

          outage.active = false;
          expect((yield* connectBluesky).status).toBe(200);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});

describe("connect sessions", () => {
  it.live("connect one account even when several sign-ins finish at the same time", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_session");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: fakeX(makeBarrier(3)),
        });

        yield* Effect.gen(function* () {
          const { apiHeaders } = yield* seedConnectionWorkspace({
            prefix: "claimsession",
            tier: "agency",
            workspaceId,
          });
          yield* runtime.control.drain;
          const sessionId = yield* createSocialSession(req, apiHeaders);

          const flows = yield* Effect.forEach(
            ["one", "two", "three"],
            (code) =>
              startOAuthFlow(req, `/api/public/connect/${sessionId}/social/x/start`).pipe(
                Effect.map((started) => ({ code, started })),
              ),
            { concurrency: 1 },
          );
          const results = yield* Effect.forEach(
            flows,
            ({ code, started }) =>
              finishOAuthFlow(req, { callbackPath: X_CALLBACK, code }, started),
            { concurrency: "unbounded" },
          );

          expect(
            results.map((query) => query.get("oauth_error") ?? "connected").toSorted(),
          ).toEqual(["connect_link_invalid", "connect_link_invalid", "connected"]);
          const store = yield* OperationalStore;
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(1);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("can be used again when the connection could not be saved", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_session_retry");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          onOutbound: fakeX(),
        });

        yield* Effect.gen(function* () {
          const { apiHeaders } = yield* seedConnectionWorkspace({
            prefix: "claimretry",
            workspaceId,
          });
          yield* runtime.control.drain;
          const store = yield* OperationalStore;
          const sessionId = yield* createSocialSession(req, apiHeaders);
          const path = `/api/public/connect/${sessionId}/social/x/start`;
          const first = yield* startOAuthFlow(req, path);
          const second = yield* startOAuthFlow(req, path);

          // The plan fills up while the customer is on the provider's page.
          yield* seedFillerAccounts(workspaceId, 3);
          const refused = yield* finishOAuthFlow(
            req,
            { callbackPath: X_CALLBACK, code: "late" },
            first,
          );
          expect(refused.get("oauth_error")).toBe("plan_limit_reached");

          yield* store.deleteEncryptedToken(workspaceId, `soc_filler_${workspaceId}_0`);
          const accepted = yield* finishOAuthFlow(
            req,
            { callbackPath: X_CALLBACK, code: "late" },
            second,
          );
          expect(accepted.get("oauth_error")).toBeNull();
          expect(accepted.get("connected")).toBe("x");
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});

describe("OAuth callbacks", () => {
  const removals = [
    {
      apply: (store: OperationalStore["Service"], workspaceId: string, userId: string) =>
        store.deleteMembership(workspaceId, userId),
      name: "removed",
    },
    {
      apply: (store: OperationalStore["Service"], workspaceId: string, userId: string) =>
        store.upsertMembership({
          email: "demoted@peal.example",
          mfaEnabled: true,
          name: "Demoted Owner",
          role: "editor",
          userId,
          workspaceId,
        }),
      name: "demoted",
    },
  ] as const;

  for (const removal of removals) {
    it.live(`refuse a social account when the owner who started was ${removal.name}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make(`ws_claims_social_${removal.name}`);
          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
            config: xConfig,
            onOutbound: fakeX(),
          });

          yield* Effect.gen(function* () {
            const { ownerHeaders, ownerId } = yield* seedConnectionWorkspace({
              prefix: `social${removal.name}`,
              workspaceId,
            });
            yield* runtime.control.drain;
            const store = yield* OperationalStore;
            const started = yield* startOAuthFlow(
              req,
              `/api/oauth/${workspaceId}/social/x/start`,
              ownerHeaders,
            );
            yield* removal.apply(store, workspaceId, ownerId);

            const query = yield* finishOAuthFlow(
              req,
              { callbackPath: X_CALLBACK, code: "former" },
              started,
            );

            expect(query.get("oauth_error")).toBe("not_authorized");
            const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
            expect(connected).toBe(0);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    );

    it.live(`refuse an ad account when the owner who started was ${removal.name}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make(`ws_claims_ads_${removal.name}`);
          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
            config: metaConfig,
            onOutbound: fakeMetaAds,
          });

          yield* Effect.gen(function* () {
            const { ownerHeaders, ownerId } = yield* seedConnectionWorkspace({
              prefix: `ads${removal.name}`,
              workspaceId,
            });
            yield* runtime.control.drain;
            const store = yield* OperationalStore;
            const started = yield* startOAuthFlow(
              req,
              `/api/oauth/${workspaceId}/ads/meta/start`,
              ownerHeaders,
            );
            yield* removal.apply(store, workspaceId, ownerId);

            const query = yield* finishOAuthFlow(
              req,
              { callbackPath: "/api/oauth/ads/meta/callback", code: "former" },
              started,
            );

            expect(query.get("oauth_error")).toBe("not_authorized");
            const connected = yield* store.countWorkspaceTokens(workspaceId, "ad");
            expect(connected).toBe(0);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    );

    it.live(`refuse an X ad account when the owner who started was ${removal.name}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make(`ws_claims_xads_${removal.name}`);
          const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
            config: xAdsConfig,
            onOutbound: fakeXAds,
          });

          yield* Effect.gen(function* () {
            const { ownerHeaders, ownerId } = yield* seedConnectionWorkspace({
              prefix: `xads${removal.name}`,
              workspaceId,
            });
            yield* runtime.control.drain;
            const store = yield* OperationalStore;
            const started = yield* startOAuthFlow(
              req,
              `/api/oauth/${workspaceId}/ads/x/start`,
              ownerHeaders,
            );
            yield* removal.apply(store, workspaceId, ownerId);

            const query = yield* finishOAuthFlow(
              req,
              {
                callbackPath: "/api/oauth/ads/x/callback",
                code: "former",
                query: { oauth_token: "x_ads_request", oauth_verifier: "former" },
              },
              started,
            );

            expect(query.get("oauth_error")).toBe("not_authorized");
            const connected = yield* store.countWorkspaceTokens(workspaceId, "ad");
            expect(connected).toBe(0);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
    );
  }

  it.live("connect the ad account when the owner who started still owns the workspace", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_claims_ads_owner");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: metaConfig,
          onOutbound: fakeMetaAds,
        });

        yield* Effect.gen(function* () {
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "adsowner",
            workspaceId,
          });
          yield* runtime.control.drain;
          const started = yield* startOAuthFlow(
            req,
            `/api/oauth/${workspaceId}/ads/meta/start`,
            ownerHeaders,
          );
          const query = yield* finishOAuthFlow(
            req,
            { callbackPath: "/api/oauth/ads/meta/callback", code: "owner" },
            started,
          );
          expect(query.get("oauth_error")).toBeNull();
          yield* runtime.control.drain;

          const peal = yield* PealApi.Client;
          const ads = yield* peal.WorkspaceAds.get(workspaceId, {
            headers: Headers.fromInput({ authorization: "Bearer adsowner_owner" }),
          });
          expect(ads?.accounts[query.get("accountId") ?? ""]?.status).toBe("connectedReadOnly");
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});
