import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { type PlatformAnswer, PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

// TikTok's API v2 as its references document it, for one creator: Login
// Kit's token exchange and rotating refresh, user info, the Content
// Posting API (creator info, video and photo inits, the chunked upload
// host, the post's status) and the Display API's video query. Every answer
// but OAuth's carries `error.code`, "ok" on success. Synthetic data only.

export const tiktokApi = "https://open.tiktokapis.com";
export const tiktokUpload = "https://open-upload.tiktokapis.com";

/** A post's id as TikTok writes it: an int64 no JSON number holds exactly. */
export const bigPostId = "7300000000000000123";

const ok = { code: "ok", message: "", log_id: "synthetic-log" };
const failed = (status: number, code: string): Reply => ({
  status,
  body: { error: { code, message: "synthetic message, never read", log_id: "synthetic-log" } },
});
const answered = <T>(data: T): Reply => ({ status: 200, body: { data, error: ok } });

/** A FILE_UPLOAD or PULL_FROM_URL post the fake holds. */
export interface TikTokPost {
  readonly publishId: string;
  readonly source: "FILE_UPLOAD" | "PULL_FROM_URL" | "PHOTO";
  readonly body: Schema.JsonObject;
  readonly received: Array<{
    readonly first: number;
    readonly last: number;
    readonly size: number;
  }>;
  done: boolean;
  polls: number;
}

export interface TikTokFakeOptions {
  /** Looks at the status answered PROCESSING before it completes. */
  readonly pollsBeforeDone?: number;
  /** A `fail_reason` its processing ends on. */
  readonly failReason?: string;
  /** Complete without a public id (a post only its creator sees). */
  readonly noPublicId?: boolean;
  /** Creator info's own code instead of its settings (`spam_risk_too_many_posts`…). */
  readonly creatorCode?: string;
  readonly privacyLevels?: ReadonlyArray<string>;
  readonly maxVideoSeconds?: number;
}

const bearer = (request: Incoming) =>
  (request.headers["authorization"] ?? "").replace(/^Bearer /u, "");

export const fakeTikTok = (options: TikTokFakeOptions = {}) => {
  let issued = 0;
  let access = "";
  let refresh = "";
  const used = new Set<string>();
  const posts: Array<TikTokPost> = [];
  const issue = () => {
    issued += 1;
    access = `synthetic-tiktok-access-${issued}`;
    refresh = `synthetic-tiktok-refresh-${issued}`;
    return {
      access_token: access,
      expires_in: 86_400,
      open_id: "synthetic-open-id",
      refresh_token: refresh,
      refresh_expires_in: 15_552_000,
      scope: "user.info.basic,user.info.profile,video.publish,video.list",
      token_type: "Bearer",
    };
  };
  const postOf = (id: string) => posts.find((post) => post.publishId === id);

  const api: Handler = (request) => {
    const form = new URLSearchParams(request.text);
    if (request.path === "/v2/oauth/token/") {
      if (form.get("client_key") !== "synthetic-client-key")
        return { status: 401, body: { error: "invalid_client", error_description: "synthetic" } };
      if (form.get("grant_type") === "authorization_code") {
        // TikTok answers an OAuth error in a 200.
        return form.get("code") === "synthetic-code"
          ? { status: 200, body: issue() }
          : { status: 200, body: { error: "invalid_grant", error_description: "synthetic" } };
      }
      const sent = form.get("refresh_token") ?? "";
      if (sent !== refresh || used.has(sent))
        return { status: 400, body: { error: "invalid_grant", error_description: "synthetic" } };
      used.add(sent);
      return { status: 200, body: issue() };
    }
    if (request.path === "/v2/oauth/revoke/") return { status: 200, body: {} };
    if (bearer(request) !== access || access === "") return failed(401, "access_token_invalid");
    if (request.path === "/v2/user/info/") {
      const fields = request.query.get("fields") ?? "";
      return answered({
        user: fields.includes("follower_count")
          ? { follower_count: 120, following_count: 7, video_count: 3 }
          : {
              open_id: "synthetic-open-id",
              avatar_url: "https://avatar.tiktok.test/synthetic.jpg",
              display_name: "Synthetic Creator",
              username: "synthetic.creator",
            },
      });
    }
    if (request.path === "/v2/post/publish/creator_info/query/") {
      if (options.creatorCode !== undefined) return failed(200, options.creatorCode);
      return answered({
        creator_avatar_url: "https://avatar.tiktok.test/synthetic.jpg",
        creator_username: "synthetic.creator",
        creator_nickname: "Synthetic Creator",
        privacy_level_options: options.privacyLevels ?? [
          "PUBLIC_TO_EVERYONE",
          "MUTUAL_FOLLOW_FRIENDS",
          "SELF_ONLY",
        ],
        comment_disabled: false,
        duet_disabled: true,
        stitch_disabled: false,
        max_video_post_duration_sec: options.maxVideoSeconds ?? 600,
      });
    }
    if (
      request.path === "/v2/post/publish/video/init/" ||
      request.path === "/v2/post/publish/content/init/"
    ) {
      const body = request.json as Record<string, { readonly source?: string } | undefined>;
      const publishId = `v_pub_synthetic~${posts.length + 1}`;
      let source: "PHOTO" | "PULL_FROM_URL" | "FILE_UPLOAD" = "FILE_UPLOAD";
      if (request.path.includes("content")) {
        source = "PHOTO";
      } else if (body["source_info"]?.source === "PULL_FROM_URL") {
        source = "PULL_FROM_URL";
      }
      posts.push({
        publishId,
        source,
        body: request.json as Schema.JsonObject,
        received: [],
        done: source !== "FILE_UPLOAD",
        polls: 0,
      });
      return answered(
        source === "FILE_UPLOAD"
          ? {
              publish_id: publishId,
              upload_url: `${tiktokUpload}/upload/?upload_id=${posts.length}&upload_token=synthetic`,
            }
          : { publish_id: publishId },
      );
    }
    if (request.path === "/v2/post/publish/status/fetch/") {
      const post = postOf(String((request.json as { readonly publish_id?: string }).publish_id));
      if (post === undefined) return failed(400, "invalid_publish_id");
      post.polls += 1;
      if (!post.done || post.polls <= (options.pollsBeforeDone ?? 0))
        return answered({ status: post.done ? "PROCESSING_DOWNLOAD" : "PROCESSING_UPLOAD" });
      if (options.failReason !== undefined)
        return answered({ status: "FAILED", fail_reason: options.failReason });
      return answered({
        status: "PUBLISH_COMPLETE",
        publicaly_available_post_id: options.noPublicId === true ? [] : [`#int64:${bigPostId}`],
      });
    }
    if (request.path === "/v2/video/query/") {
      const ids = (
        (request.json as { readonly filters?: { readonly video_ids?: ReadonlyArray<string> } })
          .filters?.video_ids ?? []
      ).filter((id) => id === bigPostId);
      return answered({
        videos: ids.map((id) => ({
          id,
          like_count: 9,
          comment_count: 2,
          share_count: 1,
          view_count: 300,
        })),
        cursor: 0,
        has_more: false,
      });
    }
    return failed(404, "not_found");
  };

  const upload: Handler = (request) => {
    const index = Number(request.query.get("upload_id")) - 1;
    const post = posts[index];
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(request.headers["content-range"] ?? "");
    if (post === undefined || range === null || request.method !== "PUT") return { status: 400 };
    const [first, last, size] = [Number(range[1]), Number(range[2]), Number(range[3])];
    if (last - first + 1 !== request.bytes.byteLength) return { status: 400 };
    post.received.push({ first, last, size });
    if (last + 1 === size) post.done = true;
    return { status: post.done ? 201 : 206 };
  };

  return {
    servers: { [tiktokApi]: api, [tiktokUpload]: upload },
    posts: () => posts,
    finish: () => posts.forEach((post) => (post.done = true)),
    /** The access token in force no longer works (revoked elsewhere). */
    revoke: () => void (access = "revoked"),
  };
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The fakes' JSON with each `"#int64:<digits>"` written as a bare number, as TikTok writes int64s. */
export const withInt64s = (inner: Layer.Layer<PlatformHttp>) =>
  Layer.effect(
    PlatformHttp,
    Effect.map(PlatformHttp, (http) =>
      PlatformHttp.of({
        send: (request) =>
          Effect.map(http.send(request), (answer: PlatformAnswer) => ({
            ...answer,
            body: encoder.encode(decoder.decode(answer.body).replaceAll(/"#int64:(\d+)"/gu, "$1")),
          })),
      }),
    ),
  ).pipe(Layer.provide(inner));
