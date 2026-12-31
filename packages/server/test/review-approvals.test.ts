import { describe, expect, it } from "@effect/vitest";
import { SignInCheckUnavailable } from "@peal/domain";
import { ApiKeyId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { OperationalStoreError, sha256Hex } from "../src/db/OperationalStore.ts";
import { describeReviewPost } from "../src/http/PublicVisitorRoutes.ts";
import {
  BatchCreated,
  decodeJson,
  makeReviewServer,
  PublicBatch,
  reviewWorkspaceId,
} from "./review-harness.ts";

const PostsView = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({ revision: Schema.optional(Schema.Int), status: Schema.String }),
  ),
});

const inDays = (days: number) =>
  DateTime.now.pipe(Effect.map((now) => DateTime.formatIso(DateTime.add(now, { days }))));

const untilViewsCaughtUp =
  <A>(done: (value: A) => boolean) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.repeat({
        schedule: Schedule.spaced("25 millis"),
        times: 40,
        while: (value) => !done(value),
      }),
    );

type ReviewServer = Effect.Success<ReturnType<typeof makeReviewServer>>;

const shareBatch = (server: ReviewServer, postIds: readonly string[]) =>
  Effect.gen(function* () {
    const response = yield* server.createBatch(postIds);
    expect(response.status).toBe(201);

    return yield* decodeJson(BatchCreated, response.text);
  });

const openBatch = (server: ReviewServer, token: string) =>
  Effect.gen(function* () {
    const response = yield* server.request(`/api/public/review/${token}`);
    expect(response.status).toBe(200);
    const batch = yield* decodeJson(PublicBatch, response.text);

    return new Map(batch.posts.map((post) => [post.postId, post.contentDigest ?? ""]));
  });

const decide = (
  server: ReviewServer,
  {
    contentDigest,
    decision = "approved",
    postId,
    token,
  }: {
    readonly contentDigest: string;
    readonly decision?: "approved" | "changesRequested";
    readonly postId: string;
    readonly token: string;
  },
) =>
  server.request(`/api/public/review/${token}/decisions`, {
    body: { contentDigest, decision, postId, reviewerName: "Client" },
  });

const readPosts = (server: ReviewServer, done: (posts: typeof PostsView.Type.posts) => boolean) =>
  Effect.gen(function* () {
    const response = yield* server.request(
      `/v1/WorkspacePosts/${reviewWorkspaceId}`,
      undefined,
      "owner_token",
    );
    expect(response.status).toBe(200);

    // The view is null until it has caught up with the first post.
    return (yield* decodeJson(Schema.NullOr(PostsView), response.text))?.posts ?? {};
  }).pipe(untilViewsCaughtUp(done));

describe("review approvals are tied to the content that was reviewed", () => {
  it.live("refuses a public approval when the post changed after the page was loaded", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Reviewed copy" });
      yield* server.createPost("post_b", { text: "Second copy" });
      const batch = yield* shareBatch(server, ["post_a", "post_b"]);
      const seen = yield* openBatch(server, batch.token);

      expect((yield* server.updatePost("post_a", "Swapped copy")).status).toBe(200);

      const stale = yield* decide(server, {
        contentDigest: seen.get("post_a") ?? "",
        postId: "post_a",
        token: batch.token,
      });
      expect({ status: stale.status, text: stale.text }).toMatchObject({ status: 409 });

      // Other posts of the same batch are unaffected, and the new version can be approved.
      expect(
        (yield* decide(server, {
          contentDigest: seen.get("post_b") ?? "",
          postId: "post_b",
          token: batch.token,
        })).status,
      ).toBe(200);
      const reloaded = yield* openBatch(server, batch.token);
      expect(
        (yield* decide(server, {
          contentDigest: reloaded.get("post_a") ?? "",
          postId: "post_a",
          token: batch.token,
        })).status,
      ).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("asks for the same decision again when the domain couldn't check the link", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Reviewed copy" });
      const batch = yield* shareBatch(server, ["post_a"]);
      const digest = (yield* openBatch(server, batch.token)).get("post_a") ?? "";

      const { RecordReviewDecision } = server.peal;
      Object.assign(server.peal, {
        RecordReviewDecision: () =>
          Effect.fail(new SignInCheckUnavailable({ reason: "synthetic outage" })),
      });
      expect(
        (yield* decide(server, { contentDigest: digest, postId: "post_a", token: batch.token }))
          .status,
      ).toBe(503);
      Object.assign(server.peal, { RecordReviewDecision });
      expect(
        (yield* decide(server, { contentDigest: digest, postId: "post_a", token: batch.token }))
          .status,
      ).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("asks again about a post that changed after its answer, even once all are answered", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Reviewed copy" });
      yield* server.createPost("post_b", { text: "Second copy" });
      const batch = yield* shareBatch(server, ["post_a", "post_b"]);
      const answerCurrent = (postId: string, decision?: "changesRequested") =>
        Effect.gen(function* () {
          const page = yield* openBatch(server, batch.token);

          return yield* decide(server, {
            contentDigest: page.get(postId) ?? "",
            ...(decision !== undefined ? { decision } : {}),
            postId,
            token: batch.token,
          });
          // The page can lag a moment behind an edit.
        }).pipe(untilViewsCaughtUp((response) => response.status !== 409));

      expect((yield* answerCurrent("post_a")).status).toBe(200);
      yield* server.updatePost("post_a", "Changed after the approval");
      // This answer completes the batch, although the first one is for an older version.
      expect((yield* answerCurrent("post_b")).status).toBe(200);
      const again = yield* answerCurrent("post_a");
      expect({ status: again.status, text: again.text }).toMatchObject({ status: 200 });

      // Every post now has an answer for its current version. Sending that answer again is fine, as
      // a second click does, and changing it is not.
      expect((yield* answerCurrent("post_a")).status).toBe(200);
      const closed = yield* answerCurrent("post_a", "changesRequested");
      expect(closed.status).toBe(400);
      expect(closed.text).toContain("Every post in this review has an answer");

      yield* server.updatePost("post_b", "Changed after everything was approved");
      expect((yield* answerCurrent("post_b")).status).toBe(200);
      const answered = '"answeredRevisions":{"post_a":1,"post_b":1}';
      const view = yield* server
        .request(`/v1/WorkspaceReviews/${reviewWorkspaceId}`, undefined, "owner_token")
        .pipe(untilViewsCaughtUp((response) => response.text.includes(answered)));
      expect(view.text).toContain(answered);

      yield* server.updatePost("post_a", "Changed once more");
      yield* server.v1("RevokeReviewBatch", {
        input: {
          reviewBatchId: batch.reviewBatchId,
          workspaceId: reviewWorkspaceId,
        },
        token: "owner_token",
      });
      expect((yield* server.request(`/api/public/review/${batch.token}`)).status).toBe(404);
    }).pipe(Effect.scoped),
  );

  it.live("asks only for the media that some account publishes", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({ uncheckedMedia: true });
      const target = (name: string, own: boolean) => ({
        platform: "linkedin",
        socialAccountId: `sa_${name}`,
        targetId: `tgt_${name}`,
        ...(own ? { overrideParts: [{ mediaIds: [], text: "Own text only" }] } : {}),
      });
      const create = (postId: string, targets: readonly Schema.Json[]) =>
        server.v1("CreatePost", {
          input: {
            idempotencyKey: `idem_${postId}`,
            parts: [{ mediaIds: ["med_gone"], text: "Shared copy" }],
            postId,
            targets,
            workspaceId: reviewWorkspaceId,
          },
          token: "owner_token",
        });
      yield* create("post_own", [target("own", true)]);
      yield* create("post_mixed", [target("mixed", true), target("shared", false)]);
      const batch = yield* shareBatch(server, ["post_own", "post_mixed"]);
      const seen = yield* openBatch(server, batch.token);

      const shared = yield* decide(server, {
        contentDigest: seen.get("post_mixed") ?? "",
        postId: "post_mixed",
        token: batch.token,
      });
      expect(shared.status).toBe(409);
      expect(shared.text).toContain("MEDIA_MISSING");
      expect(
        (yield* decide(server, {
          contentDigest: seen.get("post_own") ?? "",
          postId: "post_own",
          token: batch.token,
        })).status,
      ).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("refuses a public decision that carries no content digest", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Reviewed copy" });
      const batch = yield* shareBatch(server, ["post_a"]);
      const response = yield* server.request(`/api/public/review/${batch.token}/decisions`, {
        body: { decision: "approved", postId: "post_a", reviewerName: "Client" },
      });
      expect(response.status).toBe(400);
    }).pipe(Effect.scoped),
  );

  it.live("refuses a name or a comment that is far longer than anyone writes", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Reviewed copy" });
      const batch = yield* shareBatch(server, ["post_a"]);
      const digests = yield* openBatch(server, batch.token);
      const answer = {
        contentDigest: digests.get("post_a") ?? "",
        decision: "approved",
        postId: "post_a",
        reviewerName: "Client",
      };
      for (const field of [{ comment: "a".repeat(5001) }, { reviewerName: "a".repeat(321) }]) {
        const refused = yield* server.request(`/api/public/review/${batch.token}/decisions`, {
          body: { ...answer, ...field },
        });
        expect(refused.status).toBe(400);
      }

      expect(
        (yield* decide(server, {
          contentDigest: answer.contentDigest,
          postId: "post_a",
          token: batch.token,
        })).status,
      ).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("offers no approval for a post that does not exist yet", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      const response = yield* server.v1("CreateReviewBatch", {
        input: {
          expiresAt: yield* inDays(7),
          postIds: ["post_later"],
          reviewBatchId: "rvb_later",
          title: "Coming soon",
          workspaceId: reviewWorkspaceId,
        },
        token: "agent_token",
      });
      expect(response.status).toBe(200);
      const token = /\/review\/(rev_[0-9a-f]{40})/u.exec(response.text)?.[1] ?? "";

      const blankPage = yield* openBatch(server, token);
      expect(blankPage.get("post_later")).toBe("");

      // Not even with the digest a text-only first revision will have.
      const firstDigest = yield* sha256Hex(JSON.stringify(["post_later", 0, []]));
      expect(
        (yield* decide(server, { contentDigest: firstDigest, postId: "post_later", token })).status,
      ).toBe(409);

      yield* server.createPost("post_later", { text: "Never shown on the blank page" });
      const loaded = yield* openBatch(server, token);
      expect(loaded.get("post_later")).toBe(firstDigest);
      expect(
        (yield* decide(server, { contentDigest: firstDigest, postId: "post_later", token })).status,
      ).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("refuses a public approval when a media file was replaced or is missing", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({ uncheckedMedia: true });
      const asset = {
        byteSize: 10,
        contentType: "image/png",
        createdAtIso: "2026-12-01T00:00:00.000Z",
        fileName: "hero.png",
        mediaAssetId: "med_a",
        objectKey: `workspaces/${reviewWorkspaceId}/media/med_a/hero.png`,
        publicUrl: "https://media.peal.example/hero.png",
        workspaceId: reviewWorkspaceId,
      };
      yield* server.store.saveMediaAsset(asset);
      yield* server.createPost("post_a", { mediaIds: ["med_a"], text: "With media" });
      yield* server.createPost("post_missing", {
        mediaIds: ["med_missing"],
        text: "With missing media",
      });
      const batch = yield* shareBatch(server, ["post_a", "post_missing"]);
      const seen = yield* openBatch(server, batch.token);

      // An id never takes another file, so a row only changes in the database itself, or is deleted.
      const replaced = yield* server.store.saveMediaAsset({
        ...asset,
        byteSize: 99,
        objectKey: `workspaces/${reviewWorkspaceId}/media/med_a/other.png`,
      });
      expect(replaced).toBe("exists");
      const approveSeen = decide(server, {
        contentDigest: seen.get("post_a") ?? "",
        postId: "post_a",
        token: batch.token,
      });
      const { getMediaAsset, listMediaAssetsByIds } = server.store;
      Object.assign(server.store, {
        getMediaAsset: (...args: Parameters<typeof getMediaAsset>) =>
          Effect.map(getMediaAsset(...args), (file) => file && { ...file, byteSize: 99 }),
        listMediaAssetsByIds: (...args: Parameters<typeof listMediaAssetsByIds>) =>
          Effect.map(listMediaAssetsByIds(...args), (files) =>
            files.map((file) => ({ ...file, byteSize: 99 })),
          ),
      });
      expect((yield* approveSeen).status).toBe(409);
      Object.assign(server.store, { getMediaAsset, listMediaAssetsByIds });
      yield* server.store.deleteMediaAsset(reviewWorkspaceId, "med_a");
      expect((yield* approveSeen).status).toBe(409);
      expect(
        (yield* decide(server, {
          contentDigest: seen.get("post_missing") ?? "",
          postId: "post_missing",
          token: batch.token,
        })).status,
      ).toBe(409);
    }).pipe(Effect.scoped),
  );

  it.live("takes an approval of media kept in private storage", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({
        config: {
          s3AccessKeyId: Option.some(Redacted.make("AKIA_TEST_ACCESS_KEY")),
          s3Bucket: "peal-test-media",
          s3Endpoint: Option.some("https://s3.peal.example"),
          s3PublicBaseUrl: Option.none(),
          s3SecretAccessKey: Option.some(Redacted.make("synthetic-secret-access-key")),
        },
      });
      yield* server.store.saveMediaAsset({
        byteSize: 10,
        contentType: "image/png",
        createdAtIso: "2026-12-01T00:00:00.000Z",
        fileName: "hero.png",
        mediaAssetId: "med_private",
        objectKey: `workspaces/${reviewWorkspaceId}/media/med_private/hero.png`,
        publicUrl: "https://api.peal.example/api/media/view",
        workspaceId: reviewWorkspaceId,
      });
      expect(
        (yield* server.createPost("post_a", { mediaIds: ["med_private"], text: "With media" }))
          .status,
      ).toBe(200);
      const batch = yield* shareBatch(server, ["post_a"]);
      const seen = yield* openBatch(server, batch.token);

      const approved = yield* decide(server, {
        contentDigest: seen.get("post_a") ?? "",
        postId: "post_a",
        token: batch.token,
      });
      expect({ status: approved.status, text: approved.text }).toMatchObject({ status: 200 });
    }).pipe(Effect.scoped),
  );

  it.live("lists the revision of a post that was never edited, and approves with it", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "First copy" });
      yield* server.createPost("post_b", { text: "Second copy" });
      const posts = yield* readPosts(server, (listed) => listed["post_b"] !== undefined);
      expect(posts).toMatchObject({ post_a: { revision: 0 }, post_b: { revision: 0 } });

      const reviewed = yield* server.v1("ReviewPost", {
        input: {
          comment: null,
          decision: "approved",
          postId: "post_a",
          reviewerName: "Owner",
          revision: posts["post_a"]?.revision ?? null,
          workspaceId: reviewWorkspaceId,
        },
        token: "owner_token",
      });
      expect({ status: reviewed.status, text: reviewed.text }).toMatchObject({ status: 200 });

      const approved = yield* server.request(
        "/v1/posts/post_b/approve",
        {
          body: { revision: posts["post_b"]?.revision ?? null },
          headers: { "x-peal-workspace-id": reviewWorkspaceId },
        },
        "owner_token",
      );
      expect({ status: approved.status, text: approved.text }).toMatchObject({ status: 200 });
    }).pipe(Effect.scoped),
  );

  it.live("refuses an in-app approval of an older revision", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Reviewed copy" });
      yield* server.v1("SubmitPostForReview", {
        input: {
          postId: "post_a",
          workspaceId: reviewWorkspaceId,
        },
        token: "agent_token",
      });
      yield* server.updatePost("post_a", "Swapped copy");

      const approve = (revision: number) =>
        server.v1("ReviewPost", {
          input: {
            comment: null,
            decision: "approved",
            postId: "post_a",
            reviewerName: "Owner",
            revision,
            workspaceId: reviewWorkspaceId,
          },
          token: "owner_token",
        });

      expect((yield* approve(0)).status).toBe(409);
      const posts = yield* readPosts(server, (listed) => listed["post_a"]?.revision === 1);
      expect(posts["post_a"]).toEqual({
        revision: 1,
        status: "inReview",
      });
      expect((yield* approve(1)).status).toBe(200);

      // The dedicated approve endpoint follows the same rule.
      yield* server.updatePost("post_a", "Swapped again");
      const restApprove = (revision: number) =>
        server.request(
          "/v1/posts/post_a/approve",
          { body: { revision }, headers: { "x-peal-workspace-id": reviewWorkspaceId } },
          "owner_token",
        );
      expect((yield* restApprove(1)).status).toBe(409);
      expect((yield* restApprove(2)).status).toBe(200);
    }).pipe(Effect.scoped),
  );
});

describe("review links are issued by the server", () => {
  const ReplyWithUrl = Schema.Struct({ reply: Schema.Struct({ reviewUrl: Schema.String }) });

  it.live("ignores a token digest chosen by the caller on /v1", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Private draft" });
      const chosenToken = "rev_token_chosen_by_someone_else";
      const response = yield* server.v1("CreateReviewBatch", {
        input: {
          expiresAt: yield* inDays(7),
          postIds: ["post_a"],
          reviewBatchId: "rvb_chosen",
          title: "Chosen token",
          tokenDigest: yield* sha256Hex(chosenToken),
          workspaceId: reviewWorkspaceId,
        },
        token: "agent_token",
      });
      expect(response.status).toBe(200);
      expect((yield* server.request(`/api/public/review/${chosenToken}`)).status).toBe(404);

      const { reply } = yield* decodeJson(ReplyWithUrl, response.text);
      expect(reply.reviewUrl).toMatch(/^https:\/\/app\.peal\.example\/review\/rev_[0-9a-f]{40}$/u);
      const issued = reply.reviewUrl.split("/review/")[1] ?? "";
      expect((yield* server.request(`/api/public/review/${issued}`)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("refuses links that outlive the maximum lifetime", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Private draft" });
      const create = (reviewBatchId: string, expiresAt: string) =>
        server.v1("CreateReviewBatch", {
          input: {
            expiresAt,
            postIds: ["post_a"],
            reviewBatchId,
            title: "Long lived",
            tokenDigest: "digest_long_lived",
            workspaceId: reviewWorkspaceId,
          },
          token: "agent_token",
        });
      const tooLate = yield* inDays(31);
      const past = yield* inDays(-1);
      expect((yield* create("rvb_long", tooLate)).status).toBe(400);
      expect((yield* create("rvb_past", past)).status).toBe(400);

      const connect = yield* server.v1("CreateConnectLink", {
        input: {
          allowedAdNetworks: [],
          allowedPlatforms: ["linkedin"],
          connectLinkId: "clk_long",
          expiresAt: yield* inDays(31),
          label: "Long lived",
          maxUses: 1,
          tokenDigest: "digest_long_connect",
          workspaceId: reviewWorkspaceId,
        },
        token: "owner_token",
      });
      expect(connect.status).toBe(400);
    }).pipe(Effect.scoped),
  );

  it.live("refuses a batch of posts that do not exist in the workspace", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      const response = yield* server.createBatch(["post_nowhere"], {
        recipientEmail: "someone@client.example",
      });
      expect(response.status).toBe(400);
      const sent = yield* server.mailer.getSentEmails;
      expect(sent).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});

describe("review links stay under the workspace's control", () => {
  it.live("hands the agent a link through MCP, and a repeated command never reopens it", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Private draft" });
      const expiresAt = yield* inDays(7);
      const create = (commandId: string) =>
        server.request(
          "/v1/CreateReviewBatch",
          {
            body: {
              commandId,
              input: {
                expiresAt,
                postIds: ["post_a"],
                reviewBatchId: "rvb_repeat",
                title: "Repeated",
                workspaceId: reviewWorkspaceId,
              },
            },
          },
          "agent_token",
        );
      const first = yield* create("cmd_repeat");
      expect(first.status).toBe(200);
      const token = /\/review\/(rev_[0-9a-f]{40})/u.exec(first.text)?.[1] ?? "";
      expect((yield* server.request(`/api/public/review/${token}`)).status).toBe(200);

      // A retry of the same command gets the same link back.
      expect((yield* create("cmd_repeat")).text).toContain(token);

      const revoked = yield* server.v1("RevokeReviewBatch", {
        input: {
          reviewBatchId: "rvb_repeat",
          workspaceId: reviewWorkspaceId,
        },
        token: "owner_token",
      });
      expect(revoked).toMatchObject({ status: 200 });
      expect((yield* server.request(`/api/public/review/${token}`)).status).toBe(404);
      yield* create("cmd_repeat");
      expect((yield* server.request(`/api/public/review/${token}`)).status).toBe(404);
    }).pipe(Effect.scoped),
  );

  it.live("never stores the link token itself", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Private draft" });
      const batch = yield* shareBatch(server, ["post_a"]);
      const view = yield* server
        .request(`/v1/WorkspaceReviews/${reviewWorkspaceId}`, undefined, "owner_token")
        .pipe(untilViewsCaughtUp((response) => response.text.includes(batch.reviewBatchId)));
      expect(view.status).toBe(200);
      expect(view.text).toContain(batch.reviewBatchId);
      expect(view.text).not.toContain(batch.token);
      const tokenHash = yield* sha256Hex(batch.token);
      const stored = yield* server.store.findVisitorTokenByHash(tokenHash);
      expect(stored?.resourceId).toBe(batch.reviewBatchId);
      expect(JSON.stringify(stored)).not.toContain(batch.token);
    }).pipe(Effect.scoped),
  );
});

describe("what a review page tells about an account", () => {
  it("is only what is listed as public, also when a post holds more", () => {
    const target = {
      firstComment: "First!",
      internalNote: "Only for the workspace",
      options: { platform: "linkedin" as const },
      overrideParts: [{ mediaIds: [], text: "For this account" }],
      permalink: "https://network.example/1",
      platform: "linkedin" as const,
      socialAccountId: SocialAccountId.make("soc_public"),
      status: "published" as const,
      targetId: PostTargetId.make("tgt_public"),
    };
    const { internalNote, ...shown } = target;
    const described = describeReviewPost(
      {
        partCount: 1,
        previewText: "Copy",
        revision: 0,
        scheduledAt: null,
        status: "published",
        targetCount: 1,
        targets: [target],
      },
      undefined,
    );

    expect(described.targets).toEqual([shown]);
    expect(JSON.stringify(described)).not.toContain(internalNote);
  });
});

describe("the size of a review page", () => {
  const PageMedia = Schema.Struct({
    media: Schema.Array(Schema.Struct({ fileName: Schema.String, id: Schema.String })),
    posts: Schema.Array(
      Schema.Struct({ media: Schema.Array(Schema.Struct({ id: Schema.String })) }),
    ),
  });
  const storeFiles = (server: ReviewServer, count: number, fileName: string) =>
    Effect.forEach(
      Array.from({ length: count }, (_, index) => `med_${String(index)}`),
      (mediaAssetId) =>
        server.store
          .saveMediaAsset({
            byteSize: 1,
            contentType: "image/png",
            createdAtIso: "2026-12-01T00:00:00.000Z",
            fileName,
            mediaAssetId,
            objectKey: `workspaces/${reviewWorkspaceId}/media/${mediaAssetId}/a.png`,
            publicUrl: `/api/media/local/${reviewWorkspaceId}/${mediaAssetId}`,
            workspaceId: reviewWorkspaceId,
          })
          .pipe(Effect.as(mediaAssetId)),
      { concurrency: 1 },
    );

  it.live("grows with the files, not with every post that uses them", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({ uncheckedMedia: true });
      // Names this long could be saved before uploads limited them.
      const files = yield* storeFiles(server, 30, "n".repeat(20_000));
      const postIds = Array.from({ length: 40 }, (_, index) => `post_${String(index)}`);
      yield* Effect.forEach(
        postIds,
        (id) => server.createPost(id, { mediaIds: files, text: "Shared files" }),
        {
          concurrency: 1,
        },
      );
      yield* readPosts(server, (posts) => Object.keys(posts).length === postIds.length);
      const { token } = yield* shareBatch(server, postIds);

      const response = yield* server.request(`/api/public/review/${token}`);
      expect(response.status).toBe(200);
      expect(response.text.length).toBeLessThan(400_000);
      const page = yield* decodeJson(PageMedia, response.text);
      expect(page.media).toHaveLength(files.length);
      expect(page.media[0]?.fileName).toHaveLength(256);
      expect(page.posts.map((post) => post.media.length)).toEqual(postIds.map(() => files.length));
    }).pipe(Effect.scoped),
  );

  it.live("is refused when it would show thousands of files", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({ uncheckedMedia: true });
      const postIds = Array.from({ length: 60 }, (_, index) => `post_${String(index)}`);
      yield* Effect.forEach(
        postIds,
        (id) =>
          server.createPost(id, {
            mediaIds: Array.from({ length: 35 }, (_, index) => `med_${id}_${String(index)}`),
            text: "Many files",
          }),
        { concurrency: 1 },
      );
      yield* readPosts(server, (posts) => Object.keys(posts).length === postIds.length);
      const { token } = yield* shareBatch(server, postIds);

      const response = yield* server.request(`/api/public/review/${token}`);
      expect(response).toMatchObject({ status: 413 });
      expect(response.text).toContain("REVIEW_TOO_LARGE");
    }).pipe(Effect.scoped),
  );

  it.live("doesn't take a file name longer than a file can have", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      const presign = (filename: string) =>
        server.request(
          "/api/media/presign",
          {
            body: { byteSize: 1, filename, mimeType: "image/png", workspaceId: reviewWorkspaceId },
          },
          "owner_token",
        );
      expect((yield* presign(`${"n".repeat(252)}.png`)).status).toBe(200);
      expect((yield* presign(`${"n".repeat(253)}.png`)).status).toBe(400);
    }).pipe(Effect.scoped),
  );

  it.live("loads all distinct media files on a review page in one batched store lookup", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({ uncheckedMedia: true });
      const files = yield* storeFiles(server, 6, "hero.png");
      yield* server.createPost("post_batch_1", { mediaIds: files.slice(0, 4), text: "First post" });
      yield* server.createPost("post_batch_2", {
        mediaIds: files.slice(2, 6),
        text: "Second post",
      });
      yield* readPosts(
        server,
        (posts) => posts["post_batch_1"] !== undefined && posts["post_batch_2"] !== undefined,
      );
      const { token } = yield* shareBatch(server, ["post_batch_1", "post_batch_2"]);

      let singleLookups = 0;
      let batchLookups = 0;
      const originalGet = server.store.getMediaAsset;
      const originalListByIds = server.store.listMediaAssetsByIds;
      Object.assign(server.store, {
        getMediaAsset: (...args: Parameters<typeof originalGet>) => {
          singleLookups += 1;
          return originalGet(...args);
        },
        listMediaAssetsByIds: (...args: Parameters<typeof originalListByIds>) => {
          batchLookups += 1;
          return originalListByIds(...args);
        },
      });

      const response = yield* server.request(`/api/public/review/${token}`);
      expect(response.status).toBe(200);
      const page = yield* decodeJson(PageMedia, response.text);
      expect(page.media.map((item) => item.id)).toEqual(files);
      expect(singleLookups).toBe(0);
      expect(batchLookups).toBe(1);

      // Decision check also batches media lookup for the post's files.
      singleLookups = 0;
      batchLookups = 0;
      const parsed = yield* decodeJson(PublicBatch, response.text);
      const digest =
        parsed.posts.find((post) => post.postId === "post_batch_1")?.contentDigest ?? "";
      const decided = yield* decide(server, {
        contentDigest: digest,
        postId: "post_batch_1",
        token,
      });
      expect(decided.status).toBe(200);
      expect(singleLookups).toBe(0);
      expect(batchLookups).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.live(
    "chunks batched review media lookups above 500 distinct files and tolerates store errors",
    () =>
      Effect.gen(function* () {
        const server = yield* makeReviewServer({ uncheckedMedia: true });
        const files = yield* storeFiles(server, 501, "hero.png");
        const postIds: string[] = [];
        for (let index = 0; index < files.length; index += 30) {
          const postId = `post_chunk_${String(index)}`;
          postIds.push(postId);
          yield* server.createPost(postId, {
            mediaIds: files.slice(index, index + 30),
            text: "Chunked files",
          });
        }
        yield* readPosts(server, (posts) => Object.keys(posts).length === postIds.length);
        const { token } = yield* shareBatch(server, postIds);

        let singleLookups = 0;
        const chunkSizes: number[] = [];
        const originalGet = server.store.getMediaAsset;
        const originalListByIds = server.store.listMediaAssetsByIds;
        Object.assign(server.store, {
          getMediaAsset: (...args: Parameters<typeof originalGet>) => {
            singleLookups += 1;
            return originalGet(...args);
          },
          listMediaAssetsByIds: (workspaceId: string, mediaAssetIds: readonly string[]) => {
            chunkSizes.push(mediaAssetIds.length);
            return originalListByIds(workspaceId, mediaAssetIds);
          },
        });

        const response = yield* server.request(`/api/public/review/${token}`);
        expect(response.status).toBe(200);
        const page = yield* decodeJson(PageMedia, response.text);
        expect(page.media).toHaveLength(501);
        expect(singleLookups).toBe(0);
        expect(chunkSizes).toEqual([500, 1]);

        Object.assign(server.store, {
          listMediaAssetsByIds: () =>
            Effect.fail(new OperationalStoreError({ reason: "store unavailable" })),
        });
        const degraded = yield* server.request(`/api/public/review/${token}`);
        expect(degraded.status).toBe(200);
        const degradedPage = yield* decodeJson(PageMedia, degraded.text);
        expect(degradedPage.media).toEqual([]);
        Object.assign(server.store, {
          getMediaAsset: originalGet,
          listMediaAssetsByIds: originalListByIds,
        });
      }).pipe(Effect.scoped),
  );
});

describe("owner readback, public reload decisions, re-copy URL and owner decision emails", () => {
  const ReviewDecisionDetail = Schema.Struct({
    comment: Schema.NullOr(Schema.String),
    decidedAt: Schema.String,
    decision: Schema.Literals(["approved", "changesRequested"]),
    postId: Schema.String,
    reviewerName: Schema.String,
    revision: Schema.Int,
  });

  const PublicBatchWithDecisions = Schema.Struct({
    decisions: Schema.Record(Schema.String, ReviewDecisionDetail),
    posts: Schema.Array(
      Schema.Struct({
        contentDigest: Schema.optional(Schema.String),
        postId: Schema.String,
      }),
    ),
    reviewBatchId: Schema.String,
  });

  const OwnerReviewBatchDetail = Schema.Struct({
    approvedCount: Schema.Int,
    changesRequestedCount: Schema.Int,
    createdAt: Schema.NullOr(Schema.String),
    decidedCount: Schema.Int,
    decisions: Schema.Record(Schema.String, ReviewDecisionDetail),
    expiresAt: Schema.String,
    postCount: Schema.Int,
    postIds: Schema.Array(Schema.String),
    reviewBatchId: Schema.String,
    reviewUrl: Schema.NullOr(Schema.String),
    revoked: Schema.Boolean,
    status: Schema.Literals(["open", "completed", "revoked"]),
    title: Schema.String,
    workspaceId: Schema.String,
  });

  const WorkspaceReviewsSnapshot = Schema.Struct({
    batches: Schema.Record(
      Schema.String,
      Schema.Struct({
        approvedCount: Schema.optional(Schema.Int),
        changesRequestedCount: Schema.optional(Schema.Int),
        createdAt: Schema.optional(Schema.String),
        decidedCount: Schema.Int,
        decisions: Schema.optional(
          Schema.Record(
            Schema.String,
            Schema.Struct({
              commentPreview: Schema.NullOr(Schema.String),
              commentTruncated: Schema.optional(Schema.Boolean),
              decidedAt: Schema.String,
              decision: Schema.Literals(["approved", "changesRequested"]),
              reviewerName: Schema.String,
              revision: Schema.optional(Schema.Int),
            }),
          ),
        ),
        postCount: Schema.Int,
        postIds: Schema.optional(Schema.Array(Schema.String)),
        status: Schema.String,
        title: Schema.String,
      }),
    ),
  });

  it.live(
    "returns saved decisions on reload, bounded WorkspaceReviews, full owner readback with working reviewUrl, accurate revision counts, and idempotent owner emails",
    () =>
      Effect.gen(function* () {
        const server = yield* makeReviewServer();
        yield* server.createPost("post_a", { text: "Launch announcement copy" });
        yield* server.createPost("post_b", { text: "Follow-up thread copy" });

        const otherWorkspaceId = WorkspaceId.make("ws_other_review");
        yield* server.auth.registerSession({
          email: "outsider@other.example",
          role: "owner",
          secondFactor: true,
          token: "outsider_token",
          userId: UserId.make("usr_outsider"),
          workspaceId: otherWorkspaceId,
        });
        yield* server.auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_read_only"),
          revoked: false,
          role: "editor",
          scopes: ["workspace:read"],
          secret: "readonly_key_token",
          userId: UserId.make("usr_editor_ro"),
          workspaceId: reviewWorkspaceId,
        });

        const batch = yield* shareBatch(server, ["post_a", "post_b"]);
        const initialPage = yield* server.request(`/api/public/review/${batch.token}`);
        expect(initialPage.status).toBe(200);
        const parsedInitial = yield* decodeJson(PublicBatchWithDecisions, initialPage.text);
        expect(parsedInitial.decisions).toEqual({});

        const digestA =
          parsedInitial.posts.find((post) => post.postId === "post_a")?.contentDigest ?? "";
        const longFeedback = `Swap hero image to v2 <script>alert(1)</script> https://evil.example/phish ${"detail ".repeat(40)}`;

        // 1. Visitor submits changesRequested with long feedback and hostile markup.
        const firstSubmission = yield* server.request(
          `/api/public/review/${batch.token}/decisions`,
          {
            body: {
              comment: longFeedback,
              contentDigest: digestA,
              decision: "changesRequested",
              postId: "post_a",
              reviewerName: "<b>Claire Client</b>",
            },
          },
        );
        expect(firstSubmission.status).toBe(200);

        // Submitting the identical decision a second time must be idempotent (no duplicate email).
        const duplicateSubmission = yield* server.request(
          `/api/public/review/${batch.token}/decisions`,
          {
            body: {
              comment: longFeedback,
              contentDigest: digestA,
              decision: "changesRequested",
              postId: "post_a",
              reviewerName: "<b>Claire Client</b>",
            },
          },
        );
        expect(duplicateSubmission.status).toBe(200);

        // 2. Reloading GET /api/public/review/:token returns the saved decision and comment.
        const reloadedPage = yield* server.request(`/api/public/review/${batch.token}`);
        expect(reloadedPage.status).toBe(200);
        const parsedReload = yield* decodeJson(PublicBatchWithDecisions, reloadedPage.text);
        expect(parsedReload.decisions["post_a"]).toMatchObject({
          comment: longFeedback,
          decision: "changesRequested",
          postId: "post_a",
          reviewerName: "<b>Claire Client</b>",
          revision: 0,
        });
        expect(parsedReload.decisions["post_b"]).toBeUndefined();

        // 3. GET /v1/WorkspaceReviews/:wsId exposes bounded decisions, counts, and postIds.
        const viewResponse = yield* server
          .request(`/v1/WorkspaceReviews/${reviewWorkspaceId}`, undefined, "owner_token")
          .pipe(
            untilViewsCaughtUp(
              (response) =>
                response.status === 200 &&
                response.text.includes('"changesRequestedCount":1') &&
                response.text.includes("Swap hero image to v2"),
            ),
          );
        const view = yield* decodeJson(WorkspaceReviewsSnapshot, viewResponse.text);
        const projectedBatch = view.batches[batch.reviewBatchId];
        expect(projectedBatch).toBeDefined();
        expect(projectedBatch?.approvedCount).toBe(0);
        expect(projectedBatch?.changesRequestedCount).toBe(1);
        expect(projectedBatch?.decidedCount).toBe(1);
        expect(projectedBatch?.postIds).toEqual(["post_a", "post_b"]);
        expect(projectedBatch?.createdAt).toBeDefined();
        expect(projectedBatch?.decisions?.["post_a"]?.commentPreview).toHaveLength(240);
        expect(projectedBatch?.decisions?.["post_a"]?.commentTruncated).toBe(true);
        expect(projectedBatch?.decisions?.["post_a"]?.decision).toBe("changesRequested");

        // 4. Tier-2 GET /api/workspaces/:wsId/review-batches/:batchId authorization + readback.
        const detailPath = `/api/workspaces/${reviewWorkspaceId}/review-batches/${batch.reviewBatchId}`;
        expect((yield* server.request(detailPath)).status).toBe(401);
        expect((yield* server.request(detailPath, undefined, "outsider_token")).status).toBe(403);
        expect(
          (yield* server.request(
            `/api/workspaces/${otherWorkspaceId}/review-batches/${batch.reviewBatchId}`,
            undefined,
            "outsider_token",
          )).status,
        ).toBe(404);

        // Read-only viewer gets full decisions, but reviewUrl is null (requires workspace:write).
        const readOnlyDetailResponse = yield* server.request(
          detailPath,
          undefined,
          "readonly_key_token",
        );
        expect(readOnlyDetailResponse.status).toBe(200);
        const readOnlyDetail = yield* decodeJson(
          OwnerReviewBatchDetail,
          readOnlyDetailResponse.text,
        );
        expect(readOnlyDetail.decisions["post_a"]?.comment).toBe(longFeedback);
        expect(readOnlyDetail.reviewUrl).toBeNull();

        // Owner gets full untruncated comment + working re-derived reviewUrl (non-cacheable).
        const ownerDetailResponse = yield* server.request(detailPath, undefined, "owner_token");
        expect(ownerDetailResponse.status).toBe(200);
        expect(ownerDetailResponse.headers.get("cache-control")).toBe("no-store");
        const ownerDetail = yield* decodeJson(OwnerReviewBatchDetail, ownerDetailResponse.text);
        expect(ownerDetail).toMatchObject({
          approvedCount: 0,
          changesRequestedCount: 1,
          decidedCount: 1,
          postCount: 2,
          postIds: ["post_a", "post_b"],
          reviewBatchId: batch.reviewBatchId,
          revoked: false,
          status: "open",
          workspaceId: reviewWorkspaceId,
        });
        expect(ownerDetail.createdAt).not.toBeNull();
        expect(ownerDetail.decisions["post_a"]?.comment).toBe(longFeedback);
        expect(ownerDetail.reviewUrl).toBe(`https://app.peal.example/review/${batch.token}`);
        const derivedToken = ownerDetail.reviewUrl?.split("/review/")[1] ?? "";
        expect((yield* server.request(`/api/public/review/${derivedToken}`)).status).toBe(200);

        // 5. Owner received exactly one reviewDecisionRecorded email with escaped feedback.
        const sentAfterFirst = (yield* server.mailer.getSentEmails).filter(
          (mail) => mail.email.kind === "reviewDecisionRecorded",
        );
        expect(sentAfterFirst).toHaveLength(1);
        const [firstMail] = sentAfterFirst;
        expect(firstMail?.rendered.html).not.toContain("<script>");
        expect(firstMail?.rendered.html).not.toContain("<b>Claire Client</b>");
        expect(`${firstMail?.rendered.html ?? ""}${firstMail?.rendered.text ?? ""}`).not.toContain(
          "evil.example",
        );
        expect(firstMail?.rendered.text).toContain("Swap hero image to v2");
        expect(firstMail?.rendered.text).toContain("Changes requested");

        // 6. Revising post_a from changesRequested -> approved keeps approvedCount=1, changesRequestedCount=0.
        const revisedSubmission = yield* server.request(
          `/api/public/review/${batch.token}/decisions`,
          {
            body: {
              comment: "Approved after review",
              contentDigest: digestA,
              decision: "approved",
              postId: "post_a",
              reviewerName: "Claire Client",
            },
          },
        );
        expect(revisedSubmission.status).toBe(200);

        const viewAfterRevisionResponse = yield* server
          .request(`/v1/WorkspaceReviews/${reviewWorkspaceId}`, undefined, "owner_token")
          .pipe(
            untilViewsCaughtUp(
              (response) =>
                response.status === 200 &&
                response.text.includes('"approvedCount":1') &&
                response.text.includes('"changesRequestedCount":0'),
            ),
          );
        const viewAfterRevision = yield* decodeJson(
          WorkspaceReviewsSnapshot,
          viewAfterRevisionResponse.text,
        );
        expect(viewAfterRevision.batches[batch.reviewBatchId]).toMatchObject({
          approvedCount: 1,
          changesRequestedCount: 0,
          decidedCount: 1,
        });
        expect(viewAfterRevision.batches[batch.reviewBatchId]?.decisions?.["post_a"]).toMatchObject(
          {
            commentPreview: "Approved after review",
            decision: "approved",
            reviewerName: "Claire Client",
            revision: 0,
          },
        );

        const ownerAfterRevision = yield* decodeJson(
          OwnerReviewBatchDetail,
          (yield* server.request(detailPath, undefined, "owner_token")).text,
        );
        expect(ownerAfterRevision.approvedCount).toBe(1);
        expect(ownerAfterRevision.changesRequestedCount).toBe(0);
        expect(ownerAfterRevision.decidedCount).toBe(1);

        // 6b. An internal owner recording a decision (tokenDigest: null) does NOT send a client email.
        const emailsBeforeOwnerDecision = (yield* server.mailer.getSentEmails).length;
        const internalDecisionResponse = yield* server.v1("RecordReviewDecision", {
          input: {
            comment: "Internal sign-off",
            decision: "approved",
            postId: "post_b",
            reviewBatchId: batch.reviewBatchId,
            reviewerName: "Workspace Owner",
            revision: 0,
            tokenDigest: null,
          },
          token: "owner_token",
        });
        expect(internalDecisionResponse.status).toBe(200);
        expect((yield* server.mailer.getSentEmails).length).toBe(emailsBeforeOwnerDecision);

        // 7. Revoking the batch flips revoked=true and reviewUrl=null.
        const revokedResponse = yield* server.v1("RevokeReviewBatch", {
          input: {
            reviewBatchId: batch.reviewBatchId,
            workspaceId: reviewWorkspaceId,
          },
          token: "owner_token",
        });
        expect(revokedResponse.status).toBe(200);

        const ownerAfterRevoke = yield* decodeJson(
          OwnerReviewBatchDetail,
          (yield* server.request(detailPath, undefined, "owner_token")).text,
        );
        expect(ownerAfterRevoke.revoked).toBe(true);
        expect(ownerAfterRevoke.reviewUrl).toBeNull();
        expect((yield* server.request(`/api/public/review/${batch.token}`)).status).toBe(404);
      }).pipe(Effect.scoped),
  );
});
