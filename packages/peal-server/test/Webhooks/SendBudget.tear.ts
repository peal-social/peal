import { host } from "@anomaly/tear/host";
import { EffectHostScheduler, labelTask } from "@anomaly/tear/host/effect";
import { assert, type Choice, choice, expect, test } from "@anomaly/tear/mbt";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { bulkResendsPerHour, manualSendsPerHour } from "peal-domain-webhooks/Limits";
import { SendBudget } from "peal-domain-webhooks/SendBudget.middleware";
import { SendBudgetLive } from "../../src/Webhooks/SendBudgetLive.ts";
import { MemorySendCounts, SendCounts, type SendKind } from "../../src/Webhooks/SendCounts.ts";

// Pass-1 Tear model for `SendBudgetLive` + `MemorySendCounts`:
// exercises concurrent bulk and single webhook sends (both succeeding and
// failing commands that must trigger `giveBack`) plus fixed UTC hour rollovers
// on Tear's `EffectHostScheduler`.

type BudgetAction =
  | { readonly op: "bulk"; readonly count: 400 | 600; readonly fail: boolean }
  | { readonly op: "single"; readonly fail: boolean }
  | { readonly op: "advanceHour" };

interface BudgetReply {
  readonly op: BudgetAction["op"];
  readonly outcome: "accepted" | "rateLimited" | "commandFailed" | "advanced";
  readonly retryAfterSeconds: number | null;
}

interface BudgetSnapshot {
  readonly totalCommittedBulk: number;
  readonly totalCommittedSingle: number;
  readonly committedBulkByHour: Record<string, number>;
  readonly committedSingleByHour: Record<string, number>;
  readonly recordedBulkByHour: Record<string, number>;
  readonly recordedSingleByHour: Record<string, number>;
}

const WORKSPACE_ID = "ws-tear-webhooks";
const ONE_HOUR_MS = 60 * 60 * 1000;

interface SendBudgetApp {
  readonly sched: EffectHostScheduler;
  readonly act: (action: BudgetAction) => Promise<BudgetReply>;
  readonly round: (actions: ReadonlyArray<BudgetAction>) => Promise<Array<BudgetReply>>;
  readonly observe: () => BudgetSnapshot;
}

const makeSendBudgetApp = (bug: string | undefined): SendBudgetApp => {
  const sched = new EffectHostScheduler({
    maxOpsBeforeYield: 16,
    runtime: { seedWallClockAndCrypto: true },
  });
  let totalCommittedBulk = 0;
  let totalCommittedSingle = 0;
  const committedBulkByHour: Record<string, number> = {};
  const committedSingleByHour: Record<string, number> = {};
  const recordedBulkByHour: Record<string, number> = {};
  const recordedSingleByHour: Record<string, number> = {};

  const baseCountsLayer =
    bug === "race-take"
      ? Layer.sync(SendCounts, () => {
          // Planted bug: check `sent + count <= allowed` before a fiber yield
          // and write `sent + count` after, losing a concurrent update and
          // allowing concurrent bulk resends to exceed `bulkResendsPerHour`.
          const counts = new Map<
            string,
            { readonly workspaceId: string; readonly hour: Date; sent: number }
          >();
          const keyOf = (workspaceId: string, kind: SendKind, hour: Date) =>
            `${workspaceId}|${kind}|${hour.toISOString()}`;
          return SendCounts.of({
            take: ({ workspaceId, kind, hour, count, allowed, forgetBefore }) =>
              Effect.gen(function* () {
                for (const [key, row] of counts) {
                  if (row.workspaceId === workspaceId && row.hour < forgetBefore)
                    counts.delete(key);
                }
                const key = keyOf(workspaceId, kind, hour);
                const sent = counts.get(key)?.sent ?? 0;
                yield* Effect.yieldNow;

                if (sent + count > allowed) return false;
                const next = sent + count;
                counts.set(key, { workspaceId, hour, sent: next });
                const bucket = kind === "bulk" ? recordedBulkByHour : recordedSingleByHour;
                bucket[hour.toISOString()] = next;
                return true;
              }),
            giveBack: ({ workspaceId, kind, hour, count }) =>
              Effect.sync(() => {
                const row = counts.get(keyOf(workspaceId, kind, hour));
                if (row !== undefined) {
                  row.sent = Math.max(0, row.sent - count);
                  const bucket = kind === "bulk" ? recordedBulkByHour : recordedSingleByHour;
                  bucket[hour.toISOString()] = row.sent;
                }
              }),
          });
        })
      : Layer.effect(
          SendCounts,
          Effect.map(SendCounts, (base) =>
            SendCounts.of({
              take: (request) =>
                Effect.tap(base.take(request), (taken) =>
                  Effect.sync(() => {
                    if (!taken) return;
                    const bucket =
                      request.kind === "bulk" ? recordedBulkByHour : recordedSingleByHour;
                    const key = request.hour.toISOString();
                    bucket[key] = (bucket[key] ?? 0) + request.count;
                  }),
                ),
              giveBack: (request) =>
                Effect.tap(base.giveBack(request), () =>
                  Effect.sync(() => {
                    const bucket =
                      request.kind === "bulk" ? recordedBulkByHour : recordedSingleByHour;
                    const key = request.hour.toISOString();
                    bucket[key] = Math.max(0, (bucket[key] ?? 0) - request.count);
                  }),
                ),
            }),
          ),
        ).pipe(Layer.provide(MemorySendCounts));

  const full = SendBudgetLive.pipe(Layer.provide(baseCountsLayer));
  const middleware = Effect.runSync(
    Effect.scoped(Effect.map(Layer.build(full), (ctx) => Context.get(ctx, SendBudget))),
  );

  const currentHourKey = Effect.map(DateTime.now, (now) =>
    DateTime.toDateUtc(DateTime.startOf(now, "hour")).toISOString(),
  );

  const actionEffect = (
    action: BudgetAction,
    sendsDone?: Deferred.Deferred<void>,
  ): Effect.Effect<BudgetReply> => {
    if (action.op === "advanceHour") {
      return Effect.gen(function* () {
        // Wait for sibling send actions in the same round so the UTC hour
        // stays consistent between middleware admission and command commit.
        if (sendsDone !== undefined) {
          yield* Deferred.await(sendsDone);
        }

        sched.runtime.advanceClockByMs(ONE_HOUR_MS);
        return {
          op: "advanceHour" as const,
          outcome: "advanced" as const,
          retryAfterSeconds: null,
        };
      });
    }

    const rpcTag = action.op === "bulk" ? "ResendDeliveries" : "SendTest";
    const payload =
      action.op === "bulk"
        ? {
            input: {
              workspaceId: WORKSPACE_ID,
              deliveryIds: Array.from({ length: action.count }, (_, i) => `d-${i}`),
            },
          }
        : { input: { workspaceId: WORKSPACE_ID } };

    const command = Effect.gen(function* () {
      const hourKey = yield* currentHourKey;
      yield* Effect.yieldNow;
      if (action.fail) {
        return yield* Effect.fail("CommandRefused" as const);
      }

      if (action.op === "bulk") {
        totalCommittedBulk += action.count;
        committedBulkByHour[hourKey] = (committedBulkByHour[hourKey] ?? 0) + action.count;
      } else {
        totalCommittedSingle += 1;
        committedSingleByHour[hourKey] = (committedSingleByHour[hourKey] ?? 0) + 1;
      }
      return "ok" as const;
    });

    const guarded = labelTask(
      action.op === "bulk"
        ? `bulk:${action.count}:${action.fail ? "fail" : "ok"}`
        : `single:${action.fail ? "fail" : "ok"}`,
      Effect.scoped(
        middleware(
          command as never,
          {
            payload,
            rpc: { _tag: rpcTag },
          } as never,
        ),
      ),
    );

    return Effect.gen(function* () {
      const exit = yield* Effect.exit(guarded);
      if (Exit.isSuccess(exit)) {
        return { op: action.op, outcome: "accepted", retryAfterSeconds: null };
      }
      const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error as
        | { readonly _tag?: string; readonly retryAfterSeconds?: number }
        | string
        | undefined;
      if (Predicate.isObject(failure) && failure._tag === "TooManySends") {
        return {
          op: action.op,
          outcome: "rateLimited",
          retryAfterSeconds: failure.retryAfterSeconds ?? null,
        };
      }
      if (failure === "CommandRefused") {
        return { op: action.op, outcome: "commandFailed", retryAfterSeconds: null };
      }
      // Never swallow unexpected defects or interruptions in `SendBudgetLive`.
      return yield* Effect.failCause(exit.cause).pipe(Effect.orDie);
    });
  };

  return {
    sched,
    act: (action) => sched.run(actionEffect(action)),
    round: (actions) => {
      const sendCount = actions.filter((action) => action.op !== "advanceHour").length;
      const hasAdvance = actions.some((action) => action.op === "advanceHour");
      if (sendCount === 0 || !hasAdvance) {
        return Promise.all(actions.map((action) => sched.run(actionEffect(action))));
      }
      const sendsDone = Deferred.makeUnsafe<void>();
      let remainingSends = sendCount;
      return Promise.all(
        actions.map((action) => {
          if (action.op === "advanceHour") {
            return sched.run(actionEffect(action, sendsDone));
          }
          return sched.run(
            Effect.ensuring(
              actionEffect(action),
              Effect.suspend(() => {
                remainingSends -= 1;
                return remainingSends === 0
                  ? Effect.asVoid(Deferred.succeed(sendsDone, undefined))
                  : Effect.void;
              }),
            ),
          );
        }),
      );
    },
    observe: () => ({
      totalCommittedBulk,
      totalCommittedSingle,
      committedBulkByHour: { ...committedBulkByHour },
      committedSingleByHour: { ...committedSingleByHour },
      recordedBulkByHour: { ...recordedBulkByHour },
      recordedSingleByHour: { ...recordedSingleByHour },
    }),
  };
};

const budgetHost = host<SendBudgetApp, BudgetAction, BudgetReply, BudgetSnapshot>({
  open: (ctx) => makeSendBudgetApp(ctx.bug),
  act: (app, action) => app.act(action),
  round: (app, actions) => app.round(actions),
  observe: (app) => app.observe(),
  scheduler: (app) => app.sched,
});

export default test<BudgetAction, Record<string, never>, { readonly budget: typeof budgetHost }>({
  id: "webhooks-send-budget",
  description:
    "Concurrent SendBudgetLive bulk and single webhook resends enforce hourly limits and return budget on failed commands",
  maxSteps: 12,
  concurrency: 2,
  bug: "race-take",
  hosts: { budget: budgetHost },
  state: () => ({}),

  choices(): Array<Choice<BudgetAction>> {
    return [
      choice<BudgetAction>({ op: "bulk", count: 600, fail: false }, 3),
      choice<BudgetAction>({ op: "bulk", count: 600, fail: false }, 2),
      choice<BudgetAction>({ op: "bulk", count: 400, fail: false }, 3),
      choice<BudgetAction>({ op: "bulk", count: 600, fail: true }, 2),
      choice<BudgetAction>({ op: "single", fail: false }, 2),
      choice<BudgetAction>({ op: "single", fail: true }, 1),
      choice<BudgetAction>({ op: "advanceHour" }, 1),
    ];
  },

  act(w, action) {
    w.hosts.budget.send(action);
  },

  reply(_w, sent, rawReply) {
    const reply = rawReply as BudgetReply;
    if (reply.outcome === "rateLimited") {
      assert(
        reply.retryAfterSeconds !== null && reply.retryAfterSeconds >= 1,
        "retry-after-positive",
        `TooManySends must provide retryAfterSeconds >= 1, got ${String(reply.retryAfterSeconds)}`,
      );
    }
    if (sent.action.op !== "advanceHour") {
      if (sent.action.fail) {
        expect(reply.outcome === "accepted", "failed-command-never-accepted").toEqual(false);
      } else {
        expect(reply.outcome === "commandFailed", "succeeding-command-never-commandFailed").toEqual(
          false,
        );
      }
    }
  },

  check(w) {
    const snap = w.snapshots.budget;
    for (const [hour, committed] of Object.entries(snap.committedBulkByHour)) {
      assert(
        committed >= 0 && committed <= bulkResendsPerHour,
        "bulk-hourly-cap",
        `hour ${hour} committed ${committed} bulk resends outside [0, ${bulkResendsPerHour}]`,
      );
    }
    for (const [hour, committed] of Object.entries(snap.committedSingleByHour)) {
      assert(
        committed >= 0 && committed <= manualSendsPerHour,
        "single-hourly-cap",
        `hour ${hour} committed ${committed} manual sends outside [0, ${manualSendsPerHour}]`,
      );
    }
    const recordedBulkTotal = Object.values(snap.recordedBulkByHour).reduce((a, b) => a + b, 0);
    const recordedSingleTotal = Object.values(snap.recordedSingleByHour).reduce((a, b) => a + b, 0);
    expect(snap.totalCommittedBulk, "bulk-committed-equals-recorded").toEqual(recordedBulkTotal);
    expect(snap.totalCommittedSingle, "single-committed-equals-recorded").toEqual(
      recordedSingleTotal,
    );
  },
});
