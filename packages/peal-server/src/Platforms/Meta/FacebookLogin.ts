import {
  createPageSubscribedApps,
  getUser,
  listUserAccounts,
  listUserPermissions,
} from "@distilled.cloud/meta-business/meta-business";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Reached, RedirectSignIn } from "../Adapter.ts";
import { unanswered } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import {
  type Failed,
  decoded,
  reveal,
  TokenText,
  getQuery,
  graph,
  graphVersion,
  type MetaApp,
  type MetaHosts,
  nextCursor,
  Paging,
  refusalOf,
  versioned,
} from "./Graph.ts";

// Facebook Login, as Facebook Pages and Instagram through a Page use it,
// from Meta's "Get Long-Lived Access Tokens", "Pages API" and "Instagram
// API with Facebook Login" pages: the dialog asks for the product's
// permissions, the callback's code buys a user token, exchanged for a
// long-lived one, and the user's Pages, each with its own token, become
// the accounts to choose from. A Page token got this way does not expire:
// it stops working when the user removes the app, changes their password or
// loses their role on the Page, and only connecting again replaces it.
// Every Graph call carries the main app's `appsecret_proof`. The code
// exchange and the long-lived exchange (`/oauth/access_token`) are not in
// `meta-business`: they are written over `PlatformHttp`.

const Token = Schema.Struct({ access_token: Schema.NonEmptyString });
const User = Schema.Struct({ id: Schema.NonEmptyString });
const Permissions = Schema.Struct({
  data: Schema.Array(Schema.Struct({ permission: Schema.String, status: Schema.String })),
});

const InstagramAccount = Schema.Struct({
  id: Schema.NonEmptyString,
  username: Schema.NonEmptyString,
  name: Schema.optional(Schema.String),
  profile_picture_url: Schema.optional(Schema.String),
});

const Page = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  username: Schema.optional(Schema.String),
  access_token: Schema.optional(TokenText),
  tasks: Schema.String.pipe(Schema.Array, Schema.optional),
  picture: Schema.optional(
    Schema.Struct({ data: Schema.Struct({ url: Schema.optional(Schema.String) }) }),
  ),
  instagram_business_account: Schema.optional(InstagramAccount),
});
export type Page = typeof Page.Type;

const Pages = Schema.Struct({ data: Schema.Array(Page), paging: Paging });

const pageFields = [
  "id",
  "name",
  "username",
  "access_token",
  "tasks",
  "picture{url}",
  "instagram_business_account{id,username,name,profile_picture_url}",
];

// Meta lists Pages a hundred at a time; nobody manages more than ten pages of them.
const pageSize = 100;
const maxPages = 10;

/**
 * The permission that lists the Pages a business portfolio owns: with
 * Facebook Login for Business, `/me/accounts` leaves such a Page out of a
 * token without it. Asked as optional.
 */
export const portfolioPagesScope = "business_management";

/** What Facebook Login connects for one of Peal's platforms. */
export interface FacebookLoginProduct {
  /** The permissions posting needs: declining one refuses the sign-in. */
  readonly scopes: ReadonlyArray<string>;
  /** Asked too, and may be declined: insights, the inbox's comments and messages where the server reads them. */
  readonly optionalScopes: ReadonlyArray<string>;
  /** The accounts a Page brings: the Page itself, or the Instagram account it links. */
  readonly accountsOf: (
    page: Page,
  ) => ReadonlyArray<Omit<Reached, "secret" | "lifetime" | "scopes">>;
  /** What the token sets keep as the account's server: the way in, for Instagram. */
  readonly server: string | null;
  /**
   * The webhook fields each Page reached is subscribed to at connect
   * (`POST /{page-id}/subscribed_apps`, `subscribed_fields`): `messages`
   * and `message_echoes` where the server reads the platform's messages, so
   * Meta signs an event when one comes (the Page's subscription carries the
   * Instagram account linked to it too). None, nothing is subscribed.
   */
  readonly subscribedFields?: ReadonlyArray<string>;
}

/** A sign-in step's failure: Meta busy or down is for later; anything else it refused fails the sign-in. */
const signInFailed = (failed: Failed): SignInRefused | Unavailable => {
  if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
  if (failed._tag === "Unreadable") return SignInRefused.make({ reason: "failed" });
  const refusal = refusalOf(failed);
  return refusal._tag === "rateLimited" || refusal._tag === "unavailable"
    ? Unavailable.make({ code: refusal._tag === "unavailable" ? refusal.code : null })
    : SignInRefused.make({ reason: "failed" });
};

/** Facebook Login for `product`, on Meta's main app. */
export const facebookLogin = (
  http: PlatformHttp["Service"],
  app: MetaApp,
  hosts: MetaHosts,
  product: FacebookLoginProduct,
) => {
  const asUser = (token: string) => ({ token, origin: hosts.facebookGraph, proofOf: app });

  const start: RedirectSignIn["start"] = ({ state, redirectUri }) =>
    Effect.sync(() => {
      const url = versioned(hosts.facebookDialog, graphVersion, "/dialog/oauth");
      url.search = new URLSearchParams({
        // Asks again for permissions the user declined before.
        auth_type: "rerequest",
        client_id: app.appId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: [
          ...new Set([...product.scopes, ...product.optionalScopes, portfolioPagesScope]),
        ].join(","),
        state,
      }).toString();
      return { url: url.href, kept: "", server: product.server };
    });

  const tokenFor = (fields: Readonly<Record<string, string>>) =>
    getQuery(
      versioned(hosts.facebookGraph, graphVersion, "/oauth/access_token"),
      { ...fields, client_id: app.appId, client_secret: Redacted.value(app.appSecret) },
      Token,
    );

  /** Every Page the user manages, a hundred at a time. */
  const pagesOf = (token: string) =>
    Effect.gen(function* () {
      const pages: Array<Page> = [];
      let after: string | null = null;
      for (let round = 0; round < maxPages; round += 1) {
        const listed = yield* listUserAccounts({
          user_id: "me",
          fields: pageFields,
          limit: pageSize,
          ...(after === null ? {} : { after }),
        }).pipe(graph(asUser(token)), Effect.flatMap(decoded(Pages)));
        pages.push(...listed.data);
        after = nextCursor(listed.paging);
        if (after === null) break;
      }

      return pages;
    });

  const complete: RedirectSignIn["complete"] = ({ code, redirectUri }) =>
    Effect.gen(function* () {
      const shortLived = yield* tokenFor({ code, redirect_uri: redirectUri });
      const long = yield* tokenFor({
        grant_type: "fb_exchange_token",
        fb_exchange_token: shortLived.access_token,
      });
      const userToken = long.access_token;
      // The app-scoped user Meta's deauthorize and data deletion callbacks name, kept sealed with each set (`Secret.grant`).
      const user = yield* getUser({ user_id: "me", fields: ["id"] }).pipe(
        graph(asUser(userToken)),
        Effect.flatMap(decoded(User)),
      );
      const permissions = yield* listUserPermissions({ user_id: "me" }).pipe(
        graph(asUser(userToken)),
        Effect.flatMap(decoded(Permissions)),
      );
      const granted = permissions.data
        .filter(({ status }) => status === "granted")
        .map(({ permission }) => permission);
      // Declining one of them on the dialog leaves nothing Peal can post with: the user refused.
      if (!product.scopes.every((scope) => granted.includes(scope)))
        return yield* SignInRefused.make({ reason: "denied" });
      const pages = yield* pagesOf(userToken);
      const reached = new Map<string, Reached>();
      for (const page of pages) {
        const pageToken = page.access_token === undefined ? undefined : reveal(page.access_token);
        if (pageToken === undefined) continue;
        const fields = product.subscribedFields ?? [];
        if (fields.length > 0 && product.accountsOf(page).length > 0) {
          // Best effort: a subscription refused leaves the inbox's scheduled reads, which events only hasten.
          yield* createPageSubscribedApps({
            page_id: page.id,
            subscribed_fields: [...fields],
          }).pipe(
            graph({ token: pageToken, origin: hosts.facebookGraph, proofOf: app }),
            Effect.ignore,
          );
        }
        for (const account of product.accountsOf(page)) {
          reached.set(account.platformAccountId, {
            ...account,
            secret: {
              accessToken: pageToken,
              refreshToken: null,
              account: { id: account.platformAccountId, server: product.server },
              grant: user.id,
            },
            lifetime: { _tag: "Lasting" },
            scopes: granted,
          });
        }
      }

      return [...reached.values()];
    }).pipe(
      Effect.mapError((failure) =>
        failure._tag === "SignInRefused" ? failure : signInFailed(failure),
      ),
      Effect.provideService(PlatformHttp, http),
    );

  const signIn: RedirectSignIn = { _tag: "Redirect", start, complete };
  return signIn;
};

/** A picture's address Meta gave, when there is one. */
export const pictureOf = (page: Page): string | null => page.picture?.data.url ?? null;
