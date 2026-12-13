import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ChangeId } from "peal-domain-publishing/Change/Change";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { Platform } from "peal-domain-publishing/Send/Platform.external";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Grant, PlatformAdapter } from "../src/Platforms/Adapter.ts";
import { PlatformCalls } from "../src/Platforms/Calls.ts";
import { OutgoingReader } from "../src/Publishing/OutgoingReader.ts";
import { PlatformLive } from "../src/Publishing/PlatformLive.ts";
import { NoShortener } from "../src/Publishing/ShortenedText.ts";

// Regression tests for C-07 (Publishing): `PlatformLive` must read the live
// `Post` aggregate (`OutgoingReader.current` / `PostSnapshot`), never the
// lagging `Outgoing` view (`OutgoingReader.read`), during dispatch replay,
// immediate sends, thread parts, and live edits. Synthetic ids and text only.

const workspaceId = WorkspaceId.make("ws-synthetic");
const socialAccountId = SocialAccountId.make("sa-synthetic");
const postId = PostId.make("post-synthetic");
const targetId = PostTargetId.make("target-synthetic");
const startedAt = DateTime.makeUnsafe("2026-12-06T10:00:00Z");

const grant: Grant = {
  socialAccountId,
  secret: { accessToken: "synthetic-token", refreshToken: null },
};

const postWith = (opts: {
  readonly dispatched: boolean;
  readonly liveParts?: ReadonlyArray<{
    readonly index: number;
    readonly platformPostId: string;
    readonly permalink?: string | null;
  }>;
  readonly change?: {
    readonly changeId: ChangeId;
    readonly text: string | null;
    readonly commentsEnabled?: boolean;
  } | null;
}): PostState => ({
  _tag: "Created",
  workspaceId,
  authorId: null,
  content: {
    parts: [
      { text: "Part 0 synthetic text", media: [], altTexts: [], delaySeconds: 0 },
      { text: "Part 1 synthetic reply", media: [], altTexts: [], delaySeconds: 0 },
    ],
  },
  shortenLinks: false,
  revision: 1,
  requests: 0,
  approvedSubject: null,
  status: { _tag: "Draft" },
  targets: [
    {
      targetId,
      socialAccountId,
      round: 1,
      dueAt: null,
      status: { _tag: "Publishing", startedAt, cancelRequested: false },
      liveParts: (opts.liveParts ?? []).map((part) => ({
        index: part.index,
        round: 1,
        platformPostId: part.platformPostId,
        permalink: part.permalink ?? null,
        publishedAt: startedAt,
      })),
      calls: [
        {
          round: 1,
          part: 0,
          attempt: 1,
          startedAt,
          dispatched: opts.dispatched,
          outcome: null,
          after: null,
        },
      ],
      ...(opts.change === undefined || opts.change === null
        ? {}
        : {
            change: {
              changeId: opts.change.changeId,
              kind: opts.change.commentsEnabled !== undefined ? "commentsEnabled" : "edit",
              part: 0,
              text: opts.change.text,
              ...(opts.change.commentsEnabled === undefined
                ? {}
                : { commentsEnabled: opts.change.commentsEnabled }),
              partsLeft: [],
              calls: [],
              status: "pending" as const,
              failureCode: null,
              alreadyGone: false,
              requestedBy: null,
            },
          }),
    },
  ],
});

const harness = (opts: {
  readonly viewState: PostState;
  readonly aggregateState: PostState;
  readonly dispatchResult: boolean;
}) => {
  let publishCalls = 0;
  let editCalls = 0;
  let editedText: string | null = null;
  let lastReplyTo: { readonly parent: string; readonly root: string } | null = null;

  const adapter: PlatformAdapter = {
    platform: "mastodon",
    capabilities: { server: false, threads: true, maxMedia: 4, lookUp: false },
    signIn: {
      _tag: "Redirect",
      start: () => Effect.die(new Error("unused in PlatformLive test")),
      complete: () => Effect.die(new Error("unused in PlatformLive test")),
    },
    publish: (call) =>
      Effect.sync(() => {
        publishCalls += 1;
        lastReplyTo = call.replyTo;
        return {
          _tag: "Live" as const,
          platformPostId: `remote-${publishCalls}`,
          permalink: null,
        };
      }),
    resume: () => Effect.succeed({ _tag: "Unknown" as const, reason: "noResponse" as const }),
    edit: (call) =>
      Effect.sync(() => {
        editCalls += 1;
        editedText = call.text;
      }),
  };

  const calls = Layer.succeed(PlatformCalls, {
    through: (_id, use) => use(adapter, grant),
    withToken: () => Effect.die(new Error("unused in PlatformLive test")),
  });

  const reader = Layer.succeed(OutgoingReader, {
    read: () => Effect.succeed(opts.viewState),
    current: () => Effect.succeed(opts.aggregateState),
    rule: () => Effect.die(new Error("unused")),
    timetable: () => Effect.die(new Error("unused")),
    dispatch: () => Effect.succeed(opts.dispatchResult),
    fill: () => Effect.void,
  });

  const layer = PlatformLive.pipe(
    Layer.provide(Layer.mergeAll(calls, reader, NoShortener, RuntimeContext.phantom)),
  );

  return {
    layer,
    counts: () => ({ publishCalls, editCalls, editedText, lastReplyTo }),
  };
};

describe("PlatformLive authoritative PostSnapshot reads (C-07)", () => {
  it.effect(
    "dispatching returns unknown('interrupted') instead of retryable notSent when CallDispatched committed on Post aggregate but Outgoing view lags",
    () =>
      Effect.gen(function* () {
        const { layer, counts } = harness({
          // Lagging Outgoing view still shows dispatched: false
          viewState: postWith({ dispatched: false }),
          // Authoritative Post aggregate already committed CallDispatched (dispatched: true)
          aggregateState: postWith({ dispatched: true }),
          // Replay: DispatchCall returns false because CallDispatched already committed
          dispatchResult: false,
        });
        const platform = yield* Platform.pipe(Effect.provide(layer));
        const outcome = yield* platform.publish({
          postId,
          targetId,
          socialAccountId,
          round: 1,
          part: 0,
          attempt: 1,
          idempotencyKey: "idem-1",
          startedAt,
        });
        assert.deepStrictEqual(outcome, { _tag: "Unknown", reason: "interrupted" });
        assert.strictEqual(counts().publishCalls, 0);
      }).pipe(Effect.provide(RuntimeContext.phantom)),
  );

  it.effect(
    "dispatching returns retryable PlatformUnavailable(notSent) when Post aggregate confirms call was not dispatched",
    () =>
      Effect.gen(function* () {
        const { layer, counts } = harness({
          viewState: postWith({ dispatched: false }),
          aggregateState: postWith({ dispatched: false }),
          dispatchResult: false,
        });
        const platform = yield* Platform.pipe(Effect.provide(layer));
        const refusal = yield* platform
          .publish({
            postId,
            targetId,
            socialAccountId,
            round: 1,
            part: 0,
            attempt: 1,
            idempotencyKey: "idem-1",
            startedAt,
          })
          .pipe(Effect.flip);
        assert.strictEqual(refusal._tag, "PlatformUnavailable");
        if (refusal._tag === "PlatformUnavailable") {
          assert.strictEqual(refusal.code, "notSent");
        }
        assert.strictEqual(counts().publishCalls, 0);
      }).pipe(Effect.provide(RuntimeContext.phantom)),
  );

  it.effect(
    "immediate thread-part send reads authoritative Post aggregate even when Outgoing view lags (no spurious BadRequest)",
    () =>
      Effect.gen(function* () {
        const { layer, counts } = harness({
          // Lagging Outgoing view does not have liveParts[0] yet
          viewState: postWith({ dispatched: false, liveParts: [] }),
          // Authoritative Post aggregate already recorded liveParts[0]
          aggregateState: postWith({
            dispatched: false,
            liveParts: [{ index: 0, platformPostId: "remote-part-0" }],
          }),
          dispatchResult: true,
        });
        const platform = yield* Platform.pipe(Effect.provide(layer));
        const outcome = yield* platform.publish({
          postId,
          targetId,
          socialAccountId,
          round: 1,
          part: 1,
          attempt: 1,
          idempotencyKey: "idem-part-1",
          startedAt,
        });
        assert.strictEqual(outcome._tag, "Live");
        assert.strictEqual(counts().publishCalls, 1);
        assert.deepStrictEqual(counts().lastReplyTo, {
          parent: "remote-part-0",
          root: "remote-part-0",
        });
      }).pipe(Effect.provide(RuntimeContext.phantom)),
  );

  it.effect(
    "live edit reads authoritative Post aggregate even when Outgoing view has not projected ChangeRequested",
    () =>
      Effect.gen(function* () {
        const changeId = ChangeId.make("chg-1");
        const { layer, counts } = harness({
          viewState: postWith({ dispatched: true, change: null }),
          aggregateState: postWith({
            dispatched: true,
            change: { changeId, text: "Edited synthetic text" },
          }),
          dispatchResult: true,
        });
        const platform = yield* Platform.pipe(Effect.provide(layer));
        yield* platform.edit({
          postId,
          targetId,
          socialAccountId,
          changeId,
          part: 0,
          platformPostId: "remote-1",
          attempt: 1,
          resumed: false,
        });
        assert.strictEqual(counts().editCalls, 1);
        assert.strictEqual(counts().editedText, "Edited synthetic text");
      }).pipe(Effect.provide(RuntimeContext.phantom)),
  );
});
