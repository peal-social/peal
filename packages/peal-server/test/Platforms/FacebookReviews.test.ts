import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { facebookInbox } from "../../src/Platforms/Facebook/FacebookInbox.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";

const json = <T>(body: T, status = 200) => ({ status, body });

const graphOrigin = "https://graph.facebook.test";
const pageId = "fb-page-100";

const pageSecret: Secret = {
  accessToken: "synthetic-page-token",
  refreshToken: null,
  account: { id: pageId, server: null },
  scopes: ["pages_read_user_content", "pages_manage_engagement"],
};

describe("Facebook Page ratings & recommendations adapter", () => {
  it.effect(
    "reads ratings and recommendations (with null rating), replies via story comments, checks replies, and deletes own replies",
    () =>
      Effect.gen(function* () {
        const storyComments: Array<{
          readonly id: string;
          readonly from: { readonly id: string };
          readonly message: string;
          readonly created_time: string;
        }> = [];
        const deletedIds: Array<string> = [];

        const http = fakeHttp({
          [graphOrigin]: (req) => {
            if (req.method === "GET" && req.path.endsWith(`/${pageId}/ratings`)) {
              return json({
                data: [
                  {
                    created_time: "2026-12-04T10:00:00+0000",
                    has_rating: false,
                    has_review: true,
                    recommendation_type: "positive",
                    review_text: "Best sourdough in Nantes!",
                    reviewer: { id: "user-1", name: "Claire Moreau" },
                    open_graph_story: {
                      id: "story-rec-1",
                      comments: { data: [] },
                    },
                  },
                  {
                    created_time: "2026-12-03T09:00:00+0000",
                    has_rating: true,
                    has_review: true,
                    rating: 4,
                    recommendation_type: "positive",
                    review_text: "Warm service",
                    reviewer: { id: "user-2", name: "Hugo Bernard" },
                    open_graph_story: {
                      id: "story-rating-2",
                      comments: {
                        data: [
                          {
                            id: "existing-reply-1",
                            from: { id: pageId },
                            message: "Merci Hugo!",
                          },
                        ],
                      },
                    },
                  },
                  {
                    created_time: "2026-12-02T08:00:00+0000",
                    has_rating: false,
                    has_review: true,
                    recommendation_type: "negative",
                    review_text: "Closed early",
                    reviewer: { id: "user-3", name: "Alex" },
                  },
                ],
                paging: {},
              });
            }
            if (req.method === "POST" && req.path.endsWith("/story-rec-1/comments")) {
              const parsed = Predicate.isObject(req.json)
                ? (req.json as { readonly message?: string })
                : null;
              const message = parsed?.message ?? new URLSearchParams(req.text).get("message") ?? "";
              storyComments.push({
                id: "fb-reply-1",
                from: { id: pageId },
                message,
                created_time: "2026-12-05T10:00:00+0000",
              });
              return json({ id: "fb-reply-1" });
            }
            if (req.method === "GET" && req.path.endsWith("/story-rec-1/comments")) {
              return json({ data: storyComments, paging: {} });
            }
            if (req.method === "DELETE" && req.path.endsWith("/fb-reply-1")) {
              deletedIds.push("fb-reply-1");
              storyComments.length = 0;
              return json({ success: true });
            }
            return json({ error: { message: "Not found", code: 100, error_subcode: 33 } }, 404);
          },
        });

        const context = yield* Layer.build(http.layer);
        const adapter = yield* facebookInbox({
          app: { appId: "synthetic-app", appSecret: Redacted.make("synthetic-secret") },
          hosts: {
            facebookGraph: graphOrigin,
            facebookDialog: "https://www.facebook.test",
            facebookUpload: "https://rupload.facebook.test",
            instagramGraph: "https://graph.instagram.test",
            instagramApi: "https://api.instagram.test",
            instagramAuthorize: "https://www.instagram.test",
            threadsAuthorize: "https://threads.test",
            threadsGraph: "https://graph.threads.test",
          },
        }).pipe(Effect.provide(context));

        const read = yield* adapter.reviews.read({ secret: pageSecret });
        assert.strictEqual(read._tag, "Read");
        if (read._tag !== "Read") return;
        assert.strictEqual(read.complete, true);
        assert.strictEqual(read.reviews.length, 3);

        // Recommendation with rating: null and recommendationType: "positive".
        const rec = read.reviews[0]!;
        assert.strictEqual(rec.platformReviewId, "story-rec-1");
        assert.strictEqual(rec.stars, null);
        assert.strictEqual(rec.recommendationType, "positive");
        assert.strictEqual(rec.reviewer, "Claire Moreau");
        assert.strictEqual(rec.locationReply, null);

        // Legacy star rating with existing page reply extracted from open_graph_story comments.
        const rated = read.reviews[1]!;
        assert.strictEqual(rated.platformReviewId, "story-rating-2");
        assert.strictEqual(rated.stars, 4);
        assert.strictEqual(rated.locationReply, "Merci Hugo!");

        // Negative recommendation without open_graph_story gets a synthetic id and refuses reply.
        const noStory = read.reviews[2]!;
        assert.isTrue(noStory.platformReviewId.startsWith("fb-rec:"));
        assert.strictEqual(noStory.stars, null);
        assert.strictEqual(noStory.recommendationType, "negative");

        const refused = yield* adapter.reviews
          .reply({
            secret: pageSecret,
            platformReviewId: noStory.platformReviewId,
            text: "Sorry!",
            idempotencyKey: "k-refused",
            startedAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
          })
          .pipe(Effect.flip);
        assert.strictEqual(refused.reason, "refused");

        // Reply to recommendation with open_graph_story succeeds.
        const sent = yield* adapter.reviews.reply({
          secret: pageSecret,
          platformReviewId: "story-rec-1",
          text: "Thank you Claire!",
          idempotencyKey: "k-1",
          startedAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
        });
        assert.deepStrictEqual(sent, {
          _tag: "Sent",
          platformReplyId: "fb-reply-1",
          permalink: null,
        });

        // findReply verifies the Page's reply is shown.
        const found = yield* adapter.reviews.findReply({
          secret: pageSecret,
          platformReviewId: "story-rec-1",
          text: "Thank you Claire!",
        });
        assert.strictEqual(found, "Shown");

        // deleteReply deletes the Page's own comment.
        yield* adapter.reviews.deleteReply({
          secret: pageSecret,
          platformReviewId: "story-rec-1",
        });
        assert.deepStrictEqual(deletedIds, ["fb-reply-1"]);

        const afterDelete = yield* adapter.reviews.findReply({
          secret: pageSecret,
          platformReviewId: "story-rec-1",
          text: "Thank you Claire!",
        });
        assert.strictEqual(afterDelete, "NotShown");
      }).pipe(Effect.scoped),
  );
});
