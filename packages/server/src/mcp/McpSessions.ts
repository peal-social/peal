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

/**
 * The most sessions the MCP server itself keeps. Above it, it ends whichever was unused for longest,
 * whoever's it is, and tells nobody. `McpSessionLimits` stays below it so that never happens.
 */
export const MAX_MCP_SESSIONS = 1000;

/** Sessions that can be starting at once: the MCP server holds them just before they are counted. */
const STARTING_MCP_SESSIONS = 100;

/**
 * How many sessions everyone and one person can keep, and for how long an unused one stays. A client
 * whose session is gone gets a 404 and starts another, as after a restart of the server.
 */
export const McpSessionLimits = Context.Reference<{
  readonly everyone: number;
  readonly idle: Duration.Duration;
  readonly perPerson: number;
  readonly sweepEvery: Duration.Duration;
}>("Peal/McpSessionLimits", {
  defaultValue: () => ({
    everyone: MAX_MCP_SESSIONS - STARTING_MCP_SESSIONS,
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

  /**
   * The oldest session of whoever has the most, so that opening many only ends one's own. Between
   * people with as many, the session unused for longest goes.
   */
  const fairestToEnd = (): string | undefined => {
    const held = new Map<string, { count: number; readonly oldest: string }>();
    for (const [sessionId, { owner }] of sessions) {
      const known = held.get(owner);
      if (known === undefined) {
        held.set(owner, { count: 1, oldest: sessionId });
      } else {
        known.count += 1;
      }
    }

    let most: { readonly count: number; readonly oldest: string } | undefined;
    for (const candidate of held.values()) {
      if (most === undefined || candidate.count > most.count) {
        most = candidate;
      }
    }

    return most?.oldest;
  };

  /** Ends sessions until everyone's fit together. */
  const makeRoom = Effect.suspend(() => {
    const ended: string[] = [];
    while (sessions.size > limits.everyone) {
      const sessionId = fairestToEnd();
      if (sessionId === undefined) {
        break;
      }
      sessions.delete(sessionId);
      ended.push(sessionId);
    }

    return forget(ended);
  });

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
    /** Keeps a session that just started, in place of older ones over the limits. */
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
        Effect.andThen(makeRoom),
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
