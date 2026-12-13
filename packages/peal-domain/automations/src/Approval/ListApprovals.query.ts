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
import { ApprovalStatus } from "./Approval.aggregate.ts";
import { ApprovalLedger } from "./ApprovalLedger.projection.ts";
import { ApprovalRow, ApprovalStore } from "./ApprovalStore.ts";

/** Lists human-in-the-loop approval requests for one automation, newest first. */
export class ListApprovals extends Domain.Query(
  "ListApprovals",
  {
    input: {
      automationId: AutomationId,
      status: Schema.optionalKey(ApprovalStatus),
    },
    success: ApprovalRow,
    paged: true,
    waitsFor: [ApprovalLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists human-in-the-loop approval requests for an automation, newest first. Needs automations:read.",
  },
) {}

export const ListApprovalsLive = ListApprovals.toLayer(
  Effect.gen(function* () {
    const store = yield* ApprovalStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAutomations);
      return yield* store.pageApprovals({
        workspaceId: actor.workspaceId,
        automationId: input.automationId,
        status: Option.fromUndefinedOr(input.status),
        after: Option.fromUndefinedOr(page.after),
        take: page.take,
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
