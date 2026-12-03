import { containerStore } from "./containerFake.ts";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";
import { textOf } from "./fakeText.ts";
import {
  graphError,
  hosts,
  insightsQueryRefused,
  metaAppSecret,
  now,
  paramsOf,
  proofOf,
  tokenOf,
  tokenRefused,
} from "./metaFake.ts";

/**
 * Instagram, by both ways in: Instagram Login (its code on
 * `api.instagram.com`, its long-lived token and its renewal on
 * `graph.instagram.com`, the account's calls there without a proof), and
 * the account linked to the fake Facebook's Page (its calls on
 * `graph.facebook.com` with the Page's token and the proof). `fallback`
 * answers the Facebook host's other paths. Each way reaches its own
 * account, with its own containers and media.
 */
export const fakeInstagram = (
  fallback: Handler,
  options: {
    readonly processingReads?: number;
    readonly pageToken: string;
    readonly accountId: string;
    readonly quotaFull?: boolean;
  },
) => {
  const page = containerStore(options);
  const login = containerStore(options);
  const codes = new Set<string>();
  let loginToken = "synthetic-ig-long-token-1";
  let renewals = 1;
  let refusing = false;
  const requests: Array<Incoming> = [];
  const loginUserId = "17841999";
  const conversations: Array<{
    readonly id: string;
    readonly withId: string;
    readonly messages: Array<{
      readonly id: string;
      readonly fromId: string;
      readonly text: string;
      readonly at: string;
    }>;
  }> = [];
  const sent: Array<{ readonly recipient: unknown; readonly text: string }> = [];

  const account = (
    request: Incoming,
    accountId: string,
    store: ReturnType<typeof containerStore>,
  ): Reply | null => {
    requests.push(request);
    const path = request.path.replace(/^\/v\d+\.\d+/u, "");
    const params = paramsOf(request);
    const [, node, edge] = path.split("/");
    if (refusing) return tokenRefused;
    if (node === accountId || node === "me") {
      if (edge === undefined) {
        return {
          status: 200,
          body: {
            id: "synthetic-app-user",
            user_id: accountId,
            username: "syntheticgram",
            name: "Synthetic Gram",
            followers_count: 40,
            follows_count: 4,
            media_count: store.media.length,
          },
        };
      }
      if (edge === "insights") {
        const refused = insightsQueryRefused(request, ["reach"]);
        if (refused !== null) return refused;
        return {
          status: 200,
          body: {
            data: [
              {
                name: "reach",
                period: "day",
                values: [{ value: 21, end_time: "2026-11-30T08:00:00+0000" }],
              },
            ],
          },
        };
      }
      if (edge === "content_publishing_limit") {
        return {
          status: 200,
          body: {
            data: [
              {
                quota_usage: options.quotaFull === true ? 100 : 1,
                config: { quota_total: 100, quota_duration: 86_400 },
              },
            ],
          },
        };
      }
      if (edge === "media" && request.method === "POST")
        return { status: 200, body: { id: store.make(params) } };
      if (edge === "media_publish") {
        const mediaId = store.publish(String(params["creation_id"]), (made) =>
          textOf(made["caption"]),
        );
        return mediaId === undefined
          ? graphError(400, 9007, 2_207_027)
          : { status: 200, body: { id: mediaId } };
      }
      if (edge === "media") {
        return {
          status: 200,
          body: {
            data: store.media.map((each) => ({
              id: each.id,
              caption: each.caption,
              timestamp: each.timestamp,
              permalink: `https://www.instagram.test/p/${each.id}`,
            })),
          },
        };
      }
      if (edge === "conversations") {
        return {
          status: 200,
          body: {
            data: conversations.map((each) => ({
              id: each.id,
              updated_time: each.messages.at(-1)?.at ?? now(),
              participants: {
                data: [
                  { id: accountId, username: "syntheticgram" },
                  { id: each.withId, username: "synthetic.reader" },
                ],
              },
              messages: {
                data: [...each.messages].reverse().map((message) => ({
                  id: message.id,
                  created_time: message.at,
                  from: {
                    id: message.fromId,
                    username: message.fromId === accountId ? "syntheticgram" : "synthetic.reader",
                  },
                  message: message.text,
                })),
              },
            })),
          },
        };
      }
      if (edge === "messages" && request.method === "POST") {
        const recipient = params["recipient"] as { id?: string; comment_id?: string } | undefined;
        const text = String((params["message"] as { text?: string } | undefined)?.text ?? "");
        sent.push({ recipient, text });
        const conversation = conversations.find((each) => each.withId === recipient?.id);
        const id = `m_${sent.length}`;
        conversation?.messages.push({ id, fromId: accountId, text, at: now() });
        return {
          status: 200,
          body: { recipient_id: recipient?.id ?? "synthetic-reader", message_id: id },
        };
      }
    }
    if (node !== undefined && store.containers.has(node) && edge === undefined) {
      const status = store.status(node);
      return {
        status: 200,
        body: {
          id: node,
          status_code: status,
          status: status === "ERROR" ? "Error: synthetic error code 2207026" : "",
        },
      };
    }
    const found = store.media.find((each) => each.id === node);
    if (found !== undefined) {
      if (edge === undefined && request.method === "DELETE") {
        store.media.splice(store.media.indexOf(found), 1);
        return { status: 200, body: { success: true } };
      }
      if (edge === undefined)
        return {
          status: 200,
          body: {
            id: found.id,
            permalink: `https://www.instagram.test/p/${found.id}`,
            like_count: 5,
            comments_count: 1,
          },
        };
      if (edge === "insights") {
        const refused = insightsQueryRefused(request, [
          "reach",
          "views",
          "saved",
          "shares",
          "likes",
          "comments",
        ]);
        if (refused !== null) return refused;
        return {
          status: 200,
          body: {
            data: ["reach", "views", "saved", "shares", "likes", "comments"].map((name, index) => ({
              name,
              period: "lifetime",
              values: [{ value: 10 + index }],
            })),
          },
        };
      }
      if (edge === "comments" && request.method === "POST") {
        const id = `c${store.comments.length + 1}`;
        store.comments.push({
          id,
          on: found.id,
          parent: null,
          fromId: accountId,
          username: "syntheticgram",
          text: textOf(params["message"]),
          timestamp: now(),
          hidden: false,
        });
        return { status: 200, body: { id } };
      }
      if (edge === "comments") {
        return {
          status: 200,
          body: {
            data: store.comments
              .filter((each) => each.on === found.id && each.parent === null)
              .map((each) => ({
                id: each.id,
                text: each.text,
                timestamp: each.timestamp,
                username: each.username,
                from: { id: each.fromId, username: each.username },
                replies: {
                  data: store.comments
                    .filter((reply) => reply.parent === each.id)
                    .map((reply) => ({
                      id: reply.id,
                      text: reply.text,
                      timestamp: reply.timestamp,
                      username: reply.username,
                      from: { id: reply.fromId, username: reply.username },
                    })),
                },
              })),
          },
        };
      }
    }
    const thread = conversations.find((each) => each.id === node);
    if (thread !== undefined && edge === undefined) {
      return {
        status: 200,
        body: {
          id: thread.id,
          participants: { data: [{ id: accountId }, { id: thread.withId }] },
          messages: {
            data: [...thread.messages].reverse().map((each) => ({
              id: each.id,
              created_time: each.at,
              from: { id: each.fromId },
              message: each.text,
            })),
          },
        },
      };
    }
    const comment = store.comments.find((each) => each.id === node);
    if (comment !== undefined && edge === undefined && request.method === "GET")
      return {
        status: 200,
        body: { id: comment.id, from: { id: comment.fromId, username: comment.username } },
      };
    if (comment !== undefined && edge === undefined && request.method === "POST") {
      comment.hidden = params["hide"] === true || params["hide"] === "true";
      return { status: 200, body: { success: true } };
    }
    if (comment !== undefined && edge === undefined && request.method === "DELETE") {
      store.comments.splice(store.comments.indexOf(comment), 1);
      return { status: 200, body: { success: true } };
    }
    if (comment !== undefined) {
      if (edge === "replies" && request.method === "POST") {
        const id = `c${store.comments.length + 1}`;
        store.comments.push({
          id,
          on: comment.on,
          parent: comment.id,
          fromId: accountId,
          username: "syntheticgram",
          text: textOf(params["message"]),
          timestamp: now(),
          hidden: false,
        });
        return { status: 200, body: { id } };
      }
      if (edge === "replies") {
        return {
          status: 200,
          body: {
            data: store.comments
              .filter((each) => each.parent === comment.id)
              .map((each) => ({
                id: each.id,
                text: each.text,
                timestamp: each.timestamp,
                username: each.username,
                from: { id: each.fromId, username: each.username },
              })),
          },
        };
      }
    }
    if (request.method === "DELETE") return graphError(400, 100, 33);
    return null;
  };

  const facebookGraph: Handler = (request) => {
    const token = tokenOf(request);
    if (token === options.pageToken && request.query.get("appsecret_proof") === proofOf(token)) {
      const answered = account(request, options.accountId, page);
      if (answered !== null) return answered;
    }
    return fallback(request);
  };

  const instagramGraph: Handler = (request) => {
    requests.push(request);
    if (request.path === "/access_token") {
      return request.query.get("grant_type") === "ig_exchange_token" &&
        request.query.get("access_token") === "synthetic-ig-short-token" &&
        request.query.get("client_secret") === metaAppSecret
        ? {
            status: 200,
            body: { access_token: loginToken, token_type: "bearer", expires_in: 5_183_944 },
          }
        : graphError(400, 190);
    }
    if (request.path === "/refresh_access_token") {
      if (request.query.get("access_token") !== loginToken) return graphError(400, 190);
      renewals += 1;
      loginToken = `synthetic-ig-long-token-${renewals}`;
      return {
        status: 200,
        body: { access_token: loginToken, token_type: "bearer", expires_in: 5_183_944 },
      };
    }
    // Instagram Login's token is the Instagram app's: no proof of the main app's.
    if (request.query.has("appsecret_proof")) return graphError(400, 100);
    if (tokenOf(request) !== loginToken) return tokenRefused;
    return account(request, loginUserId, login) ?? graphError(404, 803);
  };

  const instagramApi: Handler = (request) => {
    requests.push(request);
    const form = new URLSearchParams(request.text);
    if (
      request.path !== "/oauth/access_token" ||
      form.get("client_secret") !== metaAppSecret ||
      !codes.delete(form.get("code") ?? "")
    ) {
      return {
        status: 400,
        body: { error_type: "OAuthException", code: 400, error_message: "synthetic: invalid code" },
      };
    }
    return {
      status: 200,
      body: {
        data: [
          {
            access_token: "synthetic-ig-short-token",
            user_id: loginUserId,
            permissions: "instagram_business_basic,instagram_business_content_publish",
          },
        ],
      },
    };
  };

  return {
    loginUserId,
    handlers: { [hosts.instagramGraph]: instagramGraph, [hosts.instagramApi]: instagramApi },
    facebookGraph,
    page,
    login,
    sent: () => [...sent],
    requests: () => [...requests],
    /** The member approved Peal on Instagram's page: the code comes back with `#_` after it. */
    approve: () => {
      const code = `synthetic-ig-code-${codes.size + 1}`;
      codes.add(code);
      return `${code}#_`;
    },
    /** Someone commented a post of the way's account, or answered a comment. */
    comment: (
      store: ReturnType<typeof containerStore>,
      on: string,
      text: string,
      parent: string | null = null,
    ) => {
      const id = `c${store.comments.length + 1}`;
      store.comments.push({
        id,
        on,
        parent,
        fromId: "synthetic-reader",
        username: "synthetic.reader",
        text,
        timestamp: now(),
        hidden: false,
      });
      return id;
    },
    /** Someone wrote the account. */
    message: (text: string) => {
      const existing = conversations[0];
      const message = {
        id: `m_in_${(existing?.messages.length ?? 0) + 1}`,
        fromId: "synthetic-reader",
        text,
        at: now(),
      };
      if (existing === undefined)
        conversations.push({ id: "t_synthetic", withId: "synthetic-reader", messages: [message] });
      else existing.messages.push(message);
    },
    refuseTokens: () => void (refusing = true),
  };
};
