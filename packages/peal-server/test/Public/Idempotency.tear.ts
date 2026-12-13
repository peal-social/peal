import { host } from "@anomaly/tear/host";
import { EffectHostScheduler, labelTask } from "@anomaly/tear/host/effect";
import { assert, type Choice, choice, expect, test } from "@anomaly/tear/mbt";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { member } from "peal-domain-shared/Actor";
import { dateAt } from "../../src/Dates.ts";
import {
  answerRetentionMs,
  completedRetentionMs,
  type GuardedRoute,
  IdempotencyKeys,
  MemoryIdempotencyKeys,
  pendingLeaseMs,
  replayHeader,
  withIdempotencyGuard,
} from "../../src/Public/Idempotency.ts";

// Pass-1 Tear model for `withIdempotencyGuard` + `MemoryIdempotencyKeys`:
// drives concurrent mutations (`concurrency: 2`) sharing a small key/payload
// space with virtual-clock lease expiry and retention purge on Tear's
// `EffectHostScheduler`.

type KeyName = "k1" | "k2";
type PayloadName = "p1" | "p2";
type Outcome = "ok" | "fail" | "interrupt";

type IdempotencyAction =
  | {
      readonly op: "send";
      readonly key: KeyName;
      readonly payload: PayloadName;
      readonly outcome: Outcome;
    }
  | { readonly op: "advance"; readonly delta: "lease" | "answer" };

interface IdempotencyReply {
  readonly kind: "response" | "interrupted" | "advanced";
  readonly status: number;
  readonly replayed: boolean;
  readonly tag: string | null;
  readonly runId: number | null;
  readonly atMs: number;
}

interface IdempotencySnapshot {
  readonly nowMs: number;
  readonly committedWhileAnswerValidByKey: Record<string, number>;
  readonly committedPayloadsByKey: Record<string, ReadonlyArray<PayloadName>>;
  readonly firstCommittedRunByKey: Record<string, number | null>;
}

interface CommittedKeyRecord {
  readonly payload: PayloadName;
  readonly runId: number;
  readonly committedStep: number;
  readonly recordExpiresAtMs: number;
}

interface ModelState {
  readonly committedByKey: Record<string, CommittedKeyRecord>;
  readonly replayedRuns: Array<{ readonly key: KeyName; readonly runId: number }>;
}

// Capture the original `crypto.subtle.digest` binding once at module load so
// per-trial `trackLocalIo` wrapping never builds an O(N) `.bind()` chain.
const ownDigestDescriptor = Object.getOwnPropertyDescriptor(crypto.subtle, "digest");
const rawSubtleDigest = crypto.subtle.digest.bind(crypto.subtle);

const actor = member("ws-tear-idem", ["post:create"], "user-tear-idem", {
  _tag: "ApiKey",
  keyId: "key-tear-idem",
});

const route: GuardedRoute = {
  method: "POST",
  path: "/api/v1/posts",
  params: {},
  rule: undefined,
};

const requestOf = (key: KeyName, payload: PayloadName) =>
  HttpServerRequest.fromWeb(
    new Request("http://localhost/api/v1/posts", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: JSON.stringify({ content: payload }),
    }),
  );

const bodyTextOf = (response: HttpServerResponse.HttpServerResponse): string =>
  response.body._tag === "Uint8Array" ? new TextDecoder().decode(response.body.body) : "";

interface ReplyFields {
  readonly tag: string | null;
  readonly runId: number | null;
}

const parseReplyFields = (text: string): ReplyFields => {
  if (text === "") return { tag: null, runId: null };
  const parsed = JSON.parse(text) as { readonly _tag?: unknown; readonly runId?: unknown };
  return {
    tag: Predicate.isString(parsed._tag) ? parsed._tag : null,
    runId: Predicate.isNumber(parsed.runId) ? parsed.runId : null,
  };
};

const makeStore = (bug: string | undefined): IdempotencyKeys["Service"] => {
  if (bug !== "race-claim") {
    return Effect.runSync(
      Effect.scoped(
        Effect.map(Layer.build(MemoryIdempotencyKeys), (ctx) => Context.get(ctx, IdempotencyKeys)),
      ),
    );
  }
  // Planted bug: split claim's read and write across a fiber yield (a classic
  // SELECT-then-INSERT race without unique-constraint conflict handling) so
  // two concurrent identical requests both win `Claimed`.
  const records = new Map<
    string,
    {
      readonly requestHash: string;
      readonly status: "pending" | "completed";
      readonly token: string;
      readonly expiresAt: number;
      readonly answer: Parameters<IdempotencyKeys["Service"]["complete"]>[3];
      readonly answerExpiresAt: number;
    }
  >();
  let seq = 0;
  return IdempotencyKeys.of({
    claim: ({ scopeKey, requestHash, now, pendingUntil }) =>
      Effect.gen(function* () {
        const existing = records.get(scopeKey);
        yield* Effect.yieldNow;

        if (existing !== undefined && existing.expiresAt > now.getTime()) {
          if (existing.requestHash !== requestHash) return { _tag: "Conflict" } as const;
          return existing.status === "completed"
            ? ({
                _tag: "Completed",
                answer: existing.answerExpiresAt > now.getTime() ? existing.answer : undefined,
              } as const)
            : ({ _tag: "InFlight" } as const);
        }
        seq += 1;
        const token = `race-${seq}`;
        records.set(scopeKey, {
          requestHash,
          status: "pending",
          token,
          expiresAt: pendingUntil.getTime(),
          answer: undefined,
          answerExpiresAt: 0,
        });
        return { _tag: "Claimed", token } as const;
      }),
    renew: (scopeKey, token, pendingUntil) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing?.token === token && existing.status === "pending") {
          records.set(scopeKey, { ...existing, expiresAt: pendingUntil.getTime() });
        }
      }),
    complete: (scopeKey, token, completedUntil, answer, answerUntil) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing?.token === token && existing.status === "pending") {
          records.set(scopeKey, {
            ...existing,
            status: "completed",
            expiresAt: completedUntil.getTime(),
            answer,
            answerExpiresAt: answer === undefined ? 0 : answerUntil.getTime(),
          });
        }
      }),
    release: (scopeKey, token) =>
      Effect.sync(() => {
        const existing = records.get(scopeKey);
        if (existing?.token === token && existing.status === "pending") {
          records.delete(scopeKey);
        }
      }),
    purge: (now) =>
      Effect.sync(() => {
        let removed = 0;
        for (const [scopeKey, record] of records) {
          if (record.expiresAt <= now.getTime()) {
            records.delete(scopeKey);
            removed += 1;
          } else if (record.answer !== undefined && record.answerExpiresAt <= now.getTime()) {
            records.set(scopeKey, { ...record, answer: undefined, answerExpiresAt: 0 });
          }
        }
        return removed;
      }),
    removeWorkspace: () => Effect.void,
  });
};

interface IdempotencyApp {
  readonly sched: EffectHostScheduler;
  readonly act: (action: IdempotencyAction) => Promise<IdempotencyReply>;
  readonly round: (actions: ReadonlyArray<IdempotencyAction>) => Promise<Array<IdempotencyReply>>;
  readonly observe: () => IdempotencySnapshot;
  readonly close: () => void;
}

const makeIdempotencyApp = (bug: string | undefined): IdempotencyApp => {
  const sched = new EffectHostScheduler({
    maxOpsBeforeYield: 16,
    runtime: { seedWallClockAndCrypto: true },
  });
  const store = makeStore(bug);

  const committedWhileAnswerValidByKey: Record<KeyName, number> = { k1: 0, k2: 0 };
  const answerExpiresAtMsByKey: Record<KeyName, number | null> = { k1: null, k2: null };
  const firstCommittedRunByKey: Record<KeyName, number | null> = { k1: null, k2: null };
  const committedPayloadsByKey: Record<KeyName, Set<PayloadName>> = {
    k1: new Set(),
    k2: new Set(),
  };
  let nextRunId = 1;

  // `Hashes.sha256Hex` uses `crypto.subtle.digest`, which settles on Bun's
  // threadpool; register its promises with `trackLocalIo` so the scheduler
  // drains digests cleanly before deciding the step is idle. Installed after
  // `makeStore` so an init error never leaks a wrapper.
  crypto.subtle.digest = ((...args: Parameters<typeof crypto.subtle.digest>) => {
    const work = rawSubtleDigest(...args);
    sched.trackLocalIo(work, "webcrypto-digest");
    return work;
  }) as typeof crypto.subtle.digest;

  const actionEffect = (
    action: IdempotencyAction,
    sendsDone?: Deferred.Deferred<void>,
  ): Effect.Effect<IdempotencyReply> => {
    if (action.op === "advance") {
      return Effect.gen(function* () {
        // Wait for any sibling HTTP requests in the same round to finish before
        // teleporting the virtual clock, so an instantaneous 61s jump never
        // starves `withIdempotencyGuard`'s 20s lease-renewal fiber.
        if (sendsDone !== undefined) {
          yield* Deferred.await(sendsDone);
        }
        const deltaMs =
          action.delta === "lease" ? pendingLeaseMs + 1_000 : answerRetentionMs + 1_000;
        sched.runtime.advanceClockByMs(deltaMs);
        const now = yield* Clock.currentTimeMillis;
        yield* store.purge(dateAt(now));

        return { kind: "advanced", status: 0, replayed: false, tag: null, runId: null, atMs: now };
      });
    }

    const request = requestOf(action.key, action.payload);
    const handler = Effect.gen(function* () {
      // Yield once so concurrent actions in the same round overlap in-flight.
      yield* Effect.yieldNow;
      if (action.outcome === "interrupt") {
        const self = yield* Effect.fiber;
        yield* Fiber.interrupt(self);
      }
      if (action.outcome === "fail") {
        return HttpServerResponse.jsonUnsafe({ _tag: "HandlerFailed" }, { status: 500 });
      }
      const nowMs = yield* Clock.currentTimeMillis;

      const runId = nextRunId;
      nextRunId += 1;
      const answerExpiresAt = answerExpiresAtMsByKey[action.key] ?? null;
      if (answerExpiresAt === null) {
        answerExpiresAtMsByKey[action.key] = nowMs + answerRetentionMs;
        committedWhileAnswerValidByKey[action.key] = 1;
        firstCommittedRunByKey[action.key] = runId;
      } else if (nowMs < answerExpiresAt) {
        committedWhileAnswerValidByKey[action.key] =
          (committedWhileAnswerValidByKey[action.key] ?? 0) + 1;
      }
      committedPayloadsByKey[action.key]?.add(action.payload);
      return HttpServerResponse.jsonUnsafe({ runId }, { status: 201 });
    });

    const guarded = labelTask(
      `send:${action.key}:${action.payload}:${action.outcome}`,
      withIdempotencyGuard(store, actor, request, route, handler),
    );

    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(guarded);
      const exit = yield* Fiber.await(fiber);
      const nowMs = yield* Clock.currentTimeMillis;
      if (Exit.isFailure(exit)) {
        if (Exit.hasInterrupts(exit)) {
          return {
            kind: "interrupted",
            status: 0,
            replayed: false,
            tag: null,
            runId: null,
            atMs: nowMs,
          };
        }
        return yield* Effect.failCause(exit.cause).pipe(Effect.orDie);
      }

      const response = exit.value;
      const { tag, runId } = parseReplyFields(bodyTextOf(response));
      return {
        kind: "response",
        status: response.status,
        replayed: response.headers[replayHeader] === "true",
        tag,
        runId,
        atMs: nowMs,
      };
    });
  };

  return {
    sched,
    act: (action) => sched.run(actionEffect(action)),
    round: (actions) => {
      const sendCount = actions.filter((action) => action.op === "send").length;
      const hasAdvance = actions.some((action) => action.op === "advance");
      if (sendCount === 0 || !hasAdvance) {
        return Promise.all(actions.map((action) => sched.run(actionEffect(action))));
      }
      const sendsDone = Deferred.makeUnsafe<void>();
      let remainingSends = sendCount;
      return Promise.all(
        actions.map((action) => {
          if (action.op === "advance") {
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
      nowMs: Number(sched.runtime.nowNs() / 1_000_000n),
      committedWhileAnswerValidByKey: { ...committedWhileAnswerValidByKey },
      committedPayloadsByKey: {
        k1: [...(committedPayloadsByKey["k1"] ?? [])].toSorted(),
        k2: [...(committedPayloadsByKey["k2"] ?? [])].toSorted(),
      },
      firstCommittedRunByKey: { ...firstCommittedRunByKey },
    }),
    close: () => {
      if (ownDigestDescriptor !== undefined) {
        Object.defineProperty(crypto.subtle, "digest", ownDigestDescriptor);
      } else {
        delete (crypto.subtle as { digest?: unknown }).digest;
      }
    },
  };
};

const idempotencyHost = host<
  IdempotencyApp,
  IdempotencyAction,
  IdempotencyReply,
  IdempotencySnapshot
>({
  open: (ctx) => makeIdempotencyApp(ctx.bug),
  act: (app, action) => app.act(action),
  round: (app, actions) => app.round(actions),
  observe: (app) => app.observe(),
  close: (app) => app.close(),
  scheduler: (app) => app.sched,
});

export default test<IdempotencyAction, ModelState, { readonly api: typeof idempotencyHost }>({
  id: "public-idempotency",
  description:
    "Concurrent public API mutations under Idempotency-Key never execute a committed mutation twice",
  maxSteps: 12,
  concurrency: 2,
  bug: "race-claim",
  hosts: { api: idempotencyHost },
  state: () => ({ committedByKey: {}, replayedRuns: [] }),

  choices(): Array<Choice<IdempotencyAction>> {
    return [
      choice<IdempotencyAction>({ op: "send", key: "k1", payload: "p1", outcome: "ok" }, 4),
      choice<IdempotencyAction>({ op: "send", key: "k1", payload: "p1", outcome: "ok" }, 3),
      choice<IdempotencyAction>({ op: "send", key: "k1", payload: "p2", outcome: "ok" }, 2),
      choice<IdempotencyAction>({ op: "send", key: "k1", payload: "p1", outcome: "fail" }, 2),
      choice<IdempotencyAction>({ op: "send", key: "k1", payload: "p1", outcome: "interrupt" }, 1),
      choice<IdempotencyAction>({ op: "send", key: "k2", payload: "p1", outcome: "ok" }, 2),
      choice<IdempotencyAction>({ op: "advance", delta: "lease" }, 2),
      choice<IdempotencyAction>({ op: "advance", delta: "answer" }, 1),
    ];
  },

  act(w, action) {
    w.hosts.api.send(action);
  },

  reply(w, sent, rawReply) {
    const reply = rawReply as IdempotencyReply;
    const action = sent.action;
    if (action.op !== "send") return;

    const prior = w.state.committedByKey[action.key];
    // Only assert 409 conflict against keys committed in a strictly earlier
    // step (and still within 30-day record retention): in a concurrent round
    // `[send(p2, ok) | send(p1, fail)]`, `p1` may legally run first, fail 500,
    // and release the key before `p2` commits.
    if (
      prior !== undefined &&
      prior.committedStep < sent.step &&
      reply.atMs < prior.recordExpiresAtMs &&
      prior.payload !== action.payload
    ) {
      expect(reply.status, "conflict-status").toEqual(409);
      expect(reply.tag, "conflict-tag").toEqual("IdempotencyKeyReused");
      return;
    }

    if (reply.kind === "response" && reply.status === 201) {
      assert(reply.runId !== null, "committed-has-run-id", "201 response must include runId");
      if (action.outcome === "fail") {
        assert(
          reply.replayed,
          "failed-outcome-only-201-on-replay",
          "failing handler cannot produce a non-replayed 201",
        );
      }
      if (reply.replayed) {
        w.state.replayedRuns.push({ key: action.key, runId: reply.runId });
      }
      if (prior === undefined) {
        w.state.committedByKey[action.key] = {
          payload: action.payload,
          runId: reply.runId,
          committedStep: sent.step,
          recordExpiresAtMs: reply.atMs + completedRetentionMs,
        };
      }
    }
  },

  check(w) {
    const snap = w.snapshots.api;
    for (const key of ["k1", "k2"] as const) {
      const committedCount = snap.committedWhileAnswerValidByKey[key] ?? 0;
      assert(
        committedCount <= 1,
        `single-commit-before-expiry-${key}`,
        `key ${key} executed handler ${committedCount} times while its stored answer was still valid`,
      );
      const distinctPayloads = snap.committedPayloadsByKey[key] ?? [];
      assert(
        distinctPayloads.length <= 1,
        `single-payload-per-key-${key}`,
        `key ${key} committed conflicting payloads: ${distinctPayloads.join(", ")}`,
      );
    }
    for (const replay of w.state.replayedRuns) {
      expect<number | null>(replay.runId, `replay-matches-first-run-${replay.key}`).toEqual(
        snap.firstCommittedRunByKey[replay.key] ?? null,
      );
    }
  },
});
