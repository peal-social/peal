import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readPosts } from "../Permissions.ts";
import { FollowUpArmed } from "./ArmFollowUp.command.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import { FollowUpId } from "./FollowUp.id.ts";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";

/** How many of a rule's follow-ups its list keeps: the newest. */
export const listedFollowUps = 100;

/**
 * The follow-ups a rule armed, newest first, by id: each one's post,
 * account, kind and outcome are its `FollowUpDetails`. A rule that armed
 * none reads as none.
 */
export class RuleFollowUps extends Domain.View(
  "RuleFollowUps",
  {
    from: [FollowUp],
    key: FollowUpRuleId,
    keyOf: { FollowUpArmed: ({ event }) => event.ruleId },
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({
      workspaceId: Schema.NullOr(WorkspaceId),
      followUps: Schema.Array(FollowUpId),
    }),
    initial: { workspaceId: null, followUps: [] },
    evolve: {
      FollowUpArmed: (s, e: FollowUpArmed, { source }) => ({
        workspaceId: e.workspaceId,
        followUps: [
          FollowUpId.make(source.id),
          ...s.followUps.filter((id) => id !== source.id),
        ].slice(0, listedFollowUps),
      }),
    },
  },
  {
    description:
      "The follow-ups a rule armed, newest first, by id; each one's outcome is its FollowUpDetails. Needs post:read.",
  },
) {}

/** A member of the rule's workspace with post:read. */
export const RuleFollowUpsLive = RuleFollowUps.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, state) {
      yield* state === null || state.workspaceId === null
        ? memberWith(readPosts)
        : memberWith(readPosts, state.workspaceId);
    }),
  ),
);
