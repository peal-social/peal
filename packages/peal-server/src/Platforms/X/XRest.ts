import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { bodyAs } from "../Exchange.ts";
import type { PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { type Failed, XProblem } from "./XApi.ts";

// X's reads that name fields: by hand over `PlatformHttp`, because the SDK
// (`@distilled.cloud/x` at 4a00df6) sends `post.fields` where X's API
// takes `tweet.fields`, models `referenced_posts` where X answers
// `referenced_tweets`, and `post_count` where X counts `tweet_count`: its
// reads would come back without the fields Peal asks for. Writes and
// uploads stay on the SDK.

/** A post as X lists it, the fields Peal reads. */
export const ListedPost = Schema.Struct({
  id: Schema.String,
  text: Schema.optional(Schema.String),
  author_id: Schema.optional(Schema.String),
  conversation_id: Schema.optional(Schema.String),
  created_at: Schema.optional(Schema.String),
  display_text_range: Schema.optional(Schema.Tuple([Schema.Finite, Schema.Finite])),
  attachments: Schema.optional(
    Schema.Struct({ media_keys: Schema.String.pipe(Schema.Array, Schema.optional) }),
  ),
  entities: Schema.optional(
    Schema.Struct({
      urls: Schema.Struct({
        url: Schema.String,
        expanded_url: Schema.optional(Schema.String),
        media_key: Schema.optional(Schema.String),
      }).pipe(Schema.Array, Schema.optional),
    }),
  ),
  referenced_tweets: Schema.Struct({ id: Schema.String, type: Schema.String }).pipe(
    Schema.Array,
    Schema.optional,
  ),
  public_metrics: Schema.optional(
    Schema.Struct({
      like_count: Schema.optional(Schema.Finite),
      reply_count: Schema.optional(Schema.Finite),
      repost_count: Schema.optional(Schema.Finite),
      retweet_count: Schema.optional(Schema.Finite),
      quote_count: Schema.optional(Schema.Finite),
      impression_count: Schema.optional(Schema.Finite),
      bookmark_count: Schema.optional(Schema.Finite),
    }),
  ),
});
export type ListedPost = typeof ListedPost.Type;

/** A user as X shows one. */
export const ListedUser = Schema.Struct({
  id: Schema.String,
  username: Schema.String,
  name: Schema.optional(Schema.String),
  public_metrics: Schema.optional(
    Schema.Struct({
      followers_count: Schema.optional(Schema.Finite),
      following_count: Schema.optional(Schema.Finite),
      tweet_count: Schema.optional(Schema.Finite),
      post_count: Schema.optional(Schema.Finite),
    }),
  ),
});

/** A media object in X's `includes.media`, read for its video view count. */
export const IncludedMedia = Schema.Struct({
  media_key: Schema.optional(Schema.String),
  type: Schema.optional(Schema.String),
  public_metrics: Schema.optional(
    Schema.Struct({
      view_count: Schema.optional(Schema.Finite),
    }),
  ),
});

/** A list of posts: none in `data` when X found none, the authors in `includes`, the next page's token in `meta`. */
export const PostList = Schema.Struct({
  data: ListedPost.pipe(Schema.Array, Schema.optional),
  includes: Schema.optional(
    Schema.Struct({
      users: ListedUser.pipe(Schema.Array, Schema.optional),
      media: IncludedMedia.pipe(Schema.Array, Schema.optional),
    }),
  ),
  meta: Schema.optional(Schema.Struct({ next_token: Schema.optional(Schema.String) })),
});

/** One post, or the problem X answered beside it (a post it no longer shows answers 200 with `errors`). */
export const OnePost = Schema.Struct({
  data: Schema.optional(ListedPost),
  includes: Schema.optional(
    Schema.Struct({
      media: IncludedMedia.pipe(Schema.Array, Schema.optional),
    }),
  ),
  errors: Schema.Struct({ type: Schema.optional(Schema.String) }).pipe(
    Schema.Array,
    Schema.optional,
  ),
});

export const OneUser = Schema.Struct({ data: ListedUser });

/** X's problem for a post or user it does not have. */
export const notFoundProblem = "https://api.x.com/2/problems/resource-not-found";

/** A failed answer, as the SDK's failures are read: its status, its problem, its headers. */
export const answeredOf = (answer: PlatformAnswer): Failed => ({
  _tag: "Answered",
  status: answer.status,
  problem: Option.getOrElse(bodyAs(XProblem)(answer), (): XProblem => ({})),
  headers: answer.headers,
});

/** Whether the body is X's own JSON problem, not a page from something on the way. */
export const isXProblem = (answer: PlatformAnswer): boolean =>
  Option.exists(
    bodyAs(XProblem)(answer),
    (problem) => problem.type !== undefined || problem.title !== undefined,
  );

/** A GET on X's API with the account's token, answers cut at two megabytes. */
export const getX = (
  http: PlatformHttp["Service"],
  api: URL,
  accessToken: string,
  path: string,
  query: Readonly<Record<string, string>>,
) => {
  const url = new URL(path, api);
  url.search = new URLSearchParams(query).toString();
  return http.send({
    url,
    method: "GET",
    headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
    body: null,
    maxBytes: 2 * 1024 * 1024,
  });
};

/** X takes times in RFC 3339 without fractions of a second. */
export const rfc3339 = (millis: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(millis)).replace(/\.\d+Z$/u, "Z");

/** Where a listed post's links lead, in order, the media's left out. */
export const linksOf = (post: ListedPost): ReadonlyArray<string> =>
  (post.entities?.urls ?? []).flatMap(({ expanded_url: expanded, media_key: mediaKey, url }) =>
    mediaKey === undefined ? [expanded ?? url] : [],
  );

/** The text a listed post shows: what follows the mentions X put before a reply's. */
export const shownText = (post: ListedPost): string => {
  const text = post.text ?? "";
  const range = post.display_text_range;
  return range === undefined ? text : text.slice(range[0], range[1]);
};

/** The post a listed post replies to, if it replies to one. */
export const repliedTo = (post: ListedPost): string | null =>
  post.referenced_tweets?.find(({ type }) => type === "replied_to")?.id ?? null;
