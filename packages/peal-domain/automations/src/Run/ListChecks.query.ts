import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { AutomationId } from "../Automation/Automation.id.ts";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { CheckRow, RunStore } from "./RunStore.ts";

/** Lists check evaluations (matched & unmatched) for one automation rule, newest first. */
export class ListChecks extends Domain.Query(
  "ListChecks",
  {
    input: { automationId: AutomationId },
    success: CheckRow,
    paged: true,
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists condition/schedule check evaluations for one automation rule, newest first. Needs automations:read.",
  },
) {}

export const ListChecksLive = ListChecks.toLayer(
  Effect.gen(function* () {
    const store = yield* RunStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageChecks({
        workspaceId: actor.workspaceId,
        automationId: input.automationId,
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
