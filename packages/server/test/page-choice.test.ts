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

const CHOICE_PATH = "/api/oauth/social/choice";

const ChoiceResponse = Schema.Struct({
  cancelUrl: Schema.String,
  pages: Schema.Array(
    Schema.Struct({
      connected: Schema.Boolean,
      displayName: Schema.String,
      externalAccountId: Schema.String,
      handle: Schema.String,
    }),
  ),
  platform: Schema.String,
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
const signInWithSeveralPages = (
  request: Harness["req"],
  {
    ownerHeaders,
    platform,
    workspaceId,
  }: {
    readonly ownerHeaders: Readonly<Record<string, string>>;
    readonly platform: "facebook" | "linkedin";
    readonly workspaceId: WorkspaceId;
  },
) =>
  Effect.gen(function* () {
    const started = yield* startOAuthFlow(
      request,
      `/api/oauth/${workspaceId}/social/${platform}/start`,
      ownerHeaders,
    );
    const response = yield* request(
      `/api/oauth/social/${platform}/callback?code=signed_in&state=${started.state}`,
      { headers: { cookie: started.cookie } },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://app.peal.social/oauth/choose");

    return {
      cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "",
      signInCookie: started.cookie,
    };
  });

const listPages = (request: Harness["req"], cookie: string) =>
  request(CHOICE_PATH, { headers: { cookie } }).pipe(Effect.flatMap(readJson(ChoiceResponse)));

const choose = (
  request: Harness["req"],
  { cookie, page }: { readonly cookie: string; readonly page: string },
) =>
  request(CHOICE_PATH, {
    body: JSON.stringify({ externalAccountId: page }),
    headers: {
      "content-type": "application/json",
      cookie,
      origin: "https://app.peal.social",
    },
    method: "POST",
  });

describe("a sign-in that reaches several Pages", () => {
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
          const { cookie } = yield* signInWithSeveralPages(req, {
            ownerHeaders,
            platform: "facebook",
            workspaceId,
          });

          const nothingYet = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(nothingYet).toBe(0);
          const pending = yield* store.peekOAuthState(cookie.split("=")[1] ?? "");
          expect(pending?.codeVerifier).toMatch(/^v1:/u);
          expect(pending?.codeVerifier).not.toContain("southstar_token");

          const listed = yield* listPages(req, cookie);
          expect(listed.pages.map((page) => page.externalAccountId)).toEqual(["page_1", "page_2"]);

          const notMine = yield* choose(req, { cookie, page: "page_3" });
          expect(notMine.status).toBe(400);

          const chosen = yield* choose(req, { cookie, page: "page_2" }).pipe(
            Effect.flatMap(readJson(ChosenResponse)),
          );
          const accountId = new URL(chosen.redirectUrl).searchParams.get("accountId") ?? "";
          const stored = yield* vault.getSocialCredential(accountId, {
            platform: "facebook",
            workspaceId,
          });
          expect(stored.credentials.externalAccountId).toBe("page_2");
          expect(Redacted.value(stored.credentials.accessToken)).toBe("southstar_token");

          const again = yield* choose(req, { cookie, page: "page_1" });
          expect(again.status).toBe(404);
          const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
          expect(connected).toBe(1);

          yield* runtime.control.drain;
          const next = yield* signInWithSeveralPages(req, {
            ownerHeaders,
            platform: "facebook",
            workspaceId,
          });
          const relisted = yield* listPages(req, next.cookie);
          expect(relisted.pages.map((page) => page.connected)).toEqual([false, true]);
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
          const { cookie, signInCookie } = yield* signInWithSeveralPages(req, {
            ownerHeaders,
            platform: "linkedin",
            workspaceId,
          });

          const elsewhere = yield* req(CHOICE_PATH);
          expect(elsewhere.status).toBe(404);
          const usedSignIn = yield* req(CHOICE_PATH, { headers: { cookie: signInCookie } });
          expect(usedSignIn.status).toBe(404);

          const listed = yield* listPages(req, cookie);
          expect(listed.pages).toEqual([
            {
              connected: false,
              displayName: "Northstar",
              externalAccountId: "urn:li:organization:101",
              handle: "@northstar",
            },
            {
              connected: false,
              displayName: "Southstar",
              externalAccountId: "urn:li:organization:202",
              handle: "@southstar",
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
          const { cookie } = yield* signInWithSeveralPages(req, {
            ownerHeaders,
            platform: "facebook",
            workspaceId,
          });
          yield* store.deleteMembership(workspaceId, ownerId);

          const chosen = yield* choose(req, { cookie, page: "page_1" }).pipe(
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
});
