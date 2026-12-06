import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Ref, Stream } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { PostComposerPage } from "#pages/posts.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_00000000000000000000000000000001");
const tr = createTranslator("en");

interface RecordedCall {
  readonly commandId: string | undefined;
  readonly postId: string;
  readonly text: string;
}

const Composer = Component.provide(
  PostComposerPage,
  Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
);

const makeComposerLayer = (options: {
  readonly onCreatePost: (
    call: RecordedCall,
  ) => Effect.Effect<never | { readonly postId: string }, unknown>;
  readonly onSendPost?: (
    call: RecordedCall,
  ) => Effect.Effect<never | { readonly postId: string }, unknown>;
}) => {
  let seq = 0;

  return Layer.mergeAll(
    SocialAccountsUI.Roster.toLayer(
      Effect.succeed(
        () =>
          Stream.make({
            cursor: 1,
            state: Option.some({ accounts: {} }),
          }) as never,
      ),
    ),
    PublishingUI.CreatePost.toLayer(
      Effect.succeed(
        ({ commandId, input }) =>
          options.onCreatePost({
            commandId,
            postId: input.postId,
            text: input.content.parts[0]?.text ?? "",
          }) as never,
      ),
    ),
    PublishingUI.SendPost.toLayer(
      Effect.succeed(
        ({ commandId, input }) =>
          (options.onSendPost
            ? options.onSendPost({
                commandId,
                postId: input.postId,
                text: input.content.parts[0]?.text ?? "",
              })
            : Effect.succeed({ postId: input.postId })) as never,
      ),
    ),
    Layer.succeed(
      NewEntitySuffix,
      Effect.sync(() => {
        seq += 1;

        return `synthetic_000${String(seq)}`;
      }),
    ),
    Router.static({
      routes: AppRoute,
      url: `/${wsId}/posts/new`,
    }),
    Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
  ).pipe(Layer.provideMerge(Query.layer()));
};

describe("PostComposerPage Unknown outcome protection", () => {
  it("preserves Unknown alert, postId, and commandId across edits and reuses them on resubmit", async () => {
    await Effect.gen(function* () {
      const calls = yield* Ref.make<readonly RecordedCall[]>([]);
      let attempt = 0;

      const layer = makeComposerLayer({
        onCreatePost: (call) =>
          Effect.gen(function* () {
            yield* Ref.update(calls, (prev) => [...prev, call]);
            attempt += 1;

            if (attempt === 1) {
              return yield* Effect.fail({
                _tag: "Unknown" as const,
                commandId: "cmd_original_unknown",
              });
            }

            return { postId: call.postId };
          }),
      });

      const play = yield* HtmlPlay.make(Component.provide(Composer, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Initial draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      // Unknown alert and Retry button are shown.
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toExist();

      // Editing text, title, and schedule must NOT clear the Unknown alert or mint a new postId.
      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Edited draft");
      yield* play.type(HtmlLocator.label(tr.t("Articles.editor.title")), "Draft title");
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toExist();

      // Clicking Save Draft again must reuse the original postId and commandId (idempotent).
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      const recorded = yield* Ref.get(calls);

      assert.strictEqual(recorded.length, 2);
      assert.strictEqual(recorded[0]?.postId, "post_synthetic_0001");
      assert.strictEqual(recorded[1]?.postId, "post_synthetic_0001");
      assert.strictEqual(recorded[1]?.commandId, "cmd_original_unknown");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("allocates a fresh postId after a definitive Rejected refusal and edit", async () => {
    await Effect.gen(function* () {
      const calls = yield* Ref.make<readonly RecordedCall[]>([]);
      let attempt = 0;

      const layer = makeComposerLayer({
        onCreatePost: (call) =>
          Effect.gen(function* () {
            yield* Ref.update(calls, (prev) => [...prev, call]);
            attempt += 1;

            if (attempt === 1) {
              return yield* Effect.fail({
                _tag: "Rejected" as const,
                commandId: "cmd_rejected_1",
                rejection: { _tag: "ContentRejected" as const },
              });
            }

            return { postId: call.postId };
          }),
      });

      const play = yield* HtmlPlay.make(Component.provide(Composer, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Bad draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      // Editing after a definitive refusal clears the refusal and allows a fresh submission.
      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Fixed draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      const recorded = yield* Ref.get(calls);

      assert.strictEqual(recorded.length, 2);
      assert.strictEqual(recorded[0]?.postId, "post_synthetic_0001");
      assert.strictEqual(recorded[1]?.postId, "post_synthetic_0002");
      assert.strictEqual(recorded[1]?.commandId, undefined);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});
