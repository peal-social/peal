import { describe, expect, it } from "@effect/vitest";
import { PealApi, SignInCheckUnavailable } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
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
import { breakableStore } from "./support/breakable-store.ts";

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
              }).pipe(Effect.map((response) => response.status)),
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

          yield* store.deleteEncryptedToken({
            workspaceId,
            accountRefId: `soc_filler_${workspaceId}_0`,
          });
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

describe("a store that fails while an account connects", () => {
  const ADS_CALLBACK = "/api/oauth/ads/meta/callback";
  const CreatedLink = Schema.Struct({ token: Schema.String });

  /** A workspace whose store fails for every method in `broken`. */
  const makeOutageHarness = (input: {
    readonly name: string;
    readonly network: "meta" | "x";
    readonly wrapPeal?: Parameters<typeof makeConnectionHarness>[0]["wrapPeal"];
  }) =>
    Effect.gen(function* () {
      const broken = new Set<string>();
      const workspaceId = WorkspaceId.make(`ws_claims_outage_${input.name}`);
      const harness = yield* makeConnectionHarness({
        config: input.network === "x" ? xConfig : metaConfig,
        onOutbound: input.network === "x" ? fakeX() : fakeMetaAds,
        ...(input.wrapPeal !== undefined ? { wrapPeal: input.wrapPeal } : {}),
        wrapStore: (base) =>
          breakableStore(
            base,
            (method) => broken.has(method),
            Effect.fail(new OperationalStoreError({ reason: "SqlError: SELECT secret" })),
          ),
      });
      const seeded = yield* seedConnectionWorkspace({
        prefix: `outage${input.name}`,
        workspaceId,
      }).pipe(Effect.provide(harness.sharedLayer));
      yield* harness.runtime.control.drain;

      return { ...harness, ...seeded, broken, workspaceId };
    });

  const flows = [
    { callbackPath: X_CALLBACK, name: "social", network: "x", path: "social/x" },
    { callbackPath: ADS_CALLBACK, name: "ads", network: "meta", path: "ads/meta" },
  ] as const;

  for (const flow of flows) {
    it.live(
      `keeps the state of a ${flow.name} sign-in that wasn't used up, and accepts it only once`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const { broken, ownerHeaders, req, workspaceId } = yield* makeOutageHarness({
              name: `state${flow.name}`,
              network: flow.network,
            });
            const started = yield* startOAuthFlow(
              req,
              `/api/oauth/${workspaceId}/${flow.path}/start`,
              ownerHeaders,
            );
            const load = (outcome: Readonly<Record<string, string>>) => {
              const query = new URLSearchParams({ ...outcome, state: started.state });

              return req(`${flow.callbackPath}?${query.toString()}`, {
                headers: { cookie: started.cookie },
              });
            };

            broken.add("consumeOAuthState");
            for (const outcome of [{ code: "kept" }, { error: "access_denied" }]) {
              const unread = yield* load(outcome);
              expect(unread.status).toBe(503);
              // The browser keeps its state cookie, which a reload needs.
              expect(unread.headers.get("set-cookie")).toBeNull();
              const text = yield* Effect.promise(() => unread.text());
              expect(text).not.toContain("SELECT");
            }

            broken.clear();
            const reloaded = yield* load({ code: "kept" });
            expect(reloaded.status).toBe(302);
            expect(reloaded.headers.get("location")).toContain("connected=");
            expect(reloaded.headers.get("location")).not.toContain("oauth_error");
            expect((yield* load({ code: "kept" })).status).toBe(400);
          }),
        ),
    );

    it.live(`doesn't tell an owner they may not connect an account (${flow.name})`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { broken, ownerHeaders, req, sharedLayer, workspaceId } = yield* makeOutageHarness({
            name: `owner${flow.name}`,
            network: flow.network,
          });
          const started = yield* startOAuthFlow(
            req,
            `/api/oauth/${workspaceId}/${flow.path}/start`,
            ownerHeaders,
          );

          broken.add("getMembership");
          const query = yield* finishOAuthFlow(
            req,
            { callbackPath: flow.callbackPath, code: "unread" },
            started,
          );
          expect(query.get("oauth_error")).toBe("temporarily_unavailable");
          broken.clear();

          const store = yield* Effect.provide(OperationalStore, sharedLayer);
          const kind = flow.name === "social" ? "social" : "ad";
          const connected = yield* store.countWorkspaceTokens(workspaceId, kind);
          expect(connected).toBe(0);
        }),
      ),
    );
  }

  for (const method of ["findVisitorTokenByHash", "claimConnectSession"]) {
    it.live(`doesn't call a connect session expired when ${method} fails, or use it up`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { apiHeaders, broken, req, sharedLayer, workspaceId } = yield* makeOutageHarness({
            name: method.toLowerCase(),
            network: "x",
          });
          const sessionId = yield* createSocialSession(req, apiHeaders);
          const connect = (duringOutage: boolean) =>
            Effect.gen(function* () {
              const started = yield* startOAuthFlow(
                req,
                `/api/public/connect/${sessionId}/social/x/start`,
              );
              if (duringOutage) {
                broken.add(method);
              }
              const query = yield* finishOAuthFlow(
                req,
                { callbackPath: X_CALLBACK, code: "visitor" },
                started,
              );
              broken.clear();

              return query.get("oauth_error") ?? "connected";
            });

          const store = yield* Effect.provide(OperationalStore, sharedLayer);
          const whileBroken = yield* connect(true);
          expect(whileBroken).toBe("temporarily_unavailable");
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(0);
          const onceFixed = yield* connect(false);
          expect(onceFixed).toBe("connected");
        }),
      ),
    );
  }

  it.live("doesn't call a connect link used up when its use couldn't be counted", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const outage = { active: true };
        const { ownerHeaders, req, workspaceId } = yield* makeOutageHarness({
          name: "linkuse",
          network: "x",
          wrapPeal: (inner) => ({
            ...inner,
            RecordConnectLinkUse: (...args: Parameters<typeof inner.RecordConnectLinkUse>) =>
              outage.active
                ? Effect.fail(new SignInCheckUnavailable({ reason: "synthetic outage" }))
                : inner.RecordConnectLinkUse(...args),
          }),
        });
        const created = yield* req(`/api/workspaces/${workspaceId}/connect-links`, {
          body: JSON.stringify({
            allowedAdNetworks: [],
            allowedPlatforms: ["x"],
            label: "Synthetic client",
            maxUses: 1,
          }),
          headers: ownerHeaders,
          method: "POST",
        });
        expect(created.status).toBe(201);
        const body = yield* Effect.promise(() => created.json());
        const { token } = Schema.decodeUnknownSync(CreatedLink)(body);
        const connect = Effect.gen(function* () {
          const started = yield* startOAuthFlow(req, `/api/public/connect/${token}/social/x/start`);
          const query = yield* finishOAuthFlow(
            req,
            { callbackPath: X_CALLBACK, code: "client" },
            started,
          );

          return query.get("oauth_error") ?? "connected";
        });

        const uncounted = yield* connect;
        expect(uncounted).toBe("temporarily_unavailable");
        outage.active = false;
        const results = [yield* connect, yield* connect];
        expect(results).toEqual(["connected", "connect_link_exhausted"]);
      }),
    ),
  );

  it.live("answers a public link the same whether or not it exists", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { apiHeaders, broken, req } = yield* makeOutageHarness({
          name: "publiclinks",
          network: "x",
        });
        const known = yield* createSocialSession(req, apiHeaders);
        const unknown = "cs_synthetic_unknown";
        const ask = (token: string) =>
          Effect.forEach(
            [
              ["GET", `/api/public/connect/${token}`],
              ["POST", `/api/public/connect/${token}/social/x/start`],
              ["POST", `/api/public/connect/${token}/ads/meta/start`],
              ["GET", `/api/public/review/${token}`],
              ["POST", `/api/public/review/${token}/decisions`],
            ] as const,
            ([method, path]) =>
              Effect.gen(function* () {
                const response = yield* req(path, { method });

                return {
                  status: response.status,
                  text: yield* Effect.promise(() => response.text()),
                };
              }),
            { concurrency: 1 },
          );

        broken.add("findVisitorTokenByHash");
        const unread = yield* ask(known);
        expect(unread.map(({ status }) => status)).toEqual([503, 503, 503, 503, 503]);
        expect(JSON.stringify(unread)).not.toContain("SELECT");
        const unreadUnknown = yield* ask(unknown);
        expect(unreadUnknown).toEqual(unread);

        broken.clear();
        const missing = yield* ask(unknown);
        expect(missing.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404]);
        expect((yield* req(`/api/public/connect/${known}`)).status).toBe(200);
      }),
    ),
  );
});
