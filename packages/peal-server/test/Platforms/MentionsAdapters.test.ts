import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { facebookInbox } from "../../src/Platforms/Facebook/FacebookInbox.ts";
import { MemoryQuotaLedger } from "../../src/Platforms/Google/Quota.ts";
import { instagramInbox } from "../../src/Platforms/Instagram/InstagramInbox.ts";
import { linkedinInbox } from "../../src/Platforms/LinkedIn/LinkedInInbox.ts";
import { metaHosts } from "../../src/Platforms/Meta/Graph.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";

const json = (body: unknown, status = 200) => ({ status, body });

const fbGraphOrigin = "https://graph.facebook.test";
const igGraphOrigin = "https://graph.instagram.test";
const liApiOrigin = "https://api.linkedin.test";

describe("Mentions adapters (Instagram, Facebook Pages, LinkedIn Organizations)", () => {
  it.effect(
    "Instagram reads tagged media and replies to mentions (Facebook Login + Instagram Login)",
    () =>
      Effect.gen(function* () {
        const seenPaths: Array<string> = [];
        const http = fakeHttp({
          [fbGraphOrigin]: (req) => {
            seenPaths.push(`FB ${req.method} ${req.path}`);
            if (req.method === "GET" && req.path.endsWith("/ig-user-1/tags")) {
              return json({
                data: [
                  {
                    id: "ig-media-10",
                    caption: "Tagged @brand in this shot",
                    timestamp: "2026-12-05T09:00:00+0000",
                    permalink: "https://instagram.test/p/ig-media-10",
                    username: "alice_creator",
                  },
                ],
                paging: {},
              });
            }
            if (req.method === "POST" && req.path.endsWith("/ig-user-1/mentions")) {
              return json({ id: "ig-mention-reply-1" });
            }
            return json({ error: { message: `Unexpected ${req.method} ${req.path}` } }, 404);
          },
          [igGraphOrigin]: (req) => {
            seenPaths.push(`IG ${req.method} ${req.path}`);
            if (req.method === "GET" && req.path.endsWith("/ig-login-2/tags")) {
              return json({
                data: [
                  {
                    id: "ig-media-20",
                    caption: "IG Login mention",
                    timestamp: "2026-12-05T10:00:00+0000",
                    username: "bob_creator",
                  },
                ],
                paging: {},
              });
            }
            if (req.method === "POST" && req.path.endsWith("/ig-login-2/mentions")) {
              return json({ id: "ig-login-reply-2" });
            }
            return json({ error: { message: `Unexpected ${req.method} ${req.path}` } }, 404);
          },
        });

        const adapter = yield* instagramInbox({
          metaApp: { appId: "app-1", appSecret: Redacted.make("secret-1") },
          hosts: {
            ...metaHosts,
            facebookGraph: fbGraphOrigin,
            instagramGraph: igGraphOrigin,
          },
        }).pipe(Effect.provide(http.layer));

        const fbLoginSecret: Secret = {
          accessToken: "token-fb-ig",
          refreshToken: null,
          account: { id: "ig-user-1", server: null },
        };
        const igLoginSecret: Secret = {
          accessToken: "token-ig-only",
          refreshToken: null,
          account: { id: "ig-login-2", server: "instagramLogin" },
        };

        const read1 = yield* adapter.mentions.read({ secret: fbLoginSecret });
        assert.strictEqual(read1._tag, "Read");
        if (read1._tag === "Read") {
          assert.strictEqual(read1.mentions.length, 1);
          assert.strictEqual(read1.mentions[0]?.platformMentionId, "ig-media-10");
          assert.strictEqual(read1.mentions[0]?.author?.handle, "@alice_creator");
        }

        const reply1 = yield* adapter.mentions.reply({
          secret: fbLoginSecret,
          mediaId: "ig-media-10",
          commentId: "ig-comment-5",
          text: "Thanks for the tag!",
          idempotencyKey: "k1",
          startedAt: DateTime.makeUnsafe("2026-12-05T11:00:00Z"),
        });
        assert.deepStrictEqual(reply1, {
          _tag: "Sent",
          platformReplyId: "ig-mention-reply-1",
          permalink: null,
        });

        const read2 = yield* adapter.mentions.read({ secret: igLoginSecret });
        assert.strictEqual(read2._tag, "Read");
        if (read2._tag === "Read") {
          assert.strictEqual(read2.mentions[0]?.platformMentionId, "ig-media-20");
        }

        const reply2 = yield* adapter.mentions.reply({
          secret: igLoginSecret,
          mediaId: "ig-media-20",
          commentId: null,
          text: "Appreciate it!",
          idempotencyKey: "k2",
          startedAt: DateTime.makeUnsafe("2026-12-05T11:01:00Z"),
        });
        assert.deepStrictEqual(reply2, {
          _tag: "Sent",
          platformReplyId: "ig-login-reply-2",
          permalink: null,
        });
        assert.strictEqual(seenPaths.length, 4);
      }),
  );

  it.effect("Facebook Page reads tagged posts and replies to post or comment mentions", () =>
    Effect.gen(function* () {
      const http = fakeHttp({
        [fbGraphOrigin]: (req) => {
          if (req.method === "GET" && req.path.endsWith("/fb-page-9/tagged")) {
            return json({
              data: [
                {
                  id: "fb-post-99",
                  message: "Checking out @BakeryPage today",
                  created_time: "2026-12-05T08:00:00+0000",
                  permalink_url: "https://facebook.test/fb-post-99",
                  from: { id: "u-55", name: "Claire" },
                },
              ],
              paging: {},
            });
          }
          if (req.method === "POST" && req.path.endsWith("/fb-post-99/comments")) {
            return json({ id: "fb-reply-post-1" });
          }
          if (req.method === "POST" && req.path.endsWith("/fb-comment-88/comments")) {
            return json({ id: "fb-reply-comment-2" });
          }
          return json({ error: { message: `Unexpected ${req.method} ${req.path}` } }, 404);
        },
      });

      const adapter = yield* facebookInbox({
        app: { appId: "app-1", appSecret: Redacted.make("secret-1") },
        hosts: {
          ...metaHosts,
          facebookGraph: fbGraphOrigin,
          instagramGraph: igGraphOrigin,
        },
      }).pipe(Effect.provide(http.layer));

      const pageSecret: Secret = {
        accessToken: "token-fb-page",
        refreshToken: null,
        account: { id: "fb-page-9", server: null },
        scopes: ["pages_read_user_content", "pages_manage_engagement"],
      };

      const read = yield* adapter.mentions.read({ secret: pageSecret });
      assert.strictEqual(read._tag, "Read");
      if (read._tag === "Read") {
        assert.strictEqual(read.mentions.length, 1);
        assert.strictEqual(read.mentions[0]?.platformMentionId, "fb-post-99");
        assert.strictEqual(read.mentions[0]?.kind, "post");
        assert.strictEqual(read.mentions[0]?.author?.displayName, "Claire");
      }

      const postReply = yield* adapter.mentions.reply({
        secret: pageSecret,
        mediaId: "fb-post-99",
        commentId: null,
        text: "Thanks Claire!",
        idempotencyKey: "fb-k1",
        startedAt: DateTime.makeUnsafe("2026-12-05T11:00:00Z"),
      });
      assert.deepStrictEqual(postReply, {
        _tag: "Sent",
        platformReplyId: "fb-reply-post-1",
        permalink: null,
      });

      const commentReply = yield* adapter.mentions.reply({
        secret: pageSecret,
        mediaId: "fb-post-99",
        commentId: "fb-comment-88",
        text: "Replying right here!",
        idempotencyKey: "fb-k2",
        startedAt: DateTime.makeUnsafe("2026-12-05T11:01:00Z"),
      });
      assert.deepStrictEqual(commentReply, {
        _tag: "Sent",
        platformReplyId: "fb-reply-comment-2",
        permalink: null,
      });
    }),
  );

  it.effect(
    "LinkedIn Organization Page reads mention notifications and replies via socialActions",
    () =>
      Effect.gen(function* () {
        const http = fakeHttp({
          [liApiOrigin]: (req) => {
            if (req.method === "GET" && req.path === "/rest/organizationalEntityNotifications") {
              return json({
                elements: [
                  {
                    notificationId: 777001,
                    action: "SHARE_MENTION",
                    sourcePost: "urn:li:ugcPost:555",
                    generatedActivity: "urn:li:share:555",
                    lastModifiedAt: Date.parse("2026-12-05T10:30:00Z"),
                    organizationalEntity: "urn:li:organization:42",
                  },
                  {
                    notificationId: 777002,
                    action: "COMMENT_MENTION",
                    sourcePost: "urn:li:ugcPost:555",
                    generatedActivity: "urn:li:comment:(urn:li:ugcPost:555,888)",
                    lastModifiedAt: Date.parse("2026-12-05T10:45:00Z"),
                    organizationalEntity: "urn:li:organization:42",
                  },
                ],
                paging: { start: 0, count: 10 },
              });
            }
            if (req.method === "POST" && req.path.startsWith("/rest/socialActions/")) {
              return json({ commentUrn: "urn:li:comment:(urn:li:ugcPost:555,999)" }, 201);
            }
            return json({ status: 404, message: `Unexpected ${req.method} ${req.path}` }, 404);
          },
        });

        const adapter = yield* linkedinInbox({
          profiles: null,
          pages: { clientId: "li-id", clientSecret: Redacted.make("li-sec") },
          api: new URL(liApiOrigin),
          authorization: new URL("https://linkedin.test/auth"),
          token: new URL("https://linkedin.test/token"),
          version: "202610",
          inbox: true,
          dailyCommentCalls: { app: 100, perMember: 40 },
          processingPoll: Duration.millis(5),
          processingPolls: 5,
        }).pipe(Effect.provide(Layer.mergeAll(http.layer, MemoryQuotaLedger)));

        const orgSecret: Secret = {
          accessToken: "token-li-org",
          refreshToken: null,
          account: { id: "urn:li:organization:42", server: null },
        };

        const read = yield* adapter.mentions.read({ secret: orgSecret });
        assert.strictEqual(read._tag, "Read");
        if (read._tag === "Read") {
          assert.strictEqual(read.mentions.length, 2);
          assert.strictEqual(read.mentions[0]?.kind, "share");
          assert.strictEqual(read.mentions[0]?.mediaId, "urn:li:ugcPost:555");
          assert.strictEqual(read.mentions[1]?.kind, "comment");
          assert.strictEqual(
            read.mentions[1]?.commentId,
            "urn:li:comment:(urn:li:ugcPost:555,888)",
          );
        }

        const replied = yield* adapter.mentions.reply({
          secret: orgSecret,
          mediaId: "urn:li:ugcPost:555",
          commentId: "urn:li:comment:(urn:li:ugcPost:555,888)",
          text: "Thanks for mentioning our team!",
          idempotencyKey: "li-k1",
          startedAt: DateTime.makeUnsafe("2026-12-05T11:00:00Z"),
        });
        assert.deepStrictEqual(replied, {
          _tag: "Sent",
          platformReplyId: "urn:li:comment:(urn:li:ugcPost:555,999)",
          permalink: null,
        });
      }),
  );
});
