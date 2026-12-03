import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { blueskyInbox } from "../../src/Platforms/Bluesky/BlueskyInbox.ts";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { facebookInbox } from "../../src/Platforms/Facebook/FacebookInbox.ts";
import { MemoryQuotaLedger } from "../../src/Platforms/Google/Quota.ts";
import { instagramInbox } from "../../src/Platforms/Instagram/InstagramInbox.ts";
import { linkedinInbox } from "../../src/Platforms/LinkedIn/LinkedInInbox.ts";
import { MemoryMastodonApps } from "../../src/Platforms/Mastodon/MastodonApps.ts";
import { mastodonInbox } from "../../src/Platforms/Mastodon/MastodonInbox.ts";
import { threadsInbox } from "../../src/Platforms/Threads/ThreadsInbox.ts";
import { xInbox } from "../../src/Platforms/X/XInbox.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";
import { manyFiles } from "./manyFiles.ts";
import { hosts } from "./metaFake.ts";
import { app, MetaFiles } from "./metaSupport.ts";

// Synthetic fixtures for comment/post likes and expanded moderation across
// Facebook, Instagram (FB Login vs IG Login), X, Threads, LinkedIn, Bluesky,
// and Mastodon.

const secretOf = (overrides: Partial<Secret> = {}): Secret => ({
  accessToken: "synthetic-access-token",
  refreshToken: null,
  ...overrides,
});

describe("Facebook & Instagram likes", () => {
  it.effect("Facebook likes and unlikes comments and posts", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      const http = fakeHttp({
        [hosts.facebookGraph]: (req) => {
          seen.push(`${req.method} ${req.path}`);
          if (req.path.endsWith("/likes")) return { status: 200, body: { success: true } };
          return { status: 404, body: { error: { code: 100, error_subcode: 33 } } };
        },
      });
      const layer = Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes);
      const inbox = yield* facebookInbox({ app, hosts }).pipe(Effect.provide(layer));
      const secret = secretOf({ account: { id: "page-1", server: null } });

      yield* inbox.likeComment({ secret, platformCommentId: "c-1", action: "like" });
      yield* inbox.likeComment({ secret, platformCommentId: "c-1", action: "unlike" });
      yield* inbox.likePost({ secret, platformPostId: "p-1", action: "like" });
      yield* inbox.likePost({ secret, platformPostId: "p-1", action: "unlike" });

      assert.deepStrictEqual(seen, [
        "POST /v27.0/c-1/likes",
        "DELETE /v27.0/c-1/likes",
        "POST /v27.0/p-1/likes",
        "DELETE /v27.0/p-1/likes",
      ]);
    }),
  );

  it.effect("Instagram likes via Facebook Login and refuses Instagram Login", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      const http = fakeHttp({
        [hosts.facebookGraph]: (req) => {
          seen.push(`${req.method} ${req.path}`);
          return { status: 200, body: { success: true } };
        },
        [hosts.instagramGraph]: (req) => {
          seen.push(`IG:${req.method} ${req.path}`);
          return { status: 200, body: { success: true } };
        },
      });
      const layer = Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes);
      const inbox = yield* instagramInbox({ metaApp: app, hosts }).pipe(Effect.provide(layer));

      const fbLoginSecret = secretOf({ account: { id: "ig-1", server: null } });
      yield* inbox.likeComment({
        secret: fbLoginSecret,
        platformCommentId: "igc-1",
        action: "like",
      });
      yield* inbox.likePost({ secret: fbLoginSecret, platformPostId: "igm-1", action: "unlike" });
      assert.deepStrictEqual(seen, ["POST /v27.0/igc-1/likes", "DELETE /v27.0/igm-1/likes"]);

      const igLoginSecret = secretOf({
        account: { id: "ig-2", server: "instagramLogin" },
      });
      const commentRefused = yield* inbox
        .likeComment({ secret: igLoginSecret, platformCommentId: "igc-1", action: "like" })
        .pipe(Effect.flip);
      assert.strictEqual(commentRefused.reason, "platformUnavailable");
      const postRefused = yield* inbox
        .likePost({ secret: igLoginSecret, platformPostId: "igm-1", action: "like" })
        .pipe(Effect.flip);
      assert.strictEqual(postRefused.reason, "platformUnavailable");
      // Instagram Login made zero outbound calls.
      assert.strictEqual(seen.length, 2);
    }),
  );
});

describe("X moderation & likes", () => {
  it.effect("hides/unhides replies, deletes own tweets, and likes/unlikes tweets", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly call: string; readonly body: unknown }> = [];
      const origin = "https://api.x.test";
      const http = fakeHttp({
        [origin]: (req) => {
          seen.push({ call: `${req.method} ${req.path}`, body: req.json });
          if (req.method === "PUT" && req.path.endsWith("/hidden")) {
            return { status: 200, body: { data: { hidden: true } } };
          }
          if (req.method === "DELETE" && req.path.startsWith("/2/tweets/")) {
            return { status: 200, body: { data: { deleted: true } } };
          }
          if (req.path.includes("/likes")) {
            return { status: 200, body: { data: { liked: req.method === "POST" } } };
          }
          return { status: 404, body: { title: "Not Found" } };
        },
      });
      const inbox = yield* xInbox({
        client: { clientId: "synthetic-id", clientSecret: Redacted.make("synthetic-secret") },
        api: new URL(origin),
        authorization: new URL("https://x.test/oauth2"),
        processingPoll: Duration.millis(5),
        processingPolls: 5,
      }).pipe(Effect.provide(http.layer));
      const secret = secretOf({ account: { id: "user-42", server: null } });

      yield* inbox.moderate({ secret, platformCommentId: "tw-1", action: "hide" });
      yield* inbox.moderate({ secret, platformCommentId: "tw-1", action: "unhide" });
      yield* inbox.moderate({ secret, platformCommentId: "tw-2", action: "delete" });
      yield* inbox.likeComment({ secret, platformCommentId: "tw-1", action: "like" });
      yield* inbox.likeComment({ secret, platformCommentId: "tw-1", action: "unlike" });
      yield* inbox.likePost({ secret, platformPostId: "tw-root", action: "like" });

      assert.deepStrictEqual(
        seen.map((entry) => entry.call),
        [
          "PUT /2/tweets/tw-1/hidden",
          "PUT /2/tweets/tw-1/hidden",
          "DELETE /2/tweets/tw-2",
          "POST /2/users/user-42/likes",
          "DELETE /2/users/user-42/likes/tw-1",
          "POST /2/users/user-42/likes",
        ],
      );
      assert.deepStrictEqual(seen[0]?.body, { hidden: true });
      assert.deepStrictEqual(seen[1]?.body, { hidden: false });
      assert.deepStrictEqual(seen[3]?.body, { tweet_id: "tw-1" });
      assert.deepStrictEqual(seen[5]?.body, { tweet_id: "tw-root" });
    }),
  );
});

describe("Threads moderation", () => {
  it.effect("hides/unhides replies and deletes own replies", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      const http = fakeHttp({
        [hosts.threadsGraph]: (req) => {
          seen.push(`${req.method} ${req.path}?${req.query.toString()}`);
          return { status: 200, body: { success: true, deleted_id: "th-2" } };
        },
      });
      const layer = Layer.mergeAll(http.layer, MetaFiles, MemoryCallNotes);
      const inbox = yield* threadsInbox({ hosts }).pipe(Effect.provide(layer));
      const secret = secretOf({ account: { id: "th-user", server: null } });

      yield* inbox.moderate({ secret, platformCommentId: "th-1", action: "hide" });
      yield* inbox.moderate({ secret, platformCommentId: "th-1", action: "unhide" });
      yield* inbox.moderate({ secret, platformCommentId: "th-2", action: "delete" });

      assert.isTrue(seen[0]?.startsWith("POST /v1.0/th-1/manage_reply?"));
      assert.include(seen[0] ?? "", "hide=true");
      assert.isTrue(seen[1]?.startsWith("POST /v1.0/th-1/manage_reply?"));
      assert.include(seen[1] ?? "", "hide=false");
      assert.isTrue(seen[2]?.startsWith("DELETE /v1.0/th-2"));
    }),
  );
});

describe("LinkedIn moderation & likes", () => {
  it.effect("deletes org-page comments and likes/unlikes comments and posts", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly call: string; readonly query: string; readonly body: unknown }> =
        [];
      const origin = "https://api.linkedin.test";
      const http = fakeHttp({
        [origin]: (req) => {
          seen.push({
            call: `${req.method} ${req.path}`,
            query: req.query.toString(),
            body: req.json,
          });
          return { status: req.method === "POST" ? 201 : 204, text: "" };
        },
      });
      const layer = Layer.mergeAll(http.layer, MemoryQuotaLedger);
      const inbox = yield* linkedinInbox({
        profiles: null,
        pages: { clientId: "synthetic-li", clientSecret: Redacted.make("synthetic-li-secret") },
        api: new URL(origin),
        authorization: new URL("https://linkedin.test/auth"),
        token: new URL("https://linkedin.test/token"),
        version: "202610",
        inbox: true,
        dailyCommentCalls: { app: 100, perMember: 40 },
        processingPoll: Duration.millis(5),
        processingPolls: 5,
      }).pipe(Effect.provide(layer));

      const secret = secretOf({
        account: { id: "urn:li:organization:999", server: null },
      });
      const commentUrn = "urn:li:comment:(urn:li:ugcPost:123,456)";
      const postUrn = "urn:li:ugcPost:123";

      yield* inbox.moderate({ secret, platformCommentId: commentUrn, action: "delete" });
      yield* inbox.likeComment({ secret, platformCommentId: commentUrn, action: "like" });
      yield* inbox.likeComment({ secret, platformCommentId: commentUrn, action: "unlike" });
      yield* inbox.likePost({ secret, platformPostId: postUrn, action: "like" });
      yield* inbox.likePost({ secret, platformPostId: postUrn, action: "unlike" });

      assert.strictEqual(seen.length, 5);
      assert.isTrue(seen[0]?.call.startsWith("DELETE /rest/socialActions/"));
      assert.include(seen[0]?.call ?? "", "/comments/456");
      assert.strictEqual(seen[1]?.call, "POST /rest/reactions");
      assert.deepStrictEqual(seen[1]?.body, {
        root: commentUrn,
        reactionType: "LIKE",
      });
      assert.isTrue(seen[2]?.call.startsWith("DELETE /rest/reactions/("));
      assert.strictEqual(seen[3]?.call, "POST /rest/reactions");
      assert.deepStrictEqual(seen[3]?.body, {
        root: postUrn,
        reactionType: "LIKE",
      });
      assert.isTrue(seen[4]?.call.startsWith("DELETE /rest/reactions/("));
    }),
  );
});

describe("Bluesky own-comment delete & likes", () => {
  it.effect("deletes own reply record, refuses others, and puts/deletes like records", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly path: string; readonly body: unknown }> = [];
      const pds = "https://pds.bsky.test";
      const did = "did:plc:syntheticown";
      const http = fakeHttp({
        [pds]: (req) => {
          seen.push({ path: req.path, body: req.json });
          if (req.path === "/xrpc/app.bsky.feed.getPosts") {
            const uri = req.query.get("uris") ?? "";
            return {
              status: 200,
              body: {
                posts: [
                  {
                    uri,
                    cid: "bafyreisyntheticcid",
                    author: { did, handle: "synthetic.bsky.social" },
                    record: { text: "Hello" },
                    indexedAt: "2026-11-30T12:00:00Z",
                  },
                ],
              },
            };
          }
          if (req.path === "/xrpc/com.atproto.repo.putRecord") {
            return {
              status: 200,
              body: { uri: `at://${did}/app.bsky.feed.like/rk1`, cid: "bafylike" },
            };
          }
          if (req.path === "/xrpc/com.atproto.repo.deleteRecord") {
            return { status: 200, body: {} };
          }
          return { status: 404, body: { error: "NotFound" } };
        },
      });
      const files = manyFiles();
      const layer = Layer.mergeAll(http.layer, files.layer, MemoryCallNotes);
      const inbox = yield* blueskyInbox({
        entryway: new URL(pds),
        appView: new URL(pds),
      }).pipe(Effect.provide(layer));
      const secret = secretOf({ account: { id: did, server: pds } });

      // Own comment deleted via com.atproto.repo.deleteRecord.
      yield* inbox.moderate({
        secret,
        platformCommentId: `at://${did}/app.bsky.feed.post/3kownreply`,
        action: "delete",
      });
      // Someone else's comment refused before HTTP call.
      const refused = yield* inbox
        .moderate({
          secret,
          platformCommentId: "at://did:plc:someoneelse/app.bsky.feed.post/3kother",
          action: "delete",
        })
        .pipe(Effect.flip);
      assert.strictEqual(refused.reason, "refused");

      // Like & unlike a comment + post.
      const targetUri = "at://did:plc:someoneelse/app.bsky.feed.post/3kother";
      yield* inbox.likeComment({ secret, platformCommentId: targetUri, action: "like" });
      yield* inbox.likeComment({ secret, platformCommentId: targetUri, action: "unlike" });
      yield* inbox.likePost({ secret, platformPostId: targetUri, action: "like" });

      assert.strictEqual(seen[0]?.path, "/xrpc/com.atproto.repo.deleteRecord");
      assert.deepStrictEqual(seen[0]?.body, {
        repo: did,
        collection: "app.bsky.feed.post",
        rkey: "3kownreply",
      });
      assert.isTrue(seen.some((entry) => entry.path === "/xrpc/com.atproto.repo.putRecord"));
      const deleteLike = seen.find(
        (entry) =>
          entry.path === "/xrpc/com.atproto.repo.deleteRecord" &&
          (entry.body as { collection?: string })?.collection === "app.bsky.feed.like",
      );
      assert.isDefined(deleteLike);
    }),
  );
});

describe("Mastodon own-comment delete", () => {
  it.effect("deletes own status and treats 404 as idempotent", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      const instance = "https://mastodon.test";
      const http = fakeHttp({
        [instance]: (req) => {
          seen.push(`${req.method} ${req.path}`);
          if (req.path.endsWith("/999"))
            return { status: 404, body: { error: "Record not found" } };
          return { status: 200, body: { id: "12345" } };
        },
      });
      const files = manyFiles();
      const layer = Layer.mergeAll(http.layer, files.layer, MemoryMastodonApps);
      const inbox = yield* mastodonInbox({
        website: "https://peal.test",
      }).pipe(Effect.provide(layer));
      const secret = secretOf({ account: { id: "masto-1", server: instance } });

      yield* inbox.moderate({ secret, platformCommentId: "12345", action: "delete" });
      yield* inbox.moderate({ secret, platformCommentId: "999", action: "delete" });

      assert.deepStrictEqual(seen, [
        "DELETE /api/v1/statuses/12345",
        "DELETE /api/v1/statuses/999",
      ]);
    }),
  );
});
