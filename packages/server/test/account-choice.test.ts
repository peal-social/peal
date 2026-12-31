import { describe, expect, it } from "@effect/vitest";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import {
  jsonReply,
  makeConnectionHarness,
  metaConfig,
  seedConnectionWorkspace,
  startOAuthFlow,
} from "./connection-harness.ts";

const CHOICE_PATH = "/api/oauth/choice";

const ChoiceResponse = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({
      connected: Schema.Boolean,
      detail: Schema.String,
      displayName: Schema.String,
      externalAccountId: Schema.String,
    }),
  ),
  cancelUrl: Schema.String,
  provider: Schema.String,
});

const ChosenResponse = Schema.Struct({ redirectUrl: Schema.String });

type Harness = Effect.Success<ReturnType<typeof makeConnectionHarness>>;

const readJson =
  <A>(schema: Schema.Decoder<A, never>) =>
  (response: Response) =>
    Effect.promise(() => response.json()).pipe(
      Effect.map((raw) => Schema.decodeUnknownSync(schema)(raw)),
    );

/** Someone who manages two Pages. */
const fakeFacebook = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith("/oauth/access_token")) {
    return jsonReply({ access_token: "user_token", expires_in: 5_184_000 });
  }

  return pathname.endsWith("/me/accounts")
    ? jsonReply({
        data: [
          { access_token: "northstar_token", id: "page_1", name: "Northstar" },
          { access_token: "southstar_token", id: "page_2", name: "Southstar" },
        ],
      })
    : jsonReply({ id: "meta_user", name: "Page Manager" });
};

/** Someone who manages two organizations, one of them with two roles. */
const fakeLinkedIn = (request: HttpClientRequest.HttpClientRequest): FakeHttpReply => {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith("/accessToken")) {
    return jsonReply({ access_token: "li_token", expires_in: 5_184_000 });
  }
  if (pathname.endsWith("/organizationAcls")) {
    const role = (id: string, name: string) => ({
      organization: `urn:li:organization:${id}`,
      role: name,
      roleAssignee: "urn:li:person:manager",
      state: "APPROVED",
    });

    return jsonReply({
      elements: [
        role("101", "ADMINISTRATOR"),
        role("101", "CONTENT_ADMINISTRATOR"),
        role("202", "ADMINISTRATOR"),
      ],
    });
  }

  return pathname.endsWith("/organizations/101")
    ? jsonReply({ localizedName: "Northstar", vanityName: "northstar" })
    : jsonReply({ localizedName: "Southstar", vanityName: "southstar" });
};

/** Signs in at the network and comes back. Returns the cookie that opens the choice. */
const signInWithSeveralAccounts = (
  request: Harness["req"],
  {
    ownerHeaders,
    path,
    workspaceId,
  }: {
    readonly ownerHeaders: Readonly<Record<string, string>>;
    readonly path: "ads/google" | "ads/meta" | "social/facebook" | "social/linkedin";
    readonly workspaceId: WorkspaceId;
  },
) =>
  Effect.gen(function* () {
    const started = yield* startOAuthFlow(
      request,
      `/api/oauth/${workspaceId}/${path}/start`,
      ownerHeaders,
    );
    const response = yield* request(
      `/api/oauth/${path}/callback?code=signed_in&state=${started.state}`,
      { headers: { cookie: started.cookie } },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://app.peal.social/oauth/choose");

    return {
      cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "",
      signInCookie: started.cookie,
    };
  });

const listAccounts = (request: Harness["req"], cookie: string) =>
  request(CHOICE_PATH, { headers: { cookie } }).pipe(Effect.flatMap(readJson(ChoiceResponse)));

const choose = (
  request: Harness["req"],
  { accountId, cookie }: { readonly accountId: string; readonly cookie: string },
) =>
  request(CHOICE_PATH, {
    body: JSON.stringify({ externalAccountId: accountId }),
    headers: {
      "content-type": "application/json",
      cookie,
      origin: "https://app.peal.social",
    },
    method: "POST",
  });

describe("a sign-in that reaches several accounts", () => {
  it.live("connects the Page that was picked, with that Page's own token, once", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_choice_facebook");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: metaConfig,
          onOutbound: fakeFacebook,
        });

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "choicefacebook",
            workspaceId,
          });
          yield* runtime.control.drain;
          const { cookie } = yield* signInWithSeveralAccounts(req, {
            ownerHeaders,
            path: "social/facebook",
            workspaceId,
          });

          const nothingYet = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(nothingYet).toBe(0);
          const pending = yield* store.peekOAuthState(cookie.split("=")[1] ?? "");
          expect(pending?.codeVerifier).toMatch(/^v1:/u);
          expect(pending?.codeVerifier).not.toContain("southstar_token");

          const listed = yield* listAccounts(req, cookie);
          expect(listed.accounts.map((account) => account.externalAccountId)).toEqual([
            "page_1",
            "page_2",
          ]);

          const notMine = yield* choose(req, { accountId: "page_3", cookie });
          expect(notMine.status).toBe(400);

          const chosen = yield* choose(req, { accountId: "page_2", cookie }).pipe(
            Effect.flatMap(readJson(ChosenResponse)),
          );
          const accountId = new URL(chosen.redirectUrl).searchParams.get("accountId") ?? "";
          const stored = yield* vault.getSocialCredential(accountId, {
            platform: "facebook",
            workspaceId,
          });
          expect(stored.credentials.externalAccountId).toBe("page_2");
          expect(Redacted.value(stored.credentials.accessToken)).toBe("southstar_token");

          const again = yield* choose(req, { accountId: "page_1", cookie });
          expect(again.status).toBe(404);
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(1);

          yield* runtime.control.drain;
          const next = yield* signInWithSeveralAccounts(req, {
            ownerHeaders,
            path: "social/facebook",
            workspaceId,
          });
          const relisted = yield* listAccounts(req, next.cookie);
          expect(relisted.accounts.map((account) => account.connected)).toEqual([false, true]);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("opens only for the browser that signed in, and lists a LinkedIn Page once", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_choice_linkedin");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: {
            linkedinPagesClientId: Option.some("li_pages"),
            linkedinPagesClientSecret: Option.some(Redacted.make("li_pages_secret")),
          },
          onOutbound: fakeLinkedIn,
        });

        yield* Effect.gen(function* () {
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "choicelinkedin",
            workspaceId,
          });
          yield* runtime.control.drain;
          const { cookie, signInCookie } = yield* signInWithSeveralAccounts(req, {
            ownerHeaders,
            path: "social/linkedin",
            workspaceId,
          });

          const elsewhere = yield* req(CHOICE_PATH);
          expect(elsewhere.status).toBe(404);
          const usedSignIn = yield* req(CHOICE_PATH, { headers: { cookie: signInCookie } });
          expect(usedSignIn.status).toBe(404);

          const listed = yield* listAccounts(req, cookie);
          expect(listed.accounts).toEqual([
            {
              connected: false,
              detail: "@northstar",
              displayName: "Northstar",
              externalAccountId: "urn:li:organization:101",
            },
            {
              connected: false,
              detail: "@southstar",
              displayName: "Southstar",
              externalAccountId: "urn:li:organization:202",
            },
          ]);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("connects nothing for an owner removed while they were choosing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_choice_removed");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
          config: metaConfig,
          onOutbound: fakeFacebook,
        });

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const { ownerHeaders, ownerId } = yield* seedConnectionWorkspace({
            prefix: "choiceremoved",
            workspaceId,
          });
          yield* runtime.control.drain;
          const { cookie } = yield* signInWithSeveralAccounts(req, {
            ownerHeaders,
            path: "social/facebook",
            workspaceId,
          });
          yield* store.deleteMembership(workspaceId, ownerId);

          const chosen = yield* choose(req, { accountId: "page_1", cookie }).pipe(
            Effect.flatMap(readJson(ChosenResponse)),
          );
          expect(new URL(chosen.redirectUrl).searchParams.get("oauth_error")).toBe(
            "not_authorized",
          );
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(0);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  const adNetworks = [
    {
      config: metaConfig,
      grantedScopes: "ads_read,ads_management",
      network: "meta",
      onOutbound: (request: HttpClientRequest.HttpClientRequest) => {
        const { pathname } = new URL(request.url);
        if (pathname.endsWith("/me/adaccounts")) {
          return jsonReply({
            data: [
              { account_id: "11", currency: "USD", id: "act_11", name: "Northstar" },
              { account_id: "22", currency: "EUR", id: "act_22", name: "Southstar" },
            ],
          });
        }

        return pathname.endsWith("/me/permissions")
          ? jsonReply({
              data: [
                { permission: "ads_read", status: "granted" },
                { permission: "ads_management", status: "granted" },
                { permission: "pages_manage_ads", status: "declined" },
              ],
            })
          : jsonReply({ access_token: "ads_token", id: "meta_user" });
      },
    },
    {
      config: {
        googleAdsClientId: Option.some("google_ads"),
        googleAdsClientSecret: Option.some(Redacted.make("google_ads_secret")),
      },
      grantedScopes: "openid https://www.googleapis.com/auth/adwords",
      network: "google",
      onOutbound: (request: HttpClientRequest.HttpClientRequest) => {
        const { pathname } = new URL(request.url);
        if (pathname.endsWith("customers:listAccessibleCustomers")) {
          return jsonReply({ resourceNames: ["customers/11", "customers/22"] });
        }

        return pathname.endsWith("googleAds:search")
          ? jsonReply({
              results: [
                {
                  customer: pathname.includes("/customers/11/")
                    ? { currencyCode: "USD", descriptiveName: "Northstar" }
                    : { currencyCode: "EUR", descriptiveName: "Southstar" },
                },
              ],
            })
          : jsonReply({
              access_token: "ads_token",
              refresh_token: "ads_refresh",
              scope: "openid https://www.googleapis.com/auth/adwords",
            });
      },
    },
  ] as const;

  for (const { config, grantedScopes, network, onOutbound } of adNetworks) {
    it.live(
      `connects the ${network} ad account that was picked, with its currency and what was granted`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const workspaceId = WorkspaceId.make(`ws_choice_ads_${network}`);
            const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
              config,
              onOutbound,
            });

            yield* Effect.gen(function* () {
              const vault = yield* TokenVault;
              const { ownerHeaders } = yield* seedConnectionWorkspace({
                prefix: `choiceads${network}`,
                workspaceId,
              });
              yield* runtime.control.drain;
              const { cookie } = yield* signInWithSeveralAccounts(req, {
                ownerHeaders,
                path: `ads/${network}`,
                workspaceId,
              });

              const listed = yield* listAccounts(req, cookie);
              expect(listed.accounts.map((account) => account.displayName)).toEqual([
                "Northstar",
                "Southstar",
              ]);

              const chosen = yield* choose(req, { accountId: "22", cookie }).pipe(
                Effect.flatMap(readJson(ChosenResponse)),
              );
              const accountId = new URL(chosen.redirectUrl).searchParams.get("accountId") ?? "";
              const stored = yield* vault.getAdCredential(accountId, { network, workspaceId });
              expect(stored.credentials).toMatchObject({
                currency: "EUR",
                externalAccountId: "22",
              });
              expect(stored.scopes).toBe(grantedScopes);
            }).pipe(Effect.provide(sharedLayer));
          }),
        ),
    );
  }
});
