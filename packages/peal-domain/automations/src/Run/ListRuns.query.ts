import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { AutomationId } from "../Automation/Automation.id.ts";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { RunLedger } from "./RunLedger.projection.ts";
import { RunRow, RunStore } from "./RunStore.ts";

/** Lists runs for one automation in the caller's workspace, newest first. */
export class ListRuns extends Domain.Query(
  "ListRuns",
  {
    input: { automationId: AutomationId },
    success: RunRow,
    paged: true,
    waitsFor: [RunLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists execution runs of one automation rule, newest first. Needs automations:read.",
  },
) {}

export const ListRunsLive = ListRuns.toLayer(
  Effect.gen(function* () {
    const store = yield* RunStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageRuns({
        workspaceId: actor.workspaceId,
        automationId: input.automationId,
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
