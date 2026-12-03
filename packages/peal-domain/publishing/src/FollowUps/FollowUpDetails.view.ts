import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import { FollowUpNotFound } from "./FollowUpNotFound.rejection.ts";
import { followUpFold, FollowUpState } from "./FollowUpState.ts";

/**
 * A follow-up as its workspace's members read it: the rule that armed it,
 * the post and social account, when it falls due, and whether it went out, failed,
 * may have gone out (a member checks), expired or was given up, and why.
 */
export class FollowUpDetails extends Domain.View(
  "FollowUpDetails",
  {
    from: [FollowUp],
    key: FollowUp,
    middleware: [Session],
    rejects: [MissingPermission, FollowUpNotFound],
    state: FollowUpState,
    initial: { _tag: "Absent" },
    evolve: {
      FollowUpArmed: (s, e) => followUpFold.FollowUpArmed(s, e),
      FollowUpDue: (s, e) => followUpFold.FollowUpDue(s, e),
      FollowUpPutOff: (s, e) => followUpFold.FollowUpPutOff(s, e),
      FollowUpExpired: (s, e, { at }) => followUpFold.FollowUpExpired(s, e, at),
      FollowUpCancelled: (s, e, { at }) => followUpFold.FollowUpCancelled(s, e, at),
      FollowUpCallStarted: (s, e, { at }) => followUpFold.FollowUpCallStarted(s, e, at),
      FollowUpDayTurned: (s, e) => followUpFold.FollowUpDayTurned(s, e),
      FollowUpCallEnded: (s, e, { at }) => followUpFold.FollowUpCallEnded(s, e, at),
    },
  },
  {
    description:
      "A follow-up of one target, `<targetId>/<kind>`: its rule, when it falls due, and whether it went out, failed, may have gone out, expired or was given up, and why. Needs post:read.",
  },
) {}

/** A member of the follow-up's workspace with post:read; one never armed is not found. */
export const FollowUpDetailsLive = FollowUpDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept")
        return yield* FollowUpNotFound.make({ followUpId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
