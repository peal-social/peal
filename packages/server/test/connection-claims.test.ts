import { describe, expect, it } from "@effect/vitest";
import { PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import {
  blueskyIdentityReply,
  decodeRequestBody,
  finishOAuthFlow,
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  startOAuthFlow,
} from "./connection-harness.ts";

const xConfig = {
  xClientId: Option.some("x_peal_client"),
  xClientSecret: Option.some(Redacted.make("x_peal_secret_1234")),
};

const metaConfig = {
  metaAppId: Option.some("meta_claims_app"),
  metaAppSecret: Option.some(Redacted.make("meta_claims_secret")),
};

const X_CALLBACK = "/api/oauth/social/x/callback";

/** Holds every caller until `parties` of them have arrived, so their next steps overlap. */
const makeBarrier = (parties: number) => {
  const gate = Deferred.makeUnsafe<void>();
  let arrived = 0;

  return Effect.suspend(() => {
    arrived += 1;

    return arrived >= parties ? Deferred.succeed(gate, undefined) : Deferred.await(gate);
  });
};

/** A fake X where the authorization code names the account that signed in. */
const fakeX =
  (beforeToken: Effect.Effect<unknown> = Effect.void) =>
  (request: HttpClientRequest.HttpClientRequest): FakeHttpReply | Effect.Effect<FakeHttpReply> => {
    if (request.url === "https://api.x.com/2/oauth2/token") {
      const code = new URLSearchParams(decodeRequestBody(request)).get("code") ?? "none";

      return beforeToken.pipe(
        Effect.as(
          jsonReply({
            access_token: `tok_${code}`,
            expires_in: 7200,
            refresh_token: `ref_${code}`,
            scope: "tweet.read tweet.write users.read media.write offline.access",
          }),
        ),
      );
    }
    if (request.url === "https://api.x.com/2/users/me") {
      const id = (request.headers["authorization"] ?? "").replace("Bearer tok_", "");

      return jsonReply({ data: { id, name: id, username: id } });
    }

    return jsonReply({}, 404);
  };

const fakeMetaAds = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith("/oauth/access_token")) {
    return jsonReply({ access_token: "meta_ads_token", expires_in: 5_184_000 });
  }
  if (pathname.endsWith("/me/adaccounts")) {
    return jsonReply({
      data: [{ account_id: "4242", currency: "USD", id: "act_4242", name: "Northstar Ads" }],
    });
  }

  return jsonReply({ id: "meta_user_claims", name: "Northstar Owner" });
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

const ProfileResponse = Schema.Struct({ data: Schema.Struct({ id: Schema.String }) });

const createSocialSession = (
  req: Effect.Success<ReturnType<typeof makeConnectionHarness>>["req"],
  headers: Readonly<Record<string, string>>,
) =>
  Effect.gen(function* () {
    const profileRes = yield* req("/v1/profiles", {
      body: JSON.stringify({ displayName: "Northstar Client", externalId: "ext_claims" }),
      headers,
      method: "POST",
    });
    const rawProfile = yield* Effect.promise(() => profileRes.json());
    const profile = Schema.decodeUnknownSync(ProfileResponse)(rawProfile);
    const sessionRes = yield* req("/v1/connect-sessions", {
      body: JSON.stringify({
        platform: "x",
        profileId: profile.data.id,
        redirectUrl: "https://customer.example/callback",
      }),
      headers,
      method: "POST",
    });
    expect(sessionRes.status).toBe(200);

    const rawSession = yield* Effect.promise(() => sessionRes.json());

    return Schema.decodeUnknownSync(ProfileResponse)(rawSession).data.id;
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
