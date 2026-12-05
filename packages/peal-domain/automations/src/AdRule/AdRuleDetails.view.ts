import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAutomations } from "../Permissions.ts";
import { AdRule, AdRuleState, foldAdRule } from "./AdRule.aggregate.ts";
import { AdRuleNotFound } from "./AdRule.rejections.ts";

/** Live read view of one automated ad rule. */
export class AdRuleDetails extends Domain.View(
  "AdRuleDetails",
  {
    from: [AdRule],
    key: AdRule,
    state: AdRuleState,
    initial: { _tag: "Absent" },
    middleware: [Session],
    rejects: [MissingPermission, AdRuleNotFound],
    evolve: {
      AdRuleCreated: (s, e, { at }) => foldAdRule.AdRuleCreated(s, e, at),
      AdRuleUpdated: (s, e, { at }) => foldAdRule.AdRuleUpdated(s, e, at),
      AdRuleActivated: (s, e, { at }) => foldAdRule.AdRuleActivated(s, e, at),
      AdRulePaused: (s, e, { at }) => foldAdRule.AdRulePaused(s, e, at),
      AdRuleDeleted: (s, e, { at }) => foldAdRule.AdRuleDeleted(s, e, at),
      AdRuleErased: () => foldAdRule.AdRuleErased(),
    },
  },
  {
    description:
      "Reads one automated ad rule's status, version, and configuration. Needs automations:read.",
  },
) {}

export const AdRuleDetailsLive = AdRuleDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Present") {
        return yield* AdRuleNotFound.make({ ruleId: request.key.id });
      }
      yield* memberWith(readAutomations, state.workspaceId);
    }),
  ),
);
