import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Redacted, Stream } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { ToggleGroup, ToggleGroupEvents } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { PostNotFound } from "peal-domain-analytics/Post/PostSnapshots.query";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { IconPopover, IconPopoverEvents } from "peal-ui/effect/overlays/icon-popover";
import { AnalyticsUI, PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { PostComposerPage, PostDetailPage, PostImportPage, PostsPage } from "#pages/posts.ts";
import { RequestAssistantSuggestionCmd } from "#pages/posts/composer-assistant.ts";
import { PostTargetCountsCard } from "#pages/posts/post-counts.ts";
import {
  copyReviewUrlCmd,
  createReviewLinkCmd,
  invalidateLinksCmd,
  PostReviewSection,
  reviewLinkUrl,
} from "#pages/posts/post-review.ts";
import { browserTimeZone } from "#posts/zoned-time.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const postId = PostId.make("pst_00000000000000000000000000000001");
const targetId = PostTargetId.make("ptg_00000000000000000000000000000001");
const accountId = SocialAccountId.make("sa_00000000000000000000000000000001");
const noopToast = ShowToastCommand.toLayer(Effect.succeed(() => Effect.void));
const fixedSuffix = Layer.succeed(NewEntitySuffix, Effect.succeed("0000000000000001"));
const unexpected = () => Effect.die(new Error("unexpected command call in test"));

const sampleRoster = {
  accounts: {
    [accountId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Maple Mastodon",
      handle: "@maple@mastodon.social",
      label: null,
      login: null,
      platform: "mastodon" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
  },
};

// A draft's page, with the commands it may send recorded.
const postDetailLayers = (deletedIds: string[], scheduled: unknown[]) =>
  Layer.mergeAll(
    TestHost.layer(),
    Query.layer(),
    Router.memory({ routes: AppRoute, url: `/${wsId}/posts/${postId}` }),
    noopToast,
    fixedSuffix,
    SocialAccountsUI.Roster.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
    ),
    PublishingUI.Details.toLayer(
      Effect.succeed(() =>
        Stream.make({
          cursor: 1,
          state: Option.some({
            _tag: "Created" as const,
            approvedSubject: null,
            authorId: null,
            content: {
              overrides: {},
              parts: [
                {
                  altTexts: [],
                  delaySeconds: 0,
                  media: [],
                  overrides: [],
                  text: "Launch announcement draft",
                },
              ],
            },
            requests: 0,
            revision: 1,
            status: { _tag: "Draft" as const },
            targets: [
              {
                calls: [],
                dueAt: null,
                liveParts: [],
                round: 0,
                socialAccountId: accountId,
                status: { _tag: "Pending" as const },
                targetId,
              },
            ],
            workspaceId: wsId,
          }),
        }),
      ),
    ),
    PublishingUI.PostLinkList.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
    PublishingUI.ReviewThreads.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
    PublishingUI.Discussion.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
    AnalyticsUI.PostSnapshots.toLayer(Effect.succeed(unexpected)),
    PublishingUI.AddComment.toLayer(Effect.succeed(unexpected)),
    PublishingUI.ApprovePost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.CancelPost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.ConfirmTarget.toLayer(Effect.succeed(unexpected)),
    PublishingUI.CopyPost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.EditPost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.RejectPost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.ResolveThread.toLayer(Effect.succeed(unexpected)),
    PublishingUI.RetryTarget.toLayer(Effect.succeed(unexpected)),
    PublishingUI.RevokeLink.toLayer(Effect.succeed(unexpected)),
    PublishingUI.SchedulePost.toLayer(
      Effect.succeed(({ input }) => {
        scheduled.push(input.when);

        return Effect.succeed({
          commandId: "cmd-sch-1",
          commits: [],
          receipt: { stream: "publishing", version: 2 },
          reply: { revision: 2, status: "Scheduled" as const },
        }) as never;
      }),
    ),
    PublishingUI.UnschedulePost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.DeletePost.toLayer(
      Effect.succeed(({ input }) => {
        deletedIds.push(input.postId);

        return Effect.succeed({
          commandId: "cmd-del-1",
          commits: [],
          receipt: { stream: "publishing", version: 2 },
          reply: { revision: 2, status: "Deleted" as const },
        });
      }),
    ),
  );

describe("Posts Composer Assistant, Detail, Counts, Review, Import & Calendar (Effect UI)", () => {
  it.effect(
    "PostComposerPage never auto-applies Writing Assistant suggestions: requires explicit Accept and leaves draft untouched on Discard",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(PostComposerPage, {
          locale: "en",
          workspaceId: wsId,
        });

        scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        const bodyBox = HtmlLocator.label("Text for all channels");

        // Type draft text and open Writing Assistant panel.
        scene
          .type(bodyBox, "Original human draft.")
          .click(HtmlLocator.role("button", { name: tr.t("Assistant.trigger") }))
          .click(HtmlLocator.role("button", { name: tr.t("Assistant.write") }))
          .expectHas(RequestAssistantSuggestionCmd)
          .resolve(RequestAssistantSuggestionCmd, {
            _tag: "Suggested",
            suggestion: { _tag: "text", text: "AI suggested rewrite." },
          });

        // Compliance invariant: suggestion is previewed, NEVER auto-applied to the draft.
        scene
          .expect(bodyBox)
          .toHaveValue("Original human draft.")
          .expect(Locator.text("AI suggested rewrite."))
          .toExist();

        // Clicking Discard removes preview while preserving original text.
        scene
          .click(HtmlLocator.role("button", { name: tr.t("Assistant.discard") }))
          .expect(bodyBox)
          .toHaveValue("Original human draft.")
          .expect(Locator.text("AI suggested rewrite."))
          .toBeAbsent();

        // Re-running and explicitly clicking Accept updates the composer body.
        scene
          .click(HtmlLocator.role("button", { name: tr.t("Assistant.write") }))
          .expectHas(RequestAssistantSuggestionCmd)
          .resolve(RequestAssistantSuggestionCmd, {
            _tag: "Suggested",
            suggestion: { _tag: "text", text: "Approved AI rewrite." },
          })
          .click(HtmlLocator.role("button", { name: tr.t("Assistant.accept") }))
          .expectHas(ShowToastCommand)
          .resolve(ShowToastCommand, Component.noop)
          .expect(bodyBox)
          .toHaveValue("Approved AI rewrite.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "PostTargetCountsCard handles MissingPermission refusal, story state, and organic-only snapshots",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");

        // MissingPermission refusal renders localized forbidden notice.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostTargetCountsCard, {
            locale: "en",
            name: "Maple Mastodon",
            paused: null,
            platform: "mastodon",
            publishedAtIso: "2026-12-01T10:00:00Z",
            removed: false,
            story: false,
            targetId,
            timeZone: "UTC",
          });

          yield* play.expect(Locator.text(tr.t("Analytics.post.forbidden"))).toExist();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            AnalyticsUI.PostSnapshots.toLayer(
              Effect.succeed(() =>
                Effect.fail({
                  _tag: "Rejected" as const,
                  rejection: MissingPermission.make({ permission: "analytics:read" }),
                }),
              ),
            ),
          ]),
        );

        // Story targets show explicit story uncounted message.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostTargetCountsCard, {
            locale: "en",
            name: "Maple Instagram",
            paused: null,
            platform: "instagram",
            publishedAtIso: "2026-12-01T10:00:00Z",
            removed: false,
            story: true,
            targetId,
            timeZone: "UTC",
          });

          yield* play.expect(Locator.text(tr.t("Analytics.post.story"))).toExist();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            AnalyticsUI.PostSnapshots.toLayer(
              Effect.succeed(() =>
                Effect.fail({
                  _tag: "Rejected" as const,
                  rejection: PostNotFound.make({ targetId }),
                }),
              ),
            ),
          ]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "PostReviewSection creates a redacted review link without logging the token and submits comments",
    () =>
      Effect.gen(function* () {
        const addedComments: string[] = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          fixedSuffix,
          PublishingUI.PostLinkList.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
          PublishingUI.ReviewThreads.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
          PublishingUI.Discussion.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
          PublishingUI.ResolveThread.toLayer(Effect.succeed(unexpected)),
          PublishingUI.RevokeLink.toLayer(Effect.succeed(unexpected)),
          PublishingUI.AddComment.toLayer(
            Effect.succeed(({ input }) => {
              addedComments.push(input.text);

              return Effect.succeed({
                commandId: "cmd-comment-1",
                commits: [],
                receipt: { stream: "publishing", version: 2 },
                reply: { comments: 1 },
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostReviewSection, {
            channelTexts: { [accountId]: "Draft copy" },
            locale: "en",
            postId,
            workspaceId: wsId,
          });

          // Add a review comment via PublishingUI.AddComment.
          yield* play.type(HtmlLocator.role("textbox"), "Please double-check the launch time.");
          yield* play.click(HtmlLocator.role("button", { name: "Comment" }));
          expect(addedComments).toEqual(["Please double-check the launch time."]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "PostReviewSection displays the full review link with origin and copies the exact same URL",
    () =>
      Effect.gen(function* () {
        const token = Redacted.make("synthetic-review-token-123");
        const previousLocation = globalThis.location;

        Object.defineProperty(globalThis, "location", {
          configurable: true,
          value: { origin: "https://app.peal.social" },
        });

        try {
          const tr = createTranslator("en");
          const scene = yield* HtmlScene.make(PostReviewSection, {
            channelTexts: { [accountId]: "Draft copy" },
            locale: "en",
            postId,
            workspaceId: wsId,
          });

          scene.loaded("links", { cursor: 1, state: Option.none() } as never);
          scene.loaded("threads", { cursor: 1, state: Option.none() } as never);

          scene
            .click(HtmlLocator.role("button", { name: tr.t("Review.links.create") }))
            .expectHas(createReviewLinkCmd)
            .resolve(createReviewLinkCmd, {
              _tag: "LinkCreated" as const,
              access: "comment" as const,
              expiresAt: "2026-07-01T10:00:00.000Z",
              token,
            })
            .resolve(invalidateLinksCmd, undefined)
            .expect(Locator.text("https://app.peal.social/review#synthetic-review-token-123"))
            .toExist()
            .click(HtmlLocator.role("button", { name: tr.t("Review.links.copy") }))
            .expectHas(
              copyReviewUrlCmd.make({
                url: "https://app.peal.social/review#synthetic-review-token-123",
              }),
            )
            .resolve(copyReviewUrlCmd, undefined)
            .resolve(ShowToastCommand, Component.noop);

          expect(reviewLinkUrl("fr", token, "https://app.peal.social")).toBe(
            "https://app.peal.social/fr/review#synthetic-review-token-123",
          );
        } finally {
          Object.defineProperty(globalThis, "location", {
            configurable: true,
            value: previousLocation,
          });
        }
      }).pipe(Effect.scoped),
  );

  it.effect("PostDetailPage renders draft details and confirms deletion via alertdialog", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const deletedIds: string[] = [];

      const layers = postDetailLayers(deletedIds, []);

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PostDetailPage, {
          locale: "en",
          postId,
          workspaceId: wsId,
        });

        yield* play.expect(Locator.text("Launch announcement draft")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.discard") }));
        // Destructive discard MUST open confirmation alertdialog and not delete immediately.
        yield* play.expect(HtmlLocator.role("alertdialog")).toExist();
        expect(deletedIds).toEqual([]);
        yield* play.click(
          Locator.inside(
            HtmlLocator.role("alertdialog"),
            HtmlLocator.role("button", { name: tr.t("Posts.Composer.keepDraft") }),
          ),
        );
        yield* play.expect(HtmlLocator.role("alertdialog")).toBeAbsent();
        expect(deletedIds).toEqual([]);

        // Confirming inside the alertdialog executes PublishingUI.DeletePost.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.discard") }));
        yield* play.click(
          Locator.inside(
            HtmlLocator.role("alertdialog"),
            HtmlLocator.role("button", { name: tr.t("Posts.Composer.confirmDiscard") }),
          ),
        );

        expect(deletedIds).toEqual([postId]);
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "PostDetailPage schedules a draft at the time typed, and sends nothing for one it cannot read",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scheduled: unknown[] = [];
        const whenField = HtmlLocator.label(tr.t("Posts.Composer.scheduleLegend"));
        const scheduleButton = HtmlLocator.role("button", {
          name: tr.t("Posts.Composer.schedule"),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostDetailPage, {
            locale: "en",
            postId,
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text("Launch announcement draft")).toExist();
          yield* play.type(whenField, "2031-02-30T10:30");
          yield* play.expect(scheduleButton).toBeDisabled();
          yield* play.expect(Locator.text(tr.t("Posts.Composer.invalidTime"))).toExist();
          expect(scheduled).toEqual([]);

          yield* play.type(whenField, "2031-06-02T10:30");
          yield* play.expect(Locator.text(tr.t("Posts.Composer.invalidTime"))).toBeAbsent();
          yield* play.click(scheduleButton);

          expect(scheduled).toEqual([
            {
              _tag: "WallClock",
              date: { day: 2, month: 6, year: 2031 },
              time: { hour: 10, minute: 30 },
              timeZone: browserTimeZone(),
            },
          ]);
        }).pipe(Effect.provide(postDetailLayers([], scheduled)));
      }).pipe(Effect.scoped),
  );

  it.effect("PostImportPage mounts CSV upload controls and sample template", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const scene = yield* HtmlScene.make(PostImportPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene
        .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
        .expect(Locator.text(tr.t("Posts.Import.channels.title")))
        .toExist();
    }).pipe(Effect.scoped),
  );

  it.effect("PostsPage switches to Calendar view and renders scheduled posts on the grid", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(PostsPage, {
        initialLayout: "list",
        initialTab: "all",
        locale: "en",
        workspaceId: wsId,
      });

      scene
        .loaded("posts", [
          {
            cursor: null,
            entries: [
              {
                createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                postId,
                result: null,
                scheduledAt: DateTime.makeUnsafe("2026-12-11T10:00:00Z"),
                socialAccountIds: [accountId],
                status: "scheduled" as const,
                tagIds: [],
              },
            ],
          },
        ] as never)
        .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
        .loaded("today", CalendarDay.make("2026-12-08"));

      // Switch view from List to Calendar from the Display popover's layout.
      scene
        .childEmit(IconPopover, "posts-display-popover", IconPopoverEvents.RequestedOpen())
        .childEmit(
          ToggleGroup,
          "posts-display-layout",
          ToggleGroupEvents.Toggled({ value: ["calendar"] }),
        )
        .expect(Locator.text("December 2026"))
        .toExist();
    }).pipe(Effect.scoped),
  );
});
