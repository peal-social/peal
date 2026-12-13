import { host } from "@anomaly/tear/host";
import { EffectHostScheduler, labelTask } from "@anomaly/tear/host/effect";
import { assert, type Choice, choice, expect, test } from "@anomaly/tear/mbt";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { Month } from "peal-domain-publishing/Schedule/Schedule";
import { PostId } from "peal-domain-shared/Post.id";
import { TimeZone } from "peal-domain-shared/TimeZone";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NoPartners } from "../../src/Billing/Partners.ts";
import {
  type ClaimResult,
  PostClaims,
  PostClaimsLive,
} from "../../src/Publishing/AllowanceLive.ts";
import { ClaimLedger, type ClaimRow, MemoryClaimLedger } from "../../src/Publishing/ClaimLedger.ts";
import { OutgoingReader } from "../../src/Publishing/OutgoingReader.ts";

// Pass-1 Tear model for `PostClaimsLive` + `MemoryClaimLedger`:
// exercises concurrent `withClaim` (commit, pre-commit failure, post-commit
// ConsistencyTimeout failure) and `release` (real unschedule + lagging stale
// release policy) against a bounded billing meter (monthly cap = 2 posts)
// on Tear's `EffectHostScheduler`.

type PostKey = "p1" | "p2" | "p3";

type ClaimAction =
  | { readonly op: "scheduleCommit"; readonly post: PostKey }
  | { readonly op: "scheduleFailPreCommit"; readonly post: PostKey }
  | { readonly op: "scheduleFailPostCommit"; readonly post: PostKey }
  | { readonly op: "unscheduleAndRelease"; readonly post: PostKey }
  | { readonly op: "staleRelease"; readonly post: PostKey };

interface ClaimReply {
  readonly op: ClaimAction["op"];
  readonly post: PostKey;
  readonly outcome: "committed" | "refused" | "failed" | "released";
}

interface ClaimSnapshot {
  readonly billingUsed: number;
  readonly heldClaims: ReadonlyArray<PostKey>;
  readonly scheduledPosts: ReadonlyArray<PostKey>;
}

const WORKSPACE_ID = WorkspaceId.make("ws-tear-claims");
const MONTH = Month.make("2026-06");
const MONTHLY_CAP = 2;
const ALL_POSTS: ReadonlyArray<PostKey> = ["p1", "p2", "p3"];

const postIdOf = (post: PostKey): PostId => PostId.make(`post-tear-${post}`);
const claimIdOf = (post: PostKey): string => `${postIdOf(post)}@${MONTH}`;

const scheduledState = (): PostState => ({
  _tag: "Created",
  workspaceId: WORKSPACE_ID,
  authorId: null,
  content: { parts: [] },
  targets: [],
  revision: 1,
  requests: 0,
  approvedSubject: null,
  status: {
    _tag: "Scheduled",
    schedule: { at: DateTime.makeUnsafe("2026-06-15T10:00:00Z"), timeZone: TimeZone.make("UTC") },
    slot: null,
    month: MONTH,
  },
});

const draftState = (): PostState => ({
  _tag: "Created",
  workspaceId: WORKSPACE_ID,
  authorId: null,
  content: { parts: [] },
  targets: [],
  revision: 1,
  requests: 0,
  approvedSubject: null,
  status: { _tag: "Draft" },
});

interface PostClaimsApp {
  readonly sched: EffectHostScheduler;
  readonly act: (action: ClaimAction) => Promise<ClaimReply>;
  readonly round: (actions: ReadonlyArray<ClaimAction>) => Promise<Array<ClaimReply>>;
  readonly observe: () => ClaimSnapshot;
}

const makePostClaimsApp = (bug: string | undefined): PostClaimsApp => {
  const sched = new EffectHostScheduler({
    maxOpsBeforeYield: 16,
    runtime: { seedWallClockAndCrypto: true },
  });
  const livePosts = new Map<PostKey, PostState>();
  const receipts = new Set<string>();
  let billingUsed = 0;

  const billingLayer = Layer.succeed(BillingInternalApi.Client, {
    Payer: {
      get: () => Effect.succeed({ customerId: WORKSPACE_ID }),
    },
    ClaimUsage: (
      _input: Parameters<(typeof BillingInternalApi.Client.Service)["ClaimUsage"]>[0],
      options?: { readonly commandId?: string },
    ) =>
      Effect.gen(function* () {
        // Yield to model async RPC latency between Billing and the ClaimLedger.
        yield* Effect.yieldNow;
        const key = options?.commandId ?? "anon-claim";
        if (receipts.has(key)) {
          return { reply: { metered: true, used: billingUsed } };
        }
        if (billingUsed >= MONTHLY_CAP) {
          return yield* Effect.fail({ _tag: "LimitReached" as const });
        }

        receipts.add(key);
        billingUsed += 1;
        return { reply: { metered: true, used: billingUsed } };
      }),
    ReturnUsage: (
      _input: Parameters<(typeof BillingInternalApi.Client.Service)["ReturnUsage"]>[0],
      options?: { readonly commandId?: string },
    ) =>
      Effect.gen(function* () {
        yield* Effect.yieldNow;

        const key = options?.commandId ?? "anon-return";
        if (!receipts.has(key)) {
          receipts.add(key);
          billingUsed -= 1;
        }
        return { reply: {} };
      }),
    Room: () =>
      Effect.gen(function* () {
        yield* Effect.yieldNow;

        return { paused: null };
      }),
  } as never);

  const readerLayer = Layer.succeed(OutgoingReader, {
    read: (id) =>
      Effect.sync(() => {
        const found = ALL_POSTS.find((p) => postIdOf(p) === id);
        return found !== undefined
          ? (livePosts.get(found) ?? ({ _tag: "Absent" } as PostState))
          : ({ _tag: "Absent" } as PostState);
      }),
    current: (id) =>
      Effect.gen(function* () {
        yield* Effect.yieldNow;

        const found = ALL_POSTS.find((p) => postIdOf(p) === id);
        return found !== undefined
          ? (livePosts.get(found) ?? ({ _tag: "Absent" } as PostState))
          : ({ _tag: "Absent" } as PostState);
      }),
    rule: () => Effect.die(new Error("not read here")),
    timetable: () => Effect.die(new Error("not read here")),
    dispatch: () => Effect.die(new Error("not dispatched here")),
    fill: () => Effect.void,
  });

  const ledgerLayer =
    bug === "unserialized-claim"
      ? Layer.sync(ClaimLedger, () => {
          // Planted bug: drop per-claim `exclusive` locking so concurrent
          // claim / rollback / release fibers race on the same post's unit.
          const rows = new Map<string, ClaimRow>();
          return ClaimLedger.of({
            get: (claimId) => Effect.sync(() => Option.fromUndefinedOr(rows.get(claimId))),
            put: (row) => Effect.sync(() => void rows.set(row.claimId, row)),
            markHeld: (claimId, round) =>
              Effect.sync(() => {
                const existing = rows.get(claimId);
                if (existing !== undefined && (existing.held || existing.round >= round))
                  return false;
                rows.set(claimId, { claimId, round, held: true });
                return true;
              }),
            markReleased: (claimId, expectedRound) =>
              Effect.sync(() => {
                const existing = rows.get(claimId);
                if (existing === undefined || !existing.held || existing.round !== expectedRound)
                  return false;
                rows.set(claimId, { ...existing, held: false });
                return true;
              }),
            exclusive: (_claimId, effect) => effect,
          });
        })
      : MemoryClaimLedger;

  const base = Layer.mergeAll(ledgerLayer, billingLayer, NoPartners, readerLayer);
  const full = Layer.mergeAll(PostClaimsLive.pipe(Layer.provide(base)), base);
  const built = Effect.runSync(Effect.scoped(Layer.build(full)));
  const claims = Context.get(built, PostClaims);
  const ledger = Context.get(built, ClaimLedger);

  const actionEffect = (action: ClaimAction): Effect.Effect<ClaimReply> => {
    const args = {
      claimId: claimIdOf(action.post),
      workspaceId: WORKSPACE_ID,
      month: MONTH,
    };

    return Match.value(action).pipe(
      Match.withReturnType<Effect.Effect<ClaimReply>>(),
      Match.discriminatorsExhaustive("op")({
        scheduleCommit: (a) =>
          labelTask(
            `commit:${a.post}`,
            claims.withClaim(args, (answer: ClaimResult) =>
              Effect.gen(function* () {
                if (answer._tag === "Refused") {
                  return { op: a.op, post: a.post, outcome: "refused" as const };
                }
                yield* Effect.yieldNow;

                livePosts.set(a.post, scheduledState());
                return { op: a.op, post: a.post, outcome: "committed" as const };
              }),
            ),
          ),

        scheduleFailPreCommit: (a) =>
          labelTask(
            `failPre:${a.post}`,
            Effect.gen(function* () {
              const exit = yield* Effect.exit(
                claims.withClaim(args, (answer: ClaimResult) =>
                  Effect.gen(function* () {
                    if (answer._tag === "Refused") {
                      return "refused" as const;
                    }
                    yield* Effect.yieldNow;
                    return yield* Effect.fail("PreCommitRefusal" as const);
                  }),
                ),
              );
              if (Exit.isSuccess(exit)) {
                return { op: a.op, post: a.post, outcome: "refused" as const };
              }
              const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error;
              if (failure === "PreCommitRefusal") {
                return { op: a.op, post: a.post, outcome: "failed" as const };
              }
              return yield* Effect.failCause(exit.cause).pipe(Effect.orDie);
            }),
          ),

        scheduleFailPostCommit: (a) =>
          labelTask(
            `failPost:${a.post}`,
            Effect.gen(function* () {
              const exit = yield* Effect.exit(
                claims.withClaim(args, (answer: ClaimResult) =>
                  Effect.gen(function* () {
                    if (answer._tag === "Refused") {
                      return "refused" as const;
                    }
                    yield* Effect.yieldNow;
                    livePosts.set(a.post, scheduledState());
                    yield* Effect.yieldNow;
                    return yield* Effect.fail("ConsistencyTimeout" as const);
                  }),
                ),
              );
              if (Exit.isSuccess(exit)) {
                return { op: a.op, post: a.post, outcome: "refused" as const };
              }
              const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error;
              if (failure === "ConsistencyTimeout") {
                return { op: a.op, post: a.post, outcome: "failed" as const };
              }
              return yield* Effect.failCause(exit.cause).pipe(Effect.orDie);
            }),
          ),

        unscheduleAndRelease: (a) =>
          labelTask(
            `unschedule:${a.post}`,
            Effect.gen(function* () {
              if (livePosts.has(a.post)) {
                livePosts.set(a.post, draftState());
              }
              yield* claims.release(args);

              return { op: a.op, post: a.post, outcome: "released" as const };
            }),
          ),

        staleRelease: (a) =>
          labelTask(
            `staleRelease:${a.post}`,
            Effect.gen(function* () {
              yield* claims.release(args);

              return { op: a.op, post: a.post, outcome: "released" as const };
            }),
          ),
      }),
    );
  };

  return {
    sched,
    act: (action) => sched.run(actionEffect(action)),
    round: (actions) => Promise.all(actions.map((action) => sched.run(actionEffect(action)))),
    observe: () => {
      const heldClaims: Array<PostKey> = [];
      const scheduledPosts: Array<PostKey> = [];
      for (const post of ALL_POSTS) {
        const row = Effect.runSync(ledger.get(claimIdOf(post)));
        if (Option.isSome(row) && row.value.held) {
          heldClaims.push(post);
        }
        const state = livePosts.get(post);
        if (state?._tag === "Created" && state.status._tag === "Scheduled") {
          scheduledPosts.push(post);
        }
      }
      return {
        billingUsed,
        heldClaims,
        scheduledPosts,
      };
    },
  };
};

const claimsHost = host<PostClaimsApp, ClaimAction, ClaimReply, ClaimSnapshot>({
  open: (ctx) => makePostClaimsApp(ctx.bug),
  act: (app, action) => app.act(action),
  round: (app, actions) => app.round(actions),
  observe: (app) => app.observe(),
  scheduler: (app) => app.sched,
});

export default test<ClaimAction, Record<string, never>, { readonly claims: typeof claimsHost }>({
  id: "publishing-post-claims",
  description:
    "Concurrent PostClaimsLive withClaim, post-commit failure, and release keep ClaimLedger and billing meter in lockstep within monthly cap",
  maxSteps: 12,
  concurrency: 2,
  bug: "unserialized-claim",
  hosts: { claims: claimsHost },
  state: () => ({}),

  choices(): Array<Choice<ClaimAction>> {
    return [
      choice<ClaimAction>({ op: "scheduleCommit", post: "p1" }, 3),
      choice<ClaimAction>({ op: "scheduleCommit", post: "p2" }, 3),
      choice<ClaimAction>({ op: "scheduleCommit", post: "p3" }, 2),
      choice<ClaimAction>({ op: "scheduleFailPreCommit", post: "p1" }, 2),
      choice<ClaimAction>({ op: "scheduleFailPreCommit", post: "p2" }, 2),
      choice<ClaimAction>({ op: "scheduleFailPostCommit", post: "p1" }, 2),
      choice<ClaimAction>({ op: "unscheduleAndRelease", post: "p1" }, 2),
      choice<ClaimAction>({ op: "unscheduleAndRelease", post: "p2" }, 2),
      choice<ClaimAction>({ op: "unscheduleAndRelease", post: "p3" }, 2),
      choice<ClaimAction>({ op: "staleRelease", post: "p1" }, 2),
    ];
  },

  act(w, action) {
    w.hosts.claims.send(action);
  },

  check(w) {
    const snap = w.snapshots.claims;
    assert(
      snap.billingUsed >= 0 && snap.billingUsed <= MONTHLY_CAP,
      "billing-within-cap",
      `billing used ${snap.billingUsed} out of bounds [0, ${MONTHLY_CAP}]`,
    );
    expect(snap.heldClaims.length, "ledger-equals-billing").toEqual(snap.billingUsed);
    expect(snap.heldClaims, "scheduled-posts-hold-claims").toEqual(snap.scheduledPosts);
  },
});
