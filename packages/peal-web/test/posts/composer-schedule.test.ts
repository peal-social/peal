import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Stream } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import type { When } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PublishingUI, SocialAccountsUI, UploadMediaFileCommand } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { PostComposerPage } from "#pages/posts.ts";
import { scheduledLabelOf, scheduledWhenOf } from "#posts/scheduled-at.ts";
import { browserTimeZone } from "#posts/zoned-time.ts";
import { AppRoute } from "#routes.ts";
import { unmeteredBillingLayer } from "../unmetered-billing-layer.ts";

const wsId = WorkspaceId.make("ws_00000000000000000000000000000002");
const accountId = SocialAccountId.make("sa_00000000000000000000000000000002");
const tr = createTranslator("en");

const roster = {
  accounts: {
    [accountId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Harbour Notes",
      handle: "@harbour@mastodon.example",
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

interface SentPost {
  readonly commandId: string | undefined;
  readonly postId: string;
  readonly when: When;
}

// What the model answers each send, in turn; after the last, it schedules.
type Answer = "PendingApproval" | "Publishing" | "Scheduled" | "Unknown";

const composerWith = (
  sent: SentPost[],
  created: string[],
  options: { readonly answers?: Answer[]; readonly toasts?: string[] } = {},
) => {
  let seq = 0;
  const answers = [...(options.answers ?? [])];

  const layer = Layer.mergeAll(
    SocialAccountsUI.Roster.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(roster) })),
    ),
    PublishingUI.CreatePost.toLayer(
      Effect.succeed(({ input }) => {
        created.push(input.postId);

        return Effect.succeed({ postId: input.postId }) as never;
      }),
    ),
    PublishingUI.SendPost.toLayer(
      Effect.succeed(({ commandId, input }) => {
        sent.push({ commandId, postId: input.postId, when: input.when });
        const answer = answers.shift() ?? "Scheduled";

        if (answer === "Unknown") {
          return Effect.fail({
            _tag: "Unknown" as const,
            commandId: commandId ?? `cmd_synthetic_${String(sent.length)}`,
          }) as never;
        }

        return Effect.succeed({
          commandId: commandId ?? "cmd_synthetic",
          commits: [{ stream: `post:${input.postId}`, version: 1 }],
          receipt: { stream: `post:${input.postId}`, version: 1 },
          reply: { revision: 1, status: answer },
        }) as never;
      }),
    ),
    UploadMediaFileCommand.toLayer(
      Effect.succeed(() => Effect.die(new Error("unexpected upload in composer-schedule test"))),
    ),
    Layer.succeed(
      NewEntitySuffix,
      Effect.sync(() => {
        seq += 1;

        return `synthetic_000${String(seq)}`;
      }),
    ),
    Router.static({ routes: AppRoute, url: `/${wsId}/posts/new` }),
    Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
    unmeteredBillingLayer,
  ).pipe(Layer.provideMerge(Query.layer()));

  const { toasts } = options;
  const toastLayer =
    toasts === undefined
      ? Layer.provideMerge(ShowToastCommand.layer, Toaster.layer)
      : Layer.merge(
          ShowToastCommand.toLayer(
            Effect.succeed(({ title }) =>
              Effect.sync(() => {
                toasts.push(title);
              }),
            ),
          ),
          Toaster.layer,
        );

  return Component.provide(Component.provide(PostComposerPage, toastLayer), layer);
};

const whenField = HtmlLocator.label(tr.t("Posts.Composer.scheduleLegend"));
const scheduleButton = HtmlLocator.role("button", { name: tr.t("Posts.Composer.schedule") });
const publishNowButton = HtmlLocator.role("button", { name: tr.t("Posts.Composer.publishNow") });

describe("PostComposerPage scheduling", () => {
  it("offers Schedule for a valid time and sends that wall clock, never now", async () => {
    await Effect.gen(function* () {
      const sent: SentPost[] = [];
      const play = yield* HtmlPlay.make(composerWith(sent, []), {
        initialChannel: accountId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Harbour opens at ten");
      yield* play.expect(scheduleButton).toBeDisabled();
      yield* play.type(whenField, "2031-06-02T10:30");
      yield* play.expect(scheduleButton).toBeDisabled(false);
      yield* play.click(scheduleButton);

      assert.strictEqual(sent.length, 1);
      assert.deepStrictEqual(sent[0]?.when, {
        _tag: "WallClock",
        date: { day: 2, month: 6, year: 2031 },
        time: { hour: 10, minute: 30 },
        timeZone: TimeZone.make(browserTimeZone()),
      });
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("sends nothing for a time it cannot read, keeps it, and says so", async () => {
    await Effect.gen(function* () {
      const sent: SentPost[] = [];
      const created: string[] = [];
      const play = yield* HtmlPlay.make(composerWith(sent, created), {
        initialChannel: accountId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Harbour opens at ten");
      yield* play.type(whenField, "2031-02-30T10:30");

      yield* play.expect(scheduleButton).toBeDisabled();
      yield* play.expect(Locator.text(tr.t("Posts.Composer.invalidTime"))).toExist();
      yield* play.expect(whenField).toHaveValue("2031-02-30T10:30");
      yield* play.expect(whenField).toHaveAttribute("aria-invalid", "true");
      yield* play
        .expect(whenField)
        .toHaveAttribute("aria-describedby", "composer-schedule-problem");
      assert.strictEqual(sent.length, 0);
      assert.strictEqual(created.length, 0);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("says the post is scheduled for its time, on the clock it was scheduled on", async () => {
    await Effect.gen(function* () {
      const sent: SentPost[] = [];
      const toasts: string[] = [];
      const play = yield* HtmlPlay.make(composerWith(sent, [], { toasts }), {
        initialChannel: accountId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Harbour opens at ten");
      yield* play.type(whenField, "2031-06-02T10:30");
      yield* play.click(scheduleButton);

      const at = Option.getOrThrow(
        Option.flatMap(scheduledWhenOf("2031-06-02T10:30", browserTimeZone()), (when) =>
          scheduledLabelOf(when, "en"),
        ),
      );

      assert.deepStrictEqual(toasts, [tr.t("Posts.Composer.scheduled", { at })]);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("says a post published now is going out", async () => {
    await Effect.gen(function* () {
      const toasts: string[] = [];
      const play = yield* HtmlPlay.make(composerWith([], [], { answers: ["Publishing"], toasts }), {
        initialChannel: accountId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Harbour opens now");
      yield* play.click(publishNowButton);

      assert.deepStrictEqual(toasts, [tr.t("Posts.Composer.publishedNow")]);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("says a post that waits for an approval was sent for one", async () => {
    await Effect.gen(function* () {
      const toasts: string[] = [];
      const play = yield* HtmlPlay.make(
        composerWith([], [], { answers: ["PendingApproval"], toasts }),
        { initialChannel: accountId, locale: "en", workspaceId: wsId },
      );

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Harbour opens now");
      yield* play.click(publishNowButton);

      assert.deepStrictEqual(toasts, [tr.t("Posts.Composer.sentForApprovalNow")]);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("says a draft is saved", async () => {
    await Effect.gen(function* () {
      const created: string[] = [];
      const toasts: string[] = [];
      const play = yield* HtmlPlay.make(composerWith([], created, { toasts }), {
        initialChannel: accountId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Harbour opens at ten");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      assert.strictEqual(created.length, 1);
      assert.deepStrictEqual(toasts, [tr.t("Posts.Composer.saved")]);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("retries an unknown schedule with its command id and its time, whatever the field holds", async () => {
    await Effect.gen(function* () {
      const sent: SentPost[] = [];
      const play = yield* HtmlPlay.make(composerWith(sent, [], { answers: ["Unknown"] }), {
        initialChannel: accountId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Harbour opens at ten");
      yield* play.type(whenField, "2031-06-02T10:30");
      yield* play.click(scheduleButton);
      yield* play.type(whenField, "");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

      assert.strictEqual(sent.length, 2);
      assert.strictEqual(sent[1]?.commandId, "cmd_synthetic_1");
      assert.strictEqual(sent[1]?.postId, sent[0]?.postId);
      assert.deepStrictEqual(sent[1]?.when, sent[0]?.when);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});
