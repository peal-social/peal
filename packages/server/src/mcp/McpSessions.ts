import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";

/**
 * The most a request that starts an MCP session may weigh. The server keeps what it says about the
 * client for as long as the session lasts, at about 25 times its size. Clients send around 1 KB.
 */
export const MAX_MCP_INITIALIZE_BYTES = 8 * 1024;

/** The most MCP sessions kept in memory. Above it, the one unused for longest is ended. */
export const MAX_MCP_SESSIONS = 1000;

/**
 * How many sessions one person can keep, and for how long an unused one stays. A client whose
 * session is gone gets a 404 and starts another, as after a restart of the server.
 */
export const McpSessionLimits = Context.Reference<{
  readonly idle: Duration.Duration;
  readonly perPerson: number;
  readonly sweepEvery: Duration.Duration;
}>("Peal/McpSessionLimits", {
  defaultValue: () => ({
    idle: Duration.hours(8),
    perPerson: 50,
    sweepEvery: Duration.minutes(5),
  }),
});

/**
 * Remembers whose each MCP session is and when it was last used, and ends the ones that go over
 * `McpSessionLimits` with `end`.
 */
export const makeMcpSessions = Effect.fnUntraced(function* (
  end: (sessionId: string) => Effect.Effect<void>,
) {
  const limits = yield* McpSessionLimits;
  // The one unused for longest comes first.
  const sessions = new Map<string, { readonly owner: string; readonly usedAtMs: number }>();

  const use = (sessionId: string, owner: string) =>
    Effect.map(Clock.currentTimeMillis, (usedAtMs) => {
      sessions.delete(sessionId);
      sessions.set(sessionId, { owner, usedAtMs });
    });

  const forget = (sessionIds: readonly string[]) =>
    Effect.forEach(
      sessionIds,
      (sessionId) =>
        Effect.suspend(() => {
          sessions.delete(sessionId);
          return end(sessionId);
        }),
      { concurrency: 1, discard: true },
    );

  yield* Clock.currentTimeMillis.pipe(
    Effect.delay(limits.sweepEvery),
    Effect.flatMap((nowMs) => {
      const oldestKeptMs = nowMs - Duration.toMillis(limits.idle);
      return forget(
        pipe(
          [...sessions],
          Array.filter(([, { usedAtMs }]) => usedAtMs < oldestKeptMs),
          Array.map(([id]) => id),
        ),
      );
    }),
    Effect.forever,
    Effect.forkScoped,
  );

  return {
    /** Keeps a session that just started, in place of its owner's oldest ones over the limit. */
    add: (sessionId: string, owner: string) =>
      use(sessionId, owner).pipe(
        Effect.flatMap(() => {
          const own = pipe(
            [...sessions],
            Array.filter(([, session]) => session.owner === owner),
            Array.map(([id]) => id),
          );

          return forget(own.slice(0, Math.max(0, own.length - limits.perPerson)));
        }),
      ),
    /** Notes that `owner` uses a session. `false` when it isn't theirs, or is over. */
    claim: (sessionId: string, owner: string): Effect.Effect<boolean> =>
      Effect.suspend(() =>
        sessions.get(sessionId)?.owner === owner
          ? Effect.as(use(sessionId, owner), true)
          : Effect.succeed(false),
      ),
    remove: (sessionId: string) =>
      Effect.sync(() => {
        sessions.delete(sessionId);
      }),
  };
});
