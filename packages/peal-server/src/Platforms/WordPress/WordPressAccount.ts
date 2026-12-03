import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Reached, SiteAccountAdapter } from "../Adapter.ts";
import { bodyAs, form, unanswered } from "../Exchange.ts";
import type { OAuthClient } from "../OAuthCode.ts";
import { type NoAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { routeUrl, wordpressCodeOf } from "./WordPressApi.ts";

// Connecting a WordPress site, the two ways: a self-hosted one with an
// application password (`wordpress`), and one on WordPress.com with
// WordPress.com's OAuth (`wordpressCom`). Each is a website's account:
// Peal keeps its credential and the gate hands it to the blogs model's
// site adapter (`WordPressSite.ts`); neither expires, so neither is
// renewed, and a refusal asks the member to connect the site again.
// From the old server's `channels/infrastructure/platforms/wordpress/` and
// `wordpress-com/`.

// The relation discovery names the API's root by ("Discovery").
const apiRelation = "https://api.w.org/";
// Redirects followed from the address typed to the site's home: each a request of its own, which the guard checks.
const maxRedirects = 5;
// What publishing needs of the user, and what Peal keeps of their rights.
const needed = ["publish_posts", "upload_files"] as const;
const kept = [...needed, "edit_posts", "manage_categories"] as const;
// The longest API root kept as an account's id.
const maxRootLength = 2048;

const Index = Schema.Struct({
  home: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  namespaces: Schema.Array(Schema.String),
  site_icon_url: Schema.optionalKey(Schema.String),
});
const User = Schema.Struct({
  id: Schema.Number,
  capabilities: Schema.Record(Schema.String, Schema.Unknown),
});

/** The address as typed, with HTTPS when it names no scheme; none without a host, or with a user. */
const addressOf = (typed: string): Option.Option<URL> => {
  const trimmed = typed.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`);
  return url !== null &&
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.username === "" &&
    url.password === "" &&
    url.hostname !== ""
    ? Option.some(url)
    : Option.none();
};

const linkPattern = /^<(?<href>[^>]+)>\s*;(?<params>.*)$/u;
const relationPattern = /rel="?(?<rel>[^";]+)"?/u;

/** The root a `Link` header names with the API's relation, if any. */
const rootFromLink = (header: string | undefined, base: URL): Option.Option<URL> => {
  if (header === undefined) return Option.none();
  const href = header
    .split(",")
    .map((link) => linkPattern.exec(link.trim())?.groups)
    .find(
      (link) => relationPattern.exec(link?.["params"] ?? "")?.groups?.["rel"] === apiRelation,
    )?.["href"];
  return Option.fromNullOr(href === undefined ? null : URL.parse(href, base.href));
};

/** The site's home without its scheme or its last slash: what members call the site. */
const handleOf = (home: URL) => `${home.host}${home.pathname.replace(/\/+$/u, "")}`;

/** A request the guard refused (the address's fault), the site down, or a name that does not resolve. */
const unreachable = (noAnswer: NoAnswer) =>
  noAnswer.sent === "unsent" && noAnswer.reason === "unknownHost"
    ? SignInRefused.make({ reason: "notWordPress" })
    : noAnswer.sent === "unsent" && noAnswer.reason !== null && noAnswer.reason !== "lookupFailed"
      ? SignInRefused.make({ reason: "serverNotAllowed" })
      : unanswered(noAnswer);

const isDown = (status: number) => status >= 500 || status === 429;

/**
 * A self-hosted WordPress site: the member names its address, their user
 * and an application password. Peal finds the site's REST API (the home
 * page's `Link` header, after its redirects, each checked by the guard;
 * else `/wp-json/`), checks it is WordPress's, then that the password
 * opens it with the rights publishing needs (`/wp/v2/users/me`). The
 * password goes only to an API on the home page's own origin. The
 * account is the API's root.
 */
export const wordpressAccount = () =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    const homeOf = (start: URL) =>
      Effect.gen(function* () {
        let at = start;
        for (let hop = 0; hop <= maxRedirects; hop += 1) {
          // The headers are all Peal reads of the home page.
          const answer = yield* http
            .send({ url: at, method: "GET", headers: {}, body: null, maxBytes: 1 })
            .pipe(Effect.mapError(unreachable));
          const location = answer.headers["location"];
          if (answer.status >= 300 && answer.status < 400 && location !== undefined) {
            const next = URL.parse(location, at.href);
            if (next === null) return yield* SignInRefused.make({ reason: "notWordPress" });
            at = next;
            continue;
          }
          if (isDown(answer.status))
            return yield* Unavailable.make({ code: `http${answer.status}` });
          return { at, linked: rootFromLink(answer.headers["link"], at) };
        }
        return yield* SignInRefused.make({ reason: "notWordPress" });
      });

    const connect = ({
      identifier,
      secret,
      server,
    }: {
      readonly identifier: string;
      readonly secret: string;
      readonly server?: string | null;
    }) =>
      Effect.gen(function* () {
        const start = addressOf(server ?? "");
        if (Option.isNone(start)) return yield* SignInRefused.make({ reason: "invalidServer" });
        const user = identifier.trim();
        const password = secret.trim();
        if (user === "" || password === "" || user.includes(":"))
          return yield* SignInRefused.make({ reason: "credentialsRefused" });
        const home = yield* homeOf(start.value);
        const root = Option.getOrElse(
          home.linked,
          () => new URL("wp-json/", home.at.href.replace(/\/*$/u, "/")),
        );
        if (root.origin !== home.at.origin)
          return yield* SignInRefused.make({ reason: "serverNotAllowed" });
        if (root.href.length > maxRootLength)
          return yield* SignInRefused.make({ reason: "notWordPress" });
        const indexAnswer = yield* http
          .send({
            url: routeUrl(root.href, "/", { _fields: "home,name,namespaces,site_icon_url" }),
            method: "GET",
            headers: { accept: "application/json" },
            body: null,
          })
          .pipe(Effect.mapError(unreachable));
        if (isDown(indexAnswer.status))
          return yield* Unavailable.make({ code: `http${indexAnswer.status}` });
        const index = indexAnswer.status === 200 ? bodyAs(Index)(indexAnswer) : Option.none();
        if (Option.isNone(index) || !index.value.namespaces.includes("wp/v2"))
          return yield* SignInRefused.make({ reason: "notWordPress" });
        const credential = `${user}:${password}`;
        const meAnswer = yield* http
          .send({
            url: routeUrl(root.href, "/wp/v2/users/me", {
              _fields: "capabilities,id",
              context: "edit",
            }),
            method: "GET",
            headers: {
              accept: "application/json",
              authorization: `Basic ${Buffer.from(credential).toString("base64")}`,
            },
            body: null,
          })
          .pipe(Effect.mapError(unreachable));
        if (isDown(meAnswer.status))
          return yield* Unavailable.make({ code: `http${meAnswer.status}` });
        if (meAnswer.status === 401 || meAnswer.status === 403) {
          // A proxy in front of the site answered when the error is not WordPress's: it may let Peal through later.
          return yield* Option.isSome(wordpressCodeOf(meAnswer))
            ? SignInRefused.make({ reason: "credentialsRefused" })
            : Unavailable.make({ code: `http${meAnswer.status}` });
        }
        const me = bodyAs(User)(meAnswer);
        if (meAnswer.status !== 200 || Option.isNone(me))
          return yield* SignInRefused.make({ reason: "notWordPress" });
        const granted = kept.filter((capability) => me.value.capabilities[capability] === true);
        if (!needed.every((capability) => granted.includes(capability)))
          return yield* SignInRefused.make({ reason: "cannotPublish" });
        const homePage = Option.getOrElse(
          Option.flatMap(Option.fromUndefinedOr(index.value.home), (written) =>
            Option.fromNullOr(URL.parse(written)),
          ),
          () => home.at,
        );
        const name = index.value.name?.trim() ?? "";
        const icon = index.value.site_icon_url ?? "";
        const reached: Reached = {
          platformAccountId: root.href,
          handle: handleOf(homePage),
          displayName: name === "" ? null : name,
          avatarUrl: icon.startsWith("https://") ? icon : null,
          secret: {
            accessToken: credential,
            refreshToken: null,
            account: { id: root.href, server: root.href },
          },
          lifetime: { _tag: "Lasting" },
          scopes: granted,
        };
        return reached;
      });

    const adapter: SiteAccountAdapter = {
      platform: "wordpress",
      capabilities: { server: true, threads: false, maxMedia: 0, lookUp: true },
      signIn: { _tag: "Secret", connect },
    };
    return adapter;
  });

/** WordPress.com's settings: the operator's app (`WORDPRESS_COM_CLIENT_ID`, `WORDPRESS_COM_CLIENT_SECRET`) and where its API is. */
export interface WordPressComSettings {
  readonly client: OAuthClient;
  readonly api: string;
}

const Token = Schema.Struct({
  access_token: Schema.NonEmptyString,
  blog_id: Schema.Union([Schema.Number, Schema.String]),
});
const Site = Schema.Struct({
  ID: Schema.Number,
  URL: Schema.String,
  name: Schema.optionalKey(Schema.String),
  icon: Schema.Struct({ img: Schema.optionalKey(Schema.String) }).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  capabilities: Schema.optionalKey(
    Schema.Struct({
      publish_posts: Schema.optionalKey(Schema.Boolean),
      upload_files: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});

/**
 * WordPress.com's sign-in, for its sites and the Jetpack sites a member
 * reaches there: OAuth 2.0's authorization code on `public-api.wordpress.com`
 * with the operator's app and no `scope`, so the token opens the one site
 * the member picks, which must let them publish posts and upload files.
 * WordPress.com documents neither an expiry nor a refresh for these tokens.
 */
export const wordpressComAccount = (settings: WordPressComSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const api = settings.api;

    const start = ({
      state,
      redirectUri,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly server: string | null;
    }) =>
      Effect.sync(() => {
        const url = new URL("/oauth2/authorize", api);
        url.search = new URLSearchParams({
          client_id: settings.client.clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          state,
        }).toString();
        return { url: url.href, kept: "", server: null };
      });

    const complete = ({
      code,
      redirectUri,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly kept: string;
      readonly server: string | null;
    }) =>
      Effect.gen(function* () {
        const exchanged = yield* http
          .send({
            url: new URL("/oauth2/token", api),
            method: "POST",
            ...form({
              client_id: settings.client.clientId,
              client_secret: Redacted.value(settings.client.clientSecret),
              code,
              grant_type: "authorization_code",
              redirect_uri: redirectUri,
            }),
          })
          .pipe(Effect.mapError(unanswered));
        if (isDown(exchanged.status))
          return yield* Unavailable.make({ code: `http${exchanged.status}` });
        if (exchanged.status !== 200)
          return yield* SignInRefused.make({
            reason: exchanged.status === 400 ? "denied" : "failed",
          });
        const token = bodyAs(Token)(exchanged);
        if (Option.isNone(token)) return yield* SignInRefused.make({ reason: "failed" });
        const described = yield* http
          .send({
            url: new URL(
              `/rest/v1.1/sites/${encodeURIComponent(String(token.value.blog_id))}`,
              api,
            ),
            method: "GET",
            headers: {
              accept: "application/json",
              authorization: `Bearer ${token.value.access_token}`,
            },
            body: null,
          })
          .pipe(Effect.mapError(unanswered));
        if (described.status !== 200)
          return yield* Unavailable.make({ code: `http${described.status}` });
        const site = bodyAs(Site)(described);
        if (Option.isNone(site)) return yield* Unavailable.make({ code: "unreadableAnswer" });
        const may = site.value.capabilities ?? {};
        if (may.publish_posts !== true || may.upload_files !== true)
          return yield* SignInRefused.make({ reason: "cannotPublish" });
        const home = URL.parse(site.value.URL);
        const name = site.value.name?.trim() ?? "";
        const icon = site.value.icon?.img ?? "";
        const id = String(site.value.ID);
        const reached: Reached = {
          platformAccountId: id,
          handle: home === null ? site.value.URL : handleOf(home),
          displayName: name === "" ? null : name,
          avatarUrl: icon.startsWith("https://") ? icon : null,
          secret: {
            accessToken: token.value.access_token,
            refreshToken: null,
            account: { id, server: null },
          },
          lifetime: { _tag: "Lasting" },
          scopes: ["publish_posts", "upload_files"],
        };
        return [reached];
      });

    const adapter: SiteAccountAdapter = {
      platform: "wordpressCom",
      capabilities: { server: false, threads: false, maxMedia: 0, lookUp: true },
      signIn: { _tag: "Redirect", start, complete },
    };
    return adapter;
  });
