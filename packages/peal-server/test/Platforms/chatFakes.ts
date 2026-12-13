import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import type * as Schema from "effect/Schema";
import type { Incoming, Reply } from "./fakeServers.ts";

// Stand-ins for the chats' APIs (Telegram's Bot API, Discord's webhooks,
// Slack's Web API), speaking their documented shapes, the required fields
// the SDKs check included, behind `fakeHttp`. Each keeps what it was sent.
// Synthetic data only.

/** A request's parameters, from a JSON, a form or a multipart body; files by field name. */
export interface Params {
  readonly fields: Readonly<Record<string, string>>;
  readonly files: ReadonlyArray<{
    readonly name: string;
    readonly fileName: string;
    readonly contentType: string;
    readonly size: number;
  }>;
}

const decoder = new TextDecoder();

const multipartOf = (request: Incoming): Params => {
  const boundary = /boundary=(?<b>[^;]+)/u.exec(request.headers["content-type"] ?? "")?.groups?.[
    "b"
  ];
  if (boundary === undefined) return { fields: {}, files: [] };
  const text = decoder.decode(request.bytes);
  const fields: Record<string, string> = {};
  const files: Array<Params["files"][number]> = [];
  for (const part of text.split(`--${boundary}`)) {
    const at = part.indexOf("\r\n\r\n");
    if (at === -1) continue;
    const head = part.slice(0, at);
    const body = part.slice(at + 4).replace(/\r\n$/u, "");
    const name = /name="(?<n>[^"]*)"/u.exec(head)?.groups?.["n"];
    if (name === undefined) continue;
    const fileName = /filename="(?<f>[^"]*)"/u.exec(head)?.groups?.["f"];
    if (fileName === undefined) fields[name] = body;
    else
      files.push({
        name,
        fileName,
        contentType: /Content-Type: (?<t>.+)/iu.exec(head)?.groups?.["t"]?.trim() ?? "",
        size: body.length,
      });
  }
  return { fields, files };
};

/** Reads a request's parameters whatever its body. */
export const paramsOf = (request: Incoming): Params => {
  const read = bodyParamsOf(request);
  return { fields: { ...Object.fromEntries(request.query), ...read.fields }, files: read.files };
};

const bodyParamsOf = (request: Incoming): Params => {
  const type = request.headers["content-type"] ?? "";
  if (type.startsWith("multipart/form-data")) return multipartOf(request);
  if (type.startsWith("application/x-www-form-urlencoded"))
    return { fields: Object.fromEntries(new URLSearchParams(request.text)), files: [] };
  const fields: Record<string, string> = {};
  if (Predicate.isObjectOrArray(request.json)) {
    for (const [key, value] of Object.entries(request.json))
      fields[key] = Predicate.isString(value) ? value : JSON.stringify(value);
  }
  return { fields, files: [] };
};

// --- Telegram ---------------------------------------------------------------

export const botToken = "123456:synthetic-bot-token";
const botUser = { id: 777, is_bot: true, first_name: "Synthetic bot", username: "synthetic_bot" };

/** A message a fake chat holds. */
export interface TelegramMessage {
  readonly id: number;
  readonly method: string;
  readonly params: Params;
  text: string;
  deleted: boolean;
}

/**
 * Telegram's Bot API (core.telegram.org/bots/api): a channel `@peal_synthetic`
 * (id -1001234) where the bot is an administrator that may post, a group
 * `@peal_readers` (id -1005678) where it is a member, a private chat
 * `@someone` (id 42), and a channel `@peal_muted` where it may not post.
 */
export const fakeTelegram = () => {
  const messages: Array<TelegramMessage> = [];
  const requests: Array<{
    readonly method: string;
    readonly params: Params;
    readonly path: string;
  }> = [];
  let next = 100;
  let revoked = false;
  // The bot was removed from the chats, or may no longer post there: Telegram's 403.
  let kicked = false;
  interface FakeTelegramChat {
    readonly id: number;
    readonly type: string;
    readonly title?: string;
    readonly username?: string;
  }
  const chats = new Map<string, FakeTelegramChat>([
    [
      "@peal_synthetic",
      {
        id: -1001234,
        type: "channel",
        title: "Peal synthetic",
        username: "peal_synthetic",
      },
    ],
    [
      "-1001234",
      {
        id: -1001234,
        type: "channel",
        title: "Peal synthetic",
        username: "peal_synthetic",
      },
    ],
    ["@peal_readers", { id: -1005678, type: "supergroup", title: "Peal readers" }],
    ["@someone", { id: 42, type: "private" }],
    ["@peal_muted", { id: -1009999, type: "channel", title: "Muted" }],
  ]);
  const ok = <T>(result: T): Reply => ({ status: 200, body: { ok: true, result } });
  const refused = <T = undefined>(status: number, parameters?: T): Reply => ({
    status,
    body: {
      ok: false,
      error_code: status,
      description: "a synthetic refusal",
      ...(parameters === undefined ? {} : { parameters }),
    },
  });
  const chatOf = (id: string) =>
    chats.get(id) ?? Array.from(chats.values()).find((chat) => String(chat.id) === id);
  const messageOf = (
    chat: { readonly id: number; readonly type: string; readonly username?: string },
    id: number,
  ) => ({
    message_id: id,
    date: Math.floor(Date.now() / 1000),
    chat: {
      id: chat.id,
      type: chat.type,
      ...(chat.username === undefined ? {} : { username: chat.username }),
    },
  });
  const handler = (request: Incoming): Reply => {
    const match = /^\/bot(?<token>[^/]+)\/(?<method>\w+)$/u.exec(request.path);
    if (match?.groups === undefined)
      return { status: 404, body: { ok: false, error_code: 404, description: "Not Found" } };
    const { token, method } = match.groups as { token: string; method: string };
    const params = paramsOf(request);
    requests.push({ method, params, path: request.path });
    if (token !== botToken || revoked) return refused(401);
    const chat = chatOf(params.fields["chat_id"] ?? "");
    return Match.value(method).pipe(
      Match.withReturnType<Reply>(),
      Match.when("getMe", () =>
        ok({
          ...botUser,
          can_join_groups: true,
          can_read_all_group_messages: false,
          supports_guest_queries: false,
          supports_inline_queries: false,
          needs_inline_query_location: false,
          can_connect_to_business: false,
          has_main_web_app: false,
          has_topics_enabled: false,
          allows_users_to_create_topics: false,
          has_topic_sidebar: false,
          can_manage_bots: false,
          supports_join_request_queries: false,
        }),
      ),
      Match.when("getChat", () =>
        chat === undefined
          ? refused(400)
          : ok({
              ...chat,
              accent_color_id: 0,
              max_reaction_count: 11,
              accepted_gift_types: {
                unlimited_gifts: false,
                limited_gifts: false,
                unique_gifts: false,
                premium_subscription: false,
                gifts_from_channels: false,
              },
            }),
      ),
      Match.when("getChatMember", () => {
        if (chat === undefined) return refused(400);
        const user = botUser;
        if (chat.type === "supergroup") return ok({ status: "member", user });
        const admin = {
          status: "administrator",
          user,
          can_be_edited: false,
          is_anonymous: false,
          can_manage_chat: true,
          can_delete_messages: true,
          can_manage_video_chats: false,
          can_restrict_members: false,
          can_promote_members: false,
          can_change_info: false,
          can_invite_users: false,
          can_post_stories: false,
          can_edit_stories: false,
          can_delete_stories: false,
          can_send_welcome_messages: false,
        };
        return ok({ ...admin, can_post_messages: chat.title !== "Muted" });
      }),
      Match.whenOr("sendMessage", "sendPhoto", "sendVideo", "sendAnimation", () => {
        if (chat === undefined) return refused(400, { migrate_to_chat_id: -1007777 });
        if (kicked) return refused(403);
        next += 1;
        messages.push({
          id: next,
          method,
          params,
          text: params.fields["text"] ?? params.fields["caption"] ?? "",
          deleted: false,
        });
        return ok(messageOf(chat, next));
      }),
      Match.when("sendMediaGroup", () => {
        if (chat === undefined) return refused(400);
        const items = JSON.parse(params.fields["media"] ?? "[]") as ReadonlyArray<{
          readonly media: string;
          readonly caption?: string;
        }>;
        const sent = items.map((item) => {
          next += 1;
          messages.push({ id: next, method, params, text: item.caption ?? "", deleted: false });
          return messageOf(chat, next);
        });
        return ok(sent);
      }),
      Match.whenOr("editMessageText", "editMessageCaption", () => {
        const message = messages.find(
          (each) => each.id === Number(params.fields["message_id"]) && !each.deleted,
        );
        const text = params.fields["text"] ?? params.fields["caption"] ?? "";
        if (message === undefined || message.text === text) return refused(400);
        message.text = text;
        return ok(true);
      }),
      Match.when("deleteMessages", () => {
        for (const id of JSON.parse(
          params.fields["message_ids"] ?? "[]",
        ) as ReadonlyArray<number>) {
          const message = messages.find((each) => each.id === id);
          if (message !== undefined) message.deleted = true;
        }
        return ok(true);
      }),
      Match.orElse(() => refused(404)),
    );
  };
  return {
    handler,
    messages: () => messages,
    requests: () => requests,
    revoke: () => {
      revoked = true;
    },
    /** The bot is removed from its chats: each send is refused 403, its token still good. */
    kick: () => {
      kicked = true;
    },
  };
};

// --- Discord ----------------------------------------------------------------

export const webhookId = "112233445566";
export const webhookToken = "synthetic-webhook-token";
export const guildId = "998877";
export const channelId = "554433";

/** A message a fake webhook made. */
export interface DiscordMessage {
  readonly id: string;
  readonly channelId: string;
  readonly payload: Schema.JsonObject;
  readonly files: Params["files"];
  content: string;
  deleted: boolean;
}

/**
 * Discord's webhooks (docs.discord.com/developers/resources/webhook): one
 * incoming webhook of a guild's channel; a second (`223344556677`) that is
 * a channel follower's. Messages answered in Discord's message shape.
 */
export const fakeDiscord = (prefix = "/api/v10") => {
  const messages: Array<DiscordMessage> = [];
  const requests: Array<Incoming> = [];
  let next = 1000;
  let deleted = false;
  const user = {
    id: webhookId,
    username: "Peal synthetic",
    avatar: null,
    discriminator: "0000",
    public_flags: 0,
    flags: 0,
    global_name: null,
    primary_guild: null,
  };
  const messageBody = (message: DiscordMessage) => ({
    type: 0,
    content: message.content,
    mentions: [],
    mention_roles: [],
    attachments: [],
    embeds: [],
    timestamp: new Date().toISOString(),
    edited_timestamp: null,
    flags: 0,
    components: [],
    id: message.id,
    channel_id: message.channelId,
    author: user,
    pinned: false,
    mention_everyone: false,
    tts: false,
    webhook_id: webhookId,
  });
  const unknown = (code: number): Reply => ({
    status: 404,
    body: { code, message: "a synthetic refusal" },
  });
  const handler = (request: Incoming): Reply => {
    requests.push(request);
    const match = new RegExp(
      `^${prefix}/webhooks/(?<id>\\d+)/(?<token>[\\w-]+)(?:/messages/(?<message>\\d+))?$`,
      "u",
    ).exec(request.path);
    if (match?.groups === undefined)
      return { status: 404, body: { code: 0, message: "404: Not Found" } };
    const {
      id,
      token,
      message: messageId,
    } = match.groups as { id: string; token: string; message?: string };
    if (request.headers["authorization"] !== undefined)
      return { status: 401, body: { code: 0, message: "401: Unauthorized" } };
    if (id === "223344556677") {
      return request.method === "GET"
        ? {
            status: 200,
            body: {
              application_id: null,
              avatar: null,
              channel_id: channelId,
              guild_id: guildId,
              id,
              name: "Follower",
              type: 2,
            },
          }
        : unknown(10_015);
    }
    if (id !== webhookId || token !== webhookToken || deleted) return unknown(10_015);
    if (request.method === "GET" && messageId === undefined) {
      return {
        status: 200,
        body: {
          application_id: null,
          avatar: null,
          channel_id: channelId,
          guild_id: guildId,
          id,
          name: "Peal synthetic",
          type: 1,
        },
      };
    }
    if (request.method === "POST") {
      const params = paramsOf(request);
      const payload = (
        params.fields["payload_json"] === undefined
          ? request.json
          : JSON.parse(params.fields["payload_json"])
      ) as Schema.JsonObject;
      if (request.query.get("wait") !== "true") return { status: 204 };
      next += 1;
      const thread =
        request.query.get("thread_id") ??
        (payload["thread_name"] === undefined ? null : String(next + 5000));
      const made: DiscordMessage = {
        id: String(next),
        channelId: thread ?? channelId,
        payload,
        files: params.files,
        content: Predicate.isString(payload["content"]) ? payload["content"] : "",
        deleted: false,
      };
      messages.push(made);
      return { status: 200, body: messageBody(made) };
    }
    const message = messages.find((each) => each.id === messageId && !each.deleted);
    if (message === undefined) return unknown(10_008);
    if (request.method === "PATCH") {
      const body = request.json as { readonly content?: string };
      message.content = body.content ?? message.content;
      return { status: 200, body: messageBody(message) };
    }
    if (request.method === "DELETE") {
      message.deleted = true;
      return { status: 204 };
    }
    return { status: 405, body: { code: 0, message: "405: Method Not Allowed" } };
  };
  return {
    handler,
    messages: () => messages,
    requests: () => requests,
    deleteWebhook: () => {
      deleted = true;
    },
  };
};

// --- Slack ------------------------------------------------------------------

export const slackBotToken = "xoxb-synthetic-bot-token";

/** A message a fake channel holds. */
export interface SlackPosted {
  readonly ts: string;
  readonly channel: string;
  readonly fields: Readonly<Record<string, string>>;
  text: string;
  deleted: boolean;
}

/**
 * Slack's Web API (docs.slack.dev): the install of the app (`oauth.v2.access`
 * for the code `synthetic-code`, a DM picked for `synthetic-dm`), uploads
 * to `uploads` (an origin of its own), messages in channel `C0SYNTH`.
 * Answers 200 with `ok`, as Slack does, a 429 for a rate limit.
 */
export const fakeSlack = (uploads: string) => {
  const posted: Array<SlackPosted> = [];
  const uploaded = new Map<
    string,
    { readonly bytes: number; completed: boolean; deleted: boolean }
  >();
  const requests: Array<{
    readonly method: string;
    readonly fields: Readonly<Record<string, string>>;
  }> = [];
  let next = 1;
  let notReadyFor = 0;
  let revoked = false;
  const ok = (body: Readonly<Record<string, Schema.Json | undefined>>): Reply => ({
    status: 200,
    body: { ok: true, ...body },
  });
  const error = (code: string): Reply => ({ status: 200, body: { ok: false, error: code } });
  const api = (request: Incoming): Reply => {
    const method = request.path.replace(/^\/api\//u, "");
    const { fields } = paramsOf(request);
    requests.push({ method, fields });
    if (method === "oauth.v2.access") {
      if (request.headers["authorization"] !== undefined) return error("invalid_auth");
      if (fields["client_secret"] !== "synthetic-client-secret") return error("bad_client_secret");
      if (fields["code"] !== "synthetic-code" && fields["code"] !== "synthetic-dm")
        return error("invalid_code");
      return ok({
        access_token: slackBotToken,
        token_type: "bot",
        scope: "incoming-webhook,chat:write,chat:write.public,files:write",
        bot_user_id: "U0BOT",
        app_id: "A0SYNTH",
        team: { id: "T0SYNTH", name: "Synthetic team" },
        enterprise: null,
        incoming_webhook: {
          channel: "general",
          channel_id: fields["code"] === "synthetic-dm" ? "D0SYNTH" : "C0SYNTH",
          configuration_url: "https://synthetic.slack.test/config",
          url: "https://hooks.slack.test/services/synthetic",
        },
      });
    }
    if (request.headers["authorization"] !== `Bearer ${slackBotToken}` || revoked)
      return error("invalid_auth");
    return Match.value(method).pipe(
      Match.withReturnType<Reply>(),
      Match.when("files.getUploadURLExternal", () => {
        const id = `F0SYNTH${next++}`;
        uploaded.set(id, { bytes: 0, completed: false, deleted: false });
        return ok({ file_id: id, upload_url: `${uploads}/upload/${id}` });
      }),
      Match.when("files.completeUploadExternal", () => {
        for (const { id } of JSON.parse(fields["files"] ?? "[]") as ReadonlyArray<{
          readonly id: string;
        }>) {
          const file = uploaded.get(id);
          if (file !== undefined) file.completed = true;
        }
        return ok({ files: [] });
      }),
      Match.when("chat.postMessage", () => {
        if (fields["channel"] !== "C0SYNTH") return error("channel_not_found");
        if (fields["blocks"] !== undefined && notReadyFor > 0) {
          notReadyFor -= 1;
          return error("invalid_blocks");
        }
        const ts = `1700000000.${String(next++).padStart(6, "0")}`;
        posted.push({ ts, channel: "C0SYNTH", fields, text: fields["text"] ?? "", deleted: false });
        return ok({ channel: "C0SYNTH", ts });
      }),
      Match.when("chat.getPermalink", () =>
        ok({
          channel: fields["channel"],
          permalink: `https://synthetic.slack.test/archives/${fields["channel"]}/p${(fields["message_ts"] ?? "").replace(".", "")}`,
        }),
      ),
      Match.when("chat.update", () => {
        const message = posted.find((each) => each.ts === fields["ts"] && !each.deleted);
        if (message === undefined) return error("message_not_found");
        message.text = fields["text"] ?? "";
        return ok({
          channel: message.channel,
          ts: message.ts,
          text: message.text,
          message: { text: message.text },
        });
      }),
      Match.when("chat.delete", () => {
        const message = posted.find((each) => each.ts === fields["ts"] && !each.deleted);
        if (message === undefined) return error("message_not_found");
        message.deleted = true;
        return ok({ channel: message.channel, ts: message.ts });
      }),
      Match.when("files.delete", () => {
        const file = uploaded.get(fields["file"] ?? "");
        if (file === undefined || file.deleted) return error("file_not_found");
        file.deleted = true;
        return ok({});
      }),
      Match.orElse(() => error("unknown_method")),
    );
  };
  const uploadHost = (request: Incoming): Reply => {
    const id = request.path.replace(/^\/upload\//u, "");
    const file = uploaded.get(id);
    if (file === undefined) return { status: 404 };
    uploaded.set(id, { ...file, bytes: request.bytes.byteLength });
    return { status: 200 };
  };
  return {
    api,
    uploadHost,
    posted: () => posted,
    uploaded: () => uploaded,
    requests: () => requests,
    notReady: (times: number) => {
      notReadyFor = times;
    },
    revoke: () => {
      revoked = true;
    },
  };
};
