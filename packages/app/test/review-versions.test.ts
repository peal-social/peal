import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { mapDomainPostsViewToSamplePosts } from "../src/api/DomainRpcClient.ts";
import type { PublicReviewBatchPayload } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  HydrateWorkspaceCommand,
  LoadPublicReviewCommand,
  ReviewPostCommand,
  SubmitPublicReviewDecisionCommand,
} from "../src/app/AppCommands.ts";
import { mapPublicReviewPayload } from "../src/app/handlers/shared.ts";
import { makeDefaultComposerDraft } from "../src/features/composer/ComposerView.ts";
import { PublishView } from "../src/features/publish/PublishView.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser, withLiveBrowser } from "./live-browser.ts";

const token = "tok_versions_12345";
const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const appLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_versions", "ws_northstar"),
  );

type PublicPost = PublicReviewBatchPayload["posts"][number];

const publicPost = (post: Partial<PublicPost>): PublicPost => ({
  contentDigest: "digest_1",
  media: [],
  partCount: 1,
  parts: [{ mediaIds: [], text: "Shared copy" }],
  postId: "post_1",
  previewText: "Shared copy",
  scheduledAt: null,
  status: "inReview",
  targetCount: post.targets?.length ?? 0,
  title: "Launch",
  ...post,
});

const publicBatch = (post: Partial<PublicPost>): PublicReviewBatchPayload => ({
  expiresAtIso: "2026-12-30T00:00:00.000Z",
  posts: [publicPost(post)],
  reviewBatchId: "rvb_1",
  title: "Client review",
  workspaceId: "ws_1",
});

const openReview = (post: Partial<PublicPost>) =>
  Effect.gen(function* () {
    const path = `/review/${token}`;
    yield* liveBrowser(path);
    const scene = yield* HtmlScene.make(App, {
      route: AppRoute.Review({ params: { token } }),
    }).pipe(Effect.provide(appLayer(path)));
    scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
    scene.resolve(LoadPublicReviewCommand.make({ token }), { data: publicBatch(post), ok: true });
    scene.type(HtmlLocator.role("textbox", { name: "Your name" }), "Dana");

    return scene;
  });

const target = (
  platform: NonNullable<PublicPost["targets"]>[number]["platform"],
  account: string,
  extra: Partial<NonNullable<PublicPost["targets"]>[number]> = {},
) => ({
  accountHandle: `@${account}`,
  platform,
  socialAccountId: `sa_${account}`,
  targetId: `tgt_${account}`,
  ...extra,
});

describe("reviewers see what every account publishes", () => {
  it.effect("shows the own version of each network and account on the review page", () =>
    Effect.gen(function* () {
      const scene = yield* openReview({
        media: [
          {
            contentType: "image/png",
            fileName: "threads.png",
            id: "med_1",
            publicUrl: "https://cdn.peal.example/threads.png",
          },
        ],
        targets: [
          target("bluesky", "shared"),
          target("linkedin", "li", { overrideParts: [{ mediaIds: [], text: "LinkedIn only" }] }),
          target("x", "x1", { overrideParts: [{ mediaIds: [], text: "First X account" }] }),
          target("x", "x2", { overrideParts: [{ mediaIds: [], text: "Second X account" }] }),
          target("threads", "th", {
            overrideParts: [{ mediaIds: ["med_1"], text: "Shared copy" }],
          }),
        ],
      });

      for (const text of [
        "Shared copy",
        "LinkedIn only",
        "First X account",
        "Second X account",
        "threads.png",
        "Goes to Bluesky · @shared",
        "Own version for LinkedIn · @li",
        "Own version for X · @x1",
        "Own version for X · @x2",
        "Own version for Threads · @th",
      ]) {
        scene.expect(Locator.text(text)).toExist();
      }
    }),
  );

  it.effect("groups accounts with the same version and says when nobody uses the shared text", () =>
    Effect.gen(function* () {
      const own = { overrideParts: [{ mediaIds: [], text: "Same everywhere" }] };
      const scene = yield* openReview({
        targets: [target("linkedin", "a", own), target("facebook", "b", own)],
      });
      scene.expect(Locator.text("Own version for LinkedIn · @a, Facebook · @b")).toExist();
      scene
        .expect(Locator.text("Not published as is: every account has its own version below"))
        .toExist();
    }),
  );

  it.effect("shows alt text of an own version and every publishing setting", () =>
    Effect.gen(function* () {
      const media = [
        {
          altText: "Shared description",
          contentType: "image/png",
          fileName: "hero.png",
          id: "med_1",
          publicUrl: "https://cdn.peal.example/hero.png",
        },
      ];
      const scene = yield* openReview({
        media,
        parts: [
          {
            altTextByMediaId: { med_1: "Shared description" },
            mediaIds: ["med_1"],
            text: "Shared copy",
          },
        ],
        targets: [
          target("youtube", "yt", {
            options: {
              futureSetting: { nested: "value" },
              madeForKids: false,
              platform: "youtube",
              privacy: "public",
              title: "A title only YouTube gets",
            },
          }),
          target("bluesky", "bs", {
            overrideParts: [
              {
                altTextByMediaId: { med_1: "Another description" },
                mediaIds: ["med_1"],
                text: "Shared copy",
              },
            ],
          }),
        ],
      });

      for (const text of [
        "Settings for YouTube · @yt",
        "Title: A title only YouTube gets",
        "Privacy: public",
        "Made for kids: No",
        'Future setting: {"nested":"value"}',
        "Own version for Bluesky · @bs",
        "Another description",
      ]) {
        scene.expect(Locator.text(text)).toExist();
      }
    }),
  );

  it.effect("does not let a reviewer approve a post with media that can't be shown", () =>
    Effect.gen(function* () {
      const approve = HtmlLocator.role("button", { name: "Approve" });
      const missing = yield* openReview({
        targets: [
          target("linkedin", "li"),
          target("facebook", "fb", {
            overrideParts: [{ mediaIds: ["med_gone"], text: "With a file nobody can see" }],
          }),
        ],
      });
      missing.expect(Locator.text("Media missing")).toExist();
      missing.expect(approve).toHaveAttribute("aria-disabled", "true");
    }),
  );

  it.effect("lets a reviewer approve a post that is fully shown", () =>
    Effect.gen(function* () {
      const approve = HtmlLocator.role("button", { name: "Approve" });
      const complete = yield* openReview({ targets: [target("linkedin", "li")] });
      complete.expect(Locator.text("Media missing")).toBeAbsent();
      complete.click(approve);
      complete.expect(Locator.text("1 / 1 approved")).toExist();
      complete.resolve(
        SubmitPublicReviewDecisionCommand.make({
          comment: null,
          contentDigest: "digest_1",
          decision: "approved",
          postId: "post_1",
          reviewerName: "Dana",
          token,
        }),
        { data: undefined, ok: true },
      );
    }),
  );
});

describe("files that posts share", () => {
  it("are read from the batch, with the alt text of each post", () => {
    const shared = { altText: "From the first post", contentType: "image/png", id: "med_1" };
    const mapped = mapPublicReviewPayload(token, {
      ...publicBatch({}),
      media: [{ ...shared, fileName: "hero.png", publicUrl: "https://media.example/hero.png" }],
      posts: [
        publicPost({ media: [{ altText: "A hero", id: "med_1" }], postId: "post_a" }),
        publicPost({ media: [{ id: "med_1" }], postId: "post_b" }),
      ],
    });
    const file = {
      contentType: "image/png",
      fileName: "hero.png",
      id: "med_1",
      publicUrl: "https://media.example/hero.png",
    };

    assert.deepStrictEqual(
      mapped.posts.map((post) => post.media),
      [[{ ...file, altText: "A hero" }], [file]],
    );
  });
});

describe("posts the server could not show", () => {
  it.effect("offers no decision on a post without content", () =>
    Effect.gen(function* () {
      const { contentDigest: _, ...blank } = publicPost({
        parts: [],
        previewText: "Only the start of the text",
        targets: [],
      });
      const path = `/review/${token}`;
      yield* liveBrowser(path);
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.Review({ params: { token } }),
      }).pipe(Effect.provide(appLayer(path)));
      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      scene.resolve(LoadPublicReviewCommand.make({ token }), {
        data: { ...publicBatch({}), posts: [blank] },
        ok: true,
      });
      scene.type(HtmlLocator.role("textbox", { name: "Your name" }), "Dana");

      scene.expect(Locator.text("This post can't be shown yet")).toExist();
      for (const name of ["Approve", "Request changes"]) {
        scene.expect(HtmlLocator.role("button", { name })).toHaveAttribute("aria-disabled", "true");
      }
    }),
  );
});

describe("decisions name the content on screen", () => {
  const reviewStory = Effect.gen(function* () {
    const story = yield* Story.make(App, {
      route: AppRoute.Review({ params: { token } }),
    }).pipe(Effect.provide(appLayer(`/review/${token}`)));
    story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

    return story;
  });

  it.effect("sends the digest of the loaded post, and reloads the page when it changed", () =>
    Effect.gen(function* () {
      const story = yield* reviewStory;
      withLiveBrowser(`/review/${token}`, () => {
        story.send(
          AppMessage.PublicReviewLoaded(
            mapPublicReviewPayload(
              token,
              publicBatch({ contentDigest: "digest_seen", targets: [target("linkedin", "li")] }),
            ),
          ),
        );
        story.send(AppMessage.ChangedReviewerName({ name: "Dana" }));
        story.send(AppMessage.RecordedReviewDecision({ decision: "approved", postId: "post_1" }));
        story.resolve(
          SubmitPublicReviewDecisionCommand.make({
            comment: null,
            contentDigest: "digest_seen",
            decision: "approved",
            postId: "post_1",
            reviewerName: "Dana",
            token,
          }),
          { error: "This post changed after you opened it.", ok: false, status: 409 },
        );
        assert.deepStrictEqual(story.model.publicReview?.decisions, []);

        story.resolve(LoadPublicReviewCommand.make({ token }), {
          data: publicBatch({
            contentDigest: "digest_new",
            parts: [{ mediaIds: [], text: "Changed copy" }],
            targets: [target("linkedin", "li")],
          }),
          ok: true,
        });
        assert.strictEqual(story.model.publicReview?.posts[0]?.text, "Changed copy");
        assert.strictEqual(story.model.publicReview?.posts[0]?.contentDigest, "digest_new");
      });
    }),
  );

  it.effect("drops earlier decisions on posts that changed when the page loads again", () =>
    Effect.gen(function* () {
      const story = yield* reviewStory;
      const batchOf = (digests: Readonly<Record<string, string>>): PublicReviewBatchPayload => ({
        ...publicBatch({}),
        posts: Object.entries(digests).map(([postId, contentDigest]) =>
          publicPost({ contentDigest, postId, targets: [target("linkedin", "li")] }),
        ),
      });
      withLiveBrowser(`/review/${token}`, () => {
        story.send(
          AppMessage.PublicReviewLoaded(
            mapPublicReviewPayload(token, batchOf({ post_a: "a1", post_b: "b1", post_c: "c1" })),
          ),
        );
        story.send(AppMessage.ChangedReviewerName({ name: "Dana" }));
        const decide = (postId: string, contentDigest: string, ok: boolean) => {
          story.send(AppMessage.RecordedReviewDecision({ decision: "approved", postId }));
          story.resolve(
            SubmitPublicReviewDecisionCommand.make({
              comment: null,
              contentDigest,
              decision: "approved",
              postId,
              reviewerName: "Dana",
              token,
            }),
            ok
              ? { data: undefined, ok: true }
              : { error: "This post changed after you opened it.", ok: false, status: 409 },
          );
        };
        decide("post_a", "a1", true);
        decide("post_c", "c1", true);
        decide("post_b", "b1", false);

        // Post A changed too, so its new text was never approved. Post C is the same.
        story.resolve(LoadPublicReviewCommand.make({ token }), {
          data: batchOf({ post_a: "a2", post_b: "b2", post_c: "c1" }),
          ok: true,
        });
        assert.deepStrictEqual(
          story.model.publicReview?.decisions.map(({ postId }) => postId),
          ["post_c"],
        );
      });
    }),
  );

  const agentPost = (complete: boolean) => {
    const [post] = mapDomainPostsViewToSamplePosts({
      post_agent: {
        parts: [{ mediaIds: [], text: "Agent copy" }],
        previewText: "Agent copy",
        revision: 4,
        scheduledAt: DateTime.makeUnsafe("2026-12-28T10:00:00Z"),
        status: "inReview",
        ...(complete
          ? {
              targets: [
                { platform: "linkedin" as const, socialAccountId: "sa_li", targetId: "t_li" },
                {
                  overrideParts: [{ mediaIds: [], text: "Hidden Facebook copy" }],
                  platform: "facebook" as const,
                  socialAccountId: "sa_fb",
                  targetId: "t_fb",
                },
              ],
            }
          : {}),
      },
    });
    assert.isDefined(post);

    return post;
  };

  const renderPublishCard = (displayProps: readonly string[]) => {
    const base = makeInitialWorkspaceSnapshot().workspaces[0];
    assert.isDefined(base);
    const Card = Html.component({
      message: ProbeMessage,
      model: Schema.Null,
      name: "PublishCardProbe",
    }).make({
      init: ($) => $.set(null),
      update: { Noop: ($) => $.model },
      view: (h) =>
        PublishView(h, {
          activeFilterCategory: null,
          calendarRange: "week",
          composer: {
            connections: base.connections,
            draft: makeDefaultComposerDraft(base.connections, base.timezone),
            mediaAssets: base.mediaAssets,
            onChangeFirstComment: () => ProbeMessage.Noop(),
            onChangeInstagramFormat: () => ProbeMessage.Noop(),
            onChangeScheduledAt: () => ProbeMessage.Noop(),
            onChangeText: () => ProbeMessage.Noop(),
            onChangeThreadFollowUp: () => ProbeMessage.Noop(),
            onChangeTiktokMode: () => ProbeMessage.Noop(),
            onChangeTitle: () => ProbeMessage.Noop(),
            onChangeXOverride: () => ProbeMessage.Noop(),
            onMoveXLinkToReply: ProbeMessage.Noop(),
            onRemoveXLinksForCloud: ProbeMessage.Noop(),
            onSaveDraft: ProbeMessage.Noop(),
            onSchedulePost: ProbeMessage.Noop(),
            onSelectPreviewPlatform: () => ProbeMessage.Noop(),
            onSubmitForReview: ProbeMessage.Noop(),
            onToggleMedia: () => ProbeMessage.Noop(),
            onTogglePlatform: () => ProbeMessage.Noop(),
            onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
            previewPlatform: null,
            savedNotice: null,
            timeZone: base.timezone,
            xLinkPostsBlockedOnCloud: true,
          },
          composerOpen: false,
          density: "cards",
          displayProps,
          filterQuery: "",
          onBackFilterCategory: ProbeMessage.Noop(),
          onBoostPost: () => ProbeMessage.Noop(),
          onChangeDensity: () => ProbeMessage.Noop(),
          onChangeFilterQuery: () => ProbeMessage.Noop(),
          onChangePlatformFilter: () => ProbeMessage.Noop(),
          onChangeSearchQuery: () => ProbeMessage.Noop(),
          onChangeSort: () => ProbeMessage.Noop(),
          onChangeStatusFilter: () => ProbeMessage.Noop(),
          onClearFilters: ProbeMessage.Noop(),
          onCloseComposer: ProbeMessage.Noop(),
          onCloseMenus: ProbeMessage.Noop(),
          onCreateForDate: () => ProbeMessage.Noop(),
          onCreatePost: ProbeMessage.Noop(),
          onDeletePost: () => ProbeMessage.Noop(),
          onDuplicatePost: () => ProbeMessage.Noop(),
          onOpenFilterCategory: () => ProbeMessage.Noop(),
          onOpenPost: () => ProbeMessage.Noop(),
          onResetDisplay: ProbeMessage.Noop(),
          onRetryFailedPost: () => ProbeMessage.Noop(),
          onSelectCalendarRange: () => ProbeMessage.Noop(),
          onSelectViewMode: () => ProbeMessage.Noop(),
          onToggleDisplayProp: () => ProbeMessage.Noop(),
          onToggleFilterBarMenu: () => ProbeMessage.Noop(),
          onToggleRowMenu: () => ProbeMessage.Noop(),
          onToggleShowPublished: () => ProbeMessage.Noop(),
          openFilterBarMenu: null,
          openRowMenuId: null,
          platformFilter: "all",
          onReviewPost: () => ProbeMessage.Noop(),
          posts: [agentPost(true)],
          searchQuery: "",
          showPublished: true,
          sort: "soonest",
          statusFilter: "all",
          timezone: base.timezone,
          viewMode: "list",
        }),
    });

    return Effect.map(HtmlServer.renderToHtml(Card, {}), (rendered) => rendered.html);
  };

  it.effect("shows every version on the card that has the Approve button", () =>
    Effect.gen(function* () {
      const full = yield* renderPublishCard(["preview", "platforms", "schedule"]);
      assert.include(full, "Agent copy");
      assert.include(full, "Hidden Facebook copy");
      assert.include(full, ">Approve<");

      // Without previews the card shows no content, so it opens the post instead.
      const compact = yield* renderPublishCard(["platforms", "schedule"]);
      assert.notInclude(compact, "Hidden Facebook copy");
      assert.notInclude(compact, ">Approve<");
      assert.include(compact, ">Review<");
    }),
  );

  it.effect("sends the revision on screen, and nothing while it is unknown", () =>
    Effect.gen(function* () {
      const base = makeInitialWorkspaceSnapshot();
      const workspace = base.workspaces[0];
      assert.isDefined(workspace);
      const path = `/${workspace.slug}/publish`;
      for (const complete of [true, false]) {
        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(appLayer(path)));
        story.loaded("persistedWorkspace", base);
        story.send(
          AppMessage.WorkspaceHydratedRemote({
            hydrationSeq: 0,
            loadedSections: ["posts"],
            syncDrafts: false,
            workspace: { ...workspace, posts: [agentPost(complete)], postsSynced: true },
          }),
        );
        withLiveBrowser(path, () => {
          story.send(AppMessage.ReviewedPost({ decision: "approved", postId: "post_agent" }));
          const post = story.model.snapshot.workspaces[0]?.posts[0];
          if (!complete) {
            assert.strictEqual(post?.status, "inReview");
            assert.strictEqual(story.model.toasts.at(-1)?.title, "Not recorded");
            return;
          }

          assert.strictEqual(post?.status, "approved");
          story.resolve(
            ReviewPostCommand.make({
              comment: null,
              decision: "approved",
              postId: "post_agent",
              reviewerName: story.model.snapshot.account.name,
              revision: 4,
              workspaceId: workspace.id,
            }),
            { error: "This post changed after you opened it.", ok: false, status: 409 },
          );
          assert.strictEqual(story.model.toasts.at(-1)?.tone, "danger");

          // The refused approval is undone from the server's copy.
          const { account } = story.model.snapshot;
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: account.email,
              userId: account.id ?? "",
              userName: account.name,
              userTwoFactorEnabled: account.mfaEnabled,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["posts"],
              workspace: { ...workspace, posts: [agentPost(true)], postsSynced: true },
            },
          );
          assert.strictEqual(story.model.snapshot.workspaces[0]?.posts[0]?.status, "inReview");
        });
      }
    }),
  );
});
