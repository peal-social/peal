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
import { RequestAuthMemo } from "../auth/AuthContext.ts";
import { compressAnswer, mayCompress } from "./AnswerCompression.ts";
import type { LimitedPath } from "./GuardedPaths.ts";
import { readBoundedRequestBytes } from "./HttpHelpers.ts";
import type { RequestCaller } from "./RequestCallers.ts";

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
  /** How long the body of a request may take to arrive. */
  readonly bodyDeadline: Duration.Duration;
  /** One caller: a person, an address, or a workspace through all its links (`RequestCallers.ts`). */
  readonly caller: RequestAllowance;
  /** All callers together. One server process does everything, within 4 GB. */
  readonly everyone: RequestAllowance;
  /** How long a request waits for its caller's earlier ones to finish. */
  readonly longestWait: Duration.Duration;
  /** A large answer is given up when its reader takes this long, plus the time below. */
  readonly readingGrace: Duration.Duration;
  /** The slowest a large answer may be read, over all of it. */
  readonly slowestReadBytesPerSecond: number;
  /** All callers who aren't signed in together. What is left is only for people who are. */
  readonly visitors: RequestAllowance;
}

/**
 * Room for the web app in several tabs next to an integration that publishes to hundreds of
 * accounts: requests above `calls` wait for their turn, and only what doesn't fit in the rest is
 * refused. Two full `/rpc` requests fit at once, so one of them doesn't have to wait for a long
 * download to end. People in one office share an address, but once signed in they count one by one.
 * Anyone can send from many addresses, so together those who aren't signed in get half of the server.
 */
export const RequestLimits = Context.Reference<RequestLimitValues>("Peal/RequestLimits", {
  defaultValue: () => ({
    bodyDeadline: Duration.seconds(30),
    caller: { bytes: 128 * MIB, calls: 2 * maxRpcCallsPerRequest, liveReads: 30, open: 200 },
    everyone: { bytes: 768 * MIB, calls: 512, liveReads: 500, open: 4000 },
    longestWait: Duration.seconds(30),
    readingGrace: Duration.seconds(30),
    slowestReadBytesPerSecond: 32 * 1024,
    visitors: { bytes: 384 * MIB, calls: 256, liveReads: 250, open: 2000 },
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

const bodyTooSlowResponse = HttpServerResponse.jsonUnsafe(
  {
    _tag: "RequestTimeout",
    code: "REQUEST_TIMEOUT",
    error: "The request took too long to arrive. Try again.",
  },
  { status: 408 },
);

/** Its reader was too slow, so an answer was given up before its end. */
class AnswerGivenUp extends Schema.TaggedError<AnswerGivenUp, { readonly brand: unique symbol }>()(
  "AnswerGivenUp",
  {},
) {}

/** Counts what each caller takes up. Every step is synchronous, so none can be interrupted halfway. */
const makeUsage = (limits: RequestLimitValues) => {
  /** Room that one or more callers share. */
  interface Pool {
    readonly by: Refusal["by"];
    readonly limit: RequestAllowance;
    readonly used: { -readonly [R in Resource]: number };
  }
  const makePool = (by: Refusal["by"], limit: RequestAllowance): Pool => ({
    by,
    limit,
    used: { bytes: 0, calls: 0, liveReads: 0, open: 0 },
  });
  const everyone = makePool("everyone", limits.everyone);
  const visitors = makePool("everyone", limits.visitors);
  const callers = new Map<string, Pool>();

  /** A request that waits for its turn. */
  interface Waiter {
    readonly calls: number;
    readonly caller: RequestCaller;
    refusal: Refusal;
    readonly started: Deferred.Deferred<void>;
  }
  const waiting = new Set<Waiter>();

  /** Every pool a request of this caller takes from. */
  const poolsOf = ({ keys, signedIn }: RequestCaller): readonly Pool[] => [
    ...keys.map((key) => {
      const pool = callers.get(key) ?? makePool("caller", limits.caller);
      callers.set(key, pool);

      return pool;
    }),
    ...(signedIn ? [] : [visitors]),
    everyone,
  ];

  const forgetUnused = ({ keys }: RequestCaller) => {
    for (const key of keys) {
      const pool = callers.get(key);
      if (pool !== undefined && Object.values(pool.used).every((value) => value === 0)) {
        callers.delete(key);
      }
    }
  };

  /** Takes from all the caller's pools, or from none: then it returns the first without room. */
  const takeUnless = (
    isFull: (pool: Pool) => boolean,
    caller: RequestCaller,
    resource: Resource,
    amount: number,
  ): Pool | null => {
    const pools = poolsOf(caller);
    const full = pools.find(
      (pool) => isFull(pool) || pool.used[resource] + amount > pool.limit[resource],
    );
    if (full !== undefined) {
      forgetUnused(caller);

      return full;
    }

    for (const pool of pools) {
      pool.used[resource] += amount;
    }

    return null;
  };

  const take = (caller: RequestCaller, resource: Resource, amount: number): Refusal | null => {
    const full = takeUnless(() => false, caller, resource, amount);

    return full === null ? null : new Refusal({ by: full.by, resource });
  };

  /** Starts all waiting requests there is room for. Needed whenever one ends or stops waiting. */
  const startWaiting = () => {
    // Requests that wait for the same room start in the order they came. Others don't wait for them.
    const full = new Set<Pool>();
    for (const waiter of waiting) {
      const pool = takeUnless((other) => full.has(other), waiter.caller, "calls", waiter.calls);
      if (pool === null) {
        waiting.delete(waiter);
        Deferred.doneUnsafe(waiter.started, Exit.void);
      } else {
        full.add(pool);
        waiter.refusal = new Refusal({ by: pool.by, resource: "calls" });
      }
    }
  };

  /** Ends the wait of a request, which others may be behind. `false` if it started already. */
  const stopWaiting = (waiter: Waiter): boolean => {
    const waited = waiting.delete(waiter);
    if (waited) {
      startWaiting();
    }

    return waited;
  };

  const give = (caller: RequestCaller, resource: Resource, amount: number) => {
    for (const pool of poolsOf(caller)) {
      pool.used[resource] -= amount;
    }
    forgetUnused(caller);
    if (resource === "calls") {
      startWaiting();
    }
  };

  /** Takes `calls`, waiting for running ones to finish when they are all in use. */
  const takeCalls = (caller: RequestCaller, calls: number): Effect.Effect<Refusal | null> =>
    Effect.suspend(() => {
      const waiter: Waiter = {
        calls,
        caller,
        refusal: new Refusal({ by: "caller", resource: "calls" }),
        started: Deferred.makeUnsafe<void>(),
      };
      waiting.add(waiter);
      startWaiting();
      if (!waiting.has(waiter)) {
        return Effect.succeed(null);
      }

      return Deferred.await(waiter.started).pipe(
        Effect.timeoutOption(limits.longestWait),
        Effect.interruptible,
        // It can start in the moment the wait ends.
        Effect.map((started) =>
          Option.isSome(started) || !stopWaiting(waiter) ? null : waiter.refusal,
        ),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            if (!stopWaiting(waiter)) {
              give(caller, "calls", calls);
            }
          }),
        ),
      );
    });

  return { give, take, takeCalls };
};

type RequestUsage = ReturnType<typeof makeUsage>;

/** An answer, or one state of a live read, as the pieces it is made of. They leave as they are sent. */
interface Held {
  readonly byteLength: number;
  readonly parts: Uint8Array[];
}

const held = (parts: Uint8Array[]): Held => ({
  byteLength: parts.reduce((size, part) => size + part.byteLength, 0),
  parts,
});

const doNothing = () => {};

/**
 * An answer kept in memory until it is read. It takes `frames` as soon as they are made, so nothing
 * piles up behind it, and holds at most two: one being sent, and the newest one after it. Each
 * frame of a live read is the whole state, so a newer one replaces the one that still waits.
 */
const makeOutbox = Effect.fnUntraced(function* (options: {
  readonly caller: RequestCaller;
  readonly limits: RequestLimitValues;
  readonly onEnd: () => void;
  readonly scope: Scope.Scope;
  readonly source:
    | { readonly _tag: "Live"; readonly frames: Stream.Stream<Uint8Array> }
    /** Already counted for the caller. */
    | { readonly _tag: "Whole"; readonly answer: Held };
  readonly usage: RequestUsage;
}) {
  const { caller, limits, scope, source, usage } = options;
  const changed = Latch.makeUnsafe(false);
  const fibers: Fiber.Fiber<void>[] = [];
  let sending: Held | null = null;
  /** How much of the first part of `sending` is sent. */
  let offset = 0;
  let next: Held | null = source._tag === "Whole" ? source.answer : null;
  let finished: Exit.Exit<void> | null = source._tag === "Whole" ? Exit.void : null;
  let ended = false;
  let dueAtMs = Infinity;

  const setDue = (nowMs: number) => {
    const answer = sending ?? next;
    dueAtMs =
      answer === null
        ? Infinity
        : nowMs +
          Duration.toMillis(limits.readingGrace) +
          (answer.byteLength / limits.slowestReadBytesPerSecond) * 1000;
  };

  const end = () => {
    if (ended) {
      return;
    }

    ended = true;
    usage.give(caller, "bytes", (sending?.byteLength ?? 0) + (next?.byteLength ?? 0));
    // Whoever still holds the answer holds nothing then.
    sending?.parts.splice(0);
    next?.parts.splice(0);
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

      next = held([frame]);
      if (sending === null) {
        const nowMs = yield* Clock.currentTimeMillis;
        setDue(nowMs);
      }
      changed.openUnsafe();
    });

  /** The next piece of the answer being sent, or of the one after it. `null` when there is neither. */
  const takePiece = (nowMs: number): Uint8Array | null => {
    if (sending === null) {
      if (next === null) {
        return null;
      }
      sending = next;
      offset = 0;
      next = null;
      setDue(nowMs);
    }

    const part = sending.parts[0];
    // A copy, so a piece that stays in a socket doesn't keep the whole answer in memory.
    const piece = part?.slice(offset, offset + PIECE_BYTES) ?? new Uint8Array();
    offset += piece.byteLength;
    if (part === undefined || offset >= part.byteLength) {
      sending.parts.shift();
      offset = 0;
    }
    if (sending.parts.length === 0) {
      usage.give(caller, "bytes", sending.byteLength);
      sending = null;
      setDue(nowMs);
    }

    return piece;
  };

  const pull = Effect.gen(function* () {
    while (true) {
      if (ended) {
        return yield* new AnswerGivenUp();
      }

      const nowMs = yield* Clock.currentTimeMillis;
      const piece = takePiece(nowMs);
      if (piece !== null) {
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

interface LimitedRequestState {
  /** `null` for the server's own requests, which aren't counted. */
  readonly caller: RequestCaller | null;
  readonly path: LimitedPath;
}

/** The limited request being answered, if it is one. */
export const AdmittedRequest = Context.Reference<LimitedRequestState | null>(
  "Peal/AdmittedRequest",
  { defaultValue: () => null },
);

const METHODS_WITH_BODY = new Set(["DELETE", "PATCH", "POST", "PUT"]);
const EMPTY_BYTES = new Uint8Array(0);

/** `request` with a body that has arrived. */
const withBody = (
  request: HttpServerRequest.HttpServerRequest,
  body: Uint8Array<ArrayBuffer>,
): HttpServerRequest.HttpServerRequest =>
  HttpServerRequest.fromWeb(
    new Request(request.originalUrl, { body, method: request.method }),
  ).modify({ headers: request.headers, remoteAddress: request.remoteAddress, url: request.url });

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
    caller: RequestCaller,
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

  /** All parts of an answer, counted for the caller, or why they don't fit. */
  const takeWhole = (caller: RequestCaller, body: Stream.Stream<Uint8Array>) =>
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
        Effect.map(held),
        Effect.onError(() => Effect.sync(() => usage.give(caller, "bytes", taken))),
      );
    });

  const compressCollected = (
    caller: RequestCaller,
    response: HttpServerResponse.HttpServerResponse,
    rawAnswer: Held,
    compression: { readonly acceptEncoding: string | undefined; readonly enabled: boolean },
  ): Effect.Effect<{
    readonly answer: Held;
    readonly response: HttpServerResponse.HttpServerResponse;
  }> => {
    if (!compression.enabled) {
      return Effect.succeed({ answer: rawAnswer, response });
    }

    return compressAnswer(response, compression.acceptEncoding, rawAnswer.parts).pipe(
      Effect.map((compressed) => {
        if (compressed.body._tag !== "Uint8Array") {
          return { answer: rawAnswer, response: compressed };
        }

        const compressedBytes = compressed.body.body;
        const saved = rawAnswer.byteLength - compressedBytes.byteLength;
        if (saved > 0) {
          usage.give(caller, "bytes", saved);
        }

        return { answer: held([compressedBytes]), response: compressed };
      }),
    );
  };

  const singleBodyBytes = (parts: readonly Uint8Array[]): Uint8Array =>
    parts.length === 1 && parts[0] !== undefined ? parts[0] : Bytes.concat(parts);

  const responseContentType = (
    response: HttpServerResponse.HttpServerResponse,
  ): string | undefined => {
    const bodyType =
      response.body._tag === "Empty" || response.body._tag === "FormData"
        ? undefined
        : response.body.contentType;

    return response.headers["content-type"] ?? bodyType;
  };

  const sendWhole = (
    caller: RequestCaller,
    response: HttpServerResponse.HttpServerResponse,
    compression: { readonly acceptEncoding: string | undefined; readonly enabled: boolean },
  ): App<never, never> =>
    Effect.gen(function* () {
      const { body } = response;
      if (body._tag !== "Stream" && body._tag !== "Uint8Array") {
        return response;
      }

      if (body._tag === "Uint8Array" && body.contentLength <= PIECE_BYTES) {
        return compression.enabled
          ? yield* compressAnswer(response, compression.acceptEncoding)
          : response;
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

      // Nothing below may keep `response` or the answer itself: it can take minutes to be read.
      const prepared = yield* compressCollected(caller, response, collected.value, compression);
      const { byteLength } = prepared.answer;
      const contentType = responseContentType(prepared.response);
      if (byteLength <= PIECE_BYTES) {
        usage.give(caller, "bytes", byteLength);

        return HttpServerResponse.setBody(
          prepared.response,
          HttpBody.uint8Array(singleBodyBytes(prepared.answer.parts), contentType),
        );
      }

      const pieces = yield* makeOutbox({
        caller,
        limits,
        onEnd: doNothing,
        scope,
        source: { _tag: "Whole", answer: prepared.answer },
        usage,
      });

      return HttpServerResponse.setBody(
        prepared.response,
        HttpBody.stream(pieces, contentType, byteLength),
      );
    }).pipe(Effect.uninterruptible);

  /** Opens a live read. It counts for its caller until it ends, long after this returns. */
  const openLiveRead = <E, R>(caller: RequestCaller, app: App<E, R>): App<E, R> =>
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
  const callsIn = (path: LimitedPath, body: Uint8Array): number =>
    path === "rpc"
      ? Math.min(
          maxRpcCallsPerRequest,
          Math.max(
            1,
            new TextDecoder()
              .decode(body)
              .split("\n")
              .filter((line) => line.trim().length > 0).length,
          ),
        )
      : 1;

  /**
   * Runs `app` with nothing remembered about who is asking. The caller was looked up to count the
   * request, up to a minute ago, and a key revoked since then must not work any more.
   */
  const askingAnew = <E, R>(app: App<E, R>): App<E, R> =>
    Effect.gen(function* () {
      const memo = yield* RequestAuthMemo;
      memo?.clear();

      return yield* app;
    });

  /** Answers a request whose body is here once it is its turn. */
  const answerInTurn = <E, R>(
    { caller, path }: LimitedRequestState,
    calls: number,
    request: HttpServerRequest.HttpServerRequest,
    body: Uint8Array,
    app: App<E, R>,
  ): App<E, R> => {
    const authorized = askingAnew(app);
    if (caller === null) {
      return authorized;
    }

    const compression = {
      acceptEncoding: request.headers["accept-encoding"],
      enabled: mayCompress(path, request, body),
    };

    return holding(
      caller,
      "calls",
      calls,
      path === "live"
        ? openLiveRead(caller, authorized)
        : authorized.pipe(Effect.flatMap((response) => sendWhole(caller, response, compression))),
      usage.takeCalls(caller, calls),
    );
  };

  /** Reads the body before the request takes a turn: a caller can take as long as they want to send it. */
  const receive = <E, R>(
    admitted: LimitedRequestState,
    request: HttpServerRequest.HttpServerRequest,
    maxBodyBytes: number,
    app: App<E, R>,
  ): App<E, R> => {
    const { caller } = admitted;
    let taken = 0;
    const count = (byteLength: number) =>
      Effect.suspend(() => {
        const refusal = caller === null ? null : usage.take(caller, "bytes", byteLength);
        if (refusal !== null) {
          return Effect.fail(refusalResponse(refusal));
        }
        taken += byteLength;

        return Effect.void;
      });

    return readBoundedRequestBytes(request, maxBodyBytes, count).pipe(
      Effect.timeoutOrElse({
        duration: limits.bodyDeadline,
        orElse: () => Effect.fail(bodyTooSlowResponse),
      }),
      Effect.interruptible,
      Effect.matchEffect({
        onFailure: Effect.succeed,
        onSuccess: (body) =>
          answerInTurn(admitted, callsIn(admitted.path, body), request, body, app).pipe(
            Effect.provideService(HttpServerRequest.HttpServerRequest, withBody(request, body)),
          ),
      }),
      Effect.ensuring(
        Effect.sync(() => {
          if (caller !== null) {
            usage.give(caller, "bytes", taken);
          }
        }),
      ),
    );
  };

  return {
    /** Counts a request from its arrival to its answer. */
    admit: <E, R>(admitted: LimitedRequestState, app: App<E, R>): App<E, R> => {
      const answer = app.pipe(Effect.provideService(AdmittedRequest, admitted));

      return admitted.caller === null ? answer : holding(admitted.caller, "open", 1, answer);
    },
    /** Runs what answers an admitted request once its body is here and it is its turn. */
    run: <E, R>(
      maxBodyBytes: number,
      app: App<E, R>,
    ): App<E, R | HttpServerRequest.HttpServerRequest> =>
      Effect.gen(function* () {
        const admitted = yield* AdmittedRequest;
        if (admitted === null) {
          return yield* app;
        }

        const request = yield* HttpServerRequest.HttpServerRequest;

        return yield* METHODS_WITH_BODY.has(request.method)
          ? receive(admitted, request, maxBodyBytes, app)
          : answerInTurn(admitted, 1, request, EMPTY_BYTES, app);
      }),
  };
});
