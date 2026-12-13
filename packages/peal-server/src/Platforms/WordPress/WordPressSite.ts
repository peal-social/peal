import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Content } from "peal-domain-blogs/Article/Content";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import type { Live, Unknown } from "peal-domain-blogs/Send/Call";
import { MediaRejected } from "peal-domain-blogs/Send/MediaRejected.rejection";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import { TokenExpired } from "peal-domain-blogs/Send/TokenExpired.rejection";
import { escapeHtml, articleHtml } from "../../Blogs/ArticleHtml.ts";
import type {
  Granted,
  Refusal,
  SiteAdapter,
  SiteCall,
  SiteChange,
} from "../../Blogs/SiteAdapters.ts";
import {
  asFind,
  codeOf,
  inWindow,
  outageOf,
  type Search,
  searched,
  settledBy,
  siteFilesOf,
  unreached,
  urlsOf,
  webAddress,
} from "../../Blogs/SiteExchange.ts";
import type { SiteFile } from "../../Blogs/SiteFiles.ts";
import { bodyAs, json } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { comRoutes, selfHostedRoutes, type SiteRoutes, wordpressCodeOf } from "./WordPressApi.ts";

// Articles on a WordPress site, self-hosted or on WordPress.com, through
// its REST API's core routes (developer.wordpress.org/rest-api/reference):
// each file the article shows goes to `/wp/v2/media` once (its bytes as
// the body, `Content-Disposition` naming it); its tags and categories are
// found by name, or made; the post is made with one `POST /wp/v2/posts`,
// the step that makes it: `status` publish, draft or future with
// `date_gmt`. WordPress keeps no idempotency key: a post whose answer was
// lost is looked for among the user's own posts changed since the call
// began, by its title, and adopted only when exactly one matches; it is
// never made again. `DELETE /wp/v2/posts/{id}` (no `force`) moves it to
// the trash; `POST /wp/v2/posts/{id}` sends it again. Only the post Peal
// holds the id of is ever changed: a post someone else made is never
// overwritten. A self-hosted site's host is the customer's: every request
// goes through `PlatformHttp`, so the outbound guard checks it.
//
// From the old server's `publishing/infrastructure/platforms/wordpress/`.

/** Where WordPress.com's API is (`WORDPRESS_COM_API_URL`). */
export interface WordPressSiteSettings {
  readonly comApi: string;
}

// The answers read a page, and the pages read, when looking for a post.
const searchPageSize = 100;
const maxSearchPages = 5;

const Post = Schema.Struct({
  id: Schema.Finite,
  link: Schema.optionalKey(Schema.String),
  featured_media: Schema.optionalKey(Schema.Finite),
});
const Found = Schema.Struct({
  id: Schema.Finite,
  date_gmt: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  modified_gmt: Schema.optionalKey(Schema.String),
  link: Schema.optionalKey(Schema.String),
  title: Schema.Struct({ raw: Schema.optionalKey(Schema.String) }),
});
const Media = Schema.Struct({ id: Schema.Finite, source_url: Schema.String });
const Term = Schema.Struct({ id: Schema.Finite, name: Schema.String });
// The answer to a term made twice: the one the site has, by its id.
const TermExists = Schema.Struct({
  code: Schema.Literal("term_exists"),
  data: Schema.Struct({ term_id: Schema.Finite }),
});
const Me = Schema.Struct({ id: Schema.Finite });

// A term's name as WordPress answers it, read back: `&`, `<`, `>` and quotes encoded; `&amp;` last.
const decodedName = (name: string) =>
  name
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#039;", "'")
    .replaceAll("&amp;", "&");

const sameTerm = (stored: string, wanted: string) =>
  decodedName(stored).trim().toLowerCase() === wanted.toLowerCase();

/** The title as the site keeps it: plain text, escaped, as WordPress takes a title as HTML. */
const siteTitle = (content: Content) => escapeHtml(content.title.trim());

const isoGmt = (instant: DateTime.Utc) => DateTime.formatIso(instant).slice(0, 19);

/** What makes the call: a new post (its status sent, empty lists left out), a change of a post just made, or a change on the site (lists whole). */
type Mode = "create" | "newPostChange" | "change";

export const wordpressSite = (settings: WordPressSiteSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const media = yield* MediaFiles;

    const routesOf = (granted: Granted): Effect.Effect<SiteRoutes, TokenExpired> =>
      Effect.fromOption(
        granted.platform === "wordpressCom"
          ? comRoutes(settings.comApi, granted.secret)
          : selfHostedRoutes(granted.secret),
        () => TokenExpired.make(),
      );

    /** How WordPress refused: only its own 401 is the credential's; a 403 the user lacking a right; anything a proxy says the site down. */
    const refusalOf = (answer: PlatformAnswer, upload = false): Refusal => {
      const code = Option.map(wordpressCodeOf(answer), codeOf);
      // A site whose trash is off says so with a 501, which is no outage.
      if (Option.contains(code, "rest_trash_not_supported"))
        return BadRequest.make({ code: "rest_trash_not_supported" });
      const down = outageOf(answer, DateTime.toEpochMillis(DateTime.nowUnsafe()));
      if (down !== null) return down;
      if (Option.isNone(code)) return PlatformUnavailable.make({ code: `http${answer.status}` });
      if (answer.status === 401) return TokenExpired.make();
      if (upload || answer.status === 413 || code.value.startsWith("rest_upload"))
        return MediaRejected.make({ code: code.value });
      return BadRequest.make({ code: code.value });
    };

    /** One request to the site, signed; no answer is the site down, or its address no longer one Peal calls. */
    const send = (
      routes: SiteRoutes,
      request: {
        readonly method: "GET" | "POST" | "DELETE";
        readonly url: URL;
        readonly body?: ReturnType<typeof json>;
        readonly headers?: Readonly<Record<string, string>>;
        readonly raw?: Uint8Array;
        readonly maxBytes?: number;
        readonly timeout?: "10 minutes";
      },
    ) =>
      http
        .send({
          url: request.url,
          method: request.method,
          headers: {
            accept: "application/json",
            ...request.body?.headers,
            ...request.headers,
            authorization: routes.authorization,
          },
          body: request.raw ?? request.body?.body ?? null,
          ...(request.maxBytes === undefined ? {} : { maxBytes: request.maxBytes }),
          ...(request.timeout === undefined ? {} : { timeout: request.timeout }),
        })
        .pipe(Effect.mapError(unreached));

    const read =
      <A>(schema: Schema.Codec<A, unknown>, ok: ReadonlyArray<number>, upload = false) =>
      (answer: PlatformAnswer): Effect.Effect<A, Refusal> => {
        if (!ok.includes(answer.status)) return Effect.fail(refusalOf(answer, upload));
        return Effect.fromOption(bodyAs(schema)(answer), () =>
          PlatformUnavailable.make({ code: "unreadableAnswer" }),
        );
      };

    /** One file of the article: its id and address on the site. */
    const upload =
      (routes: SiteRoutes) => (file: Parameters<typeof media.bytes>[0], bytes: Uint8Array) =>
        send(routes, {
          method: "POST",
          url: routes.url("/wp/v2/media", { _fields: "id,source_url" }),
          headers: {
            "content-type": file.contentType,
            "content-disposition": `attachment; filename="${file.fileName.replaceAll(/["\\\r\n]/gu, "_")}"`,
          },
          raw: bytes,
          timeout: "10 minutes",
        }).pipe(
          Effect.flatMap(read(Media, [200, 201], true)),
          Effect.map((made): SiteFile => ({ siteMediaId: String(made.id), url: made.source_url })),
        );

    /** The ids of the terms named, found by name whatever its case, or made. */
    const termIds = (
      routes: SiteRoutes,
      taxonomy: "categories" | "tags",
      names: ReadonlyArray<string>,
    ) =>
      Effect.forEach(
        names,
        (name) =>
          Effect.gen(function* () {
            const wanted = name.trim();
            const found = yield* send(routes, {
              method: "GET",
              url: routes.url(`/wp/v2/${taxonomy}`, {
                _fields: "id,name",
                per_page: "100",
                search: wanted,
              }),
            }).pipe(Effect.flatMap(read(Schema.Array(Term), [200])));
            const same = found.find((term) => sameTerm(term.name, wanted));
            if (same !== undefined) return same.id;
            const made = yield* send(routes, {
              method: "POST",
              url: routes.url(`/wp/v2/${taxonomy}`),
              body: json({ name: wanted }),
            });

            // A 400 may be the site having it under a name its search did not match: `term_exists` says which.
            if (made.status === 400) {
              const exists = bodyAs(TermExists)(made);
              if (Option.isSome(exists)) return exists.value.data.term_id;
            }
            return (yield* read(Term, [200, 201])(made)).id;
          }),
        { concurrency: 1 },
      );

    /** Everything the post is made of, its files sent first (once across calls). */
    const fieldsOf = (
      granted: Granted,
      routes: SiteRoutes,
      content: Content,
      mode: Mode,
      scheduledAt: DateTime.Utc | null,
    ) =>
      Effect.gen(function* () {
        const { addresses } = yield* siteFilesOf(granted, content, media, upload(routes), true);
        const cover = content.coverId === null ? undefined : addresses.get(content.coverId);
        const categories = yield* termIds(routes, "categories", content.categories);
        const tags = yield* termIds(routes, "tags", content.tags);

        const leavesEmptyOut = mode !== "change";
        type WordPressPostFields = {
          title: string;
          content: string;
          excerpt: string;
          featured_media: number;
          categories?: ReadonlyArray<number>;
          tags?: ReadonlyArray<number>;
        };
        const fields: WordPressPostFields = {
          title: siteTitle(content),
          content: articleHtml(content.body, urlsOf(addresses)),
          // None removes the site's, as a change on the site must.
          excerpt: content.excerpt === null ? "" : escapeHtml(content.excerpt),
          featured_media: cover === undefined ? 0 : Number(cover.siteMediaId),
        };
        // A new post naming no category takes the site's default one, which an empty list would take away.
        if (!leavesEmptyOut || categories.length > 0) fields.categories = categories;
        if (!leavesEmptyOut || tags.length > 0) fields.tags = tags;
        if (mode !== "create") return fields;
        if (content.siteStatus === "future" && scheduledAt !== null)
          return { ...fields, status: "future", date_gmt: isoGmt(scheduledAt) };
        return {
          ...fields,
          status: content.siteStatus === "future" ? "publish" : content.siteStatus,
        };
      });

    /**
     * The post a call begun at `startedAt` made, looked for: the user's own,
     * changed since a minute before it and within a day, of the article's
     * title. A site before WordPress 5.7 ignores `modified_after`: the
     * window is kept here too, by when each post was made or changed.
     */
    const lookUp = (
      granted: Granted,
      content: Content,
      startedAt: DateTime.Utc,
    ): Effect.Effect<Search, Refusal> =>
      Effect.gen(function* () {
        const routes = yield* routesOf(granted);
        const me = yield* send(routes, {
          method: "GET",
          url: routes.url("/wp/v2/users/me", { _fields: "id" }),
        }).pipe(Effect.flatMap(read(Me, [200])));
        const title = siteTitle(content);
        const titled: Array<typeof Found.Type> = [];
        for (let page = 1; page <= maxSearchPages; page += 1) {
          const posts = yield* send(routes, {
            method: "GET",
            url: routes.url("/wp/v2/posts", {
              _fields: "date_gmt,id,link,modified_gmt,title",
              author: String(me.id),
              context: "edit",
              modified_after: DateTime.formatIso(
                DateTime.subtractDuration(startedAt, { minutes: 1 }),
              ),
              page: String(page),
              per_page: String(searchPageSize),
              search: title,
              status: "publish,future,draft,pending,private",
            }),
            maxBytes: 4 * 1024 * 1024,
          }).pipe(Effect.flatMap(read(Schema.Array(Found), [200])));
          titled.push(
            ...posts.filter(
              (post) =>
                post.title.raw?.trim() === title &&
                (inWindow(startedAt, post.date_gmt) || inWindow(startedAt, post.modified_gmt)),
            ),
          );
          if (posts.length < searchPageSize) break;
        }

        return searched(
          titled.map((post) => ({
            platformPostId: String(post.id),
            permalink: webAddress(post.link),
          })),
        );
      });

    /** Sends what the article says over its post: its answer, and the fields sent. */
    const changePost = (
      granted: Granted,
      routes: SiteRoutes,
      platformPostId: string,
      content: Content,
      mode: "newPostChange" | "change",
    ) =>
      Effect.gen(function* () {
        const fields = yield* fieldsOf(granted, routes, content, mode, null);
        const post = yield* send(routes, {
          method: "POST",
          url: routes.url(`/wp/v2/posts/${encodeURIComponent(platformPostId)}`, {
            _fields: "featured_media,id,link",
          }),
          body: json(fields),
        }).pipe(Effect.flatMap(read(Post, [200])));

        return { fields, post };
      });

    // Whether the site dropped the featured image sent (its library lost it, as when an administrator deleted it): it answers 0.
    const lostCover = (
      fields: { readonly featured_media: number },
      post: { readonly featured_media?: number },
    ) => fields.featured_media !== 0 && post.featured_media === 0;

    /**
     * The cover the site lost goes once more, uploaded again, over the post
     * (never as another one); should that fail, the post stands without it.
     */
    const coverAgain = (
      granted: Granted,
      routes: SiteRoutes,
      platformPostId: string,
      content: Content,
    ) =>
      Effect.gen(function* () {
        if (content.coverId === null) return;
        const file = yield* media.deliver({
          workspaceId: granted.workspaceId,
          assetId: content.coverId,
        });
        const coverBytes = yield* media.bytes(file);
        const again = yield* upload(routes)(file, coverBytes);
        yield* send(routes, {
          method: "POST",
          url: routes.url(`/wp/v2/posts/${encodeURIComponent(platformPostId)}`, { _fields: "id" }),
          body: json({ featured_media: Number(again.siteMediaId) }),
        });
      }).pipe(Effect.ignore);

    const publish = (call: SiteCall) =>
      Effect.gen(function* () {
        const routes = yield* routesOf(call);
        const fields = yield* fieldsOf(call, routes, call.content, "create", call.scheduledAt);
        // The step that makes the post: once it may have reached the site, it is looked for, never sent again.
        const answer = yield* http
          .send({
            url: routes.url("/wp/v2/posts", { _fields: "featured_media,id,link" }),
            method: "POST",
            headers: { ...json(fields).headers, authorization: routes.authorization },
            body: json(fields).body,
          })
          .pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
        if ("_tag" in answer) {
          if (answer.sent === "unsent") return yield* unreached(answer);
          return yield* settledBy(lookUp(call, call.content, call.startedAt), "noResponse");
        }
        if (answer.status >= 500)
          return yield* settledBy(lookUp(call, call.content, call.startedAt), "noResponse");
        if (answer.status !== 200 && answer.status !== 201) return yield* refusalOf(answer);
        const post = bodyAs(Post)(answer);
        if (Option.isNone(post))
          return yield* settledBy(lookUp(call, call.content, call.startedAt), "unreadableResponse");
        const platformPostId = String(post.value.id);
        if (lostCover(fields, post.value))
          yield* coverAgain(call, routes, platformPostId, call.content);

        const live: Live = {
          _tag: "Live",
          platformPostId,
          permalink: webAddress(post.value.link),
          found: false,
        };
        return live;
      });

    const resume = (call: SiteCall): Effect.Effect<Live | Unknown, Refusal> =>
      settledBy(lookUp(call, call.content, call.startedAt), "interrupted");

    const find = (call: SiteCall) => Effect.map(lookUp(call, call.content, call.since), asFind);

    /** Moves the post to the trash; one there already, or deleted for good, is gone either way. */
    const unpublish = (call: SiteChange) =>
      Effect.gen(function* () {
        const routes = yield* routesOf(call);
        const answer = yield* send(routes, {
          method: "DELETE",
          url: routes.url(`/wp/v2/posts/${encodeURIComponent(call.platformPostId)}`, {
            _fields: "id",
          }),
        });
        if (answer.status === 200) return;
        const code = wordpressCodeOf(answer);
        if (
          Option.exists(
            code,
            (found) => found === "rest_already_trashed" || found === "rest_post_invalid_id",
          )
        )
          return;
        return yield* refusalOf(answer);
      });

    /** What the article says, sent over its post, terms and files included; the site keeps its status. */
    const update = (call: SiteChange) =>
      Effect.gen(function* () {
        if (call.content === null) return yield* BadRequest.make({ code: "noPendingUpdate" });
        const routes = yield* routesOf(call);
        const { fields, post } = yield* changePost(
          call,
          routes,
          call.platformPostId,
          call.content,
          "change",
        );
        if (lostCover(fields, post))
          yield* coverAgain(call, routes, call.platformPostId, call.content);
      });

    const adapter: SiteAdapter = { publish, resume, find, unpublish, update };
    return adapter;
  });
