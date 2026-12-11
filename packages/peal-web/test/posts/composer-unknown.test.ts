import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Ref, Stream } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PublishingUI, SocialAccountsUI, UploadMediaFileCommand } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { PostComposerPage } from "#pages/posts.ts";
import { AppRoute } from "#routes.ts";
import { unmeteredBillingLayer } from "../unmetered-billing-layer.ts";

const wsId = WorkspaceId.make("ws_00000000000000000000000000000001");
const tr = createTranslator("en");

interface RecordedCall {
  readonly command: "CreatePost" | "SendPost";
  readonly commandId: string | undefined;
  readonly postId: string;
  readonly text: string;
}

type MockCommandFailure =
  | { readonly _tag: "Unknown"; readonly commandId: string }
  | {
      readonly _tag: "TimedOut";
      readonly commandId: string;
      readonly receipt: { readonly stream: string; readonly version: number };
    }
  | {
      readonly _tag: "Rejected";
      readonly commandId: string;
      readonly rejection: { readonly _tag: "ContentRejected" };
    };

const Composer = Component.provide(
  PostComposerPage,
  Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
);

/**
 * Simulates `@alchemy.run/domain`'s idempotency ledger:
 * - Resending a committed `commandId` with the identical payload replays its receipt.
 * - Resending a committed `commandId` with ANY different payload fails with
 *   `CommandIdReused`, which `DomainEffectUI.classifyFailure` maps to `{ _tag: "Unknown", commandId }`.
 */
const makeStrictIdempotencyServer = (options: {
  readonly firstFailure: "Unknown" | "TimedOut";
}) => {
  const calls: RecordedCall[] = [];
  const committedByCommandId = new Map<string, string>();
  const committedPostIds = new Set<string>();
  let commandIdReusedCount = 0;
  let commandSeq = 0;
  let firstDone = false;

  const fingerprintOf = (call: RecordedCall) =>
    JSON.stringify({
      command: call.command,
      postId: call.postId,
      text: call.text,
    });

  const handle = (
    call: RecordedCall,
  ): Effect.Effect<{ readonly postId: string }, MockCommandFailure> =>
    Effect.suspend((): Effect.Effect<{ readonly postId: string }, MockCommandFailure> => {
      calls.push(call);
      const effectiveCommandId = call.commandId ?? `cmd_generated_${String((commandSeq += 1))}`;
      const fingerprint = fingerprintOf(call);
      const existing = committedByCommandId.get(effectiveCommandId);

      if (existing !== undefined) {
        if (existing !== fingerprint) {
          commandIdReusedCount += 1;

          return Effect.fail({
            _tag: "Unknown" as const,
            commandId: effectiveCommandId,
          });
        }

        // Exact payload replay returns the original committed receipt idempotently.
        return Effect.succeed({ postId: call.postId });
      }

      // First time this commandId is seen: commit on server.
      committedByCommandId.set(effectiveCommandId, fingerprint);
      committedPostIds.add(call.postId);

      if (!firstDone) {
        firstDone = true;

        if (options.firstFailure === "TimedOut") {
          return Effect.fail({
            _tag: "TimedOut" as const,
            commandId: effectiveCommandId,
            receipt: { stream: `post:${call.postId}`, version: 1 },
          });
        }

        return Effect.fail({
          _tag: "Unknown" as const,
          commandId: effectiveCommandId,
        });
      }

      return Effect.succeed({ postId: call.postId });
    });

  return {
    calls,
    committedPostIds,
    get commandIdReusedCount() {
      return commandIdReusedCount;
    },
    handle,
  };
};

const makeComposerLayer = (options: {
  readonly onCreatePost: (
    call: RecordedCall,
  ) => Effect.Effect<{ readonly postId: string }, MockCommandFailure>;
  readonly onSendPost?: (
    call: RecordedCall,
  ) => Effect.Effect<{ readonly postId: string }, MockCommandFailure>;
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
            command: "CreatePost",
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
                command: "SendPost",
                commandId,
                postId: input.postId,
                text: input.content.parts[0]?.text ?? "",
              })
            : Effect.succeed({ postId: input.postId })) as never,
      ),
    ),
    UploadMediaFileCommand.toLayer(
      Effect.succeed(() => Effect.die(new Error("unexpected upload in composer-unknown test"))),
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
    unmeteredBillingLayer,
  ).pipe(Layer.provideMerge(Query.layer()));
};

describe("PostComposerPage Unknown & TimedOut outcome protection", () => {
  it("reuses exact (commandId, postId, payload) on re-click after Unknown when payload is unchanged", async () => {
    await Effect.gen(function* () {
      const server = makeStrictIdempotencyServer({ firstFailure: "Unknown" });
      const layer = makeComposerLayer({
        onCreatePost: server.handle,
        onSendPost: server.handle,
      });

      const play = yield* HtmlPlay.make(Component.provide(Composer, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Initial draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toExist();

      // Re-clicking Save Draft without changing the submitted payload replays the exact command idempotently.
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      assert.strictEqual(server.calls.length, 2);
      assert.strictEqual(server.commandIdReusedCount, 0);
      assert.strictEqual(server.committedPostIds.size, 1);
      assert.strictEqual(server.calls[0]?.postId, "post_synthetic_0001");
      assert.strictEqual(server.calls[1]?.postId, "post_synthetic_0001");
      assert.strictEqual(server.calls[1]?.commandId, "cmd_generated_1");
      assert.strictEqual(server.calls[1]?.text, "Initial draft");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("replays the exact snapshotted payload on Retry even after the user edits text following Unknown", async () => {
    await Effect.gen(function* () {
      const server = makeStrictIdempotencyServer({ firstFailure: "Unknown" });
      const layer = makeComposerLayer({
        onCreatePost: server.handle,
        onSendPost: server.handle,
      });

      const play = yield* HtmlPlay.make(Component.provide(Composer, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Initial draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toExist();

      // User edits text and title while the Unknown alert is visible.
      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Edited draft");
      yield* play.type(HtmlLocator.label(tr.t("Articles.editor.title")), "Draft title");
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toExist();

      // Clicking Retry must replay the exact snapshotted payload ("Initial draft") under cmd_generated_1,
      // avoiding CommandIdReused and deduplicating idempotently on the server.
      yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

      assert.strictEqual(server.calls.length, 2);
      assert.strictEqual(server.commandIdReusedCount, 0);
      assert.strictEqual(server.committedPostIds.size, 1);
      assert.strictEqual(server.calls[0]?.postId, "post_synthetic_0001");
      assert.strictEqual(server.calls[1]?.postId, "post_synthetic_0001");
      assert.strictEqual(server.calls[1]?.commandId, "cmd_generated_1");
      assert.strictEqual(server.calls[1]?.text, "Initial draft");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("never livelocks with CommandIdReused when the user edits payload after Unknown and clicks Save Draft", async () => {
    await Effect.gen(function* () {
      const server = makeStrictIdempotencyServer({ firstFailure: "Unknown" });
      const layer = makeComposerLayer({
        onCreatePost: server.handle,
        onSendPost: server.handle,
      });

      const play = yield* HtmlPlay.make(Component.provide(Composer, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Initial draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toExist();

      // User changes the draft text and submits Save Draft (not Retry).
      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Edited draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      // Must NOT reuse cmd_generated_1 with the modified text (which would cause CommandIdReused -> Unknown livelock).
      assert.strictEqual(server.calls.length, 2);
      assert.strictEqual(server.commandIdReusedCount, 0);
      assert.strictEqual(server.calls[1]?.postId, "post_synthetic_0002");
      assert.strictEqual(server.calls[1]?.commandId, undefined);
      assert.strictEqual(server.calls[1]?.text, "Edited draft");
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toBeAbsent();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("never reuses CreatePost commandId when switching to Publish Now after Unknown", async () => {
    await Effect.gen(function* () {
      const server = makeStrictIdempotencyServer({ firstFailure: "Unknown" });
      const layer = makeComposerLayer({
        onCreatePost: server.handle,
        onSendPost: server.handle,
      });

      const play = yield* HtmlPlay.make(Component.provide(Composer, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Initial draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toExist();

      // Switching action from draft (CreatePost) to publishNow (SendPost) must allocate a fresh command.
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.publishNow") }));

      assert.strictEqual(server.calls.length, 2);
      assert.strictEqual(server.commandIdReusedCount, 0);
      assert.strictEqual(server.calls[0]?.command, "CreatePost");
      assert.strictEqual(server.calls[1]?.command, "SendPost");
      assert.strictEqual(server.calls[1]?.postId, "post_synthetic_0002");
      assert.strictEqual(server.calls[1]?.commandId, undefined);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("treats TimedOut as committed and never traps the composer in a CommandIdReused loop", async () => {
    await Effect.gen(function* () {
      const server = makeStrictIdempotencyServer({ firstFailure: "TimedOut" });
      const layer = makeComposerLayer({
        onCreatePost: server.handle,
        onSendPost: server.handle,
      });

      const play = yield* HtmlPlay.make(Component.provide(Composer, layer), {
        locale: "en",
        workspaceId: wsId,
      });

      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Committed draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      // TimedOut means the write committed; no Retry button is offered and CreatePost is not retried.
      assert.strictEqual(server.calls.length, 1);
      assert.strictEqual(server.committedPostIds.size, 1);
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }))
        .toBeAbsent();

      // Even if the composer remains mounted (e.g. static router), editing and saving again must
      // start fresh and never reuse the timed-out commandId.
      yield* play.type(HtmlLocator.label(tr.t("Posts.Composer.textLabel")), "Follow-up draft");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.Composer.saveDraft") }));

      assert.strictEqual(server.calls.length, 2);
      assert.strictEqual(server.commandIdReusedCount, 0);
      assert.strictEqual(server.calls[1]?.postId, "post_synthetic_0002");
      assert.strictEqual(server.calls[1]?.commandId, undefined);
      assert.strictEqual(server.calls[1]?.text, "Follow-up draft");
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
