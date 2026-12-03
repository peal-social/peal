import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/** A workspace's own rate limit, as staff set it, with why and by whom. */
export interface WorkspaceLimit {
  readonly workspaceId: string;
  /** What each of its keys and applications may send a minute. */
  readonly perMinute: number;
  readonly reason: string;
  readonly setBy: string;
  readonly setAt: Date;
}

/** The highest limit staff may set, as the staff's guide says. */
export const maxWorkspacePerMinute = 10_000;

/**
 * The rate limits staff set for one workspace, above or below the server's
 * (`PEAL_API_REQUESTS_PER_MINUTE`, or the rate card's without a payment
 * method), which take its place for that workspace's keys and
 * applications: on the index's Postgres (`api.workspace_limits`), or in
 * memory in one process.
 */
export class WorkspaceLimits extends Context.Service<
  WorkspaceLimits,
  {
    readonly get: (workspaceId: string) => Effect.Effect<Option.Option<WorkspaceLimit>>;
    /** Sets the workspace's limit, or takes it away (`perMinute` null). */
    readonly set: (
      workspaceId: string,
      change: {
        readonly perMinute: number | null;
        readonly reason: string;
        readonly setBy: string;
        readonly setAt: Date;
      },
    ) => Effect.Effect<void>;
    /** Every workspace's own limit, the latest set first. */
    readonly list: Effect.Effect<ReadonlyArray<WorkspaceLimit>>;
  }
>()("Peal/Public/WorkspaceLimits") {}

/** The limits in one process: a fresh, empty map each time it is built. */
export const MemoryWorkspaceLimits = Layer.sync(WorkspaceLimits, () => {
  const limits = new Map<string, WorkspaceLimit>();
  return WorkspaceLimits.of({
    get: (workspaceId) => Effect.sync(() => Option.fromUndefinedOr(limits.get(workspaceId))),
    set: (workspaceId, { perMinute, reason, setBy, setAt }) =>
      Effect.sync(() => {
        if (perMinute === null) limits.delete(workspaceId);
        else limits.set(workspaceId, { workspaceId, perMinute, reason, setBy, setAt });
      }),
    list: Effect.sync(() =>
      [...limits.values()].toSorted((a, b) => b.setAt.getTime() - a.setAt.getTime()),
    ),
  });
});
