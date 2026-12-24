import { maxRpcCallsPerRequest } from "@peal/domain";
import * as Bytes from "effect/Bytes";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Fiber from "effect/Fiber";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { LimitedPath } from "./GuardedPaths.ts";

const MIB = 1024 * 1024;

/** What requests take up while they are open, and how much of it there may be. */
export interface RequestAllowance {
  /** Request bodies being worked on, and answers that aren't sent yet. */
  readonly bytes: number;
  /** Calls running at once. One `/rpc` request holds up to `maxRpcCallsPerRequest`. */
  readonly calls: number;
  /** Reads that stay open and send every change (`/watch`). */
  readonly liveReads: number;
  /** Requests being answered, those waiting for their turn included. */
  readonly open: number;
}

export interface RequestLimitValues {
  /** One caller: a person with all their keys and tokens, a shared link, or an address. */
  readonly caller: RequestAllowance;
  /** All callers together. One server process does everything, within 4 GB. */
  readonly everyone: RequestAllowance;
  /** How long a request waits for its caller's earlier ones to finish. */
  readonly longestWait: Duration.Duration;
  /** A large answer is given up when its reader takes this long, plus the time below. */
  readonly readingGrace: Duration.Duration;
  /** The slowest a large answer may be read, over all of it. */
  readonly slowestReadBytesPerSecond: number;
}

/**
 * Room for the web app in several tabs next to an integration that publishes to hundreds of
 * accounts: requests above `calls` wait for their turn, and only what doesn't fit in the rest is
 * refused. People in one office share an address, but once signed in they count one by one.
 */
export const RequestLimits = Context.Reference<RequestLimitValues>("Peal/RequestLimits", {
  defaultValue: () => ({
    caller: { bytes: 128 * MIB, calls: maxRpcCallsPerRequest, liveReads: 30, open: 200 },
    everyone: { bytes: 768 * MIB, calls: 512, liveReads: 500, open: 4000 },
    longestWait: Duration.seconds(30),
    readingGrace: Duration.seconds(30),
    slowestReadBytesPerSecond: 32 * 1024,
  }),
});

/** A quiet live read sends a comment this often, so nothing on the way takes it for a dead one. */
const KEEP_ALIVE_INTERVAL = Duration.seconds(25);
const KEEP_ALIVE = new TextEncoder().encode(": keepalive\n\n");

/** Answers are sent in pieces of this size. One no larger is handed over whole and not counted. */
const PIECE_BYTES = 64 * 1024;

const RETRY_AFTER_SECONDS = "5";

type Resource = keyof RequestAllowance;

/** A request that doesn't fit: over what its caller may take up, or over what everyone may. */
class Refusal extends Schema.TaggedError<Refusal, { readonly brand: unique symbol }>()(
  "RequestRefused",
  {
    by: Schema.Literals(["caller", "everyone"]),
    resource: Schema.Literals(["bytes", "calls", "liveReads", "open"]),
  },
) {}

const CALLER_REFUSALS: Readonly<Record<Resource, string>> = {
  bytes:
    "Too much data is waiting to be sent to you. Read the answers you asked for, then try again.",
  calls: "Too many requests at once. Wait for some to finish, then try again.",
  liveReads: "Too many live updates are open. Close some, then try again.",
  open: "Too many requests at once. Wait for some to finish, then try again.",
};

const refusalResponse = ({ by, resource }: Refusal): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(
    by === "caller"
      ? { _tag: "RateLimited", code: "RATE_LIMITED", error: CALLER_REFUSALS[resource] }
      : {
          _tag: "ServerBusy",
          code: "SERVER_BUSY",
          error: "Peal is busy right now. Try again in a few seconds.",
        },
    { status: by === "caller" ? 429 : 503 },
  ).pipe(HttpServerResponse.setHeader("retry-after", RETRY_AFTER_SECONDS));

/** Its reader was too slow, so an answer was given up before its end. */
class AnswerGivenUp extends Schema.TaggedError<AnswerGivenUp, { readonly brand: unique symbol }>()(
  "AnswerGivenUp",
  {},
) {}

/** Counts what each caller takes up. Every step is synchronous, so none can be interrupted halfway. */
const makeUsage = (limits: RequestLimitValues) => {
  type Usage = { -readonly [R in Resource]: number };
  const nothing = (): Usage => ({ bytes: 0, calls: 0, liveReads: 0, open: 0 });
  const everyone = nothing();
  const callers = new Map<string, Usage>();
  const waiting = new Set<{
    readonly calls: number;
    readonly caller: string;
    readonly started: Deferred.Deferred<void>;
  }>();

  const take = (caller: string, resource: Resource, amount: number): Refusal | null => {
    const used = callers.get(caller) ?? nothing();
    if (used[resource] + amount > limits.caller[resource]) {
      return new Refusal({ by: "caller", resource });
    }
    if (everyone[resource] + amount > limits.everyone[resource]) {
      return new Refusal({ by: "everyone", resource });
    }

    used[resource] += amount;
    everyone[resource] += amount;
    callers.set(caller, used);

    return null;
  };

  const startWaiting = () => {
    // Each caller's requests start in the order they came; another caller's don't wait for them.
    const full = new Set<string>();
    for (const waiter of waiting) {
      if (!full.has(waiter.caller) && take(waiter.caller, "calls", waiter.calls) === null) {
        waiting.delete(waiter);
        Deferred.doneUnsafe(waiter.started, Exit.void);
      } else {
        full.add(waiter.caller);
      }
    }
  };

  const give = (caller: string, resource: Resource, amount: number) => {
    const used = callers.get(caller);
    if (used === undefined) {
      return;
    }

    used[resource] -= amount;
    everyone[resource] -= amount;
    if (Object.values(used).every((value) => value === 0)) {
      callers.delete(caller);
    }
    if (resource === "calls") {
      startWaiting();
    }
  };

  /** Takes `calls`, waiting for running ones to finish when they are all in use. */
  const takeCalls = (caller: string, calls: number): Effect.Effect<Refusal | null> =>
    Effect.suspend(() => {
      const isQueued = [...waiting].some((waiter) => waiter.caller === caller);
      const refusal = isQueued ? null : take(caller, "calls", calls);
      if (!isQueued && refusal === null) {
        return Effect.succeed(null);
      }

      const waiter = { calls, caller, started: Deferred.makeUnsafe<void>() };
      waiting.add(waiter);

      return Deferred.await(waiter.started).pipe(
        Effect.timeoutOption(limits.longestWait),
        Effect.interruptible,
        // It can start in the moment the wait ends.
        Effect.map((started) =>
          Option.isSome(started) || !waiting.delete(waiter)
            ? null
            : (refusal ?? new Refusal({ by: "caller", resource: "calls" })),
        ),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            if (!waiting.delete(waiter)) {
              give(caller, "calls", calls);
            }
          }),
        ),
      );
    });

  return { give, take, takeCalls };
};

type RequestUsage = ReturnType<typeof makeUsage>;

/**
 * An answer kept in memory until it is read. It takes `frames` as soon as they are made, so nothing
 * piles up behind it, and holds at most two: one being sent, and the newest one after it. Each
 * frame of a live read is the whole state, so a newer one replaces the one that still waits.
 */
const makeOutbox = Effect.fnUntraced(function* (options: {
  readonly caller: string;
  readonly limits: RequestLimitValues;
  readonly onEnd: () => void;
  readonly scope: Scope.Scope;
  readonly source:
    | { readonly _tag: "Live"; readonly frames: Stream.Stream<Uint8Array> }
    /** Already counted for the caller. */
    | { readonly _tag: "Whole"; readonly bytes: Uint8Array };
  readonly usage: RequestUsage;
}) {
  const { caller, limits, scope, source, usage } = options;
  const changed = Latch.makeUnsafe(false);
  const fibers: Fiber.Fiber<void>[] = [];
  let sending: { readonly bytes: Uint8Array; offset: number } | null = null;
  let next: Uint8Array | null = source._tag === "Whole" ? source.bytes : null;
  let finished: Exit.Exit<void> | null = source._tag === "Whole" ? Exit.void : null;
  let ended = false;
  let dueAtMs = Infinity;

  const setDue = (nowMs: number) => {
    const bytes = sending?.bytes ?? next;
    dueAtMs =
      bytes === null
        ? Infinity
        : nowMs +
          Duration.toMillis(limits.readingGrace) +
          (bytes.byteLength / limits.slowestReadBytesPerSecond) * 1000;
  };

  const end = () => {
    if (ended) {
      return;
    }

    ended = true;
    usage.give(caller, "bytes", (sending?.bytes.byteLength ?? 0) + (next?.byteLength ?? 0));
    sending = null;
    next = null;
    changed.openUnsafe();
    options.onEnd();
    for (const fiber of fibers) {
      fiber.interruptUnsafe();
    }
  };

  const put = (frame: Uint8Array) =>
    Effect.gen(function* () {
      usage.give(caller, "bytes", next?.byteLength ?? 0);
      next = null;
      if (ended || usage.take(caller, "bytes", frame.byteLength) !== null) {
        end();
        return;
      }

      next = frame;
      if (sending === null) {
        const nowMs = yield* Clock.currentTimeMillis;
        setDue(nowMs);
      }
      changed.openUnsafe();
    });

  const pull = Effect.gen(function* () {
    while (true) {
      if (ended) {
        return yield* new AnswerGivenUp();
      }

      const nowMs = yield* Clock.currentTimeMillis;
      if (sending === null && next !== null) {
        sending = { bytes: next, offset: 0 };
        next = null;
        setDue(nowMs);
      }

      if (sending !== null) {
        // A copy, so a piece that stays in a socket doesn't keep the whole answer in memory.
        const piece = sending.bytes.slice(sending.offset, sending.offset + PIECE_BYTES);
        sending.offset += piece.byteLength;
        if (sending.offset >= sending.bytes.byteLength) {
          usage.give(caller, "bytes", sending.bytes.byteLength);
          sending = null;
          setDue(nowMs);
        }

        return [piece] as const;
      }

      if (finished !== null) {
        yield* finished;
        return yield* Cause.done();
      }

      changed.closeUnsafe();
      const woken = yield* changed.await.pipe(Effect.timeoutOption(KEEP_ALIVE_INTERVAL));
      if (Option.isNone(woken)) {
        return [KEEP_ALIVE] as const;
      }
    }
  });

  const startedAtMs = yield* Clock.currentTimeMillis;
  setDue(startedAtMs);
  const giveUpWhenDue = Clock.currentTimeMillis.pipe(
    Effect.delay(Duration.times(limits.readingGrace, 0.2)),
    Effect.tap((nowMs) =>
      Effect.sync(() => {
        if (nowMs >= dueAtMs) {
          end();
        }
      }),
    ),
    Effect.repeat({ while: () => !ended }),
    Effect.asVoid,
  );
  const watch = yield* Effect.forkIn(giveUpWhenDue, scope);
  fibers.push(watch);
  if (source._tag === "Live") {
    const reading = yield* source.frames.pipe(
      Stream.runForEach(put),
      Effect.onExit((exit) =>
        Effect.sync(() => {
          finished = exit;
          changed.openUnsafe();
        }),
      ),
      Effect.forkIn(scope),
    );
    fibers.push(reading);
  }

  return Stream.fromPull(Effect.succeed(pull)).pipe(Stream.ensuring(Effect.sync(end)));
});

interface AdmittedRequest {
  readonly caller: string;
  readonly path: LimitedPath;
}

/** The limited request being answered, if it is one. */
const CurrentRequest = Context.Reference<AdmittedRequest | null>("Peal/AdmittedRequest", {
  defaultValue: () => null,
});

type App<E, R> = Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>;

/**
 * Limits what requests take up, in one place for every path in `GuardedPaths.ts`. Over a limit of
 * their own, callers get a 429; when the server is full, a 503. Both say when to try again.
 */
export const makeRequestLimiter = Effect.gen(function* () {
  const limits = yield* RequestLimits;
  const scope = yield* Effect.scope;
  const usage = makeUsage(limits);

  /** Answers with `app` while the caller holds what `acquire` takes, or says why they can't. */
  const holding = <E, R>(
    caller: string,
    resource: Resource,
    amount: number,
    app: App<E, R>,
    acquire = Effect.sync(() => usage.take(caller, resource, amount)),
  ): App<E, R> =>
    Effect.acquireUseRelease(
      acquire,
      (refusal) => (refusal === null ? app : Effect.succeed(refusalResponse(refusal))),
      (refusal) =>
        Effect.sync(() => {
          if (refusal === null) {
            usage.give(caller, resource, amount);
          }
        }),
    );

  /** The whole answer in memory and counted for the caller, or why it doesn't fit. */
  const takeWhole = (caller: string, body: Stream.Stream<Uint8Array>) =>
    Effect.suspend(() => {
      let taken = 0;

      return body.pipe(
        Stream.mapEffect((part) =>
          Effect.suspend(() => {
            const refusal = usage.take(caller, "bytes", part.byteLength);
            if (refusal !== null) {
              return Effect.fail(refusal);
            }
            taken += part.byteLength;

            return Effect.succeed(part);
          }),
        ),
        Stream.runCollect,
        Effect.map(Bytes.concat),
        Effect.onError(() => Effect.sync(() => usage.give(caller, "bytes", taken))),
      );
    });

  const sendWhole = (
    caller: string,
    response: HttpServerResponse.HttpServerResponse,
  ): App<never, never> =>
    Effect.gen(function* () {
      const { body } = response;
      if (
        body._tag !== "Stream" &&
        (body._tag !== "Uint8Array" || body.contentLength <= PIECE_BYTES)
      ) {
        return response;
      }

      const collected = yield* takeWhole(
        caller,
        body._tag === "Stream" ? Stream.orDie(body.stream) : Stream.succeed(body.body),
      ).pipe(Effect.interruptible, Effect.exit);
      if (Exit.isFailure(collected)) {
        const refusal = Exit.findErrorOption(collected).pipe(Option.filter(Schema.is(Refusal)));

        return Option.isSome(refusal)
          ? refusalResponse(refusal.value)
          : HttpServerResponse.setBody(
              response,
              HttpBody.stream(Stream.failCause(collected.cause)),
            );
      }

      const bytes = collected.value;
      if (bytes.byteLength <= PIECE_BYTES) {
        usage.give(caller, "bytes", bytes.byteLength);

        return HttpServerResponse.setBody(response, HttpBody.uint8Array(bytes, body.contentType));
      }

      const pieces = yield* makeOutbox({
        caller,
        limits,
        onEnd: () => {},
        scope,
        source: { _tag: "Whole", bytes },
        usage,
      });

      return HttpServerResponse.setBody(
        response,
        HttpBody.stream(pieces, body.contentType, bytes.byteLength),
      );
    }).pipe(Effect.uninterruptible);

  /** Opens a live read. It counts for its caller until it ends, long after this returns. */
  const openLiveRead = <E, R>(caller: string, app: App<E, R>): App<E, R> =>
    Effect.suspend(() => {
      const refusal = usage.take(caller, "liveReads", 1);
      if (refusal !== null) {
        return Effect.succeed(refusalResponse(refusal));
      }

      let open = true;
      const close = () => {
        if (open) {
          open = false;
          usage.give(caller, "liveReads", 1);
        }
      };

      return app.pipe(
        Effect.flatMap((response) => {
          const { body } = response;
          if (body._tag !== "Stream") {
            return Effect.sync(() => {
              close();
              return response;
            });
          }

          return makeOutbox({
            caller,
            limits,
            onEnd: close,
            scope,
            source: { _tag: "Live", frames: Stream.orDie(body.stream) },
            usage,
          }).pipe(
            Effect.map((frames) =>
              HttpServerResponse.setBody(response, HttpBody.stream(frames, body.contentType)),
            ),
          );
        }),
        Effect.onError(() => Effect.sync(close)),
      );
    }).pipe(Effect.uninterruptible);

  /** How many calls a request makes: one for each message it sends to `/rpc`. */
  const callsIn = (path: LimitedPath, body: string): number =>
    path === "rpc"
      ? Math.min(
          maxRpcCallsPerRequest,
          Math.max(1, body.split("\n").filter((line) => line.trim().length > 0).length),
        )
      : 1;

  return {
    /** Counts a request from its arrival to its answer. `null` is the server's own request. */
    admit: <E, R>(request: AdmittedRequest | null, app: App<E, R>): App<E, R> =>
      request === null
        ? app
        : holding(
            request.caller,
            "open",
            1,
            app.pipe(Effect.provideService(CurrentRequest, request)),
          ),
    /** Runs what answers an admitted request once it is its turn, and counts the answer. */
    run: <E, R>(app: App<E, R>): App<E, R | HttpServerRequest.HttpServerRequest> =>
      Effect.gen(function* () {
        const admitted = yield* CurrentRequest;
        if (admitted === null) {
          return yield* app;
        }

        const { caller, path } = admitted;
        // The other paths read their own body, up to a much lower limit.
        const body =
          path === "saml" || path === "visitor"
            ? ""
            : yield* HttpServerRequest.HttpServerRequest.pipe(
                Effect.flatMap((request) => request.text),
                Effect.orElseSucceed(() => ""),
              );
        const calls = callsIn(path, body);

        return yield* holding(
          caller,
          "bytes",
          body.length,
          holding(
            caller,
            "calls",
            calls,
            path === "live"
              ? openLiveRead(caller, app)
              : app.pipe(Effect.flatMap((response) => sendWhole(caller, response))),
            usage.takeCalls(caller, calls),
          ),
        );
      }),
  };
});
