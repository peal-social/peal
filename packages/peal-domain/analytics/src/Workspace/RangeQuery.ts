import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import type { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readAnalytics } from "../Permissions.ts";
import { checkRange, type InvalidRange, type Range } from "../Range.ts";
import { Snapshots } from "../Snapshots.ts";

/**
 * Shared handler setup for workspace range queries: resolves `Snapshots`,
 * enforces `analytics:read`, and rejects invalid ranges before running `run`.
 */
export const workspaceRangeHandler = <A, E = never, R = never>(
  run: (
    snapshots: Context.Service.Shape<typeof Snapshots>,
    workspaceId: WorkspaceId,
    range: Range,
  ) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;
    return Effect.fn(function* (
      range: Range,
    ): Effect.fn.Return<A, MissingPermission | InvalidRange | E, CurrentActor | R> {
      const actor = yield* memberWith(readAnalytics);
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;
      return yield* run(snapshots, actor.workspaceId, { from: range.from, to: range.to });
    });
  });
