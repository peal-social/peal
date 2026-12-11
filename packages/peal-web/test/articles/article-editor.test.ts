import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Ref, Stream } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { When } from "peal-domain-blogs/Schedule/Schedule";
import { TimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BlogsUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { ArticleEditorPage } from "#pages/blogs.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_00000000000000000000000000000001");
const channelId = SocialAccountId.make("sa_00000000000000000000000000000001");
const existingArticleId = ArticleId.make("art_000000000000000000000000000001");
const coverId = MediaAssetId.make("00000000-0000-7000-8000-000000000010");
const createdAt = DateTime.makeUnsafe("2026-06-15T07:00:00Z");

const existingContent: Content = {
  body: {
    content: [
      {
        content: [{ text: "Existing body paragraph", type: "text" }],
        type: "paragraph",
      },
    ],
    type: "doc",
  },
  categories: ["guides"],
  coverId,
  excerpt: "Existing summary",
  siteStatus: "draft",
  tags: ["launch"],
  title: "Original Title",
};

const existingCreatedState = {
  _tag: "Created" as const,
  articleId: existingArticleId,
  content: existingContent,
  createdAt,
  live: null,
  socialAccountId: channelId,
  status: { _tag: "Draft" as const },
  workspaceId: wsId,
};

const fakeReceipt = { stream: "test", version: 1 } as const;
const fakeStandingSuccess = () =>
  Effect.succeed({
    commandId: "cmd_test",
    commits: [fakeReceipt],
    receipt: fakeReceipt,
    reply: { revision: 1, round: 1, status: "Draft" as const },
  });
const unexpectedCommand = () => Effect.die(new Error("unexpected command call in test"));

const makeEditorLayer = (options: {
  readonly detailsStream: Stream.Stream<{
    readonly cursor: number;
    readonly state: Option.Option<unknown>;
  }>;
  readonly onCreate?: (content: Content) => Effect.Effect<void>;
  readonly onEdit?: (content: Content) => Effect.Effect<void>;
  readonly onSchedule?: (
    when: When,
    commandId: string | undefined,
  ) => Effect.Effect<unknown, unknown>;
}) =>
  Layer.mergeAll(
    BlogsUI.Details.toLayer(Effect.succeed(() => options.detailsStream as never)),
    BlogsUI.CreateArticle.toLayer(
      Effect.succeed(({ input }) =>
        (options.onCreate ? options.onCreate(input.content) : Effect.void).pipe(
          Effect.flatMap(fakeStandingSuccess),
        ),
      ),
    ),
    BlogsUI.EditArticle.toLayer(
      Effect.succeed(({ input }) =>
        (options.onEdit ? options.onEdit(input.content) : Effect.void).pipe(
          Effect.flatMap(fakeStandingSuccess),
        ),
      ),
    ),
    BlogsUI.DeleteArticle.toLayer(Effect.succeed(unexpectedCommand)),
    BlogsUI.RetryArticle.toLayer(Effect.succeed(unexpectedCommand)),
    BlogsUI.ScheduleArticle.toLayer(
      Effect.succeed(({ commandId, input }) =>
        options.onSchedule
          ? (options.onSchedule(input.when, commandId) as never)
          : unexpectedCommand(),
      ),
    ),
    BlogsUI.UnpublishArticle.toLayer(Effect.succeed(unexpectedCommand)),
    BlogsUI.UnscheduleArticle.toLayer(Effect.succeed(unexpectedCommand)),
    BlogsUI.UpdateArticle.toLayer(Effect.succeed(unexpectedCommand)),
    Layer.succeed(NewEntitySuffix, Effect.succeed("synthetic_0001")),
    Router.static({
      routes: AppRoute,
      url: `/${wsId}/blogs/${channelId}/${existingArticleId}`,
    }),
    Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
  ).pipe(Layer.provideMerge(Query.layer()));

const Editor = Component.provide(
  ArticleEditorPage,
  Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
);

describe("ArticleEditorPage", () => {
  it("preserves existing body and metadata when editing only the title", async () => {
    await Effect.gen(function* () {
      const saved = yield* Ref.make<readonly Content[]>([]);

      const layer = makeEditorLayer({
        detailsStream: Stream.make({
          cursor: 1,
          state: Option.some(existingCreatedState),
        }),
        onEdit: (content) => Ref.update(saved, (all) => [...all, content]),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.expect(HtmlLocator.label("Title")).toHaveValue("Original Title");
      yield* play.type(HtmlLocator.label("Title"), "Updated Title");
      yield* play.click(HtmlLocator.role("button", { name: "Save" }));

      const edits = yield* Ref.get(saved);

      assert.strictEqual(edits.length, 1);
      assert.strictEqual(edits[0]?.title, "Updated Title");
      assert.deepStrictEqual(edits[0]?.body, existingContent.body);
      assert.strictEqual(edits[0]?.excerpt, existingContent.excerpt);
      assert.deepStrictEqual(edits[0]?.categories, existingContent.categories);
      assert.deepStrictEqual(edits[0]?.tags, existingContent.tags);
      assert.strictEqual(edits[0]?.coverId, existingContent.coverId);
      assert.strictEqual(edits[0]?.siteStatus, existingContent.siteStatus);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("preserves existing title and metadata when editing only the body", async () => {
    await Effect.gen(function* () {
      const saved = yield* Ref.make<readonly Content[]>([]);

      const layer = makeEditorLayer({
        detailsStream: Stream.make({
          cursor: 1,
          state: Option.some(existingCreatedState),
        }),
        onEdit: (content) => Ref.update(saved, (all) => [...all, content]),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.fire(Locator.tag("peal-tiptap"), "content-change", {
        detail: { html: "<p>Revised body paragraph</p>" },
      });
      yield* play.click(HtmlLocator.role("button", { name: "Save" }));

      const edits = yield* Ref.get(saved);

      assert.strictEqual(edits.length, 1);
      assert.strictEqual(edits[0]?.title, "Original Title");
      assert.deepStrictEqual(edits[0]?.body, {
        content: [
          {
            content: [{ text: "Revised body paragraph", type: "text" }],
            type: "paragraph",
          },
        ],
        type: "doc",
      });
      assert.strictEqual(edits[0]?.excerpt, existingContent.excerpt);
      assert.strictEqual(edits[0]?.siteStatus, existingContent.siteStatus);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("disables saving an existing article before details have loaded", async () => {
    await Effect.gen(function* () {
      const saved = yield* Ref.make<readonly Content[]>([]);

      const layer = makeEditorLayer({
        detailsStream: Stream.never,
        onEdit: (content) => Ref.update(saved, (all) => [...all, content]),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.expect(HtmlLocator.role("button", { name: "Save" })).toBeDisabled();
      assert.strictEqual((yield* Ref.get(saved)).length, 0);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("creates a new article without waiting for details", async () => {
    await Effect.gen(function* () {
      const created = yield* Ref.make<readonly Content[]>([]);

      const layer = makeEditorLayer({
        detailsStream: Stream.never,
        onCreate: (content) => Ref.update(created, (all) => [...all, content]),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: null,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label("Title"), "Brand New Article");
      yield* play.fire(Locator.tag("peal-tiptap"), "content-change", {
        detail: { html: "<p>Fresh body text</p>" },
      });
      yield* play.click(HtmlLocator.role("button", { name: "Save" }));

      const articles = yield* Ref.get(created);

      assert.strictEqual(articles.length, 1);
      assert.strictEqual(articles[0]?.title, "Brand New Article");
      assert.deepStrictEqual(articles[0]?.body, {
        content: [
          {
            content: [{ text: "Fresh body text", type: "text" }],
            type: "paragraph",
          },
        ],
        type: "doc",
      });
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("allows removing an existing cover image via draftOf/contentOf", async () => {
    await Effect.gen(function* () {
      const saved = yield* Ref.make<readonly Content[]>([]);

      const layer = makeEditorLayer({
        detailsStream: Stream.make({
          cursor: 1,
          state: Option.some(existingCreatedState),
        }),
        onEdit: (content) => Ref.update(saved, (all) => [...all, content]),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.click(HtmlLocator.role("button", { name: "Remove" }));
      yield* play.click(HtmlLocator.role("button", { name: "Save" }));

      const edits = yield* Ref.get(saved);

      assert.strictEqual(edits.length, 1);
      assert.strictEqual(edits[0]?.coverId, null);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("hydrates scheduled wall-clock time via draftOf and renders structured site violations", async () => {
    await Effect.gen(function* () {
      const scheduledWhen = yield* Ref.make<readonly When[]>([]);
      const scheduledState = {
        ...existingCreatedState,
        status: {
          _tag: "Scheduled" as const,
          schedule: {
            at: DateTime.makeUnsafe("2026-11-20T08:30:00Z"),
            timeZone: TimeZone.make("UTC"),
          },
          sendAt: DateTime.makeUnsafe("2026-11-20T08:30:00Z"),
        },
      };

      const layer = makeEditorLayer({
        detailsStream: Stream.make({
          cursor: 1,
          state: Option.some(scheduledState),
        }),
        onSchedule: (when) =>
          Ref.update(scheduledWhen, (all) => [...all, when]).pipe(
            Effect.flatMap(() =>
              Effect.fail({
                _tag: "Rejected" as const,
                commandId: "cmd_sched_1",
                rejection: {
                  _tag: "ArticleRejected" as const,
                  violations: [{ _tag: "titleMissing" as const }, { _tag: "timeInPast" as const }],
                },
              }),
            ),
          ),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.click(HtmlLocator.role("button", { name: "Schedule" }));

      const calls = yield* Ref.get(scheduledWhen);

      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0]?._tag, "Instant");
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Give it a title. That time has passed.");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("retries an unknown schedule with its time and command id after the time is cleared", async () => {
    await Effect.gen(function* () {
      const calls = yield* Ref.make<readonly (readonly [When, string | undefined])[]>([]);
      const scheduledState = {
        ...existingCreatedState,
        status: {
          _tag: "Scheduled" as const,
          schedule: {
            at: DateTime.makeUnsafe("2031-06-02T08:30:00Z"),
            timeZone: TimeZone.make("UTC"),
          },
          sendAt: DateTime.makeUnsafe("2031-06-02T08:30:00Z"),
        },
      };

      const layer = makeEditorLayer({
        detailsStream: Stream.make({ cursor: 1, state: Option.some(scheduledState) }),
        onSchedule: (when, commandId) =>
          Ref.updateAndGet(calls, (all) => [...all, [when, commandId] as const]).pipe(
            Effect.flatMap((all) =>
              all.length === 1
                ? Effect.fail({ _tag: "Unknown" as const, commandId: "cmd_sched_unknown" })
                : fakeStandingSuccess(),
            ),
          ),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.click(HtmlLocator.role("button", { name: "Schedule" }));
      yield* play.type(HtmlLocator.label("Time"), "");
      yield* play.click(HtmlLocator.role("button", { name: "Try again" }));

      const [first, retry] = yield* Ref.get(calls);

      assert.strictEqual(first?.[0]._tag, "Instant");
      assert.deepStrictEqual(retry?.[0], first?.[0]);
      assert.strictEqual(retry?.[1], "cmd_sched_unknown");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("sends nothing for a time it cannot read, and says so at the field", async () => {
    await Effect.gen(function* () {
      const calls = yield* Ref.make(0);

      const layer = makeEditorLayer({
        detailsStream: Stream.make({ cursor: 1, state: Option.some(existingCreatedState) }),
        onSchedule: () => Ref.update(calls, (n) => n + 1).pipe(Effect.flatMap(fakeStandingSuccess)),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label("Time"), "2031-02-30T10:30");

      yield* play.expect(HtmlLocator.role("button", { name: "Schedule" })).toBeAbsent();
      yield* play.expect(HtmlLocator.label("Time")).toHaveAttribute("aria-invalid", "true");
      yield* play.expect(Locator.text("Pick a valid date and time.")).toExist();
      assert.strictEqual(yield* Ref.get(calls), 0);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("changes site status through uiSelect with zero native select elements", async () => {
    await Effect.gen(function* () {
      const saved = yield* Ref.make<readonly Content[]>([]);

      const layer = makeEditorLayer({
        detailsStream: Stream.make({
          cursor: 1,
          state: Option.some(existingCreatedState),
        }),
        onEdit: (content) => Ref.update(saved, (all) => [...all, content]),
      });

      const play = yield* HtmlPlay.make(Component.provide(Editor, layer), {
        articleId: existingArticleId,
        channelId,
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.expect(Locator.tag("select")).toBeAbsent();

      const tr = createTranslator("en");
      const statusTrigger = HtmlLocator.role("combobox", {
        name: tr.t("Articles.editor.siteStatus"),
      });
      yield* play.expect(statusTrigger).toExist();
      yield* play.click(statusTrigger);
      yield* play.click(
        HtmlLocator.role("option", { name: tr.t("Articles.editor.status.publish") }),
      );
      yield* play.click(HtmlLocator.role("button", { name: "Save" }));

      const edits = yield* Ref.get(saved);

      assert.strictEqual(edits.length, 1);
      assert.strictEqual(edits[0]?.siteStatus, "publish");
      assert.strictEqual(edits[0]?.title, existingContent.title);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});
