import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { AutomationId } from "../Automation/Automation.id.ts";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { RunLedger } from "./RunLedger.projection.ts";
import { ActionRow, RunStore } from "./RunStore.ts";

/** Lists executed automation actions across the workspace, newest first. */
export class ListActions extends Domain.Query(
  "ListActions",
  {
    input: { automationId: Schema.optionalKey(AutomationId) },
    success: ActionRow,
    paged: true,
    waitsFor: [RunLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists executed automation actions across the workspace (optionally filtered by automationId), newest first. Needs automations:read.",
  },
) {}

export const ListActionsLive = ListActions.toLayer(
  Effect.gen(function* () {
    const store = yield* RunStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageActions({
        workspaceId: actor.workspaceId,
        automationId: Option.fromUndefinedOr(input.automationId),
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
