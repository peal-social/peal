import { createHash } from "node:crypto";
import * as Schema from "effect/Schema";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

// X's API for one account, as its OpenAPI document and its OAuth 2 guide
// describe it: the authorization code exchanged once with its PKCE
// verifier and the app's Basic credentials, access tokens refused once
// `expire()` says so, a refresh token that works once (each refresh
// rotates it), posts kept and listed, media uploaded in segments and
// processed, reposts, deletions, the post and user lookups, and the recent
// search by conversation. Errors are X's problems
// (`application/problem+json`). Synthetic data only.

export interface FakeXPost {
  readonly id: string;
  readonly text: string;
  readonly authorId: string;
  readonly mediaIds: ReadonlyArray<string>;
  readonly replyTo: string | null;
  readonly conversationId: string;
  readonly createdAt: string;
  readonly fields: Schema.JsonObject;
}

const problem = (status: number, kind: string, detail = "synthetic problem"): Reply => ({
  status,
  body: {
    type: kind === "about:blank" ? kind : `https://api.x.com/2/problems/${kind}`,
    title: "Synthetic",
    detail,
    status,
  },
});

export const fakeX = (
  account: { readonly id: string; readonly username: string },
  app: { readonly clientId: string; readonly clientSecret: string },
) => {
  let issued = 0;
  let access = new Set<string>();
  let refresh = "";
  let nextPost = 1_000;
  let nextMedia = 500;
  const codes = new Map<string, { readonly challenge: string; readonly redirectUri: string }>();
  const posts: Array<FakeXPost> = [];
  const others: Array<FakeXPost> = [];
  const media = new Map<
    string,
    {
      readonly category: string;
      readonly total: number;
      segments: Map<number, number>;
      finalized: boolean;
      polls: number;
      alt: string | null;
    }
  >();
  const reposts: Array<string> = [];
  const revoked: Array<string> = [];
  let processingPolls = 0;
  let refusingDuplicates = false;
  let creditsSpent = false;

  const issue = () => {
    issued += 1;
    const token = `synthetic-x-access-${issued}`;
    access.add(token);
    refresh = `synthetic-x-refresh-${issued}`;
    return {
      token_type: "bearer",
      expires_in: 7200,
      access_token: token,
      refresh_token: refresh,
      scope: "tweet.read tweet.write users.read media.write offline.access",
    };
  };
  const basic = `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64")}`;
  const authorized = (request: Incoming) =>
    access.has((request.headers["authorization"] ?? "").replace(/^Bearer /u, ""));
  const form = (request: Incoming) => new URLSearchParams(request.text);
  const postView = (post: FakeXPost) => ({
    id: post.id,
    text: post.text,
    author_id: post.authorId,
    conversation_id: post.conversationId,
    created_at: post.createdAt,
    edit_history_tweet_ids: [post.id],
    ...(post.mediaIds.length > 0
      ? { attachments: { media_keys: post.mediaIds.map((id) => `3_${id}`) } }
      : {}),
    ...(post.replyTo === null
      ? {}
      : { referenced_tweets: [{ type: "replied_to", id: post.replyTo }] }),
    public_metrics: {
      retweet_count: 2,
      reply_count: 1,
      like_count: 7,
      quote_count: 0,
      bookmark_count: 3,
      impression_count: 120,
    },
  });
  const make = (
    text: string,
    authorId: string,
    mediaIds: ReadonlyArray<string>,
    replyTo: string | null,
    fields: Schema.JsonObject,
  ) => {
    nextPost += 1;
    const parent =
      replyTo === null ? undefined : [...posts, ...others].find((each) => each.id === replyTo);
    const post: FakeXPost = {
      id: String(nextPost),
      text,
      authorId,
      mediaIds,
      replyTo,
      conversationId: parent?.conversationId ?? String(nextPost),
      createdAt: new Date().toISOString(),
      fields,
    };
    return post;
  };

  const handler: Handler = (request) => {
    const { method, path } = request;
    if (method === "POST" && path === "/2/oauth2/token") {
      if (request.headers["authorization"] !== basic)
        return { status: 401, body: { error: "invalid_client" } };
      const fields = form(request);
      if (fields.get("grant_type") === "authorization_code") {
        const code = codes.get(fields.get("code") ?? "");
        codes.delete(fields.get("code") ?? "");
        const challenge = createHash("sha256")
          .update(fields.get("code_verifier") ?? "")
          .digest("base64url");
        if (
          code === undefined ||
          code.challenge !== challenge ||
          code.redirectUri !== fields.get("redirect_uri")
        ) {
          return { status: 400, body: { error: "invalid_request" } };
        }
        return { status: 200, body: issue() };
      }
      if (fields.get("grant_type") === "refresh_token") {
        if (fields.get("refresh_token") !== refresh || refresh === "")
          return { status: 400, body: { error: "invalid_request" } };
        return { status: 200, body: issue() };
      }
      return { status: 400, body: { error: "unsupported_grant_type" } };
    }
    if (method === "POST" && path === "/2/oauth2/revoke") {
      revoked.push(form(request).get("token") ?? "");
      return { status: 200, body: { revoked: true } };
    }
    if (!authorized(request)) return problem(401, "about:blank", "Unauthorized");
    if (creditsSpent)
      return {
        status: 402,
        body: {
          type: "https://api.x.com/2/problems/credits-depleted",
          title: "Payment Required",
          status: 402,
        },
      };
    if (method === "GET" && path === "/2/users/me") {
      return {
        status: 200,
        body: {
          data: {
            id: account.id,
            username: account.username,
            name: "Synthetic X",
            profile_image_url: "https://pbs.x.test/synthetic.png",
            // As X answers: only the fields asked, and `tweet_count`.
            ...((request.query.get("user.fields") ?? "").includes("public_metrics")
              ? {
                  public_metrics: {
                    followers_count: 42,
                    following_count: 7,
                    tweet_count: 99,
                    listed_count: 1,
                  },
                }
              : {}),
          },
        },
      };
    }
    if (method === "POST" && path === "/2/media/upload/initialize") {
      const body = request.json as { media_category: string; total_bytes: number };
      nextMedia += 1;
      const id = String(nextMedia);
      media.set(id, {
        category: body.media_category,
        total: body.total_bytes,
        segments: new Map(),
        finalized: false,
        polls: 0,
        alt: null,
      });
      return {
        status: 200,
        body: { data: { id, media_key: `3_${id}`, expires_after_secs: 86_400 } },
      };
    }
    const append = /^\/2\/media\/upload\/(\d+)\/append$/u.exec(path);
    if (method === "POST" && append !== null) {
      const upload = media.get(append[1] ?? "");
      const body = request.json as { segment_index: number; media: string };
      if (upload === undefined) return problem(400, "invalid-request");
      upload.segments.set(body.segment_index, Buffer.from(body.media, "base64").byteLength);
      return { status: 200, body: { data: { expires_at: 1_900_000_000 } } };
    }
    const finalize = /^\/2\/media\/upload\/(\d+)\/finalize$/u.exec(path);
    if (method === "POST" && finalize !== null) {
      const id = finalize[1] ?? "";
      const upload = media.get(id);
      if (upload === undefined) return problem(400, "invalid-request");
      const received = [...upload.segments.values()].reduce((sum, size) => sum + size, 0);
      if (received !== upload.total) return problem(400, "invalid-request");
      upload.finalized = true;
      const processing =
        upload.category === "tweet_video" ? { processing_info: { state: "pending" } } : {};
      return {
        status: 200,
        body: { data: { id, media_key: `3_${id}`, size: upload.total, ...processing } },
      };
    }
    if (method === "GET" && path === "/2/media/upload") {
      const id = request.query.get("media_id") ?? "";
      const upload = media.get(id);
      if (upload === undefined) return problem(404, "resource-not-found");
      upload.polls += 1;
      const state = upload.polls > processingPolls ? "succeeded" : "in_progress";
      return {
        status: 200,
        body: {
          data: {
            id,
            media_key: `3_${id}`,
            processing_info: { state, progress_percent: state === "succeeded" ? 100 : 50 },
          },
        },
      };
    }
    if (method === "POST" && path === "/2/media/metadata") {
      const body = request.json as { id: string; metadata: { alt_text?: { text: string } } };
      const upload = media.get(body.id);
      if (upload === undefined) return problem(404, "resource-not-found");
      upload.alt = body.metadata.alt_text?.text ?? null;
      return { status: 200, body: { data: { id: body.id } } };
    }
    if (method === "POST" && path === "/2/tweets") {
      const body = request.json as {
        text?: string;
        media?: { media_ids: Array<string> };
        reply?: { in_reply_to_tweet_id: string };
      } & Schema.JsonObject;
      const text = body.text ?? "";
      if (refusingDuplicates && posts.some((post) => post.text === text)) {
        return {
          status: 403,
          body: {
            type: "about:blank",
            title: "Forbidden",
            detail: "You are not allowed to create a Tweet with duplicate content.",
            status: 403,
          },
        };
      }
      for (const id of body.media?.media_ids ?? [])
        if (media.get(id)?.finalized !== true) return problem(400, "invalid-request");
      const replyTo = body.reply?.in_reply_to_tweet_id ?? null;
      if (replyTo !== null && ![...posts, ...others].some((post) => post.id === replyTo))
        return problem(400, "invalid-request");
      const { text: _text, media: _media, reply: _reply, ...fields } = body;
      const post = make(text, account.id, body.media?.media_ids ?? [], replyTo, fields);
      posts.push(post);
      return {
        status: 201,
        body: { data: { id: post.id, text: post.text, edit_history_tweet_ids: [post.id] } },
      };
    }
    const one = /^\/2\/tweets\/(\d+)$/u.exec(path);
    if (one !== null) {
      const id = one[1] ?? "";
      const found = [...posts, ...others].find((post) => post.id === id);
      if (method === "DELETE") {
        if (found === undefined) return problem(404, "resource-not-found");
        posts.splice(posts.indexOf(found), 1);
        return { status: 200, body: { data: { deleted: true } } };
      }
      if (method === "GET") {
        return found === undefined
          ? {
              status: 200,
              body: {
                errors: [
                  {
                    type: "https://api.x.com/2/problems/resource-not-found",
                    title: "Not Found Error",
                    value: id,
                  },
                ],
              },
            }
          : {
              status: 200,
              body: {
                data: postView(found),
                ...((request.query.get("expansions") ?? "").includes("attachments.media_keys") &&
                found.mediaIds.some((mid) => media.get(mid)?.category === "tweet_video")
                  ? {
                      includes: {
                        media: found.mediaIds
                          .filter((mid) => media.get(mid)?.category === "tweet_video")
                          .map((mid) => ({
                            media_key: `7_${mid}`,
                            type: "video",
                            public_metrics: { view_count: 85 },
                          })),
                      },
                    }
                  : {}),
              },
            };
      }
    }
    if (method === "POST" && path === `/2/users/${account.id}/retweets`) {
      const body = request.json as { tweet_id: string };
      if (!reposts.includes(body.tweet_id)) reposts.push(body.tweet_id);
      return { status: 200, body: { data: { retweeted: true, rest_id: body.tweet_id } } };
    }
    if (method === "GET" && path === `/2/users/${account.id}/tweets`) {
      const since = Date.parse(request.query.get("start_time") ?? "1970-01-01T00:00:00Z");
      const exclude = request.query.get("exclude") ?? "";
      const listed = posts
        .filter(
          (post) =>
            Date.parse(post.createdAt) >= since &&
            !(exclude.includes("replies") && post.replyTo !== null),
        )
        .toReversed()
        .map(postView);
      return {
        status: 200,
        body:
          listed.length === 0
            ? { meta: { result_count: 0 } }
            : { data: listed, meta: { result_count: listed.length } },
      };
    }
    if (method === "GET" && path === "/2/tweets/search/recent") {
      const conversation = (request.query.get("query") ?? "").replace("conversation_id:", "");
      const listed = [...posts, ...others].filter(
        (post) => post.conversationId === conversation && post.id !== conversation,
      );
      return {
        status: 200,
        body:
          listed.length === 0
            ? { meta: { result_count: 0 } }
            : {
                data: listed.map(postView),
                includes: {
                  users: [
                    { id: account.id, username: account.username, name: "Synthetic X" },
                    { id: "77", username: "someone", name: "Someone" },
                  ],
                },
                meta: { result_count: listed.length },
              },
      };
    }
    return problem(404, "resource-not-found");
  };

  return {
    handler,
    /** Approves the sign-in at `url` (X's page): the code and state the browser comes back with. */
    approve: (url: string) => {
      const page = new URL(url);
      const code = `synthetic-x-code-${codes.size + 1}`;
      codes.set(code, {
        challenge: page.searchParams.get("code_challenge") ?? "",
        redirectUri: page.searchParams.get("redirect_uri") ?? "",
      });
      return { code, state: page.searchParams.get("state") ?? "" };
    },
    /** Every access token issued so far is refused from now on. */
    expire: () => {
      access = new Set();
    },
    /** Someone else replies under a post. */
    replyFromSomeone: (postId: string, text: string) => {
      const post = make(text, "77", [], postId, {});
      others.push(post);
      return post;
    },
    processFor: (polls: number) => {
      processingPolls = polls;
    },
    refuseDuplicates: () => {
      refusingDuplicates = true;
    },
    spendCredits: () => {
      creditsSpent = true;
    },
    posts: () => posts,
    media: () => media,
    reposts: () => reposts,
    revoked: () => revoked,
    tokensIssued: () => issued,
  };
};
