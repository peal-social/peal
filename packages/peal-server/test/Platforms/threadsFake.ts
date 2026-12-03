import { containerStore } from "./containerFake.ts";
import type { Handler, Incoming } from "./fakeServers.ts";
import { textOf } from "./fakeText.ts";
import {
  app,
  graphError,
  metaAppSecret,
  now,
  paramsOf,
  tokenOf,
  tokenRefused,
} from "./metaFake.ts";

/**
 * The Threads API for one account: its sign-in (the code, the long-lived
 * exchange, its renewal with itself, `debug_token` with the app's own
 * token), its containers and their publishing, its threads and its
 * replies, repost, the replies others wrote under its posts (the
 * conversation), hiding them, and the insights.
 */
export const fakeThreads = (options: { readonly processingReads?: number } = {}) => {
  const store = containerStore(options);
  const codes = new Set<string>();
  const accountId = "25000000001";
  let token = "synthetic-threads-long-token-1";
  let renewals = 1;
  let refusing = false;
  const reposts: Array<string> = [];
  const requests: Array<Incoming> = [];
  const handler: Handler = (request) => {
    requests.push(request);
    const path = request.path.replace(/^\/v\d+\.\d+/u, "");
    const params = paramsOf(request);
    if (path === "/oauth/access_token") {
      const form = new URLSearchParams(request.text);
      return form.get("client_secret") === metaAppSecret && codes.delete(form.get("code") ?? "")
        ? {
            status: 200,
            body: { access_token: "synthetic-threads-short-token", user_id: accountId },
          }
        : {
            status: 400,
            body: {
              error_type: "OAuthException",
              code: 100,
              error_message: "synthetic: invalid code",
            },
          };
    }
    // The two token endpoints read the token from the query alone, as Threads does (checked on
    // production on 2026-12-01): sent as a bearer header, the exchange answers 452 ("Session key
    // invalid") and the renewal 100 ("The parameter access_token is required").
    if (path === "/access_token") {
      const short = request.query.get("access_token");
      if (short === null) return graphError(400, 452, 4_279_019);
      return short === "synthetic-threads-short-token" &&
        request.query.get("client_secret") === metaAppSecret
        ? {
            status: 200,
            body: { access_token: token, token_type: "bearer", expires_in: 5_183_944 },
          }
        : graphError(400, 190);
    }
    if (path === "/refresh_access_token") {
      const current = request.query.get("access_token");
      if (current === null) return graphError(400, 100);
      if (current !== token) return graphError(400, 190);
      renewals += 1;
      token = `synthetic-threads-long-token-${renewals}`;
      return {
        status: 200,
        body: { access_token: token, token_type: "bearer", expires_in: 5_183_944 },
      };
    }
    if (path === "/debug_token") {
      return tokenOf(request) === `TH|${app.appId}|${metaAppSecret}`
        ? {
            status: 200,
            body: {
              data: {
                type: "USER",
                application: "Peal",
                is_valid: true,
                scopes: ["threads_basic", "threads_content_publish", "threads_manage_replies"],
              },
            },
          }
        : graphError(400, 190);
    }
    if (refusing || tokenOf(request) !== token) return tokenRefused;
    const [, node, edge] = path.split("/");
    if (node === accountId || node === "me") {
      if (edge === undefined) {
        return {
          status: 200,
          body: {
            id: accountId,
            username: "syntheticthreads",
            name: "Synthetic Threads",
            threads_profile_picture_url: "https://cdn.threads.test/synthetic.jpg",
          },
        };
      }
      if (edge === "threads_publishing_limit")
        return {
          status: 200,
          body: {
            data: [{ quota_usage: 2, config: { quota_total: 250, quota_duration: 86_400 } }],
          },
        };
      if (edge === "threads" && request.method === "POST")
        return { status: 200, body: { id: store.make(params) } };
      if (edge === "threads_publish") {
        const mediaId = store.publish(String(params["creation_id"]), (made) =>
          textOf(made["text"]),
        );
        return mediaId === undefined
          ? graphError(400, 24, 4_279_009)
          : { status: 200, body: { id: mediaId } };
      }
      if (edge === "threads" || edge === "replies") {
        const listed = store.media.filter(
          (each) => (each.replyTo !== null) === (edge === "replies"),
        );
        return {
          status: 200,
          body: {
            data: listed.map((each) => ({
              id: each.id,
              text: each.caption,
              timestamp: each.timestamp,
              permalink: `https://www.threads.test/@syntheticthreads/post/${each.id}`,
              // A reply names the post or reply it answers, when `replied_to` is asked for.
              ...(each.replyTo === null ||
              !(request.query.get("fields") ?? "").includes("replied_to")
                ? {}
                : { replied_to: { id: each.replyTo } }),
            })),
          },
        };
      }
      if (edge === "threads_insights") {
        return {
          status: 200,
          body: {
            data: [
              { name: "followers_count", period: "day", total_value: { value: 77 } },
              {
                name: "views",
                period: "day",
                values: [{ value: 12, end_time: "2026-11-30T08:00:00+0000" }],
              },
            ],
          },
        };
      }
    }
    if (node !== undefined && store.containers.has(node) && edge === undefined) {
      return { status: 200, body: { id: node, status: store.status(node) } };
    }
    const found = store.media.find((each) => each.id === node);
    if (found !== undefined) {
      if (edge === undefined && request.method === "DELETE") {
        store.media.splice(store.media.indexOf(found), 1);
        return { status: 200, body: { success: true, deleted_id: found.id } };
      }
      if (edge === undefined)
        return {
          status: 200,
          body: {
            id: found.id,
            permalink: `https://www.threads.test/@syntheticthreads/post/${found.id}`,
          },
        };
      if (edge === "repost") {
        reposts.push(found.id);
        return { status: 200, body: { id: `repost-${found.id}` } };
      }
      if (edge === "conversation") {
        const under = (parent: string): ReadonlyArray<(typeof store.media)[number]> => {
          const direct = store.media.filter((each) => each.replyTo === parent);
          return direct.flatMap((each) => [each, ...under(each.id)]);
        };
        const others = store.comments.filter((each) => each.on === found.id);
        const answered = others.flatMap((comment) => under(comment.id));
        return {
          status: 200,
          body: {
            data: [
              ...others.map((each) => ({
                id: each.id,
                text: each.text,
                username: each.username,
                timestamp: each.timestamp,
                replied_to: { id: each.parent ?? found.id },
                is_reply_owned_by_me: false,
              })),
              ...[...under(found.id), ...answered].map((each) => ({
                id: each.id,
                text: each.caption,
                username: "syntheticthreads",
                timestamp: each.timestamp,
                replied_to: { id: each.replyTo ?? found.id },
                is_reply_owned_by_me: true,
              })),
            ],
          },
        };
      }
      if (edge === "insights") {
        return {
          status: 200,
          body: {
            data: ["views", "likes", "replies", "reposts", "quotes", "shares"].map(
              (name, index) => ({ name, period: "lifetime", values: [{ value: index + 1 }] }),
            ),
          },
        };
      }
    }
    const comment = store.comments.find((each) => each.id === node);
    if (comment !== undefined && edge === "manage_reply") {
      comment.hidden = params["hide"] === true || params["hide"] === "true";
      return { status: 200, body: { success: true } };
    }
    if (request.method === "DELETE") return graphError(400, 100, 33);
    return graphError(404, 100);
  };
  return {
    accountId,
    handler,
    store,
    reposts: () => [...reposts],
    requests: () => [...requests],
    approve: () => {
      const code = `synthetic-threads-code-${codes.size + 1}`;
      codes.add(code);
      return code;
    },
    /** Someone replied under a post of the account's. */
    comment: (on: string, text: string, parent: string | null = null) => {
      const id = `1795${String(store.comments.length + 1).padStart(12, "0")}`;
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
    refuseTokens: () => void (refusing = true),
  };
};
