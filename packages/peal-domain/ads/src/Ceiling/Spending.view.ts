import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAds } from "../Permissions.ts";
import { Ceiling } from "./Ceiling.aggregate.ts";
import { CeilingState } from "./CeilingState.ts";

/**
 * A network account's ceiling and what its boosts commit, month by month,
 * for the workspace that holds its spending. Another workspace that
 * connected the same account sees nothing of it.
 */
export class Spending extends Domain.View(
  "Spending",
  {
    from: [Ceiling],
    key: Ceiling,
    middleware: [Session],
    rejects: [MissingPermission],
    state: CeilingState,
    initial: { spending: { _tag: "Off" }, commitments: [] },
    evolve: {
      SpendingAllowed: (s, e) => ({
        ...s,
        spending: { _tag: "On" as const, workspaceId: e.workspaceId, ceiling: e.ceiling, by: e.by },
      }),
      SpendingStopped: (s) => ({ ...s, spending: { _tag: "Off" as const } }),
      SpendCommitted: (s, e) => ({
        ...s,
        commitments: [
          ...s.commitments,
          {
            boostId: e.boostId,
            workspaceId: e.workspaceId,
            months: e.months,
            committed: e.committed,
            standing: "open" as const,
          },
        ],
      }),
      CommitmentAdjusted: (s, e) => ({
        ...s,
        commitments: s.commitments.map((each) =>
          each.boostId === e.boostId
            ? { ...each, committed: e.committed, standing: e.standing }
            : each,
        ),
      }),
    },
  },
  {
    description:
      "An ad account's monthly ceiling at its network and what each boost commits against it, for the workspace holding its spending. Needs ads:read.",
  },
) {}

/** A member with ads:read of the workspace holding the account's spending; nobody while spending is off. */
export const SpendingLive = Spending.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, state) {
      if (state === null || state.spending._tag === "Off")
        return yield* MissingPermission.make({ permission: readAds });
      yield* memberWith(readAds, state.spending.workspaceId);
    }),
  ),
);
