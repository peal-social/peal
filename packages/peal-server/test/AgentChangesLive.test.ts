// Regression tests for C-14:
// 1. ChangesLive reads authoritative `PostSnapshot` (never lagging `Details` view)
//    and passes atomic commit-time guards (`expectedRevision`, `expectedDigest`)
//    so a concurrent `EditPost` (D1 -> D2, even at the same revision) rejects
//    with `SubjectChanged` and NEVER schedules unapproved content.
// 2. Crash-retry after `SchedulePost` / `UnschedulePost` succeeded followed by
//    a member unscheduling/editing/rescheduling replays the stored command
//    receipt and settles as `Applied` (NOT `SubjectChanged`), without mutating
//    the member's newer post state or leaking a monthly billing unit.
// Synthetic ids and text only.
import * as Domain from "@alchemy.run/domain";
import { Internals } from "@alchemy.run/domain/Model";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as TestClock from "effect/testing/TestClock";
import { PublishingHost } from "peal-ai/Hosts";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { Changes } from "peal-domain-agent/Approval/Changes.external";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { Announcements } from "peal-domain-publishing/Announcements";
import { Reader } from "peal-domain-publishing/Feeds/Reader.external";
import { Likes } from "peal-domain-publishing/FollowUps/Likes.external";
import { Responder } from "peal-domain-publishing/FollowUps/Responder.external";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { Lookups } from "peal-domain-publishing/Lookup/Lookups.external";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { Details } from "peal-domain-publishing/Post/Details.view";
import { Files } from "peal-domain-publishing/Post/Files.external";
import { Members } from "peal-domain-publishing/Post/Members.external";
import { Notices } from "peal-domain-publishing/Post/Notices";
import { MemoryPostIndex } from "peal-domain-publishing/Post/PostIndex";
import { Watching } from "peal-domain-publishing/Post/Watching";
import { Webhooks } from "peal-domain-publishing/Post/Webhooks";
import { Publishing, PublishingHandlers } from "peal-domain-publishing/Publishing.model";
import { Directory } from "peal-domain-publishing/Rules/Directory.external";
import { Known } from "peal-domain-publishing/Rules/Known.context";
import { LookUp } from "peal-domain-publishing/Rules/LookUp.middleware";
import { Reach } from "peal-domain-publishing/Rules/Reach.external";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { Platform } from "peal-domain-publishing/Send/Platform.external";
import { member } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { trusting } from "../src/Agent/Acting.ts";
import { ChangesLive } from "../src/Agent/ChangesLive.ts";
import { NoPartners } from "../src/Billing/Partners.ts";
import {
  MonthlyAllowanceLive,
  PostClaimsLive,
  PublishingAllowanceLive,
} from "../src/Publishing/AllowanceLive.ts";
import { ClaimLedger, MemoryClaimLedger } from "../src/Publishing/ClaimLedger.ts";
import { OutgoingReaderSlot, fillOutgoing } from "../src/Publishing/OutgoingReader.ts";

const ws = WorkspaceId.make("ws-c14");
const otherWs = WorkspaceId.make("ws-c14-other");
const alice = UserId.make("user-alice-c14");
const viewer = UserId.make("user-viewer-c14");
const socialAccountId = SocialAccountId.make("sa-c14-mastodon");
const targetId = PostTargetId.make("target-c14-1");
const now = DateTime.makeUnsafe("2030-01-10T09:00:00Z");
const scheduleAt = DateTime.makeUnsafe("2030-01-15T10:00:00Z");
const scheduleAt2 = DateTime.makeUnsafe("2030-01-16T10:00:00Z");

const aliceActor = member(
  ws,
  ["post:read", "post:create", "post:update", "post:delete", "post:schedule"],
  alice,
  { _tag: "Session", secondFactor: false },
);

const contentOf = (text: string) => ({
  parts: [{ text, media: [], delaySeconds: 0 }],
});

const targets = [{ targetId, socialAccountId }];

class PublishingInternalsKey extends Context.Service<
  PublishingInternalsKey,
  Internals["Service"]
>()(`alchemy/Domain/ModelInternals/${Publishing.modelName}`) {}

/**
 * Hosts a real Publishing model on `Domain.InMemory` together with real
 * `MonthlyAllowanceLive` / `PostClaimsLive` / `ChangesLive`, and poisons
 * `Details` view so any call to the lagging `Details` view fails immediately.
 */
const harness = (options?: {
  readonly overrideInternals?: (internals: typeof Internals.Service) => typeof Internals.Service;
}) => {
  let billingUsed = 0;
  let detailsViewReads = 0;
  const billingReceipts = new Set<string>();

  const billing = Layer.succeed(BillingInternalApi.Client, {
    Payer: { get: () => Effect.succeed({ customerId: ws }) },
    ClaimUsage: (
      _input: Parameters<(typeof BillingInternalApi.Client.Service)["ClaimUsage"]>[0],
      options?: { readonly commandId?: string },
    ) =>
      Effect.sync(() => {
        const key = options?.commandId ?? `claim-${billingReceipts.size}`;
        if (!billingReceipts.has(key)) {
          billingReceipts.add(key);
          billingUsed += 1;
        }
        return { reply: { metered: true, used: billingUsed } };
      }),
    ReturnUsage: (
      _input: Parameters<(typeof BillingInternalApi.Client.Service)["ReturnUsage"]>[0],
      options?: { readonly commandId?: string },
    ) =>
      Effect.sync(() => {
        const key = options?.commandId ?? `return-${billingReceipts.size}`;
        if (!billingReceipts.has(key)) {
          billingReceipts.add(key);
          billingUsed = Math.max(0, billingUsed - 1);
        }
        return { reply: {} };
      }),
    Room: () => Effect.succeed({ paused: null }),
  } as never);

  const access = Layer.succeed(AccessInternalApi.Client, {
    Standing: {
      get: (workspaceId: WorkspaceId) => {
        if (workspaceId === ws) {
          return Effect.succeed({ members: { [alice]: "owner", [viewer]: "viewer" } });
        }
        if (workspaceId === otherWs) {
          return Effect.succeed({ members: { [alice]: "owner" } });
        }
        return Effect.succeed(null);
      },
    },
  } as never);

  const readerSlot = OutgoingReaderSlot;
  const ledgerLayer = MemoryClaimLedger;
  const claims = PostClaimsLive.pipe(
    Layer.provide(Layer.mergeAll(ledgerLayer, billing, NoPartners, readerSlot)),
  );
  const allowanceExternal = PublishingAllowanceLive.pipe(Layer.provide(claims));
  const monthlyAllowance = MonthlyAllowanceLive.pipe(
    Layer.provide(Layer.merge(claims, readerSlot)),
  );

  const lookUp = Layer.succeed(LookUp, (effect) =>
    Effect.provideService(effect, Known, {
      socialAccounts: [{ socialAccountId, platform: "mastodon", login: null }],
      files: [],
    }),
  );

  // Poison Details view so the test proves ChangesLive reads authoritative
  // PostSnapshot and never consults the lagging Details view.
  const poisonedDetails = Details.toLayer(
    Effect.succeed(() =>
      Effect.suspend(() => {
        detailsViewReads += 1;
        return Effect.die(
          new Error("ChangesLive must read PostSnapshot, never lagging Details view"),
        );
      }),
    ),
  );

  const stubs = Layer.mergeAll(
    allowanceExternal,
    Platform.toLayer(Effect.succeed({} as never)),
    Files.toLayer(Effect.succeed({ hold: () => Effect.void, release: () => Effect.void })),
    Directory.toLayer(
      Effect.succeed({ lookUp: () => Effect.succeed({ socialAccounts: [], files: [] }) }),
    ),
    Members.toLayer(Effect.succeed({ now: () => Effect.succeed({ _tag: "Gone" as const }) })),
    Reader.toLayer(Effect.succeed({} as never)),
    Likes.toLayer(Effect.succeed({} as never)),
    Responder.toLayer(Effect.succeed({} as never)),
    Lookups.toLayer(Effect.succeed({} as never)),
    Reach.toLayer(Effect.succeed({} as never)),
    Layer.succeed(Webhooks, Webhooks.of({ settled: () => Effect.void })),
    Layer.succeed(Notices, Notices.of({ failed: () => Effect.void })),
    Layer.succeed(Watching, Watching.of({ follow: () => Effect.void, track: () => Effect.void })),
    Layer.succeed(Announcements, Announcements.of({ announce: () => Effect.void })),
    MemoryPostIndex,
  );

  const handlers = Layer.merge(PublishingHandlers.pipe(Layer.provide(stubs)), poisonedDetails);

  const audited = Layer.succeed(Audited, (effect) => effect);
  const defaultSession = Layer.succeed(Session, trusting(aliceActor));

  const publishingModel = Publishing.layer(handlers).pipe(
    Layer.provide(Domain.InMemory),
    Layer.provideMerge(Layer.mergeAll(defaultSession, audited, monthlyAllowance, lookUp)),
  );

  const publishingClient = PublishingApi.layerClientInProcess.pipe(Layer.provide(publishingModel));
  const publishingInternal = PublishingInternalApi.layerClientInProcess.pipe(
    Layer.provide(publishingModel),
  );

  const wired = fillOutgoing.pipe(
    Layer.provide(Layer.mergeAll(readerSlot, publishingInternal, publishingClient)),
  );

  const publishingHost = Layer.effect(
    PublishingHost,
    Effect.gen(function* () {
      const ctx = yield* Effect.context<never>();

      if (options?.overrideInternals === undefined) return ctx;
      const internals = Option.getOrElse(Context.getOption(ctx, PublishingInternalsKey), () =>
        Context.get(ctx as Context.Context<Internals>, Internals),
      );
      const overridden = options.overrideInternals(internals);
      return ctx.pipe(
        Context.add(Internals, overridden),
        Context.add(PublishingInternalsKey, overridden),
      ) as Context.Context<never>;
    }),
  ).pipe(Layer.provide(publishingModel));

  const changesLayer = ChangesLive.pipe(Layer.provide(Layer.mergeAll(publishingHost, access)));

  const layer = Layer.mergeAll(
    changesLayer,
    publishingClient,
    publishingInternal,
    ledgerLayer,
    wired,
  ).pipe(Layer.provideMerge(RuntimeContext.phantom));

  return {
    layer,
    state: () => ({ billingUsed, detailsViewReads }),
  };
};

describe("Agent ChangesLive authoritative reads, atomic guard, and receipt replay (C-14)", () => {
  it.effect(
    "reads authoritative PostSnapshot (never lagging Details) and rejects concurrent EditPost (D1 -> D2, same revision) with SubjectChanged without scheduling D2",
    () => {
      const { layer, state } = harness();
      return Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        const publishing = yield* PublishingApi.Client;
        const internal = yield* PublishingInternalApi.Client;
        const changes = yield* Changes;
        const ledger = yield* ClaimLedger;
        const postId = PostId.make("post-c14-concurrent-edit");

        yield* publishing.CreatePost(
          { postId, workspaceId: ws, content: contentOf("Approved draft D1"), targets },
          { consistency: "strong" },
        );

        const change = { _tag: "SchedulePost" as const, postId, at: scheduleAt };
        const shownD1 = yield* changes.show({ workspaceId: ws, userId: alice, change });
        assert.strictEqual(shownD1.version, 0);
        assert.strictEqual(state().detailsViewReads, 0);

        // Member concurrently edits D1 -> D2 (PostEdited does NOT bump revision!).
        yield* publishing.EditPost(
          { postId, content: contentOf("Unapproved edited content D2"), targets },
          { consistency: "strong" },
        );

        // `show` reads authoritative PostSnapshot and immediately observes D2.
        const shownD2 = yield* changes.show({ workspaceId: ws, userId: alice, change });
        assert.notStrictEqual(shownD2.digest, shownD1.digest);
        assert.strictEqual(shownD2.version, 0);
        assert.strictEqual(state().detailsViewReads, 0);

        // `apply` with the stale D1 digest/version is atomically rejected as SubjectChanged.
        const failure = yield* changes
          .apply({
            change,
            actor: aliceActor,
            digest: shownD1.digest,
            version: shownD1.version,
            commandId: "approval:c14-concurrent-edit",
          })
          .pipe(Effect.flip);
        assert.strictEqual(failure._tag, "SubjectChanged");

        // Unapproved content D2 was NEVER scheduled and no billing unit leaked.
        const live = yield* internal.PostSnapshot({ postId });
        assert.strictEqual(live._tag, "Created");
        if (live._tag === "Created") {
          assert.strictEqual(live.status._tag, "Draft");
          assert.strictEqual(live.content.parts[0]?.text, "Unapproved edited content D2");
        }
        assert.strictEqual(state().billingUsed, 0);
        const row = yield* ledger.get(`${postId}@2030-01`);
        assert.isTrue(Option.isNone(row) || !row.value.held);
        assert.strictEqual(state().detailsViewReads, 0);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "replays stored SchedulePost receipt as Applied (NOT SubjectChanged) on crash-retry even after member unscheduled and edited post, without leaking a billing unit",
    () => {
      const { layer, state } = harness();
      return Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        const publishing = yield* PublishingApi.Client;
        const internal = yield* PublishingInternalApi.Client;
        const changes = yield* Changes;
        const ledger = yield* ClaimLedger;
        const postId = PostId.make("post-c14-retry-schedule");

        yield* publishing.CreatePost(
          { postId, workspaceId: ws, content: contentOf("Approved draft D1"), targets },
          { consistency: "strong" },
        );

        const change = { _tag: "SchedulePost" as const, postId, at: scheduleAt };
        const shown = yield* changes.show({ workspaceId: ws, userId: alice, change });
        const commandId = "approval:c14-retry-schedule";

        // Attempt 1 commits SchedulePost (rev 0 -> 1); simulate crash before SettleApproval.
        yield* changes.apply({
          change,
          actor: aliceActor,
          digest: shown.digest,
          version: shown.version,
          commandId,
        });
        assert.strictEqual(state().billingUsed, 1);

        // Member unschedules (rev 1 -> 2, Draft) and edits content (D1 -> D2).
        yield* publishing.UnschedulePost({ postId }, { consistency: "strong" });
        yield* publishing.EditPost(
          { postId, content: contentOf("Member edited draft D2"), targets },
          { consistency: "strong" },
        );
        // Release policy already drained on strong UnschedulePost; confirm billing released.
        assert.strictEqual(state().billingUsed, 0);

        // Attempt 2 (policy redelivery with the exact same commandId):
        // Must replay stored receipt and succeed (Applied), NOT fail with SubjectChanged!
        yield* changes.apply({
          change,
          actor: aliceActor,
          digest: shown.digest,
          version: shown.version,
          commandId,
        });

        // Member's newer Draft state with D2 is preserved, and no billing unit leaked on replay.
        const live = yield* internal.PostSnapshot({ postId });
        assert.strictEqual(live._tag, "Created");
        if (live._tag === "Created") {
          assert.strictEqual(live.status._tag, "Draft");
          assert.strictEqual(live.revision, 2);
          assert.strictEqual(live.content.parts[0]?.text, "Member edited draft D2");
        }
        assert.strictEqual(state().billingUsed, 0);
        const row = yield* ledger.get(`${postId}@2030-01`);
        assert.isTrue(Option.isNone(row) || !row.value.held);
        assert.strictEqual(state().detailsViewReads, 0);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "replays stored UnschedulePost receipt as Applied (NOT SubjectChanged) on crash-retry even after member edited and rescheduled post",
    () => {
      const { layer, state } = harness();
      return Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        const publishing = yield* PublishingApi.Client;
        const internal = yield* PublishingInternalApi.Client;
        const changes = yield* Changes;
        const postId = PostId.make("post-c14-retry-unschedule");

        yield* publishing.CreatePost(
          { postId, workspaceId: ws, content: contentOf("Scheduled post D1"), targets },
          { consistency: "strong" },
        );
        yield* publishing.SchedulePost(
          {
            postId,
            workspaceId: ws,
            when: { _tag: "Instant", at: scheduleAt, timeZone: TimeZone.make("UTC") },
            queueId: null,
          },
          { consistency: "strong" },
        );

        const change = { _tag: "UnschedulePost" as const, postId };
        const shown = yield* changes.show({ workspaceId: ws, userId: alice, change });
        assert.strictEqual(shown.version, 1);
        const commandId = "approval:c14-retry-unschedule";

        // Attempt 1 commits UnschedulePost (rev 1 -> 2); simulate crash before SettleApproval.
        yield* changes.apply({
          change,
          actor: aliceActor,
          digest: shown.digest,
          version: shown.version,
          commandId,
        });

        // Member edits to D2 and reschedules to a new time (rev 2 -> 3).
        yield* publishing.EditPost(
          { postId, content: contentOf("Rescheduled post D2"), targets },
          { consistency: "strong" },
        );
        yield* publishing.SchedulePost(
          {
            postId,
            workspaceId: ws,
            when: { _tag: "Instant", at: scheduleAt2, timeZone: TimeZone.make("UTC") },
            queueId: null,
          },
          { consistency: "strong" },
        );

        // Attempt 2 replays the stored UnschedulePost receipt cleanly as Applied.
        yield* changes.apply({
          change,
          actor: aliceActor,
          digest: shown.digest,
          version: shown.version,
          commandId,
        });

        // Member's newer Scheduled post D2 at rev 3 is untouched.
        const live = yield* internal.PostSnapshot({ postId });
        assert.strictEqual(live._tag, "Created");
        if (live._tag === "Created") {
          assert.strictEqual(live.status._tag, "Scheduled");
          assert.strictEqual(live.revision, 3);
          assert.strictEqual(live.content.parts[0]?.text, "Rescheduled post D2");
        }
        assert.strictEqual(state().detailsViewReads, 0);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "rejects stale UnschedulePost with SubjectChanged when member already unscheduled the post, and rejects deleted posts with SubjectChanged",
    () => {
      const { layer } = harness();
      return Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        const publishing = yield* PublishingApi.Client;
        const changes = yield* Changes;

        const postId = PostId.make("post-c14-already-unscheduled");
        yield* publishing.CreatePost(
          { postId, workspaceId: ws, content: contentOf("Scheduled D1"), targets },
          { consistency: "strong" },
        );
        yield* publishing.SchedulePost(
          {
            postId,
            workspaceId: ws,
            when: { _tag: "Instant", at: scheduleAt, timeZone: TimeZone.make("UTC") },
            queueId: null,
          },
          { consistency: "strong" },
        );
        const unschedChange = { _tag: "UnschedulePost" as const, postId };
        const shown = yield* changes.show({
          workspaceId: ws,
          userId: alice,
          change: unschedChange,
        });

        // Member unschedules before approval applies.
        yield* publishing.UnschedulePost({ postId }, { consistency: "strong" });

        const staleUnsched = yield* changes
          .apply({
            change: unschedChange,
            actor: aliceActor,
            digest: shown.digest,
            version: shown.version,
            commandId: "approval:c14-stale-unsched",
          })
          .pipe(Effect.flip);
        assert.strictEqual(staleUnsched._tag, "SubjectChanged");

        // Now test deleted post between show and apply.
        const deletedId = PostId.make("post-c14-deleted");
        yield* publishing.CreatePost(
          { postId: deletedId, workspaceId: ws, content: contentOf("Draft D1"), targets },
          { consistency: "strong" },
        );
        const schedChange = { _tag: "SchedulePost" as const, postId: deletedId, at: scheduleAt };
        const shownDraft = yield* changes.show({
          workspaceId: ws,
          userId: alice,
          change: schedChange,
        });
        yield* publishing.DeletePost({ postId: deletedId }, { consistency: "strong" });

        const deletedFailure = yield* changes
          .apply({
            change: schedChange,
            actor: aliceActor,
            digest: shownDraft.digest,
            version: shownDraft.version,
            commandId: "approval:c14-deleted",
          })
          .pipe(Effect.flip);
        assert.strictEqual(deletedFailure._tag, "SubjectChanged");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "enforces post:read authorization on PostSnapshot in show and rejects unauthorized apply with ChangeRefused",
    () => {
      const { layer } = harness();
      return Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        const publishing = yield* PublishingApi.Client;
        const changes = yield* Changes;
        const postId = PostId.make("post-c14-auth");

        yield* publishing.CreatePost(
          { postId, workspaceId: ws, content: contentOf("Workspace post"), targets },
          { consistency: "strong" },
        );

        const change = { _tag: "SchedulePost" as const, postId, at: scheduleAt };
        // Caller in another workspace cannot show ws's post through PostSnapshot.
        const crossWs = yield* changes
          .show({ workspaceId: otherWs, userId: alice, change })
          .pipe(Effect.flip);
        assert.strictEqual(crossWs._tag, "Unshowable");
        assert.strictEqual(crossWs.reason, "MissingPermission");

        // Viewer in ws has post:read (can show), but cannot apply SchedulePost (MissingPermission).
        const viewerShown = yield* changes.show({ workspaceId: ws, userId: viewer, change });
        const viewerActor = member(ws, ["post:read"], viewer, {
          _tag: "Session",
          secondFactor: false,
        });
        const refused = yield* changes
          .apply({
            change,
            actor: viewerActor,
            digest: viewerShown.digest,
            version: viewerShown.version,
            commandId: "approval:c14-viewer",
          })
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag, "ChangeRefused");
        if (refused._tag === "ChangeRefused") {
          assert.strictEqual(refused.reason, "MissingPermission");
        }
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "dies on post-commit ConsistencyTimeout (preserving committed Post + billing claim so policy retries and replays receipt as Applied) and dies on transient RpcClientError instead of mapping to ChangeRefused",
    () => {
      let failAppliedWithTimeout = false;
      let failScheduleWithTransport = false;

      const { layer, state } = harness({
        overrideInternals: (internals) => {
          const commands = new Map(internals.commands);
          const schedule = commands.get("SchedulePost");
          if (schedule !== undefined) {
            commands.set("SchedulePost", {
              ...schedule,
              send: (command, opts) =>
                failScheduleWithTransport
                  ? (Effect.fail(
                      RpcClientError.RpcClientError.make({
                        reason: RpcClientError.RpcClientDefect.make({
                          message: "synthetic transient rpc failure",
                          cause: new Error("synthetic transient rpc failure"),
                        }),
                      }),
                    ) as never)
                  : schedule.send(command, opts),
            });
          }
          return {
            ...internals,
            commands,
            applied: (receipt, opts) =>
              failAppliedWithTimeout
                ? Effect.fail(
                    Domain.ConsistencyTimeout.make({
                      view: "Details",
                      key: receipt.stream,
                      stream: receipt.stream,
                      version: receipt.version,
                    }),
                  )
                : internals.applied(receipt, opts),
          };
        },
      });

      return Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        const publishing = yield* PublishingApi.Client;
        const internal = yield* PublishingInternalApi.Client;
        const changes = yield* Changes;
        const ledger = yield* ClaimLedger;

        // 1. Post-commit ConsistencyTimeout on SchedulePost:
        const postId = PostId.make("post-c14-consistency-timeout");
        yield* publishing.CreatePost(
          { postId, workspaceId: ws, content: contentOf("Approved draft D1"), targets },
          { consistency: "strong" },
        );
        const change = { _tag: "SchedulePost" as const, postId, at: scheduleAt };
        const shown = yield* changes.show({ workspaceId: ws, userId: alice, change });
        const commandId = "approval:c14-consistency-timeout";

        failAppliedWithTimeout = true;
        const timeoutExit = yield* Effect.exit(
          changes.apply({
            change,
            actor: aliceActor,
            digest: shown.digest,
            version: shown.version,
            commandId,
          }),
        );
        failAppliedWithTimeout = false;

        // Must die (defect) so Application.policy retries, NEVER map to ChangeRefused!
        assert.isTrue(Exit.isFailure(timeoutExit));
        if (Exit.isFailure(timeoutExit)) {
          assert.isTrue(timeoutExit.cause.pipe(Cause.findErrorOption, Option.isNone));
        }

        // SchedulePost already committed AND MonthlyAllowance kept the billing claim (C-03).
        const committed = yield* internal.PostSnapshot({ postId });
        assert.strictEqual(committed._tag, "Created");
        if (committed._tag === "Created") {
          assert.strictEqual(committed.status._tag, "Scheduled");
          assert.strictEqual(committed.revision, 1);
        }
        assert.strictEqual(state().billingUsed, 1);
        const row = yield* ledger.get(`${postId}@2030-01`);
        assert.isTrue(Option.isSome(row) && row.value.held);

        // Policy retry under the same commandId replays the committed receipt and succeeds (Applied).
        yield* changes.apply({
          change,
          actor: aliceActor,
          digest: shown.digest,
          version: shown.version,
          commandId,
        });
        assert.strictEqual(state().billingUsed, 1);

        // 2. Transient RpcClientError on SchedulePost:
        const postId2 = PostId.make("post-c14-rpc-error");
        yield* publishing.CreatePost(
          { postId: postId2, workspaceId: ws, content: contentOf("Approved draft 2"), targets },
          { consistency: "strong" },
        );
        const change2 = { _tag: "SchedulePost" as const, postId: postId2, at: scheduleAt };
        const shown2 = yield* changes.show({ workspaceId: ws, userId: alice, change: change2 });

        failScheduleWithTransport = true;
        const rpcExit = yield* Effect.exit(
          changes.apply({
            change: change2,
            actor: aliceActor,
            digest: shown2.digest,
            version: shown2.version,
            commandId: "approval:c14-rpc-error",
          }),
        );
        failScheduleWithTransport = false;

        // Must die (defect) rather than terminally settling ChangeRefused.
        assert.isTrue(Exit.isFailure(rpcExit));
        if (Exit.isFailure(rpcExit)) {
          assert.isTrue(rpcExit.cause.pipe(Cause.findErrorOption, Option.isNone));
        }

        // Once transport recovers, policy retry commits cleanly.
        yield* changes.apply({
          change: change2,
          actor: aliceActor,
          digest: shown2.digest,
          version: shown2.version,
          commandId: "approval:c14-rpc-error",
        });
        const live2 = yield* internal.PostSnapshot({ postId: postId2 });
        assert.strictEqual(live2._tag, "Created");
        if (live2._tag === "Created") {
          assert.strictEqual(live2.status._tag, "Scheduled");
        }
      }).pipe(Effect.provide(layer));
    },
  );
});
