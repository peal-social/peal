import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { Content } from "peal-domain-blogs/Article/Content";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import type { Live, Unknown } from "peal-domain-blogs/Send/Call";
import { MediaRejected } from "peal-domain-blogs/Send/MediaRejected.rejection";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import { TokenExpired } from "peal-domain-blogs/Send/TokenExpired.rejection";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { articleMarkdown } from "../../Blogs/ArticleMarkdown.ts";
import type {
  Granted,
  Refusal,
  SiteAdapter,
  SiteCall,
  SiteChange,
} from "../../Blogs/SiteAdapters.ts";
import {
  asFind,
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
import type { Reached, SiteAccountAdapter } from "../Adapter.ts";
import { bodyAs, json, retryAfterMillis, unanswered } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { multipart } from "../Multipart.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// DEV, through Forem's API v1 (developers.forem.com/api/v1): the member's
// key opens their account (`GET /api/users/me`); each file an article
// shows goes to `POST /api/images` once, which answers the address DEV
// serves it at; the article is made with one `POST /api/articles`, the
// step that makes it (`published` false for a draft; true with a future
// `published_at`, which DEV then publishes itself). DEV keeps the body as
// sent: a post whose answer was lost is looked for among the member's
// articles by its body (by its title's letters while a file is not known),
// adopted only when exactly one matches, and never made again.
// `PUT /api/articles/{id}` sends it again; DEV deletes no article, so
// unpublishing makes it a draft there. DEV takes one write a second from
// an address: every write of the process goes one at a time, and a short
// `Retry-After` is waited out in place (nothing was made).
//
// From the old server's `publishing/infrastructure/platforms/devto/` and
// `channels/infrastructure/platforms/devto/devto-key-verifier.ts`.

/** Where DEV's API is (`DEVTO_API_URL`), and how far apart its writes go (a second and a little, unless a test says). */
export interface DevToSettings {
  readonly api: string;
  readonly writeSpacing?: Duration.Duration;
}

export const defaultDevToApi = "https://dev.to";

/** The media type Forem routes to its API v1. */
const apiV1 = "application/vnd.forem.api-v1+json";

// A refusal for coming too soon that asks to wait this long at most is waited out in place, a few times.
const shortWaitLimit = Duration.seconds(5);
const maxShortWaits = 3;
// A listing carries each article's Markdown.
const listingBytes = 32 * 1024 * 1024;
const searchPageSize = 30;
const maxSearchPages = 5;

const Me = Schema.Struct({
  id: Schema.Finite,
  username: Schema.String,
  name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  profile_image: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});
const Created = Schema.Struct({
  id: Schema.Finite,
  url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});
const Image = Schema.Struct({ url: Schema.String });
const Listed = Schema.Struct({
  id: Schema.Finite,
  title: Schema.String,
  body_markdown: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  published: Schema.optionalKey(Schema.Boolean),
  published_at: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});
const DevError = Schema.Struct({ error: Schema.String });

// The code Peal keeps of a refusal: DEV answers sentences, not codes.
const statusCodes: ReadonlyMap<number, string> = new Map([
  [400, "bad_request"],
  [403, "forbidden"],
  [404, "not_found"],
  [413, "payload_too_large"],
  [422, "unprocessable_entity"],
]);

/** What of a title DEV keeps whatever it does to it: its letters and digits (or the title as written, of signs alone). */
const titleKey = (title: string) => {
  const key = title.replaceAll(/[^\p{L}\p{N}]/gu, "");
  return key === "" ? title.trim() : key;
};

const headersOf = (key: string) => ({ "api-key": key, accept: apiV1 });

/** The DEV account a key opens: its user's id; no right is asked, as a key opens all its account does. */
export const devtoAccount = (settings: DevToSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    const connect = ({ secret }: { readonly identifier: string; readonly secret: string }) =>
      Effect.gen(function* () {
        const key = secret.trim();
        if (key === "") return yield* SignInRefused.make({ reason: "credentialsRefused" });
        const answer = yield* http
          .send({
            url: new URL("/api/users/me", settings.api),
            method: "GET",
            headers: headersOf(key),
            body: null,
          })
          .pipe(Effect.mapError(unanswered));
        // Only DEV's own 401 refuses the key; anything a server on the way says is DEV unavailable.
        if (answer.status === 401) {
          return yield* Option.isSome(bodyAs(DevError)(answer))
            ? SignInRefused.make({ reason: "credentialsRefused" })
            : Unavailable.make({ code: "http401" });
        }
        const me = answer.status === 200 ? bodyAs(Me)(answer) : Option.none();
        if (Option.isNone(me)) return yield* Unavailable.make({ code: `http${answer.status}` });

        const name = me.value.name?.trim() ?? "";
        const image = me.value.profile_image ?? "";
        const reached: Reached = {
          platformAccountId: String(me.value.id),
          handle: `dev.to/${me.value.username}`,
          displayName: name === "" ? null : name,
          avatarUrl: image.startsWith("https://") ? image : null,
          secret: {
            accessToken: key,
            refreshToken: null,
            account: { id: String(me.value.id), server: null },
          },
          lifetime: { _tag: "Lasting" },
          scopes: [],
        };
        return reached;
      });
    const adapter: SiteAccountAdapter = {
      platform: "devto",
      capabilities: { server: false, threads: false, maxMedia: 0, lookUp: true },
      signIn: { _tag: "Secret", connect },
    };
    return adapter;
  });

/** The article's calls on DEV. */
export const devtoSite = (settings: DevToSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const media = yield* MediaFiles;
    const spacing = settings.writeSpacing ?? Duration.millis(1100);
    // DEV takes one write a second from an address, whatever key it carries: one at a time, spaced.
    const writes = yield* Semaphore.make(1);
    const nextWrite = yield* Ref.make(0);
    const slot = Effect.gen(function* () {
      const at = yield* Ref.get(nextWrite);
      const now = yield* Clock.currentTimeMillis;
      if (at > now) yield* Effect.sleep(Duration.millis(at - now));
    });
    const ended = Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        Ref.update(nextWrite, (next) => Math.max(next, now + Duration.toMillis(spacing))),
      ),
    );

    /** How DEV refused: only its own 401 is the key's; anything a proxy says, or a 5xx, is DEV unreachable. */
    const refusalOf = (answer: PlatformAnswer, upload: boolean): Refusal => {
      const down = outageOf(answer, DateTime.toEpochMillis(DateTime.nowUnsafe()));
      if (down !== null) return down;
      if (Option.isNone(bodyAs(DevError)(answer)))
        return PlatformUnavailable.make({ code: `http${answer.status}` });
      if (answer.status === 401) return TokenExpired.make();
      const code = statusCodes.get(answer.status) ?? `http_${answer.status}`;
      return upload || answer.status === 413
        ? MediaRejected.make({ code })
        : BadRequest.make({ code });
    };

    const keyOf = (granted: Granted) => granted.secret.accessToken;

    /**
     * A write in its slot. One DEV refused for coming too soon, with a
     * short `Retry-After`, waits it out and goes again: nothing was made.
     * An upload holds the process's turn to its start only.
     */
    const paced = <A extends PlatformAnswer | NoAnswer, E>(
      write: Effect.Effect<A, E>,
      long: boolean,
    ): Effect.Effect<A, E> =>
      Effect.gen(function* () {
        for (let tries = 1; ; tries += 1) {
          const answer = long
            ? yield* writes
                .withPermits(1)(slot.pipe(Effect.andThen(ended)))
                .pipe(Effect.andThen(write.pipe(Effect.ensuring(ended))))
            : yield* writes.withPermits(1)(
                slot.pipe(Effect.andThen(write.pipe(Effect.ensuring(ended)))),
              );
          let wait: number | null = null;
          if ("status" in answer && answer.status === 429) {
            const now = yield* Clock.currentTimeMillis;
            wait = retryAfterMillis(answer, now);
          }
          if (wait === null || tries >= maxShortWaits || wait > Duration.toMillis(shortWaitLimit))
            return answer;
          yield* Effect.sleep(Duration.millis(wait));
        }
      });

    const request = (
      granted: Granted,
      method: "GET" | "POST" | "PUT",
      path: string,
      body: {
        readonly body: Uint8Array;
        readonly headers: Readonly<Record<string, string>>;
      } | null,
      query: Readonly<Record<string, string>> = {},
      more: { readonly maxBytes?: number; readonly timeout?: "10 minutes" } = {},
    ) => {
      const url = new URL(path, settings.api);
      for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
      return http.send({
        url,
        method,
        headers: { ...body?.headers, ...headersOf(keyOf(granted)) },
        body: body?.body ?? null,
        ...more,
      });
    };

    const read =
      <A>(schema: Schema.Codec<A, unknown>, ok: ReadonlyArray<number>, upload = false) =>
      (answer: PlatformAnswer): Effect.Effect<A, Refusal> =>
        ok.includes(answer.status)
          ? Effect.fromOption(bodyAs(schema)(answer), () =>
              PlatformUnavailable.make({ code: "unreadableAnswer" }),
            )
          : Effect.fail(refusalOf(answer, upload));

    const upload =
      (granted: Granted) => (file: Parameters<typeof media.bytes>[0], bytes: Uint8Array) =>
        Effect.gen(function* () {
          const form = multipart(
            [],
            [{ name: "image", fileName: file.fileName, contentType: file.contentType, bytes }],
          );
          const answer = yield* paced(
            request(
              granted,
              "POST",
              "/api/images",
              { body: form.body, headers: { "content-type": form.contentType } },
              {},
              { timeout: "10 minutes" },
            ).pipe(Effect.mapError(unreached)),
            true,
          );
          const image = yield* read(Image, [200, 201], true)(answer);

          // DEV gives a file no id of its own: its address names it.
          const taken: SiteFile = { siteMediaId: image.url, url: image.url };
          return taken;
        });

    const fieldsOf = (content: Content, addresses: ReadonlyMap<MediaAssetId, SiteFile>) => {
      const cover = content.coverId === null ? undefined : addresses.get(content.coverId);
      return {
        title: content.title.trim(),
        body_markdown: articleMarkdown(content.body, urlsOf(addresses), "forem"),
        description: content.excerpt ?? "",
        tags: content.tags.map((tag) => tag.trim()),
        main_image: cover?.url ?? null,
      };
    };

    // How it lands: a draft, now, or at its time by DEV itself; a time gone by is left out (DEV refuses one past).
    const statusOf = (call: SiteCall) => {
      if (call.content.siteStatus === "draft") return { published: false };
      const at = call.content.siteStatus === "future" ? call.scheduledAt : null;
      return at !== null && DateTime.isGreaterThan(at, DateTime.nowUnsafe())
        ? { published: true, published_at: DateTime.formatIso(at) }
        : { published: true };
    };

    /** The post a call made: the member's, of its body (its title while a file is not known), within the call's window when published. */
    const lookUp = (call: SiteCall, startedAt: DateTime.Utc): Effect.Effect<Search, Refusal> =>
      Effect.gen(function* () {
        const { addresses, complete } = yield* siteFilesOf(
          call,
          call.content,
          media,
          upload(call),
          false,
        );
        const expected = fieldsOf(call.content, addresses);
        const draft = call.content.siteStatus === "draft";
        const scheduled = call.content.siteStatus === "future" && call.scheduledAt !== null;
        let listing = "/api/articles/me/published";
        if (draft) {
          listing = "/api/articles/me/unpublished";
        } else if (scheduled) {
          listing = "/api/articles/me/all";
        }
        const candidates: Array<typeof Listed.Type> = [];
        for (let page = 1; page <= maxSearchPages; page += 1) {
          const posts = yield* request(
            call,
            "GET",
            listing,
            null,
            { page: String(page), per_page: String(searchPageSize) },
            { maxBytes: listingBytes },
          ).pipe(Effect.mapError(unreached), Effect.flatMap(read(Schema.Array(Listed), [200])));
          const plannedAt =
            scheduled && call.scheduledAt !== null
              ? DateTime.toEpochMillis(call.scheduledAt)
              : null;
          candidates.push(
            ...posts.filter((post) =>
              post.published === true
                ? !draft &&
                  (inWindow(startedAt, post.published_at) ||
                    (plannedAt !== null &&
                      post.published_at != null &&
                      Math.abs(Date.parse(post.published_at) - plannedAt) < 1000))
                : draft,
            ),
          );
          if (posts.length < searchPageSize) break;
        }

        const titled = candidates.filter(
          (post) => titleKey(post.title) === titleKey(expected.title),
        );
        // DEV keeps the body as sent: with every file's address known, the title's letters and the body say which post it is.
        const matching = complete
          ? titled.filter(
              (post) => (post.body_markdown ?? "").trim() === expected.body_markdown.trim(),
            )
          : titled;
        const found = searched(
          matching.map((post) => ({
            platformPostId: String(post.id),
            permalink: webAddress(post.url),
          })),
        );
        // One of the title with another body may be it, rewritten there, or another: never sent again.
        return found._tag === "None" && titled.length > 0 ? { _tag: "Several" } : found;
      });

    const publish = (call: SiteCall) =>
      Effect.gen(function* () {
        const { addresses } = yield* siteFilesOf(call, call.content, media, upload(call), true);
        const fields = { ...fieldsOf(call.content, addresses), ...statusOf(call) };
        // The step that makes the post: once it may have reached DEV, it is looked for, never sent again.
        const answer = yield* paced(
          request(call, "POST", "/api/articles", json({ article: fields })).pipe(
            Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)),
          ),
          false,
        );
        if (!("status" in answer)) {
          if (answer.sent === "unsent") return yield* unreached(answer);
          return yield* settledBy(lookUp(call, call.startedAt), "noResponse");
        }
        if (answer.status >= 500)
          return yield* settledBy(lookUp(call, call.startedAt), "noResponse");
        if (answer.status !== 201 && answer.status !== 200) return yield* refusalOf(answer, false);
        const post = bodyAs(Created)(answer);
        if (Option.isNone(post))
          return yield* settledBy(lookUp(call, call.startedAt), "unreadableResponse");

        const live: Live = {
          _tag: "Live",
          platformPostId: String(post.value.id),
          permalink: webAddress(post.value.url),
          found: false,
        };
        return live;
      });

    const resume = (call: SiteCall): Effect.Effect<Live | Unknown, Refusal> =>
      settledBy(lookUp(call, call.startedAt), "interrupted");

    const find = (call: SiteCall) => Effect.map(lookUp(call, call.since), asFind);

    const put = (call: SiteChange, fields: Readonly<Record<string, Schema.Json | undefined>>) =>
      paced(
        request(
          call,
          "PUT",
          `/api/articles/${encodeURIComponent(call.platformPostId)}`,
          json({ article: fields }),
        ).pipe(Effect.mapError(unreached)),
        false,
      );

    /** What the article says, sent over its post; DEV keeps its status. */
    const update = (call: SiteChange) =>
      Effect.gen(function* () {
        if (call.content === null) return yield* BadRequest.make({ code: "noPendingUpdate" });
        const { addresses } = yield* siteFilesOf(call, call.content, media, upload(call), true);
        const answer = yield* put(call, fieldsOf(call.content, addresses));
        if (answer.status !== 200) return yield* refusalOf(answer, false);
      });

    /** DEV deletes no article: unpublished, it is a draft there again. One gone already is done. */
    const unpublish = (call: SiteChange) =>
      Effect.gen(function* () {
        const answer = yield* put(call, { published: false });
        if (answer.status !== 200 && answer.status !== 404) return yield* refusalOf(answer, false);
      });

    const adapter: SiteAdapter = { publish, resume, find, unpublish, update };
    return adapter;
  });
