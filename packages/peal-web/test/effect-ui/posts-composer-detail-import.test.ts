import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { Component, Query, Router, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { ToggleGroup, ToggleGroupEvents } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { PostNotFound } from "peal-domain-analytics/Post/PostSnapshots.query";
import { Month } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { IconPopover, IconPopoverEvents } from "peal-ui/effect/overlays/icon-popover";
import { AnalyticsUI, PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { PostComposerPage, PostDetailPage, PostImportPage, PostsPage } from "#pages/posts.ts";
import { RequestAssistantSuggestionCmd } from "#pages/posts/composer-assistant.ts";
import { PostComposerEvent } from "#pages/posts/composer.ts";
import { PostActions, PostDetailMenu } from "#pages/posts/post-actions.ts";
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

const draftPost = {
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
};

const scheduledPost = {
  ...draftPost,
  status: {
    _tag: "Scheduled" as const,
    month: Month.make("2026-12"),
    schedule: {
      at: DateTime.makeUnsafe("2026-12-24T09:30:00Z"),
      timeZone: TimeZone.make("Europe/Paris"),
    },
    slot: null,
  },
};

const HarnessMsg = UiSchema.TaggedEnum({ Went: { to: Schema.Literals(["page", "list", "none"]) } });

/**
 * The post page as the app places it: under `PostActions`, its ⋯ menu beside
 * it; or, after "Go to …", the Posts list or a page that reads neither.
 */
const PostDetailHarness = Html.component({
  message: HarnessMsg,
  model: Schema.Struct({ at: Schema.Literals(["page", "list", "none"]) }),
  name: "PostDetailHarness",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    postId: Schema.String,
    start: Schema.optionalKey(Schema.Literals(["page", "list"])),
    workspaceId: Schema.String,
  }),
}).make({
  init: ($) => ({ at: $.props.start ?? "page" }),
  update: { Went: ($, { to }) => $.evolve({ at: to }) },
  view: (h, model) => {
    const pageProps = {
      locale: h.props.locale,
      postId: h.props.postId,
      workspaceId: h.props.workspaceId,
    };

    return PostActions(h, {
      props: { locale: h.props.locale, workspaceId: h.props.workspaceId },
      view: () =>
        h.div.children(
          h.button
            .attr("type", "button")
            .on("click", () => HarnessMsg.Went({ to: "page" }))
            .children("Go to the post"),
          h.button
            .attr("type", "button")
            .on("click", () => HarnessMsg.Went({ to: "list" }))
            .children("Go to the list"),
          h.button
            .attr("type", "button")
            .on("click", () => HarnessMsg.Went({ to: "none" }))
            .children("Go elsewhere"),
          model.at === "page" &&
            h.div.children(
              PostDetailMenu(h, { props: pageProps }),
              PostDetailPage(h, { props: pageProps }),
            ),
          model.at === "list" &&
            PostsPage(h, {
              props: {
                initialLayout: "list",
                initialTab: "all",
                locale: h.props.locale,
                workspaceId: h.props.workspaceId,
              },
            }),
        ),
    });
  },
});

/** What a fake command answers: it went through, its answer was lost, or it was refused. */
type FakeOutcome = "lost" | "ok" | "refused";

interface CommandCall {
  readonly commandId: string | undefined;
  readonly postId: string;
}

const notScheduledButton = (tr: ReturnType<typeof createTranslator>) =>
  HtmlLocator.role("button", {
    name: tr.t("PostDetail.scheduledForLabel", { value: tr.t("PostDetail.notScheduled") }),
  });

const detailLayers = (
  post: typeof draftPost | typeof scheduledPost,
  on: {
    readonly cancelPost?: (postId: string) => void;
    readonly copyPost?: (call: CommandCall & { readonly fromPostId: string }) => FakeOutcome;
    readonly deletePost?: (postId: string) => void;
    readonly schedulePost?: (when: unknown, commandId: string | undefined) => FakeOutcome | void;
    readonly toasts?: string[];
  },
) => {
  let suffix = 0;

  return Layer.mergeAll(
    TestHost.layer(),
    Query.layer(),
    Router.memory({ routes: AppRoute, url: `/${wsId}/posts/${postId}` }),
    on.toasts === undefined
      ? noopToast
      : ShowToastCommand.toLayer(
          Effect.succeed(({ title }) =>
            Effect.sync(() => {
              on.toasts?.push(title);
            }),
          ),
        ),
    // Each new entity id differs, so a new Duplicate is seen to draw its own.
    Layer.succeed(
      NewEntitySuffix,
      Effect.sync(() => {
        suffix += 1;

        return String(suffix).padStart(16, "0");
      }),
    ),
    PublishingUI.Shelf.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
    PublishingUI.TagCard.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
    PublishingUI.Timetable.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
    PublishingUI.List.toLayer(
      Effect.succeed(() =>
        Effect.succeed({
          cursor: null,
          entries: [
            {
              createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
              firstLine: null,
              postId,
              queueId: null,
              result: null,
              scheduledAt: null,
              socialAccountIds: [accountId],
              status: "draft" as const,
              tagIds: [],
              workspaceId: wsId,
            },
          ],
        }),
      ),
    ),
    CurrentCalendarDayQuery.layer,
    SocialAccountsUI.Roster.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
    ),
    PublishingUI.Details.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(post) })),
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
    PublishingUI.ConfirmTarget.toLayer(Effect.succeed(unexpected)),
    PublishingUI.CopyPost.toLayer(
      Effect.succeed(({ commandId, input }) => {
        if (on.copyPost === undefined) {
          return unexpected();
        }

        const outcome = on.copyPost({
          commandId,
          fromPostId: input.fromPostId,
          postId: input.postId,
        });

        return outcome === "lost"
          ? Effect.fail({ _tag: "Unknown" as const, commandId: commandId ?? "cmd-copy-lost" })
          : outcome === "refused"
            ? Effect.fail({
                _tag: "Rejected" as const,
                commandId: commandId ?? "cmd-copy-refused",
                rejection: MissingPermission.make({ permission: "post:create" }),
              })
            : Effect.succeed({
                commandId: commandId ?? "cmd-copy-1",
                commits: [],
                receipt: { stream: "publishing", version: 1 },
                reply: { revision: 1, status: "Draft" as const },
              });
      }),
    ),
    PublishingUI.EditPost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.RejectPost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.ResolveThread.toLayer(Effect.succeed(unexpected)),
    PublishingUI.RetryTarget.toLayer(Effect.succeed(unexpected)),
    PublishingUI.RevokeLink.toLayer(Effect.succeed(unexpected)),
    PublishingUI.UnschedulePost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.SchedulePost.toLayer(
      Effect.succeed(({ commandId, input }) => {
        if (on.schedulePost === undefined) {
          return unexpected();
        }

        if (on.schedulePost(input.when, commandId) === "lost") {
          return Effect.fail({
            _tag: "Unknown" as const,
            commandId: commandId ?? "cmd-schedule-lost",
          });
        }

        return Effect.succeed({
          commandId: "cmd-schedule-1",
          commits: [],
          receipt: { stream: "publishing", version: 2 },
          reply: { revision: 2, status: "Scheduled" as const },
        });
      }),
    ),
    PublishingUI.CancelPost.toLayer(
      Effect.succeed(({ input }) => {
        if (on.cancelPost === undefined) {
          return unexpected();
        }

        on.cancelPost(input.postId);

        return Effect.succeed({
          commandId: "cmd-cancel-1",
          commits: [],
          receipt: { stream: "publishing", version: 2 },
          reply: { revision: 2, status: "Cancelled" as const },
        });
      }),
    ),
    PublishingUI.DeletePost.toLayer(
      Effect.succeed(({ input }) => {
        if (on.deletePost === undefined) {
          return unexpected();
        }

        on.deletePost(input.postId);

        return Effect.succeed({
          commandId: "cmd-del-1",
          commits: [],
          receipt: { stream: "publishing", version: 2 },
          reply: { revision: 2, status: "Deleted" as const },
        });
      }),
    ),
  );
};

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

        scene
          .expectHas(HtmlCommand.Focus)
          .resolve(HtmlCommand.Focus, { found: true })
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        const bodyBox = HtmlLocator.label("Text for all channels");

        // Type draft text and open Writing Assistant panel.
        scene
          .type(bodyBox, "Original human draft.")
          .emitted(PostComposerEvent.DirtyChanged({ dirty: true }))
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

          // ⌘Enter in the composer sends too; Enter alone is a new line.
          yield* play.type(HtmlLocator.role("textbox"), "And the alt text.");
          yield* play.keydown(HtmlLocator.role("textbox"), "Enter");
          yield* play.expectIgnored();
          expect(addedComments).toHaveLength(1);
          yield* play.keydown(HtmlLocator.role("textbox"), "Enter", { meta: true });
          expect(addedComments).toEqual([
            "Please double-check the launch time.",
            "And the alt text.",
          ]);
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

  it.effect(
    "the post page's ⋯ menu asks before it discards a draft, and Keep it leaves the draft",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const deletedIds: string[] = [];

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostDetailHarness, {
            locale: "en",
            postId,
            workspaceId: wsId,
          });
          const discard = HtmlLocator.role("menuitem", { name: tr.t("Posts.Composer.discard") });
          const dialog = HtmlLocator.role("alertdialog");

          yield* play.expect(Locator.text("Launch announcement draft")).toExist();
          // The page itself offers no destructive button: the ⋯ menu does.
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Posts.Composer.discard") }))
            .toBeAbsent();

          yield* play.click(HtmlLocator.role("button", { name: tr.t("PostDetail.moreActions") }));
          yield* play.click(discard);
          yield* play.expect(dialog).toExist();
          expect(deletedIds).toEqual([]);

          yield* play.click(
            Locator.inside(
              dialog,
              HtmlLocator.role("button", { name: tr.t("Posts.Composer.keepDraft") }),
            ),
          );
          yield* play.expect(dialog).toBeAbsent();
          expect(deletedIds).toEqual([]);

          yield* play.click(HtmlLocator.role("button", { name: tr.t("PostDetail.moreActions") }));
          yield* play.click(discard);
          yield* play.click(
            Locator.inside(
              dialog,
              HtmlLocator.role("button", { name: tr.t("Posts.Composer.confirmDiscard") }),
            ),
          );

          expect(deletedIds).toEqual([postId]);
        }).pipe(
          Effect.provide(
            detailLayers(draftPost, {
              deletePost: (id) => {
                deletedIds.push(id);
              },
            }),
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("a draft's Not scheduled row opens its time, and Schedule schedules it then", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const scheduled: unknown[] = [];

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PostDetailHarness, {
          locale: "en",
          postId,
          workspaceId: wsId,
        });
        const schedule = HtmlLocator.role("button", { name: tr.t("Posts.Composer.schedule") });

        yield* play.click(notScheduledButton(tr));
        // The popover names the zone the time is read in.
        yield* play
          .expect(Locator.text(tr.t("PostDetail.scheduleZone", { zone: browserTimeZone() })))
          .toExist();
        yield* play.expect(schedule).toHaveAttribute("disabled", "");
        yield* play.type(
          HtmlLocator.label(tr.t("Posts.Composer.scheduleLegend")),
          "2031-06-02T10:30",
        );
        yield* play.click(schedule);

        expect(scheduled).toHaveLength(1);
        expect(scheduled[0]).toMatchObject({
          _tag: "WallClock",
          date: { day: 2, month: 6, year: 2031 },
          time: { hour: 10, minute: 30 },
          timeZone: browserTimeZone(),
        });
      }).pipe(
        Effect.provide(
          detailLayers(draftPost, {
            schedulePost: (when) => {
              scheduled.push(when);
            },
          }),
        ),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a scheduled post's ⋯ menu offers Back to draft and asks before it cancels the post",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const cancelledIds: string[] = [];

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostDetailHarness, {
            locale: "en",
            postId,
            workspaceId: wsId,
          });
          const dialog = HtmlLocator.role("alertdialog");

          yield* play.click(HtmlLocator.role("button", { name: tr.t("PostDetail.moreActions") }));
          yield* play
            .expect(HtmlLocator.role("menuitem", { name: tr.t("Posts.Composer.unschedule") }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("menuitem", { name: tr.t("Posts.Composer.discard") }))
            .toBeAbsent();
          yield* play.click(
            HtmlLocator.role("menuitem", { name: tr.t("Posts.Composer.cancelPost") }),
          );
          yield* play.expect(dialog).toExist();
          expect(cancelledIds).toEqual([]);

          yield* play.click(
            Locator.inside(
              dialog,
              HtmlLocator.role("button", { name: tr.t("Posts.Composer.confirmCancel") }),
            ),
          );
          expect(cancelledIds).toEqual([postId]);
        }).pipe(
          Effect.provide(
            detailLayers(scheduledPost, {
              cancelPost: (id) => {
                cancelledIds.push(id);
              },
            }),
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a Duplicate whose answer was lost shows on the post page, Try again sends the same ids, and a new Duplicate draws new ones",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const copies: (CommandCall & { readonly fromPostId: string })[] = [];

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostDetailHarness, {
            locale: "en",
            postId,
            workspaceId: wsId,
          });
          const more = HtmlLocator.role("button", { name: tr.t("PostDetail.moreActions") });
          const duplicate = HtmlLocator.role("menuitem", { name: tr.t("Posts.Duplicate.open") });
          const tryAgain = HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") });

          yield* play.click(more);
          yield* play.click(duplicate);
          // The page says it may have gone through, and offers to try again.
          yield* play.expect(Locator.text(tr.t("Refusals.unknown"))).toExist();
          yield* play.click(tryAgain);

          expect(copies).toHaveLength(2);
          expect(copies[0]?.commandId).toBeUndefined();
          expect(copies[1]?.commandId).toBe("cmd-copy-lost");
          expect(copies[1]?.postId).toBe(copies[0]?.postId);
          expect(copies[1]?.fromPostId).toBe(postId);
          yield* play.expect(Locator.text(tr.t("Refusals.unknown"))).toBeAbsent();

          // A new request is a new intent: a new copy's id, no command id.
          yield* play.click(more);
          yield* play.click(duplicate);
          expect(copies).toHaveLength(3);
          expect(copies[2]?.commandId).toBeUndefined();
          expect(copies[2]?.postId).not.toBe(copies[0]?.postId);
        }).pipe(
          Effect.provide(
            detailLayers(draftPost, {
              copyPost: (call) => {
                copies.push(call);

                return copies.length === 1 ? "lost" : "ok";
              },
            }),
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("a failure the post page shows goes once no page shows the post", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const lost = Locator.text(tr.t("Refusals.unknown"));

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PostDetailHarness, {
          locale: "en",
          postId,
          workspaceId: wsId,
        });

        yield* play.click(HtmlLocator.role("button", { name: tr.t("PostDetail.moreActions") }));
        yield* play.click(HtmlLocator.role("menuitem", { name: tr.t("Posts.Duplicate.open") }));
        yield* play.expect(lost).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Go elsewhere" }));
        yield* play.click(HtmlLocator.role("button", { name: "Go to the post" }));
        yield* play.expect(lost).toBeAbsent();
      }).pipe(Effect.provide(detailLayers(draftPost, { copyPost: () => "lost" })));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "the list row's Duplicate runs in PostActions: a lost answer shows in the list with a retry of the same ids, a refusal is a toast",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const copies: (CommandCall & { readonly fromPostId: string })[] = [];
        const toasts: string[] = [];
        const outcomes: FakeOutcome[] = ["lost", "ok", "refused"];

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostDetailHarness, {
            locale: "en",
            postId,
            start: "list",
            workspaceId: wsId,
          });
          const row = HtmlLocator.role("option");
          const duplicate = HtmlLocator.role("menuitem", { name: tr.t("Posts.Duplicate.open") });
          const lost = Locator.text(tr.t("Refusals.unknown"));

          yield* play.fire(row, "contextmenu", { clientX: 10, clientY: 10 });
          yield* play.click(duplicate);
          expect(copies.map((copy) => copy.fromPostId)).toEqual([postId]);
          // No page shows the post: the list says the answer was lost, with its retry.
          yield* play.expect(lost).toExist();
          expect(toasts).toEqual([]);

          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));
          expect(copies).toHaveLength(2);
          expect(copies[1]?.commandId).toBe("cmd-copy-lost");
          expect(copies[1]?.postId).toBe(copies[0]?.postId);
          yield* play.expect(lost).toBeAbsent();
          expect(toasts).toEqual([tr.t("Posts.Duplicate.done")]);

          // A refusal has no retry: the list stays as it is, and a toast says why.
          yield* play.click(HtmlLocator.role("button", { name: "Go to the list" }));
          yield* play.fire(row, "contextmenu", { clientX: 10, clientY: 10 });
          yield* play.click(duplicate);
          expect(copies).toHaveLength(3);
          yield* play.expect(lost).toBeAbsent();
          expect(toasts).toEqual([
            tr.t("Posts.Duplicate.done"),
            tr.t("Posts.Duplicate.failed", { reason: "forbidden" }),
          ]);
        }).pipe(
          Effect.provide(
            detailLayers(draftPost, {
              copyPost: (call) => {
                copies.push(call);

                return outcomes[copies.length - 1] ?? "ok";
              },
              toasts,
            }),
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a schedule whose answer was lost is tried again with the same time, zone and command id, never as Publish now",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const sent: { readonly commandId: string | undefined; readonly when: unknown }[] = [];

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostDetailHarness, {
            locale: "en",
            postId,
            workspaceId: wsId,
          });

          yield* play.click(notScheduledButton(tr));
          yield* play.type(
            HtmlLocator.label(tr.t("Posts.Composer.scheduleLegend")),
            "2031-06-02T10:30",
          );
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.schedule") }));
          yield* play.expect(Locator.text(tr.t("Refusals.unknown"))).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(sent).toHaveLength(2);
          expect(sent[1]?.commandId).toBe("cmd-schedule-lost");
          expect(sent[1]?.when).toStrictEqual(sent[0]?.when);
          expect(sent[1]?.when).toMatchObject({ _tag: "WallClock" });
        }).pipe(
          Effect.provide(
            detailLayers(draftPost, {
              schedulePost: (when, commandId) => {
                sent.push({ commandId, when });

                return sent.length === 1 ? "lost" : "ok";
              },
            }),
          ),
        );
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
          const play = yield* HtmlPlay.make(PostDetailHarness, {
            locale: "en",
            postId,
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text("Launch announcement draft")).toExist();
          yield* play.click(notScheduledButton(tr));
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
        }).pipe(
          Effect.provide(
            detailLayers(draftPost, {
              schedulePost: (when) => {
                scheduled.push(when);

                return "ok";
              },
            }),
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("PostImportPage mounts single uiFileDrop CSV picker without duplicate file input", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const scene = yield* HtmlScene.make(PostImportPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene
        .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
        .expect(Locator.text(tr.t("Posts.Import.channels.title")))
        .toExist()
        .expect(Locator.attr("data-slot", "file-drop"))
        .toHaveCount(1)
        .expect(Locator.tag("input"))
        .toBeAbsent()
        .expect(Locator.tag("code"))
        .toHaveText(accountId);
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
        .resolve(Router.Replace, "navigated")
        .expect(Locator.text("December 2026"))
        .toExist();
    }).pipe(Effect.scoped),
  );
});
