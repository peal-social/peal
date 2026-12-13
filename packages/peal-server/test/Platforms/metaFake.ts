import { createHmac } from "node:crypto";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { MetaHosts } from "../../src/Platforms/Meta/Graph.ts";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";
import { textOf } from "./fakeText.ts";

// Meta's hosts as the Graph API, Instagram Login's API and the Threads API
// document them, behind `PlatformHttp`: each fake answers its origin,
// checks the token and, on the main app's calls, the `appsecret_proof`,
// keeps what it was sent and answers the documented shapes (`{ id }`,
// `{ success }`, `{ data, paging }`, Meta's error object). Synthetic data
// only: every token, code and secret says so.

export const hosts: MetaHosts = {
  facebookDialog: "https://www.facebook.test",
  facebookGraph: "https://graph.facebook.test",
  facebookUpload: "https://rupload.facebook.test",
  instagramApi: "https://api.instagram.test",
  instagramAuthorize: "https://www.instagram.test",
  instagramGraph: "https://graph.instagram.test",
  threadsAuthorize: "https://threads.test",
  threadsGraph: "https://graph.threads.test",
};

export const metaAppSecret = "synthetic-meta-app-secret";
export const app = { appId: "1234567890", appSecret: metaAppSecret };

export const graphError = (status: number, code: number, subcode?: number): Reply => ({
  status,
  body: {
    error: {
      message: "synthetic: refused",
      type: "OAuthException",
      code,
      ...(subcode === undefined ? {} : { error_subcode: subcode }),
      fbtrace_id: "synthetic",
    },
  },
});

/** Meta's answer to an invalid or expired token. */
export const tokenRefused = graphError(400, 190, 463);

export const proofOf = (token: string) =>
  createHmac("sha256", metaAppSecret).update(token).digest("hex");

/** The bearer token of a request, from its header or its `access_token` parameter. */
export const tokenOf = (request: Incoming) =>
  (request.headers["authorization"] ?? "").replace(/^(Bearer|OAuth) /u, "") ||
  (request.query.get("access_token") ?? "");

/** Request parameters decoded from a JSON body, multipart form, URL-encoded form, or query string. */
export interface MetaParams {
  readonly creation_id?: string;
  readonly campaign_id?: string;
  readonly adset_id?: string;
  readonly lifetime_budget?: string | number;
  readonly daily_budget?: string | number;
  readonly time_range?: string;
  readonly poll_attachment?: string;
  readonly children?: string | ReadonlyArray<string>;
  readonly url?: string;
  readonly file_url?: string;
  readonly video_id?: string;
  readonly photo_id?: string;
  readonly [key: string]: Schema.Json | undefined;
}

/** The parameters of a request: its JSON body, else its form, else its query. */
export const paramsOf = (request: Incoming): MetaParams => {
  if (Predicate.isObject(request.json)) return request.json as MetaParams;
  if ((request.headers["content-type"] ?? "").startsWith("multipart/form-data")) {
    // The SDK's POST bodies: one part a parameter, an object or a list JSON-encoded.
    const fields: Record<string, Schema.Json | undefined> = Object.fromEntries(request.query);
    for (const [, name, value] of request.text.matchAll(
      /name="([^"]+)"\r\n\r\n([\s\S]*?)\r\n--/gu,
    )) {
      if (name === undefined || value === undefined) continue;
      try {
        if (/^[[{]/u.test(value)) {
          fields[name] = JSON.parse(value);
        } else if (value === "true") {
          fields[name] = true;
        } else if (value === "false") {
          fields[name] = false;
        } else {
          fields[name] = value;
        }
      } catch {
        fields[name] = value;
      }
    }
    return fields as MetaParams;
  }
  if (request.text !== "") return Object.fromEntries(new URLSearchParams(request.text));
  return Object.fromEntries(request.query);
};

export const now = () => new Date().toISOString().replace(/\.\d{3}Z$/u, "+0000");

const metricNames = /^[a-z_]+(?:,[a-z_]+)*$/u;

/**
 * An insights edge's query as Graph reads it: `metric` names, comma
 * separated or a JSON list of names, and one `period` at most, never a
 * list. Graph's 400 (code 100) for anything else.
 */
export const insightsQueryRefused = (
  request: Incoming,
  names: ReadonlyArray<string>,
): Reply | null => {
  const metric = request.query.get("metric") ?? "";
  let asked: ReadonlyArray<string> = [];
  if (metricNames.test(metric)) asked = metric.split(",");
  else {
    try {
      const listed: unknown = JSON.parse(metric);
      if (Array.isArray(listed) && listed.every(Predicate.isString)) asked = listed;
    } catch {
      asked = [];
    }
  }
  const period = request.query.get("period");
  const periodRead = period === null || /^[a-z_0-9]+$/u.test(period);
  return asked.length > 0 && asked.every((each) => names.includes(each)) && periodRead
    ? null
    : graphError(400, 100);
};

export interface FakePost {
  readonly id: string;
  message: string;
  readonly kind: "feed" | "photo" | "video" | "reel" | "story";
  readonly attached: ReadonlyArray<string>;
  readonly createdTime: string;
}

export interface FakeComment {
  readonly id: string;
  readonly on: string;
  readonly parent: string | null;
  readonly from: { readonly id: string; readonly name: string };
  readonly message: string;
  readonly createdTime: string;
  hidden: boolean;
}

/**
 * Facebook's Graph API for one user who manages one Page (`pageId`) linked
 * to one Instagram professional account (`instagramId`): Facebook Login's
 * code and long-lived exchanges, `/me`, its permissions and Pages, and the
 * Page's posts, photos, videos, reels, stories and comments. A video Meta
 * fetches is processed after `processingReads` status reads.
 */
export const fakeFacebook = (
  options: {
    readonly processingReads?: number;
    readonly declined?: ReadonlyArray<string>;
    readonly secondPage?: boolean;
  } = {},
) => {
  const pageId = "1001";
  const instagramId = "17841000";
  const userToken = "synthetic-fb-user-token";
  const pageToken = "synthetic-fb-page-token";
  const codes = new Set<string>();
  let refusing = false;
  let counter = 0;
  const next = (prefix: string) => `${prefix}${(counter += 1)}`;
  const posts: Array<FakePost> = [];
  const photos = new Map<string, { readonly url: string; published: boolean }>();
  const videos = new Map<
    string,
    {
      uploaded: boolean;
      finished: boolean;
      reads: number;
      readonly kind: "reel" | "story";
      postId: string | null;
    }
  >();
  const comments: Array<FakeComment> = [];
  const stories: Array<{ readonly postId: string; readonly mediaId: string }> = [];
  const requests: Array<Incoming> = [];
  const senderActions: Array<{
    readonly recipientId: string;
    readonly action: string;
    readonly payload: unknown;
  }> = [];
  const handovers: Array<{
    readonly edge: string;
    readonly recipientId: string;
    readonly targetAppId: string | undefined;
    readonly metadata: string | undefined;
  }> = [];
  const conversations: Array<{
    readonly id: string;
    readonly withId: string;
    readonly messages: Array<{
      readonly id: string;
      readonly fromId: string;
      readonly text: string;
      readonly at: string;
      readonly rawMessage?: unknown;
      readonly attachments?: ReadonlyArray<{
        readonly id?: string;
        readonly mime_type?: string;
        readonly name?: string;
        readonly size?: number;
        readonly file_url?: string;
        readonly image_data?: { readonly url: string };
      }>;
    }>;
  }> = [];
  const privateReplies = new Set<string>();
  let subscribedFields: Array<string> = [];
  let windowClosed = false;
  const granted = [
    "pages_show_list",
    "pages_read_engagement",
    "pages_manage_posts",
    "instagram_basic",
    "instagram_content_publish",
    "pages_read_user_content",
    "pages_manage_engagement",
    "pages_messaging",
    "instagram_manage_comments",
    "instagram_manage_messages",
    "instagram_manage_insights",
    "read_insights",
  ].filter((each) => !(options.declined ?? []).includes(each));

  const graphHandler: Handler = (request) => {
    requests.push(request);
    const path = request.path.replace(/^\/v\d+\.\d+/u, "");
    const params = paramsOf(request);
    if (path === "/oauth/access_token") {
      if (request.query.get("client_secret") !== metaAppSecret) return graphError(400, 101);
      const code = request.query.get("code");
      if (code !== null) {
        if (!codes.delete(code)) return graphError(400, 100, 36_009);
        return {
          status: 200,
          body: {
            access_token: "synthetic-fb-short-token",
            token_type: "bearer",
            expires_in: 3600,
          },
        };
      }
      return request.query.get("fb_exchange_token") === "synthetic-fb-short-token"
        ? {
            status: 200,
            body: { access_token: userToken, token_type: "bearer", expires_in: 5_184_000 },
          }
        : graphError(400, 190);
    }
    const token = tokenOf(request);
    if (request.query.get("appsecret_proof") !== proofOf(token)) return graphError(400, 100);
    if (refusing) return tokenRefused;
    if (token === userToken) {
      if (path === "/me")
        return { status: 200, body: { id: "synthetic-user-1", name: "Synthetic Person" } };
      if (path === "/me/permissions")
        return {
          status: 200,
          body: { data: granted.map((permission) => ({ permission, status: "granted" })) },
        };
      if (path === "/me/accounts") {
        return {
          status: 200,
          body: {
            data: [
              {
                id: pageId,
                name: "Synthetic Page",
                username: "syntheticpage",
                access_token: pageToken,
                tasks: ["MODERATE", "CREATE_CONTENT", "MANAGE"],
                picture: { data: { url: "https://cdn.facebook.test/synthetic.png" } },
                instagram_business_account: {
                  id: instagramId,
                  username: "syntheticgram",
                  name: "Synthetic Gram",
                },
              },
              // A second Page the user manages, on request: the sign-in then offers a choice.
              ...(options.secondPage === true
                ? [
                    {
                      id: "1002",
                      name: "Synthetic Second Page",
                      username: "syntheticsecond",
                      access_token: "synthetic-fb-page-token-2",
                      tasks: ["CREATE_CONTENT"],
                    },
                  ]
                : []),
            ],
          },
        };
      }
      return graphError(400, 100);
    }
    if (token !== pageToken) return tokenRefused;
    const [, node, edge] = path.split("/");
    if (node === pageId && edge === "subscribed_apps") {
      // The Page's subscription to the app's webhook fields: made, or removed; `{ success: true }` either way.
      if (request.method === "DELETE") subscribedFields = [];
      else {
        const fields = params["subscribed_fields"];
        subscribedFields = (
          Array.isArray(fields) ? fields.map(String) : textOf(fields).split(",")
        ).filter((each) => each !== "");
      }
      return { status: 200, body: { success: true } };
    }
    if (node === "me" && edge === "conversations") {
      const userId = request.query.get("user_id");
      return {
        status: 200,
        body: {
          data: conversations
            .values()
            .filter((each) => userId === null || each.withId === userId)
            .map((each) => ({
              id: each.id,
              updated_time: each.messages.at(-1)?.at ?? now(),
              participants: {
                data: [
                  { id: pageId, name: "Synthetic Page" },
                  { id: each.withId, name: "Synthetic Reader" },
                ],
              },
            }))
            .toArray(),
        },
      };
    }
    if (node === "me" && edge === "messages" && request.method === "POST") {
      const recipient = params["recipient"] as { id?: string; comment_id?: string } | undefined;
      if (params["sender_action"] !== undefined) {
        senderActions.push({
          recipientId: String(recipient?.id ?? ""),
          action: textOf(params["sender_action"]),
          payload: params["payload"],
        });
        return { status: 200, body: { recipient_id: recipient?.id } };
      }
      const text = String((params["message"] as { text?: string } | undefined)?.text ?? "");
      if (recipient?.comment_id !== undefined) {
        const comment = comments.find((each) => each.id === recipient.comment_id);
        if (comment === undefined) return graphError(400, 100, 2_534_025);
        if (privateReplies.has(comment.id)) return graphError(400, 10_900);
        privateReplies.add(comment.id);
        const id = `m_${next("")}`;
        const existing = conversations.find((each) => each.withId === comment.from.id);
        const message = { id, fromId: pageId, text, at: now() };
        if (existing === undefined)
          conversations.push({ id: `t_${next("")}`, withId: comment.from.id, messages: [message] });
        else existing.messages.push(message);
        return { status: 200, body: { recipient_id: comment.from.id, message_id: id } };
      }
      const conversation = conversations.find((each) => each.withId === recipient?.id);
      if (conversation === undefined) return graphError(400, 100, 2_534_014);
      if (windowClosed) return graphError(400, 10, 2_018_278);
      const id = `m_${next("")}`;
      conversation.messages.push({
        id,
        fromId: pageId,
        text,
        at: now(),
        rawMessage: params["message"],
      });
      return { status: 200, body: { recipient_id: recipient?.id, message_id: id } };
    }
    if (
      node === "me" &&
      (edge === "pass_thread_control" || edge === "take_thread_control") &&
      request.method === "POST"
    ) {
      const recipient = params["recipient"] as { id?: string } | undefined;
      handovers.push({
        edge,
        recipientId: String(recipient?.id ?? ""),
        targetAppId:
          params["target_app_id"] === undefined ? undefined : textOf(params["target_app_id"]),
        metadata: params["metadata"] === undefined ? undefined : textOf(params["metadata"]),
      });
      return { status: 200, body: { success: true } };
    }
    const conversation = conversations.find((each) => each.id === node);
    if (conversation !== undefined && edge === undefined) {
      return {
        status: 200,
        body: {
          id: conversation.id,
          participants: { data: [{ id: pageId }, { id: conversation.withId }] },
          messages: {
            data: [...conversation.messages].reverse().map((each) => ({
              id: each.id,
              created_time: each.at,
              from: { id: each.fromId },
              message: each.text,
              ...(each.attachments === undefined
                ? {}
                : { attachments: { data: each.attachments } }),
            })),
          },
        },
      };
    }
    if (edge === undefined && request.method === "GET") {
      for (const conv of conversations) {
        const msg = conv.messages.find((each) => each.id === node);
        if (msg !== undefined) {
          return {
            status: 200,
            body: {
              id: msg.id,
              attachments: { data: msg.attachments ?? [] },
            },
          };
        }
      }
    }
    if (node === pageId) {
      if (edge === "feed" && request.method === "POST") {
        const attached = (
          (params["attached_media"] as ReadonlyArray<{ media_fbid: string }> | undefined) ?? []
        ).map((each) => each.media_fbid);
        for (const photo of attached) {
          const found = photos.get(photo);
          if (found === undefined) return graphError(400, 100);
          found.published = true;
        }
        const id = `${pageId}_${next("")}`;
        posts.push({
          id,
          message: textOf(params["message"]),
          kind: "feed",
          attached,
          createdTime: now(),
        });
        return { status: 200, body: { id } };
      }
      if (edge === "photos" && request.method === "POST") {
        const id = next("photo");
        const published = params["published"] !== false && params["published"] !== "false";
        photos.set(id, { url: String(params["url"]), published });
        if (!published) return { status: 200, body: { id } };
        const postId = `${pageId}_${next("")}`;
        posts.push({
          id: postId,
          message: textOf(params["caption"]),
          kind: "photo",
          attached: [id],
          createdTime: now(),
        });
        return { status: 200, body: { id, post_id: postId } };
      }
      if (edge === "videos" && request.method === "POST") {
        const id = next("video");
        posts.push({
          id,
          message: textOf(params["description"]),
          kind: "video",
          attached: [String(params["file_url"])],
          createdTime: now(),
        });
        return { status: 200, body: { id } };
      }
      if ((edge === "video_reels" || edge === "video_stories") && request.method === "POST") {
        const kind = edge === "video_reels" ? "reel" : "story";
        if (params["upload_phase"] === "start") {
          const id = next("9000");
          videos.set(id, { uploaded: false, finished: false, reads: 0, kind, postId: null });
          return {
            status: 200,
            body: { video_id: id, upload_url: `${hosts.facebookUpload}/video-upload/v27.0/${id}` },
          };
        }
        const video = videos.get(String(params["video_id"]));
        if (video === undefined || !video.uploaded) return graphError(400, 100);
        video.finished = true;
        const postId = kind === "reel" ? String(params["video_id"]) : next("story");
        video.postId = postId;
        posts.push({
          id: postId,
          message: textOf(params["description"]),
          kind,
          attached: [String(params["video_id"])],
          createdTime: now(),
        });
        return {
          status: 200,
          body: kind === "reel" ? { success: true } : { success: true, post_id: postId },
        };
      }
      if (edge === "photo_stories" && request.method === "POST") {
        const photo = String(params["photo_id"]);
        if (!photos.has(photo)) return graphError(400, 100);
        const postId = next("story");
        stories.push({ postId, mediaId: photo });
        posts.push({
          id: postId,
          message: "",
          kind: "story",
          attached: [photo],
          createdTime: now(),
        });
        return { status: 200, body: { success: true, post_id: postId } };
      }
      if (edge === "published_posts") {
        return {
          status: 200,
          body: {
            data: [...posts].reverse().map((post) => ({
              id: post.id,
              message: post.message,
              created_time: post.createdTime,
              permalink_url: `https://www.facebook.test/${post.id}`,
            })),
          },
        };
      }
      if (edge === "insights") {
        const refused = insightsQueryRefused(request, [
          "page_impressions",
          "page_impressions_unique",
        ]);
        if (refused !== null) return refused;
        return {
          status: 200,
          body: {
            data: [
              {
                name: "page_impressions",
                period: "day",
                values: [
                  { value: 40, end_time: "2026-11-29T08:00:00+0000" },
                  { value: 44, end_time: "2026-11-30T08:00:00+0000" },
                ],
              },
              {
                name: "page_impressions_unique",
                period: "day",
                values: [{ value: 30, end_time: "2026-11-30T08:00:00+0000" }],
              },
            ],
          },
        };
      }
      if (edge === "stories")
        return {
          status: 200,
          body: {
            data: stories.map((story) => ({ post_id: story.postId, media_id: story.mediaId })),
          },
        };
      if (edge === undefined)
        return {
          status: 200,
          body: { id: pageId, name: "Synthetic Page", followers_count: 120, fan_count: 118 },
        };
    }
    const video = node === undefined ? undefined : videos.get(node);
    if (video !== undefined && edge === undefined) {
      video.reads += 1;
      const processed = video.reads > (options.processingReads ?? 0);
      let videoStatus: "ready" | "processing" | "upload_in_progress";
      if (!video.uploaded) {
        videoStatus = "upload_in_progress";
      } else if (processed) {
        videoStatus = "ready";
      } else {
        videoStatus = "processing";
      }
      return {
        status: 200,
        body: {
          id: node,
          status: {
            video_status: videoStatus,
            uploading_phase: { status: video.uploaded ? "complete" : "in_progress" },
            processing_phase: { status: video.finished && processed ? "complete" : "in_progress" },
            publishing_phase: { status: video.finished && processed ? "complete" : "not_started" },
          },
        },
      };
    }
    const post = posts.find((each) => each.id === node);
    if (post !== undefined) {
      if (edge === undefined && request.method === "GET") {
        return {
          status: 200,
          body: {
            id: post.id,
            reactions: { data: [], summary: { total_count: 9 } },
            comments: {
              data: [],
              summary: { total_count: comments.filter((each) => each.on === post.id).length },
            },
            shares: { count: 2 },
          },
        };
      }
      if (edge === "insights") {
        const refused = insightsQueryRefused(request, [
          "post_impressions",
          "post_impressions_unique",
          "post_clicks",
          "post_video_views",
        ]);
        if (refused !== null) return refused;
        return {
          status: 200,
          body: {
            data: [
              { name: "post_impressions", period: "lifetime", values: [{ value: 300 }] },
              { name: "post_impressions_unique", period: "lifetime", values: [{ value: 250 }] },
              ...(post.kind === "video" || post.kind === "reel"
                ? [{ name: "post_video_views", period: "lifetime", values: [{ value: 180 }] }]
                : []),
            ],
          },
        };
      }
      if (edge === undefined && request.method === "DELETE") {
        posts.splice(posts.indexOf(post), 1);
        return { status: 200, body: { success: true } };
      }
      if (edge === undefined && request.method === "POST") {
        post.message = textOf(params["message"], post.message);
        return { status: 200, body: { success: true } };
      }
      if (edge === "comments" && request.method === "POST") {
        const id = `${post.id}_c${next("")}`;
        comments.push({
          id,
          on: post.id,
          parent: null,
          from: { id: pageId, name: "Synthetic Page" },
          message: textOf(params["message"]),
          createdTime: now(),
          hidden: false,
        });
        return { status: 200, body: { id } };
      }
      if (edge === "comments") {
        return {
          status: 200,
          body: {
            data: comments
              .values()
              .filter((each) => each.on === post.id)
              .map((each) => ({
                id: each.id,
                from: each.from,
                message: each.message,
                created_time: each.createdTime,
                ...(each.parent === null ? {} : { parent: { id: each.parent } }),
              }))
              .toArray(),
          },
        };
      }
    }
    const comment = comments.find((each) => each.id === node);
    if (comment !== undefined) {
      if (edge === undefined && request.method === "GET")
        return { status: 200, body: { id: comment.id, from: comment.from } };
      if (edge === undefined && request.method === "POST") {
        comment.hidden = params["is_hidden"] === true || params["is_hidden"] === "true";
        return { status: 200, body: { success: true } };
      }
      if (edge === undefined && request.method === "DELETE") {
        comments.splice(comments.indexOf(comment), 1);
        return { status: 200, body: { success: true } };
      }
      if (edge === "comments" && request.method === "POST") {
        const id = `${comment.id}_r${next("")}`;
        comments.push({
          id,
          on: comment.on,
          parent: comment.id,
          from: { id: pageId, name: "Synthetic Page" },
          message: textOf(params["message"]),
          createdTime: now(),
          hidden: false,
        });
        return { status: 200, body: { id } };
      }
      if (edge === "comments") {
        return {
          status: 200,
          body: {
            data: comments
              .values()
              .filter((each) => each.parent === comment.id)
              .map((each) => ({
                id: each.id,
                from: each.from,
                message: each.message,
                created_time: each.createdTime,
              }))
              .toArray(),
          },
        };
      }
    }
    if (request.method === "DELETE") return graphError(400, 100, 33);
    // An object that is not there, or cannot be loaded: Meta answers 100/33.
    return graphError(400, 100, 33);
  };

  const uploadHandler: Handler = (request) => {
    requests.push(request);
    if (
      request.headers["authorization"] !== `OAuth ${pageToken}` ||
      request.headers["file_url"] === undefined
    )
      return graphError(400, 190);
    const video = videos.get(request.path.split("/").at(-1) ?? "");
    if (video === undefined) return graphError(400, 100);
    video.uploaded = true;
    return { status: 200, body: { success: true } };
  };

  return {
    pageId,
    instagramId,
    pageToken,
    handlers: { [hosts.facebookGraph]: graphHandler, [hosts.facebookUpload]: uploadHandler },
    graphHandler,
    /** The member approved Peal on Facebook's dialog: the code the browser comes back with. */
    approve: () => {
      const code = `synthetic-fb-code-${codes.size + 1}`;
      codes.add(code);
      return code;
    },
    posts: () => [...posts],
    photos: () => [...photos.entries()],
    comments: () => [...comments],
    requests: () => [...requests],
    /** Someone commented a post, or answered a comment. */
    comment: (on: string, message: string, parent: string | null = null) => {
      const id = `${on}_x${next("")}`;
      comments.push({
        id,
        on,
        parent,
        from: { id: "synthetic-reader", name: "Synthetic Reader" },
        message,
        createdTime: now(),
        hidden: false,
      });
      return id;
    },
    /** Every token is refused from now on. */
    refuseTokens: () => void (refusing = true),
    /** Someone wrote the Page on Messenger. */
    message: (
      text: string,
      from = "synthetic-reader",
      attachments?: ReadonlyArray<{
        readonly id?: string;
        readonly mime_type?: string;
        readonly name?: string;
        readonly size?: number;
        readonly file_url?: string;
        readonly image_data?: { readonly url: string };
      }>,
    ) => {
      const id = `m_in_${next("")}`;
      const message = {
        id,
        fromId: from,
        text,
        at: now(),
        ...(attachments === undefined ? {} : { attachments }),
      };
      const existing = conversations.find((each) => each.withId === from);
      if (existing === undefined)
        conversations.push({ id: `t_${next("")}`, withId: from, messages: [message] });
      else existing.messages.push(message);
      return id;
    },
    conversations: () => conversations.map((each) => ({ ...each, messages: [...each.messages] })),
    senderActions: () => [...senderActions],
    handovers: () => [...handovers],
    /** The window the person's last message opened has closed. */
    closeWindow: () => void (windowClosed = true),
    /** The fields the Page is subscribed to now. */
    subscribedFields: () => [...subscribedFields],
  };
};
