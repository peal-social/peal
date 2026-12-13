import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { defaultPageSize, maxPageSize } from "../Page.ts";
import { readAutomations } from "../Permissions.ts";
import { WorkflowTriggerType } from "./WorkflowGraph.ts";
import { WorkflowLedger } from "./WorkflowLedger.projection.ts";
import { WorkflowRow, WorkflowStore } from "./WorkflowStore.ts";

/** Lists chat workflows in the caller's workspace, newest first. */
export class ListWorkflows extends Domain.Query(
  "ListWorkflows",
  {
    input: {
      status: Schema.optionalKey(Schema.Literals(["draft", "active", "paused"])),
      triggerType: Schema.optionalKey(WorkflowTriggerType),
    },
    success: WorkflowRow,
    paged: true,
    waitsFor: [WorkflowLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists chat workflows in the caller's workspace, newest first. Needs automations:read.",
  },
) {}

export const ListWorkflowsLive = ListWorkflows.toLayer(
  Effect.gen(function* () {
    const store = yield* WorkflowStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageWorkflows({
        workspaceId: actor.workspaceId,
        status: Option.fromUndefinedOr(input.status),
        triggerType: Option.fromUndefinedOr(input.triggerType),
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
