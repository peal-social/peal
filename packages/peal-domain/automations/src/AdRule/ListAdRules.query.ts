import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { AdRuleLedger } from "./AdRuleLedger.projection.ts";
import { AdObjectLevel } from "./AdRuleSpec.ts";
import { AdRuleRow, AdRuleStore } from "./AdRuleStore.ts";

/** Lists automated ad rules in the caller's workspace, newest first. */
export class ListAdRules extends Domain.Query(
  "ListAdRules",
  {
    input: {
      status: Schema.optionalKey(Schema.Literals(["draft", "active", "paused"])),
      adAccountId: Schema.optionalKey(Schema.String),
      level: Schema.optionalKey(AdObjectLevel),
    },
    success: AdRuleRow,
    paged: true,
    waitsFor: [AdRuleLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists scheduled automated ad rules in the caller's workspace, newest first. Needs automations:read.",
  },
) {}

export const ListAdRulesLive = ListAdRules.toLayer(
  Effect.gen(function* () {
    const store = yield* AdRuleStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageRules({
        workspaceId: actor.workspaceId,
        status: Option.fromUndefinedOr(input.status),
        adAccountId: Option.fromUndefinedOr(input.adAccountId),
        level: Option.fromUndefinedOr(input.level),
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
