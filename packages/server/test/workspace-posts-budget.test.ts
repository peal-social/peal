import { describe, expect, it } from "@effect/vitest";
import type { PostStatus } from "@peal/domain";
import {
  CancelPost,
  CreatePost,
  CreateWorkspace,
  maxOpenPostsLength,
  openPostsLength,
  PealApi,
  RecordTargetOutcome,
  SchedulePost,
  StartPostPublishing,
  UpdatePost,
} from "@peal/domain";
import type { MediaAssetId } from "@peal/shared/Ids";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { maxPostParts, maxPostTextLength } from "@peal/shared/PostText";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
  PealRuntimePostgres,
} from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import {
  makeWorkspacePostsTracker,
  makeWorkspacePostsTxDelta,
  mergeWorkspacePostsTxDelta,
  noopPostRoomReservation,
  WorkspacePostsBudget,
} from "../src/runtime/WorkspacePostsBudget.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

interface SyntheticPost {
  readonly parts?: readonly { readonly mediaIds: readonly MediaAssetId[]; readonly text: string }[];
  readonly status: PostStatus;
  readonly title: string;
}

const makeSnapshot = (posts: ReadonlyMap<string, SyntheticPost>) => {
  const entries = [...posts.entries()];

  return {
    checkpoints: Object.fromEntries(entries.map(([id]) => [`Post/${id}`, 1])),
    seq: 0,
    state: { posts: Object.fromEntries(entries) },
    version: entries.length,
  };
};

const deliveryFor = (postId: string) => ({
  delivery: { seq: 1, source: `Post/${postId}` },
  seqs: [],
});

const emptyMediaIds: readonly MediaAssetId[] = [];

const partsOf = (count: number, character: string) =>
  Array.from({ length: count }, () => ({
    mediaIds: emptyMediaIds,
    text: character.repeat(maxPostTextLength),
  }));

const makeExactParts = (totalTextLength: number) => {
  const parts: Array<{ readonly mediaIds: readonly MediaAssetId[]; readonly text: string }> = [];
  let left = totalTextLength;
  while (left > 0) {
    const take = Math.min(left, maxPostTextLength);
    parts.push({ mediaIds: emptyMediaIds, text: "x".repeat(take) });
    left -= take;
  }

  return parts;
};

const makeMemoryRuntimeLayer = () => {
  const base = Layer.mergeAll(
    OperationalStoreMemory,
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
    }),
  );
  const sessions = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(base), Layer.orDie),
    TokenVaultLive.pipe(Layer.provide(base)),
  );
  const infra = Layer.mergeAll(
    base,
    sessions,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, sessions))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    externals,
    makePealRuntimeInMemory().layer.pipe(Layer.provide(externals)),
  );
};

const makePostgresRuntimeLayer = (databaseUrl: string) => {
  const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 6);
  const base = Layer.mergeAll(
    OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
    }),
  );
  const sessions = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(base), Layer.orDie),
    TokenVaultLive.pipe(Layer.provide(base)),
  );
  const infra = Layer.mergeAll(
    base,
    sessions,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, sessions))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    externals,
    PealRuntimePostgres.pipe(Layer.provide(externals), Layer.provide(sqlLayer)),
  );
};

const verifyBudgetParityProgram = Effect.gen(function* () {
  const auth = yield* AuthService;
  const peal = yield* PealApi.Client;
  const systemHeaders = yield* auth.internalSystemHeaders("workspace-posts-budget-test");

  const wsA = WorkspaceId.make("ws_budget_a");
  const wsB = WorkspaceId.make("ws_budget_b");
  const ownerA = UserId.make("usr_budget_a");
  const ownerB = UserId.make("usr_budget_b");

  yield* auth.registerSession({
    role: "owner",
    secondFactor: true,
    token: "tok_budget_a",
    userId: ownerA,
    workspaceId: wsA,
  });
  yield* auth.registerSession({
    role: "owner",
    secondFactor: true,
    token: "tok_budget_b",
    userId: ownerB,
    workspaceId: wsB,
  });
  const headersA = Headers.fromInput({ authorization: "Bearer tok_budget_a" });
  const headersB = Headers.fromInput({ authorization: "Bearer tok_budget_b" });

  yield* peal.CreateWorkspace(
    new CreateWorkspace({
      name: "Budget A",
      ownerId: ownerA,
      slug: "budget-a",
      timeZone: TimeZone.make("UTC"),
      workspaceId: wsA,
    }),
    { consistency: "strong", headers: headersA },
  );
  yield* peal.CreateWorkspace(
    new CreateWorkspace({
      name: "Budget B",
      ownerId: ownerB,
      slug: "budget-b",
      timeZone: TimeZone.make("UTC"),
      workspaceId: wsB,
    }),
    { consistency: "strong", headers: headersB },
  );

  const chunkParts = partsOf(9, "a");
  const chunkLength = 9 * maxPostTextLength;
  const initialCount = Math.floor((maxOpenPostsLength - 100_000) / chunkLength);

  const createChunk = (workspaceId: WorkspaceId, headers: Headers.Headers, postId: string) =>
    peal.CreatePost(
      new CreatePost({
        idempotencyKey: `idem_${postId}`,
        parts: chunkParts,
        postId: PostId.make(postId),
        targets: [
          {
            platform: "linkedin",
            socialAccountId: SocialAccountId.make("sa_li_1"),
            targetId: PostTargetId.make(`tgt_${postId}`),
          },
        ],
        workspaceId,
      }),
      { consistency: "strong", headers },
    );

  for (let index = 0; index < initialCount; index += 1) {
    yield* createChunk(wsA, headersA, `post_fill_${String(index)}`);
  }

  // Exact 6 MiB boundary calculation from authoritative WorkspacePosts state.
  const view = yield* peal.WorkspacePosts.get(wsA, { headers: headersA });
  if (view === null) {
    return yield* Effect.die("Expected WorkspacePosts view to be populated");
  }
  const currentOpen = openPostsLength(view.posts, "post_boundary_fit");
  const boundaryTargets = [
    {
      platform: "linkedin" as const,
      socialAccountId: SocialAccountId.make("sa_li_1"),
      targetId: PostTargetId.make("tgt_boundary"),
    },
  ];
  const emptyEnvelope = JSON.stringify({
    parts: [{ mediaIds: [], text: "" }],
    targets: boundaryTargets,
    title: "B",
  });
  const baseTextLen = maxOpenPostsLength - currentOpen - emptyEnvelope.length;
  expect(baseTextLen).toBeGreaterThan(100);
  expect(baseTextLen).toBeLessThan(maxPostTextLength * maxPostParts);

  const probeParts = makeExactParts(baseTextLen);
  const probeLen = JSON.stringify({
    parts: probeParts,
    targets: boundaryTargets,
    title: "B",
  }).length;
  const adjustedTextLen = baseTextLen + (maxOpenPostsLength - currentOpen - probeLen);
  const fittingParts = makeExactParts(adjustedTextLen);
  const overByOneParts = makeExactParts(adjustedTextLen + 1);
  expect(
    currentOpen +
      JSON.stringify({ parts: fittingParts, targets: boundaryTargets, title: "B" }).length,
  ).toBe(maxOpenPostsLength);
  expect(
    currentOpen +
      JSON.stringify({ parts: overByOneParts, targets: boundaryTargets, title: "B" }).length,
  ).toBe(maxOpenPostsLength + 1);

  // 1 character over 6 MiB MUST fail with WorkspacePostsFull.
  const over = yield* peal
    .CreatePost(
      new CreatePost({
        idempotencyKey: "idem_over_by_one",
        parts: overByOneParts,
        postId: PostId.make("post_over_by_one"),
        targets: boundaryTargets,
        title: "B",
        workspaceId: wsA,
      }),
      { headers: headersA },
    )
    .pipe(Effect.flip);
  expect(over._tag).toBe("WorkspacePostsFull");

  // Exact 6 MiB boundary MUST succeed.
  yield* peal.CreatePost(
    new CreatePost({
      idempotencyKey: "idem_exact_fit",
      parts: fittingParts,
      postId: PostId.make("post_exact_fit"),
      targets: boundaryTargets,
      title: "B",
      workspaceId: wsA,
    }),
    { consistency: "strong", headers: headersA },
  );

  // Workspace isolation: wsB is unaffected while wsA is full.
  yield* createChunk(wsB, headersB, "post_other_1");

  // UpdatePost excludes its own old length: replacing post_fill_0 with equal size succeeds even at 6 MiB.
  yield* peal.UpdatePost(
    new UpdatePost({
      parts: chunkParts,
      postId: PostId.make("post_fill_0"),
      targets: [
        {
          platform: "linkedin",
          socialAccountId: SocialAccountId.make("sa_li_1"),
          targetId: PostTargetId.make("tgt_post_fill_0"),
        },
      ],
      workspaceId: wsA,
    }),
    { consistency: "strong", headers: headersA },
  );

  // Growing post_fill_0 past 6 MiB MUST fail with WorkspacePostsFull.
  const overUpdate = yield* peal
    .UpdatePost(
      new UpdatePost({
        parts: partsOf(maxPostParts, "z"),
        postId: PostId.make("post_fill_0"),
        targets: [
          {
            platform: "linkedin",
            socialAccountId: SocialAccountId.make("sa_li_1"),
            targetId: PostTargetId.make("tgt_post_fill_0"),
          },
        ],
        workspaceId: wsA,
      }),
      { headers: headersA },
    )
    .pipe(Effect.flip);
  expect(overUpdate._tag).toBe("WorkspacePostsFull");

  const createSized = (
    workspaceId: WorkspaceId,
    headers: Headers.Headers,
    postId: string,
    partCount: number,
  ) =>
    peal.CreatePost(
      new CreatePost({
        idempotencyKey: `idem_${postId}`,
        parts: partsOf(partCount, "b"),
        postId: PostId.make(postId),
        targets: [
          {
            platform: "linkedin",
            socialAccountId: SocialAccountId.make("sa_li_1"),
            targetId: PostTargetId.make(`tgt_${postId}`),
          },
        ],
        workspaceId,
      }),
      { consistency: "strong", headers },
    );

  // Cancelling in wsB does NOT free room in wsA.
  yield* peal.CancelPost(
    new CancelPost({ postId: PostId.make("post_other_1"), workspaceId: wsB }),
    { consistency: "strong", headers: headersB },
  );
  const stillFull = yield* createSized(wsA, headersA, "post_still_full", 8).pipe(Effect.flip);
  expect(stillFull._tag).toBe("WorkspacePostsFull");

  // Cancelling post_fill_0 (9 parts) in wsA frees room immediately so an 8-part post succeeds (no stale cache).
  yield* peal.CancelPost(new CancelPost({ postId: PostId.make("post_fill_0"), workspaceId: wsA }), {
    consistency: "strong",
    headers: headersA,
  });
  yield* createSized(wsA, headersA, "post_after_cancel", 8);

  // Workspace is full again for a 9-part post before publishing post_fill_1.
  const fullBeforePublish = yield* createChunk(wsA, headersA, "post_before_publish").pipe(
    Effect.flip,
  );
  expect(fullBeforePublish._tag).toBe("WorkspacePostsFull");

  // Publishing post_fill_1 (9 parts) in wsA frees room immediately so a 9-part post succeeds (no stale cache).
  yield* peal.SchedulePost(
    new SchedulePost({
      postId: PostId.make("post_fill_1"),
      scheduledAt: DateTime.makeUnsafe("2027-03-01T10:00:00.000Z"),
      timeZone: TimeZone.make("UTC"),
      workspaceId: wsA,
    }),
    { consistency: "strong", headers: headersA },
  );
  yield* peal.StartPostPublishing(
    new StartPostPublishing({
      postId: PostId.make("post_fill_1"),
      workspaceId: wsA,
    }),
    { consistency: "strong", headers: systemHeaders },
  );
  yield* peal.RecordTargetOutcome(
    new RecordTargetOutcome({
      failureReason: null,
      liveVerification: "verifiedPublic",
      permalink: "https://example.com/posts/1",
      platformPostId: "ext_post_fill_1",
      postId: PostId.make("post_fill_1"),
      status: "published",
      targetId: PostTargetId.make("tgt_post_fill_1"),
      workspaceId: wsA,
    }),
    { consistency: "strong", headers: systemHeaders },
  );
  yield* createChunk(wsA, headersA, "post_after_publish");
});

describe("WorkspacePostsTracker incremental open-posts budget", () => {
  it("matches openPostsLength across creates, updates, finishes, batches, nested tx, and refolds", () => {
    const tracker = makeWorkspacePostsTracker();
    const p3Base: SyntheticPost = {
      parts: [{ mediaIds: emptyMediaIds, text: "Synthetic scheduled" }],
      status: "scheduled",
      title: "Three",
    };
    const p4Expanded: SyntheticPost = {
      parts: [{ mediaIds: emptyMediaIds, text: "Expanded post ".repeat(80) }],
      status: "draft",
      title: "Four v2",
    };
    const currentPosts = new Map<string, SyntheticPost>([
      [
        "p_1",
        {
          parts: [{ mediaIds: emptyMediaIds, text: "Synthetic open draft" }],
          status: "draft",
          title: "One",
        },
      ],
      [
        "p_2",
        {
          parts: [{ mediaIds: emptyMediaIds, text: "Synthetic published" }],
          status: "published",
          title: "Two",
        },
      ],
      ["p_3", p3Base],
    ]);
    let currentRaw = JSON.stringify(makeSnapshot(currentPosts));

    const assertExactParity = (label: string) => {
      const asRecord = Object.fromEntries(currentPosts);
      for (const exceptId of ["p_absent", "p_1", "p_2", "p_3", "p_4", "p_5"]) {
        const expected = openPostsLength(asRecord, exceptId);
        expect(tracker.openPostsLength(currentRaw, exceptId), `${label} (${exceptId})`).toEqual(
          Option.some(expected),
        );
      }
    };

    assertExactParity("cold build");

    // 1. Single-post incremental create.
    const tx1 = makeWorkspacePostsTxDelta();
    currentPosts.set("p_4", {
      parts: [{ mediaIds: emptyMediaIds, text: "New post ".repeat(20) }],
      status: "draft",
      title: "Four",
    });
    const snap1 = makeSnapshot(currentPosts);
    const raw1 = JSON.stringify(snap1);
    tracker.stagePut(
      tx1,
      "in:000000000001",
      JSON.stringify(deliveryFor("p_4")),
      deliveryFor("p_4"),
    );
    tracker.stagePut(tx1, "snapshot", raw1, snap1);
    tracker.commitSnapshot(currentRaw, raw1, tx1);
    currentRaw = raw1;
    assertExactParity("after create");

    // 2. Update growing an open post while fitWorkspacePosts shortens a finished post.
    const tx2 = makeWorkspacePostsTxDelta();
    currentPosts.set("p_2", { status: "published", title: "Two" });
    currentPosts.set("p_4", p4Expanded);
    const snap2 = makeSnapshot(currentPosts);
    const raw2 = JSON.stringify(snap2);
    tracker.stagePut(
      tx2,
      "in:000000000002",
      JSON.stringify(deliveryFor("p_4")),
      deliveryFor("p_4"),
    );
    tracker.stagePut(tx2, "snapshot", raw2, snap2);
    tracker.commitSnapshot(currentRaw, raw2, tx2);
    currentRaw = raw2;
    assertExactParity("after update + finished shorten");

    // 3. Multi-post batch inside a nested transaction: cancel + publish + failed (still open).
    const tx3 = makeWorkspacePostsTxDelta();
    const childTx = makeWorkspacePostsTxDelta(tx3);
    currentPosts.set("p_3", { ...p3Base, status: "cancelled" });
    currentPosts.set("p_4", { ...p4Expanded, status: "published" });
    currentPosts.set("p_5", {
      parts: [{ mediaIds: emptyMediaIds, text: "Failed post still counts" }],
      status: "failed",
      title: "Five",
    });
    const snap3 = makeSnapshot(currentPosts);
    const raw3 = JSON.stringify(snap3);
    tracker.stagePut(
      childTx,
      "in:000000000003",
      JSON.stringify(deliveryFor("p_3")),
      deliveryFor("p_3"),
    );
    tracker.stagePut(
      childTx,
      "in:000000000004",
      JSON.stringify(deliveryFor("p_4")),
      deliveryFor("p_4"),
    );
    tracker.stagePut(
      childTx,
      "in:000000000005",
      JSON.stringify(deliveryFor("p_5")),
      deliveryFor("p_5"),
    );
    tracker.stagePut(childTx, "snapshot", raw3, snap3);
    mergeWorkspacePostsTxDelta(tx3, childTx);
    tracker.commitSnapshot(currentRaw, raw3, tx3);
    currentRaw = raw3;
    assertExactParity("after batch cancel + publish + failed");

    // 4. Refold (`del` on `in:*`) invalidates and rebuilds cleanly.
    const tx4 = makeWorkspacePostsTxDelta();
    tracker.stageDelete(tx4, "in:000000000001");
    currentPosts.clear();
    currentPosts.set("p_1", {
      parts: [{ mediaIds: emptyMediaIds, text: "Post after refold" }],
      status: "approved",
      title: "One",
    });
    const snap4 = makeSnapshot(currentPosts);
    const raw4 = JSON.stringify(snap4);
    tracker.stagePut(tx4, "snapshot", raw4, snap4);
    tracker.commitSnapshot(currentRaw, raw4, tx4);
    currentRaw = raw4;
    assertExactParity("after refold");

    // 5. Eviction / invalidation clears cleanly, and an empty workspace returns 0.
    tracker.clear();
    expect(tracker.openPostsLength(undefined, "p_1")).toEqual(Option.some(0));
    assertExactParity("after clear + rebuild");

    // 6. Mismatched or invalid snapshot generation falls back to Option.none() (readView).
    const futureGenRaw = JSON.stringify({ ...makeSnapshot(currentPosts), generation: 1 });
    const badGenRaw = JSON.stringify({ ...makeSnapshot(currentPosts), generation: "bad" });
    expect(tracker.openPostsLength(futureGenRaw, "p_1")).toEqual(Option.none());
    expect(tracker.openPostsLength(badGenRaw, "p_1")).toEqual(Option.none());

    // 7. In-flight reservations count against other posts, never self-count on UpdatePost,
    //    release on failure/retry, and clear once checkpoints catch up.
    const baseOpen = openPostsLength(Object.fromEntries(currentPosts), "p_absent");
    const rCreate = tracker.reserve("p_pending", 50_000);
    expect(tracker.openPostsLength(currentRaw, "p_absent")).toEqual(Option.some(baseOpen + 50_000));
    expect(tracker.openPostsLength(currentRaw, "p_pending")).toEqual(Option.some(baseOpen));
    rCreate.release();
    expect(tracker.openPostsLength(currentRaw, "p_absent")).toEqual(Option.some(baseOpen));

    // UpdatePost reservation on existing open p_1 adds only the delta above p_1's committed bytes.
    const p1Committed =
      openPostsLength(Object.fromEntries(currentPosts), "p_absent") -
      openPostsLength(Object.fromEntries(currentPosts), "p_1");
    const rUpdate = tracker.reserve("p_1", p1Committed + 12_345);
    expect(tracker.openPostsLength(currentRaw, "p_absent")).toEqual(Option.some(baseOpen + 12_345));
    expect(tracker.openPostsLength(currentRaw, "p_1")).toEqual(
      Option.some(openPostsLength(Object.fromEntries(currentPosts), "p_1")),
    );
    // Committing with streamSeq <= existing checkpoint (e.g. commandId retry) clears immediately.
    rUpdate.commit(1);
    expect(tracker.openPostsLength(currentRaw, "p_absent")).toEqual(Option.some(baseOpen));

    // Committing with a newer streamSeq stays pending until WorkspacePostsView commits that seq.
    const rInflight = tracker.reserve("p_inflight", 40_000);
    rInflight.commit(1);
    expect(tracker.openPostsLength(currentRaw, "p_absent")).toEqual(Option.some(baseOpen + 40_000));
    const tx5 = makeWorkspacePostsTxDelta();
    currentPosts.set("p_inflight", {
      parts: [{ mediaIds: emptyMediaIds, text: "In-flight committed" }],
      status: "draft",
      title: "Inflight",
    });
    const snap5 = makeSnapshot(currentPosts);
    const raw5 = JSON.stringify(snap5);
    tracker.stagePut(
      tx5,
      "in:000000000006",
      JSON.stringify(deliveryFor("p_inflight")),
      deliveryFor("p_inflight"),
    );
    tracker.stagePut(tx5, "snapshot", raw5, snap5);
    tracker.commitSnapshot(currentRaw, raw5, tx5);
    currentRaw = raw5;
    assertExactParity("after in-flight post committed to view");
  });

  it.live(
    "rechecks via readView before refusing when the fast-path budget is stale over 6 MiB",
    () => {
      const staleBudget = Layer.succeed(WorkspacePostsBudget, {
        openPostsLength: () => Option.some(maxOpenPostsLength),
        pendingBytesExcluding: () => 0,
        reserve: () => noopPostRoomReservation,
      });
      const base = Layer.mergeAll(
        OperationalStoreMemory,
        MailerMemory,
        MediaStorageMemory,
        PostHogServiceMemory,
        ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
        }),
      );
      const sessions = Layer.mergeAll(
        PealBetterAuthLive.pipe(Layer.provide(base), Layer.orDie),
        TokenVaultLive.pipe(Layer.provide(base)),
      );
      const infra = Layer.mergeAll(
        base,
        sessions,
        AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, sessions))),
      );
      const externals = Layer.mergeAll(
        SessionLive,
        ErasureCascadeLive,
        ReconnectAlertsLive,
        makePaymentProviderMemory().layer,
        makePublishDispatcherMemory().layer,
        makeAdExecutorMemory().layer,
      ).pipe(Layer.provide(infra));
      const layer = Layer.mergeAll(
        infra,
        externals,
        makePealRuntimeInMemory().layer.pipe(Layer.provide(externals), Layer.provide(staleBudget)),
      );

      return Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        const ws = WorkspaceId.make("ws_stale_budget");
        const owner = UserId.make("usr_stale_budget");
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "tok_stale_budget",
          userId: owner,
          workspaceId: ws,
        });
        const headers = Headers.fromInput({ authorization: "Bearer tok_stale_budget" });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Stale Budget",
            ownerId: owner,
            slug: "stale-budget",
            timeZone: TimeZone.make("UTC"),
            workspaceId: ws,
          }),
          { consistency: "strong", headers },
        );

        // Fast-path budget reports maxOpenPostsLength, but authoritative readView is empty:
        // CommandGuard MUST recheck via readView and allow CreatePost (no false refusal).
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "idem_stale_allowed",
            parts: partsOf(1, "s"),
            postId: PostId.make("post_stale_allowed"),
            targets: [
              {
                platform: "linkedin",
                socialAccountId: SocialAccountId.make("sa_li_1"),
                targetId: PostTargetId.make("tgt_stale_allowed"),
              },
            ],
            workspaceId: ws,
          }),
          { consistency: "strong", headers },
        );
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
    30_000,
  );

  it.live(
    "enforces exact 6 MiB parity, UpdatePost exclusion, publish/cancel freeing, and workspace isolation in memory",
    () => verifyBudgetParityProgram.pipe(Effect.provide(makeMemoryRuntimeLayer()), Effect.scoped),
    60_000,
  );
});

describe.skipIf(postgresUrl.length === 0)("CommandGuard fast-path parity on PostgreSQL", () => {
  it.live(
    "enforces exact 6 MiB parity, UpdatePost exclusion, publish/cancel freeing, workspace isolation, and restart recovery",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        yield* verifyBudgetParityProgram.pipe(
          Effect.provide(makePostgresRuntimeLayer(databaseUrl)),
          Effect.scoped,
        );

        // Restart against the same PostgreSQL database: fast-path cold rebuild still enforces 6 MiB,
        // and an eventual CancelPost (without consistency: "strong") near 6 MiB never causes a
        // false WorkspacePostsFull once the view queue receives the cancel.
        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const wsA = WorkspaceId.make("ws_budget_a");
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_budget_restart",
            userId: UserId.make("usr_budget_a"),
            workspaceId: wsA,
          });
          const headersA = Headers.fromInput({ authorization: "Bearer tok_budget_restart" });

          const refusedAfterRestart = yield* peal
            .CreatePost(
              new CreatePost({
                idempotencyKey: "idem_after_restart_full",
                parts: partsOf(9, "r"),
                postId: PostId.make("post_after_restart_full"),
                targets: [
                  {
                    platform: "linkedin",
                    socialAccountId: SocialAccountId.make("sa_li_1"),
                    targetId: PostTargetId.make("tgt_after_restart"),
                  },
                ],
                workspaceId: wsA,
              }),
              { headers: headersA },
            )
            .pipe(Effect.flip);
          expect(refusedAfterRestart._tag).toBe("WorkspacePostsFull");

          // Cancel post_fill_2 WITHOUT consistency: "strong", then issue CreatePost right away.
          // CommandGuard rechecks via readView (draining the view InputGate) before refusing.
          yield* peal.CancelPost(
            new CancelPost({ postId: PostId.make("post_fill_2"), workspaceId: wsA }),
            { headers: headersA },
          );

          let createdAfterEventualCancel = false;
          for (let attempt = 0; attempt < 50; attempt += 1) {
            const outcome = yield* peal
              .CreatePost(
                new CreatePost({
                  idempotencyKey: `idem_eventual_cancel_${String(attempt)}`,
                  parts: partsOf(8, "c"),
                  postId: PostId.make(`post_eventual_cancel_${String(attempt)}`),
                  targets: [
                    {
                      platform: "linkedin",
                      socialAccountId: SocialAccountId.make("sa_li_1"),
                      targetId: PostTargetId.make(`tgt_eventual_cancel_${String(attempt)}`),
                    },
                  ],
                  workspaceId: wsA,
                }),
                { headers: headersA },
              )
              .pipe(Effect.result);
            if (Result.isSuccess(outcome)) {
              createdAfterEventualCancel = true;
              break;
            }
            expect(outcome.failure._tag).toBe("WorkspacePostsFull");
            yield* Effect.sleep("10 millis");
          }
          expect(createdAfterEventualCancel).toBe(true);
        }).pipe(Effect.provide(makePostgresRuntimeLayer(databaseUrl)), Effect.scoped);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "prevents sequential default-consistency CreatePost calls near 6 MiB from overshooting past 8 MiB or dropping accepted posts",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const ws = WorkspaceId.make("ws_seq_overshoot");
          const owner = UserId.make("usr_seq_overshoot");
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_seq_overshoot",
            userId: owner,
            workspaceId: ws,
          });
          const headers = Headers.fromInput({ authorization: "Bearer tok_seq_overshoot" });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Sequential Overshoot Guard",
              ownerId: owner,
              slug: "seq-overshoot",
              timeZone: TimeZone.make("UTC"),
              workspaceId: ws,
            }),
            { consistency: "strong", headers },
          );

          // 9 parts * 65,536 chars = ~576 KiB per post.
          const largeParts = partsOf(9, "m");
          const singlePostBytes = JSON.stringify({
            parts: largeParts,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: "sa_li_1",
                targetId: "tgt_seq_00",
              },
            ],
          }).length;

          // Seed 7 posts (~4.0 MiB) with strong consistency so the workspace starts well below 6 MiB.
          const seededIds: string[] = [];
          for (let index = 0; index < 7; index += 1) {
            const postId = `post_seed_${String(index)}`;
            seededIds.push(postId);
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: `idem_${postId}`,
                parts: largeParts,
                postId: PostId.make(postId),
                targets: [
                  {
                    platform: "linkedin",
                    socialAccountId: SocialAccountId.make("sa_li_1"),
                    targetId: PostTargetId.make(`tgt_${postId}`),
                  },
                ],
                workspaceId: ws,
              }),
              { consistency: "strong", headers },
            );
          }

          // Now send rapid sequential default-consistency ~576 KiB CreatePost calls until refused.
          const acceptedIds: string[] = [];
          let refused = false;
          for (let index = 0; index < 12; index += 1) {
            const postId = `post_seq_${String(index)}`;
            const outcome = yield* peal
              .CreatePost(
                new CreatePost({
                  idempotencyKey: `idem_${postId}`,
                  parts: largeParts,
                  postId: PostId.make(postId),
                  targets: [
                    {
                      platform: "linkedin",
                      socialAccountId: SocialAccountId.make("sa_li_1"),
                      targetId: PostTargetId.make(`tgt_${postId}`),
                    },
                  ],
                  workspaceId: ws,
                }),
                { headers },
              )
              .pipe(Effect.result);
            if (Result.isFailure(outcome)) {
              expect(outcome.failure._tag).toBe("WorkspacePostsFull");
              refused = true;
              break;
            }
            acceptedIds.push(postId);
          }

          expect(refused).toBe(true);
          expect(acceptedIds.length).toBeGreaterThan(0);

          // Wait for WorkspacePosts to settle all accepted posts, then verify zero dropped posts
          // and total open length overshoots 6 MiB by at most one post.
          const expectedIds = [...seededIds, ...acceptedIds];
          let settledView = yield* peal.WorkspacePosts.get(ws, { headers });
          for (let attempt = 0; attempt < 100; attempt += 1) {
            const current = settledView;
            if (current !== null && expectedIds.every((id) => Object.hasOwn(current.posts, id))) {
              break;
            }
            yield* Effect.sleep("50 millis");
            settledView = yield* peal.WorkspacePosts.get(ws, { headers });
          }

          if (settledView === null) {
            return yield* Effect.die("Expected WorkspacePosts view to settle");
          }
          for (const id of expectedIds) {
            expect(
              Object.hasOwn(settledView.posts, id),
              `accepted post ${id} must not be dropped`,
            ).toBe(true);
          }
          expect(openPostsLength(settledView.posts, "post_none")).toBeLessThanOrEqual(
            maxOpenPostsLength + singlePostBytes,
          );
        }).pipe(Effect.provide(makePostgresRuntimeLayer(databaseUrl)), Effect.scoped);
      }).pipe(Effect.scoped),
    120_000,
  );
});
