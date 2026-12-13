import { createHmac } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { signedByTikTok } from "../../src/Inbox/PlatformEvents.ts";
import { tiktokInbox } from "../../src/Platforms/TikTok/TikTokInbox.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";

// Synthetic fixtures for TikTok Business Account comments adapter over
// `@distilled.cloud/tiktok-business` and `TikTok-Signature` webhook verification.

const apiOrigin = "https://business-api.tiktok.test";
const apiBaseUrl = `${apiOrigin}/open_api/v1.3`;

const secret: Secret = {
  accessToken: "synthetic-tiktok-business-token",
  refreshToken: null,
  account: { id: "biz-1001", server: null },
};

describe("TikTok Business inbox adapter", () => {
  it.effect(
    "reads paginated comments and nested replies, replies, posts top-level comments, likes, hides, pins, and deletes",
    () =>
      Effect.gen(function* () {
        const seen: Array<{ readonly call: string; readonly body: unknown }> = [];
        const createdReplies: Array<{
          readonly comment_id: string;
          readonly parent_comment_id: string;
          readonly text: string;
          readonly create_time: string;
          readonly owner: boolean;
        }> = [];
        const startedAt = DateTime.makeUnsafe("2026-11-30T12:00:00Z");
        const startedSeconds = Math.floor(DateTime.toEpochMillis(startedAt) / 1000);

        const http = fakeHttp({
          [apiOrigin]: (req) => {
            seen.push({ call: `${req.method} ${req.path}`, body: req.json });
            assert.strictEqual(req.headers["access-token"], "synthetic-tiktok-business-token");

            if (req.method === "GET" && req.path === "/open_api/v1.3/business/comment/list/") {
              const cursor = req.query.get("cursor");
              if (cursor === null) {
                return {
                  status: 200,
                  body: {
                    code: 0,
                    message: "OK",
                    request_id: "req-1",
                    data: {
                      has_more: true,
                      cursor: 30,
                      comments: [
                        {
                          comment_id: "tt-c1",
                          parent_comment_id: "",
                          text: "Love this video!",
                          create_time: String(startedSeconds - 120),
                          user_id: "viewer-1",
                          username: "fan_one",
                          display_name: "Fan One",
                          owner: false,
                          replies: 2,
                          reply_list: [
                            {
                              comment_id: "tt-r1",
                              parent_comment_id: "tt-c1",
                              text: "Thanks!",
                              create_time: String(startedSeconds - 60),
                              user_id: "biz-1001",
                              username: "brand",
                              display_name: "Brand",
                              owner: true,
                            },
                          ],
                        },
                      ],
                    },
                  },
                };
              }
              return {
                status: 200,
                body: {
                  code: 0,
                  message: "OK",
                  request_id: "req-2",
                  data: {
                    has_more: false,
                    comments: [
                      {
                        comment_id: "tt-c2",
                        parent_comment_id: "0",
                        text: "Second page comment",
                        create_time: String(startedSeconds - 30),
                        user_id: "viewer-2",
                        username: "fan_two",
                        owner: false,
                        replies: 0,
                      },
                    ],
                  },
                },
              };
            }

            if (
              req.method === "GET" &&
              req.path === "/open_api/v1.3/business/comment/reply/list/"
            ) {
              return {
                status: 200,
                body: {
                  code: 0,
                  message: "OK",
                  request_id: "req-3",
                  data: {
                    has_more: false,
                    comments: [
                      {
                        comment_id: "tt-r1",
                        parent_comment_id: "tt-c1",
                        text: "Thanks!",
                        create_time: String(startedSeconds - 60),
                        user_id: "biz-1001",
                        username: "brand",
                        owner: true,
                      },
                      {
                        comment_id: "tt-r2",
                        parent_comment_id: "tt-c1",
                        text: "Follow-up reply",
                        create_time: String(startedSeconds - 20),
                        user_id: "viewer-3",
                        username: "fan_three",
                        owner: false,
                      },
                      ...createdReplies,
                    ],
                  },
                },
              };
            }

            if (
              req.method === "POST" &&
              req.path === "/open_api/v1.3/business/comment/reply/create/"
            ) {
              const payload = req.json as { comment_id: string; text: string };
              createdReplies.push({
                comment_id: "tt-reply-new",
                parent_comment_id: payload.comment_id,
                text: payload.text,
                create_time: String(startedSeconds + 5),
                owner: true,
              });
              return {
                status: 200,
                body: {
                  code: 0,
                  message: "OK",
                  request_id: "req-4",
                  data: { comment_id: "tt-reply-new" },
                },
              };
            }

            if (req.method === "POST" && req.path === "/open_api/v1.3/business/comment/create/") {
              return {
                status: 200,
                body: {
                  code: 0,
                  message: "OK",
                  request_id: "req-5",
                  data: { comment_id: "tt-top-new" },
                },
              };
            }

            if (
              req.method === "POST" &&
              (req.path === "/open_api/v1.3/business/comment/like/" ||
                req.path === "/open_api/v1.3/business/comment/hide/" ||
                req.path === "/open_api/v1.3/business/comment/pin/" ||
                req.path === "/open_api/v1.3/business/comment/delete/")
            ) {
              return {
                status: 200,
                body: { code: 0, message: "OK", request_id: "req-6", data: {} },
              };
            }

            return { status: 404, body: { code: 40404, message: "not found" } };
          },
        });

        const inbox = yield* tiktokInbox({ apiBaseUrl }).pipe(Effect.provide(http.layer));

        // 1. Read comments across pages + extra replies.
        const read = yield* inbox.comments.read({ secret, platformPostId: "vid-777" });
        assert.strictEqual(read._tag, "Read");
        if (read._tag !== "Read") return;
        assert.strictEqual(read.complete, true);
        assert.strictEqual(read.comments.length, 4);
        assert.strictEqual(read.comments[0]?.platformCommentId, "tt-c1");
        assert.strictEqual(read.comments[0]?.author?.handle, "@fan_one");
        assert.strictEqual(read.comments[1]?.platformCommentId, "tt-r1");
        assert.strictEqual(read.comments[1]?.fromSocialAccount, true);
        assert.strictEqual(read.comments[2]?.platformCommentId, "tt-r2");
        assert.strictEqual(read.comments[3]?.platformCommentId, "tt-c2");

        // 2. Reply to comment + findReply recovery.
        const sentReply = yield* inbox.comments.reply({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c1",
          text: "Appreciate the kind words!",
        });
        assert.deepStrictEqual(sentReply, {
          _tag: "Sent",
          platformReplyId: "tt-reply-new",
          permalink: null,
        });
        const foundReply = yield* inbox.comments.findReply({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c1",
          text: "Appreciate the kind words!",
          startedAt,
        });
        assert.deepStrictEqual(foundReply, {
          _tag: "Sent",
          platformReplyId: "tt-reply-new",
          permalink: null,
        });

        // 3. Top-level comment.
        const sentTop = yield* inbox.comments.comment({
          secret,
          platformPostId: "vid-777",
          text: "Drop your questions below!",
        });
        assert.deepStrictEqual(sentTop, {
          _tag: "Sent",
          platformReplyId: "tt-top-new",
          permalink: null,
        });

        // 4. Like / unlike, hide / unhide, pin / unpin, delete.
        yield* inbox.likeComment({ secret, platformCommentId: "tt-c1", action: "like" });
        yield* inbox.likeComment({ secret, platformCommentId: "tt-c1", action: "unlike" });
        yield* inbox.moderate({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c1",
          action: "hide",
        });
        yield* inbox.moderate({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c1",
          action: "unhide",
        });
        yield* inbox.pinComment({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c1",
          action: "pin",
        });
        yield* inbox.pinComment({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c1",
          action: "unpin",
        });
        yield* inbox.moderate({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c2",
          action: "delete",
        });

        const likeCall = seen.find((e) => e.call === "POST /open_api/v1.3/business/comment/like/");
        assert.deepStrictEqual(likeCall?.body, {
          business_id: "biz-1001",
          comment_id: "tt-c1",
          action: "LIKE",
        });
        const pinCall = seen.find((e) => e.call === "POST /open_api/v1.3/business/comment/pin/");
        assert.deepStrictEqual(pinCall?.body, {
          business_id: "biz-1001",
          video_id: "vid-777",
          comment_id: "tt-c1",
          action: "PIN",
        });
        const hideCall = seen.find((e) => e.call === "POST /open_api/v1.3/business/comment/hide/");
        assert.deepStrictEqual(hideCall?.body, {
          business_id: "biz-1001",
          video_id: "vid-777",
          comment_id: "tt-c1",
          action: "HIDE",
        });
        const delCall = seen.find((e) => e.call === "POST /open_api/v1.3/business/comment/delete/");
        assert.deepStrictEqual(delCall?.body, {
          business_id: "biz-1001",
          comment_id: "tt-c2",
        });
      }),
  );

  it.effect(
    "maps TikTok Business error codes (40102 reconnect, 40100 rate limit, 40404 gone)",
    () =>
      Effect.gen(function* () {
        let nextCode = 40102;
        const http = fakeHttp({
          [apiOrigin]: () => ({
            status: 200,
            body: { code: nextCode, message: "synthetic error", request_id: "req-err" },
          }),
        });
        const inbox = yield* tiktokInbox({ apiBaseUrl }).pipe(Effect.provide(http.layer));

        // 40102 (expired token) -> reconnectNeeded.
        const unauth = yield* inbox.comments
          .read({ secret, platformPostId: "vid-1" })
          .pipe(Effect.flip);
        assert.strictEqual(unauth.reason, "reconnectNeeded");

        // 40100 (rate limited) -> PutOff on read, rateLimited on write.
        nextCode = 40100;
        const putOff = yield* inbox.comments.read({ secret, platformPostId: "vid-1" });
        assert.strictEqual(putOff._tag, "PutOff");
        const limited = yield* inbox
          .likeComment({ secret, platformCommentId: "c-1", action: "like" })
          .pipe(Effect.flip);
        assert.strictEqual(limited.reason, "rateLimited");

        // 40404 -> Missing on read, idempotent success on delete.
        nextCode = 40404;
        const missing = yield* inbox.comments.read({ secret, platformPostId: "vid-1" });
        assert.strictEqual(missing._tag, "Missing");
        yield* inbox.moderate({ secret, platformCommentId: "c-1", action: "delete" });

        // 50000 (server error) -> PutOff on read, Unconfirmed on write.
        nextCode = 50000;
        const serverPutOff = yield* inbox.comments.read({ secret, platformPostId: "vid-1" });
        assert.strictEqual(serverPutOff._tag, "PutOff");
        const unconfirmed = yield* inbox.comments.comment({
          secret,
          platformPostId: "vid-1",
          text: "Maybe landed",
        });
        assert.deepStrictEqual(unconfirmed, { _tag: "Unconfirmed", reason: "noResponse" });
      }),
  );

  it.effect(
    "returns Unconfirmed when a reply answer is lost and platformUnavailable when unsent",
    () =>
      Effect.gen(function* () {
        const http = fakeHttp({
          [apiOrigin]: () => ({
            status: 200,
            body: {
              code: 0,
              message: "OK",
              request_id: "req-lost",
              data: { comment_id: "tt-reply-lost" },
            },
          }),
        });
        const inbox = yield* tiktokInbox({ apiBaseUrl }).pipe(Effect.provide(http.layer));

        // Answer lost after send -> Unconfirmed (so delivery saga runs findReply instead of doubling).
        yield* http.next(apiOrigin, () => true, "loseAnswer");
        const lost = yield* inbox.comments.reply({
          secret,
          platformPostId: "vid-777",
          platformCommentId: "tt-c1",
          text: "Thanks!",
        });
        assert.deepStrictEqual(lost, { _tag: "Unconfirmed", reason: "noResponse" });

        // Unsent transport refusal (unknownHost) -> platformUnavailable (safe to retry).
        const unsentInbox = yield* tiktokInbox({
          apiBaseUrl: "https://unregistered.tiktok.test/open_api/v1.3",
        }).pipe(Effect.provide(http.layer));
        const unsent = yield* unsentInbox.comments
          .reply({
            secret,
            platformPostId: "vid-777",
            platformCommentId: "tt-c1",
            text: "Thanks!",
          })
          .pipe(Effect.flip);
        assert.strictEqual(unsent.reason, "platformUnavailable");
      }),
  );
});

describe("TikTok webhook signature verification", () => {
  it.effect(
    "accepts a fresh valid HMAC-SHA256 signature and rejects tampered or stale headers",
    () =>
      Effect.gen(function* () {
        const webhookSecret = Redacted.make("synthetic-tiktok-webhook-secret");
        const now = DateTime.makeUnsafe("2026-11-30T12:00:00Z");
        const ts = Math.floor(DateTime.toEpochMillis(now) / 1000);
        const body = JSON.stringify({
          event: "comment.update",
          business_id: "biz-1001",
          content: JSON.stringify({ video_id: "vid-777", comment_id: "tt-c1" }),
        });
        const sig = createHmac("sha256", "synthetic-tiktok-webhook-secret")
          .update(`${ts}.${body}`)
          .digest("hex");

        const valid = yield* signedByTikTok(webhookSecret, body, `t=${ts},s=${sig}`, now);
        assert.isTrue(valid);
        const tampered = yield* signedByTikTok(webhookSecret, `${body} `, `t=${ts},s=${sig}`, now);
        assert.isFalse(tampered);
        const missingHeader = yield* signedByTikTok(webhookSecret, body, undefined, now);
        assert.isFalse(missingHeader);

        // Stale (> 300s old) is rejected even with valid HMAC.
        const oldTs = ts - 600;
        const oldSig = createHmac("sha256", "synthetic-tiktok-webhook-secret")
          .update(`${oldTs}.${body}`)
          .digest("hex");
        const stale = yield* signedByTikTok(webhookSecret, body, `t=${oldTs},s=${oldSig}`, now);
        assert.isFalse(stale);
      }),
  );
});
